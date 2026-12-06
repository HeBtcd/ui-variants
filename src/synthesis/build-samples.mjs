import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs as nodeParseArgs } from 'node:util';
import { cloneJson, guidKey, isPlainObject, parseGuid } from '../shared.mjs';

const DROPPED_KEYS = new Set(['symbolData', 'componentPropertyDefinitions', '_origin', 'overrideKey']);
const OVERRIDE_META_KEYS = new Set(['guidPath', 'overriddenSymbolID']);

function round(value, digits = 3) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const scale = 10 ** digits;
  return Math.round(n * scale) / scale;
}

function guidPathOfNode(node) {
  if (isPlainObject(node?.overrideKey)) {
    const guid = parseGuid(node.overrideKey);
    if (guid) return [guid];
  }
  const id = String(node?.id ?? '');
  const segments = id.includes(';') ? id.split(';').slice(1) : [id];
  const guids = segments.map(parseGuid);
  return guids.length > 0 && guids.every(Boolean) ? guids : null;
}

function findPage(doc, id) {
  return (doc?.document?.children ?? []).find((page) => String(page?.id) === id) ?? null;
}

function makeNodeIndex(doc) {
  const byId = new Map();
  const walk = (node) => {
    if (!isPlainObject(node)) return;
    const id = String(node.id ?? '');
    if (id && !byId.has(id)) byId.set(id, node);
    for (const child of node.children ?? []) walk(child);
  };
  for (const page of doc?.document?.children ?? []) walk(page);
  return byId;
}

export function selectTargetComponent(doc, selector) {
  const wanted = String(selector ?? '').trim();
  if (!wanted) return { ok: false, errors: ['target: empty selector'] };
  const matches = [];
  const walk = (node) => {
    if (!isPlainObject(node)) return;
    const isComponent = node.type === 'COMPONENT' || node.type === 'COMPONENT_SET' || node.type === 'SYMBOL';
    if (isComponent && (String(node.id) === wanted || String(node.name ?? '') === wanted)) matches.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  for (const page of doc?.document?.children ?? []) walk(page);
  if (matches.length === 0) return { ok: false, errors: ['target: no component matches ' + JSON.stringify(wanted)] };
  if (matches.length > 1) {
    return {
      ok: false,
      errors: ['target: ambiguous selector ' + JSON.stringify(wanted) + ' matches ' + matches.map((node) => String(node.id)).join(', ')],
    };
  }
  return { ok: true, component: matches[0] };
}

function variantNodes(component) {
  const children = Array.isArray(component?.children) ? component.children : [];
  const variants = children.filter((child) => child?.type === 'COMPONENT' || child?.type === 'SYMBOL');
  return variants.length > 0 ? variants : [component];
}

function parseStateName(name) {
  const state = {};
  for (const part of String(name ?? '').split(/,\s*/)) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) state[key] = value;
  }
  return state;
}

function collectOverrides(node, out = new Map()) {
  for (const override of node?.symbolData?.symbolOverrides ?? []) {
    const key = guidKey(override?.guidPath?.guids);
    if (key) out.set(key, override);
  }
  for (const child of node?.children ?? []) collectOverrides(child, out);
  return out;
}

function applyScalarOverrides(target, override) {
  if (!override) return target;
  for (const [key, value] of Object.entries(override)) {
    if (OVERRIDE_META_KEYS.has(key) || value === undefined) continue;
    target[key] = cloneJson(value);
  }
  return target;
}

function wireFontName(value) {
  if (typeof value === 'string') return value;
  if (isPlainObject(value) && typeof value.family === 'string') {
    return value.family + '/' + (typeof value.style === 'string' && value.style ? value.style : 'Regular');
  }
  return undefined;
}

function finalizeNode(out, override, bindings) {
  applyScalarOverrides(out, override);
  if (out.fontName !== undefined) {
    const wire = wireFontName(out.fontName);
    if (wire) out.fontName = wire;
    else delete out.fontName;
  }
  for (const segment of Array.isArray(out.styledTextSegments) ? out.styledTextSegments : []) {
    if (segment.fontName !== undefined) {
      const wire = wireFontName(segment.fontName);
      if (wire) segment.fontName = wire;
      else delete segment.fontName;
    }
  }
  if (isPlainObject(out.textData)) {
    out.textData = { ...out.textData, characters: String(out.textData.characters ?? '') };
  }
  if (Object.keys(bindings).length > 0) out.bindings = bindings;
  else delete out.bindings;
  return out;
}

