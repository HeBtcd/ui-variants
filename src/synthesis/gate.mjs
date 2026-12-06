import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs as nodeParseArgs } from 'node:util';
import { guidKey, isPlainObject, parseGuid } from '../shared.mjs';
import { buildSynthesisInputs, buildFrameworkFromSamples } from './build-samples.mjs';
import { compileSynthesizedSamples } from './compile-component.mjs';

const SCHEMA = 'synthesis-gate/1';

function nameChains(node, depth, limit = Infinity, out = []) {
  if (!isPlainObject(node) || depth > limit) return out;
  out.push({ path: node.name, depth, type: node.type, childCount: (node.children ?? []).length });
  for (const child of node.children ?? []) nameChains(child, depth + 1, limit, out);
  return out;
}

function captureDepth(node, depth = 0) {
  let deepest = depth;
  for (const child of node?.children ?? []) deepest = Math.max(deepest, captureDepth(child, depth + 1));
  return deepest;
}

const EQUIVALENT_TYPES = [
  new Set(['RECTANGLE', 'ROUNDED_RECTANGLE']),
  new Set(['COMPONENT', 'SYMBOL', 'COMPONENT_SET']),
];

function sameType(a, b) {
  if (a === b) return true;
  return EQUIVALENT_TYPES.some((group) => group.has(a) && group.has(b));
}

function checkNameChains(captureRoot, samples) {
  const problems = [];
  const limit = captureDepth(captureRoot);
  const captures = captureRoot?.children ?? [];
  if (captures.length !== samples.length) {
    problems.push({ check: 'nameChain.variantCount', expected: captures.length, actual: samples.length });
  }
  for (const sample of samples) {
    const wanted = stateLabel(sample.state);
    const capture = captures.find((node) => String(node.name) === wanted) ?? null;
    if (!capture) {
      problems.push({ check: 'nameChain.variantMissing', sample: sample.id, state: wanted });
      continue;
    }
    const expected = nameChains({ type: 'COMPONENT', name: wanted, children: capture.children ?? [] }, 0, limit).slice(1);
    const actual = nameChains({ type: 'COMPONENT', name: wanted, children: sample.tree }, 0, limit).slice(1);
    if (actual.length !== expected.length) {
      problems.push({ check: 'nameChain.length', sample: sample.id, expected: expected.length, actual: actual.length });
      continue;
    }
    for (let i = 0; i < actual.length; i += 1) {
      const want = expected[i];
      const got = actual[i];
      if (want.path !== got.path || got.childCount !== want.childCount || !sameType(want.type, got.type)) {
        problems.push({
          check: 'nameChain.node',
          sample: sample.id,
          path: i,
          expected: { name: want.path, type: want.type, children: want.childCount },
          actual: { name: got.path, type: got.type, children: got.childCount },
        });
        break;
      }
    }
  }
  return problems;
}

function stateLabel(state) {
  return Object.entries(state ?? {}).map(([key, value]) => key + '=' + value).join(', ');
}

function sublayerGuid(node) {
  return guidKey(parseGuid(node?.overrideKey) ?? parseGuid(node?.id));
}

function findSublayer(master, gid) {
  for (const child of master?.children ?? []) {
    if (sublayerGuid(child) === gid) return child;
    if (child.type !== 'INSTANCE') {
      const deeper = findSublayer(child, gid);
      if (deeper) return deeper;
    }
  }
  return null;
}

function resolveGuidPath(componentId, relative, overrides, masters) {
  let master = masters.get(String(componentId));
  const prefix = [];
  for (let level = 0; level < relative.length; level += 1) {
    const gid = guidKey(relative[level]);
    prefix.push(gid);
    const hit = findSublayer(master, gid);
    if (!hit) return false;
    if (level < relative.length - 1) {
      const swap = overrides.find((entry) => (entry.guidPath?.guids ?? []).map((g) => guidKey(parseGuid(g))).join('>') === prefix.join('>'))?.overriddenSymbolID;
      master = swap ? masters.get(swap.sessionID + ':' + swap.localID) : masters.get(String(hit.componentId));
    }
  }
  return true;
}