function finalizeWithRefs(node, override, bindings, captureRefs, definedProps) {
  const out = finalizeNode(node, override, bindings);
  const refs = captureRefs.get(String(out.id)) ?? {};
  const merged = { ...(isPlainObject(out.bindings) ? out.bindings : {}) };
  for (const [field, ref] of Object.entries(refs)) {
    if (typeof ref !== 'string' || !ref) continue;
    const propName = ref.split('#')[0];
    if (!definedProps.has(propName)) continue;
    merged[field] = propName;
  }
  if (Object.keys(merged).length > 0) out.bindings = merged;
  else delete out.bindings;
  return out;
}

export function buildSynthesisInputs(input) {
  const doc = input?.doc;
  if (!isPlainObject(doc)) throw new Error('buildSynthesisInputs: doc is required');
  const manifest = isPlainObject(input?.manifest) ? input.manifest : null;
  const selected = selectTargetComponent(doc, input?.target);
  if (!selected.ok) throw new Error(selected.errors.join('; '));
  const component = selected.component;

  const index = makeNodeIndex(doc);
  const captureRefs = new Map();
  const collectCaptureRefs = (node) => {
    if (!isPlainObject(node)) return;
    if (isPlainObject(node.componentPropertyReferences) && Object.keys(node.componentPropertyReferences).length > 0) {
      captureRefs.set(String(node.id), node.componentPropertyReferences);
    }
    for (const child of node.children ?? []) collectCaptureRefs(child);
  };
  collectCaptureRefs(input?.propertyCapture?.root);
  const dependencyPage = findPage(doc, '0:dependencies');
  const resolvedMasters = new Map();
  const missing = [];

  const resolveMaster = (componentId) => {
    const id = String(componentId ?? '');
    if (!id) return null;
    if (resolvedMasters.has(id)) return resolvedMasters.get(id);
    const found = index.get(id) ?? null;
    resolvedMasters.set(id, found);
    if (!found) missing.push(id);
    return found;
  };

  const definedProps = new Set([
    ...Object.values(component.componentPropertyDefinitions ?? {}).map((def) => String(def?.name ?? '')).filter(Boolean),
    ...Object.entries(input?.propertyCapture?.root?.componentPropertyDefinitions ?? {})
      .filter(([, def]) => isPlainObject(def) && def.type !== 'VARIANT')
      .map(([key, def]) => String(def.name ?? key.split('#')[0])),
  ]);

  const variants = variantNodes(component).map((node, ordinal) => ({
    node,
    ordinal,
    state: parseStateName(node.name),
  }));
  const limitedVariants = Number.isInteger(input?.sampleLimit) && input.sampleLimit > 0
    ? variants.slice(0, input.sampleLimit)
    : variants;

  const dependencyNodes = [];
  const seenDependency = new Set();

  const expandNode = (node, address, overrideMap) => {
    const selfGuids = guidPathOfNode(node) ?? [];
    const guids = [...address, ...selfGuids];
    const override = overrideMap.get(guidKey(guids)) ?? null;
    const out = cloneJson(node);
    for (const key of DROPPED_KEYS) {
      if (key === 'symbolData') continue;
      delete out[key];
    }
    if (out.type === 'SYMBOL') out.type = 'COMPONENT';
    const bindings = { ...(isPlainObject(out.bindings) ? out.bindings : {}) };
    for (const [field, ref] of Object.entries(out.componentPropertyReferences ?? {})) {
      if (typeof ref === 'string' && ref) bindings[field] = ref.split('#')[0];
    }
    delete out.componentPropertyReferences;
    const swapEvidence = override?.overriddenSymbolID;
    if (isPlainObject(swapEvidence) && Number.isFinite(Number(swapEvidence.sessionID))) {
      out.symbolData = { symbolOverrides: [{ guidPath: { guids: [] }, overriddenSymbolID: { ...swapEvidence } }] };
    }
    const ownChildren = Array.isArray(node.children) && node.children.length > 0 ? node.children : null;

    if (node.type === 'INSTANCE') {
      const master = resolveMaster(node.componentId);
      if (master) {
        if (!out.componentKey && master.key) out.componentKey = master.key;
        const id = String(master.id);
        if (!seenDependency.has(id)) {
          seenDependency.add(id);
          dependencyNodes.push(cloneJson(master));
        }
        out.children = (master.children ?? []).map((child) => expandNode(child, guids, overrideMap));
      }
      if (ownChildren) {
        out.children = ownChildren.map((child) => expandNode(child, guids, overrideMap));
      }
      return finalizeWithRefs(out, override, bindings, captureRefs, definedProps);
    }

    out.children = (ownChildren ?? []).map((child) => expandNode(child, guids, overrideMap));
    return finalizeWithRefs(out, override, bindings, captureRefs, definedProps);
  };

  const CONTAINER_STYLE_FIELDS = [
    'type', 'opacity', 'fillPaints', 'fills', 'strokePaints', 'strokes', 'strokeWeight', 'strokeAlign',
    'strokeJoin', 'effects', 'cornerRadius', 'rectangleTopLeftCornerRadius', 'rectangleTopRightCornerRadius',
    'rectangleBottomLeftCornerRadius', 'rectangleBottomRightCornerRadius',
    'horizontalConstraint', 'verticalConstraint', 'frameMaskDisabled', 'mask',
    'stackMode', 'stackSpacing', 'itemSpacing', 'stackPrimaryAlignItems', 'stackCounterAlignItems',
    'stackPrimarySizing', 'stackCounterSizing', 'stackHorizontalPadding', 'stackVerticalPadding',
    'stackPaddingRight', 'stackPaddingBottom', 'layoutSizingHorizontal', 'layoutSizingVertical',
  ];
  const styleOf = (node) => {
    const style = {};
    for (const field of CONTAINER_STYLE_FIELDS) {
      if (node[field] !== undefined) style[field] = cloneJson(node[field]);
    }
    return style;
  };

  const keepOuterInstanceOverrides = (node, insideInstance = false) => {
    if (!isPlainObject(node)) return node;
    if (node.type !== 'INSTANCE' || insideInstance) delete node.symbolData;
    const nested = insideInstance || node.type === 'INSTANCE';
    for (const child of node.children ?? []) keepOuterInstanceOverrides(child, nested);
    return node;
  };

  const samples = limitedVariants.map((variant, ordinal) => {
    const overrideMap = collectOverrides(variant.node, new Map());
    const expanded = (variant.node.children ?? []).map((child) => {
      const out = expandNode(child, [], overrideMap);
      if (child.type === 'INSTANCE' && Array.isArray(child.symbolData?.symbolOverrides)) {
        out.symbolData = { symbolOverrides: cloneJson(child.symbolData.symbolOverrides) };
      }
      return out;
    });
    const tree = expanded.map((child) => keepOuterInstanceOverrides(child));
    return {
      id: 'sample-' + (ordinal + 1),
      state: variant.state,
      layout: { width: round(variant.node.size?.x ?? 0), height: round(variant.node.size?.y ?? 0) },
      style: styleOf(variant.node),
      tree,
    };
  });

  const collectSwapIds = (node, out) => {
    for (const entry of node?.symbolData?.symbolOverrides ?? []) {
      const swap = entry?.overriddenSymbolID;
      if (isPlainObject(swap) && Number.isFinite(Number(swap.sessionID))) {
        out.add(swap.sessionID + ':' + swap.localID);
      }
    }
    for (const child of node?.children ?? []) collectSwapIds(child, out);
    return out;
  };
  const pending = new Set();
  for (const sample of samples) {
    for (const node of sample.tree) collectSwapIds(node, pending);
  }
  for (const node of dependencyNodes) collectSwapIds(node, pending);
  while (pending.size > 0) {
    const next = new Set();
    for (const targetId of pending) {
      const master = resolveMaster(targetId);
      const id = String(master?.id ?? '');
      if (!master || seenDependency.has(id)) continue;
      seenDependency.add(id);
      dependencyNodes.push(cloneJson(master));
      collectSwapIds(master, next);
    }
    pending.clear();
    for (const id of next) pending.add(id);
  }

  const propDefs = {};
  for (const [key, def] of Object.entries(component.componentPropertyDefinitions ?? {})) {
    if (!isPlainObject(def)) continue;
    propDefs[key] = { ...cloneJson(def), name: String(def.name ?? key.split('#')[0]) };
  }
  const captureDefs = input?.propertyCapture?.root?.componentPropertyDefinitions ?? {};
  for (const [key, def] of Object.entries(captureDefs)) {
    if (!isPlainObject(def) || def.type === 'VARIANT') continue;
    const name = String(def.name ?? key.split('#')[0]);
    propDefs[key] = { ...cloneJson(def), name };
  }

  const xs = [...new Set(limitedVariants.map((variant) => round(variant.node.transform?.m02 ?? 0)))].sort((a, b) => a - b);
  const ys = [...new Set(limitedVariants.map((variant) => round(variant.node.transform?.m12 ?? 0)))].sort((a, b) => a - b);
  const widths = limitedVariants.map((variant) => round(variant.node.size?.x ?? 0));
  const heights = limitedVariants.map((variant) => round(variant.node.size?.y ?? 0));
  const maxWidth = widths.length > 0 ? Math.max(...widths) : 0;
  const maxHeight = heights.length > 0 ? Math.max(...heights) : 0;
  const gapX = xs.length > 1 ? Math.max(0, round(Math.min(...xs.slice(1).map((x, i) => x - xs[i] - maxWidth)))) : 0;
  const gapY = ys.length > 1 ? Math.max(0, round(Math.min(...ys.slice(1).map((y, i) => y - ys[i] - maxHeight)))) : 0;

  const axisNames = [];
  for (const variant of limitedVariants) {
    for (const name of Object.keys(variant.state)) if (!axisNames.includes(name)) axisNames.push(name);
  }
  const axisValues = (name) => [...new Set(limitedVariants.map((variant) => variant.state[name]).filter((value) => value !== undefined))];
  const columnAxis = xs.length > 1
    ? [...axisNames].reverse().find((name) => axisValues(name).length === xs.length) ?? axisNames[axisNames.length - 1] ?? null
    : null;
  const axisOrder = columnAxis && axisNames.length > 1
    ? [...axisNames.filter((name) => name !== columnAxis), columnAxis]
    : [...axisNames];

  const setWidth = round(component.size?.x ?? 0);
  const setHeight = round(component.size?.y ?? 0);
  const lastCol = xs.length > 1 ? xs.length - 1 : 0;
  const lastRow = ys.length > 1 ? ys.length - 1 : 0;
  const padRight = setWidth > 0 && xs.length > 0 ? Math.max(0, round(setWidth - xs[lastCol] - maxWidth)) : (xs[0] ?? 0);
  const padBottom = setHeight > 0 && ys.length > 0 ? Math.max(0, round(setHeight - ys[lastRow] - maxHeight)) : (ys[0] ?? 0);

  const sourceGrid = {
    columns: Math.max(1, xs.length),
    rows: Math.max(1, ys.length),
    gapX,
    gapY,
    paddingX: xs.length > 0 ? xs[0] : 0,
    paddingY: ys.length > 0 ? ys[0] : 0,
    paddingRight: padRight,
    paddingBottom: padBottom,
    axisOrder,
    columnAxis,
  };

  const componentName = String(input?.componentName ?? component.name ?? '').trim();
  const sourceFileKey = String(
    manifest?.sources?.[0]?.fileKey
    ?? manifest?.targetFileKey
    ?? doc?.fileKey
    ?? doc?._origin?.fileKey
    ?? 'unknown',
  );

  return {
    componentName,
    sourceFileKey,
    componentNodeId: String(component.id),
    propDefs,
    dependencyNodes,
    samples,
    sourceGrid,
    unresolvedMasters: [...new Set(missing)],
    observations: {
      schema: 'synthesis-samples/1',
      component: componentName,
      componentNodeId: String(component.id),
      componentType: String(component.type),
      variantCount: limitedVariants.length,
      totalVariantCount: variants.length,
      dependencyCount: dependencyNodes.length,
      dependencyPage: dependencyPage ? String(dependencyPage.name ?? '') : null,
      unresolvedMasters: [...new Set(missing)],
      states: limitedVariants.map((variant) => variant.state),
    },
  };
}