export function checkOverrideAddresses(samples, dependencyNodes) {
  const problems = [];
  const masters = new Map();
  for (const node of dependencyNodes) {
    masters.set(String(node.id), node);
    const guid = parseGuid(node.overrideKey) ?? parseGuid(node.id);
    if (guid) masters.set(guidKey(guid), node);
    for (const child of node.children ?? []) {
      const childGuid = parseGuid(child.overrideKey);
      if (childGuid) masters.set(guidKey(childGuid), child);
    }
  }
  const walk = (node, ownerPath) => {
    if (!isPlainObject(node)) return;
    if (node.type === 'INSTANCE') {
      const overrides = node.symbolData?.symbolOverrides ?? [];
      const seen = new Set();
      for (const entry of overrides) {
        const relative = (entry.guidPath?.guids ?? []).map(parseGuid);
        const key = relative.map(guidKey).join('>');
        if (seen.has(key)) {
          problems.push({ check: 'override.duplicateAddress', owner: ownerPath, address: key });
        }
        seen.add(key);
        const swap = entry.overriddenSymbolID;
        if (isPlainObject(swap) && !masters.has(swap.sessionID + ':' + swap.localID)) {
          problems.push({ check: 'override.swapTargetMissing', owner: ownerPath, address: key, target: swap.sessionID + ':' + swap.localID });
        }
        if (relative.length === 0 || relative.some((guid) => !guid)) {
          problems.push({ check: 'override.badAddress', owner: ownerPath, address: key });
          continue;
        }
        if (!resolveGuidPath(node.componentId, relative, overrides, masters)) {
          problems.push({ check: 'override.unresolved', owner: ownerPath, address: key, name: entry.name ?? null });
        }
      }
    }
    const nextOwner = node.type === 'INSTANCE'
      ? ownerPath + '/' + String(node.name ?? node.id)
      : ownerPath;
    for (const child of node.children ?? []) walk(child, nextOwner);
  };
  for (const sample of samples) {
    for (const node of sample.tree) walk(node, sample.id);
  }
  return problems;
}

function collectDependencyIds(design) {
  const page = (design?.document?.children ?? []).find((node) => String(node.id) === '0:dependencies');
  return (page?.children ?? []).map((node) => String(node.id));
}

function checkCompiled(built, compiled) {
  const problems = [];
  const expected = built.dependencyNodes.map((node) => String(node.id)).sort();
  const actual = collectDependencyIds(compiled.designDoc).sort();
  if (expected.join(',') !== actual.join(',')) {
    problems.push({ check: 'compile.dependencies', expected, actual });
  }
  const variants = compiled.manifest?.sources?.[0]?.components?.[0]?.variants ?? [];
  if (variants.length !== built.samples.length) {
    problems.push({ check: 'compile.variantCount', expected: built.samples.length, actual: variants.length });
  }
  const faults = compiled.synthesis?.faults ?? [];
  if (faults.length > 0) problems.push({ check: 'compile.faults', faults });
  return problems;
}

export function runGate(input) {
  const built = buildSynthesisInputs({
    doc: input.doc,
    target: input.target,
    manifest: input.manifest ?? null,
    propertyCapture: input.propertyCapture ?? null,
    sampleLimit: input.sampleLimit,
  });
  const problems = [];
  if (built.unresolvedMasters.length > 0) {
    problems.push({ check: 'build.unresolvedMasters', missing: built.unresolvedMasters });
  }
  if (input.capture?.root) problems.push(...checkNameChains(input.capture.root, built.samples));
  problems.push(...checkOverrideAddresses(built.samples, built.dependencyNodes));

  const framework = buildFrameworkFromSamples(built);
  const compiled = compileSynthesizedSamples({
    samples: built.samples,
    framework,
    componentName: built.componentName,
    propDefs: built.propDefs,
    dependencyNodes: built.dependencyNodes,
  });
  problems.push(...checkCompiled(built, compiled));
  return {
    schema: SCHEMA,
    ok: problems.length === 0,
    component: built.componentName,
    variants: built.samples.length,
    dependencies: built.dependencyNodes.map((node) => String(node.id)),
    problems,
  };
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function parseCliArgs(argv) {
  const errors = [];
  try {
    const { values, positionals } = nodeParseArgs({
      args: argv,
      strict: true,
      allowPositionals: true,
      options: {
        design: { type: 'string' },
        target: { type: 'string' },
        capture: { type: 'string' },
        props: { type: 'string' },
        manifest: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
    if (positionals.length > 0) errors.push(`unexpected arguments: ${positionals.join(' ')}`);
    if (!values.help && !values.design) errors.push('--design is required');
    if (!values.help && !values.target) errors.push('--target is required');
    return { ...values, errors };
  } catch (err) {
    return { help: false, errors: [err.message] };
  }
}

export function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  if (args.help) {
    process.stdout.write([
      'Usage: ui-synthesis-gate --design <design.json> --target <id|name>',
      '',
      'Options:',
      '  --capture <capture.json>    structure capture for the same set (name-chain check)',
      '  --props <capture.json>      live property definitions/references',
      '  --manifest <manifest.json>  restore bundle manifest',
    ].join('\n') + '\n');
    return 0;
  }
  if (args.errors.length > 0) {
    process.stderr.write(args.errors.join('\n') + '\n');
    return 2;
  }
  const result = runGate({
    doc: readJson(path.resolve(args.design)),
    target: args.target,
    capture: args.capture ? readJson(path.resolve(args.capture)) : null,
    propertyCapture: args.props ? readJson(path.resolve(args.props)) : null,
    manifest: args.manifest ? readJson(path.resolve(args.manifest)) : null,
  });
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main();
}