export function buildFrameworkFromSamples(built) {
  const axes = built.sourceGrid.axisOrder
    .filter(Boolean)
    .map((name) => ({
      name,
      values: [...new Set(built.samples.map((sample) => sample.state?.[name]).filter((value) => value !== undefined))],
    }))
    .filter((axis) => axis.values.length > 0);
  return {
    schema: 'design-framework/1',
    tokens: {},
    componentGrammar: {
      components: [{
        component: built.componentName,
        stateAxes: axes,
        legalStates: built.samples.map((sample) => ({ values: { ...sample.state } })),
        forbiddenStates: [],
        behaviorAssertions: [],
        transforms: [],
        layout: {
          columns: built.sourceGrid.columns,
          gapX: built.sourceGrid.gapX,
          gapY: built.sourceGrid.gapY,
          paddingX: built.sourceGrid.paddingX,
          paddingY: built.sourceGrid.paddingY,
          paddingRight: built.sourceGrid.paddingRight,
          paddingBottom: built.sourceGrid.paddingBottom,
        },
      }],
    },
    layoutPatterns: [],
  };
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
        manifest: { type: 'string' },
        props: { type: 'string' },
        target: { type: 'string' },
        out: { type: 'string' },
        'framework-out': { type: 'string' },
        name: { type: 'string' },
        'sample-limit': { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
    if (positionals.length > 0) errors.push(`unexpected arguments: ${positionals.join(' ')}`);
    let sampleLimit;
    if (values['sample-limit'] !== undefined) {
      const n = Number(values['sample-limit']);
      if (!Number.isInteger(n) || n < 1) errors.push('--sample-limit: expected positive integer');
      else sampleLimit = n;
    }
    if (!values.help && !values.design) errors.push('--design is required');
    if (!values.help && !values.target) errors.push('--target is required');
    if (!values.help && !values.out) errors.push('--out is required');
    return {
      help: values.help,
      design: values.design,
      manifest: values.manifest,
      props: values.props,
      target: values.target,
      out: values.out,
      frameworkOut: values['framework-out'],
      name: values.name,
      sampleLimit,
      errors,
    };
  } catch (err) {
    return { help: false, errors: [err.message] };
  }
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

export function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  if (args.help) {
    process.stdout.write([
      'Usage: ui-build-samples --design <design.json> --target <nodeId|exact name> --out <samples.json>',
      '',
      'Options:',
      '  --manifest <manifest.json>   restore bundle manifest (source fileKey metadata)',
      '  --props <capture.json>       read-only structure capture supplying live component property definitions/references',
      '  --framework-out <path>       write the derived design-framework/1 here',
      '  --name <component name>      override the emitted component name',
      '  --sample-limit <n>           keep only the first n variants in grid order',
    ].join('\n') + '\n');
    return 0;
  }
  if (args.errors.length > 0) {
    process.stderr.write(args.errors.join('\n') + '\n');
    return 2;
  }
  const doc = readJson(path.resolve(args.design));
  const manifest = args.manifest ? readJson(path.resolve(args.manifest)) : null;
  const propertyCapture = args.props ? readJson(path.resolve(args.props)) : null;
  const built = buildSynthesisInputs({
    doc,
    manifest,
    propertyCapture,
    target: args.target,
    sampleLimit: args.sampleLimit,
    componentName: args.name,
  });
  const outPath = path.resolve(args.out);
  writeJson(outPath, {
    componentName: built.componentName,
    sourceFileKey: built.sourceFileKey,
    propDefs: built.propDefs,
    dependencyNodes: built.dependencyNodes,
    samples: built.samples,
    observations: built.observations,
  });
  let frameworkPath = null;
  if (args.frameworkOut) {
    frameworkPath = path.resolve(args.frameworkOut);
    writeJson(frameworkPath, buildFrameworkFromSamples(built));
  }
  process.stdout.write(JSON.stringify({
    ok: true,
    componentName: built.componentName,
    observations: built.observations,
    sourceGrid: built.sourceGrid,
    outPath,
    frameworkPath,
  }, null, 2) + '\n');
  return built.unresolvedMasters.length > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const code = main();
    process.exitCode = typeof code === 'number' ? code : 0;
  } catch (error) {
    process.stderr.write(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }, null, 2) + '\n');
    process.exitCode = 1;
  }
}
