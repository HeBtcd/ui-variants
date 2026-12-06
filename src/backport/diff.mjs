import { flattenVariantNodes, propsOfVariantNode } from '../shared.mjs';

export const BACKPORT_SCHEMA = 'backport-candidates/1';

function variantRoots(designDoc) {
  const roots = [];
  const visit = (n) => {
    if (n.type === 'COMPONENT_SET') {
      for (const c of n.children ?? []) roots.push(c);
    } else if (n.type === 'COMPONENT' && (n.variantProps || String(n.name ?? '').includes('='))) {
      roots.push(n);
    } else {
      for (const c of n.children ?? []) visit(c);
    }
  };
  for (const canvas of designDoc.document?.children ?? []) {
    if (canvas.id === '0:dependencies' || canvas.role === 'dependencies') continue;
    for (const child of canvas.children ?? []) visit(child);
  }
  return roots;
}

function stateKey(variant) {
  const vp = propsOfVariantNode(variant);
  return JSON.stringify(Object.keys(vp).sort().map((k) => [k, vp[k]]));
}

const FIELDS = [
  ['visible', (n) => n.visible !== false, 'setVisible'],
  ['opacity', (n) => n.opacity ?? 1, 'setOpacity'],
  ['characters', (n) => (n.type === 'TEXT' ? n.textData?.characters ?? n.characters ?? null : undefined), 'setCharacters'],
  ['fills', (n) => JSON.stringify(n.fillPaints ?? n.fills ?? []), 'setFills'],
  ['strokes', (n) => JSON.stringify(n.strokePaints ?? n.strokes ?? []), 'setStrokes'],
];

function ruleValue(setter, node) {
  if (setter === 'setVisible') return node.visible !== false;
  if (setter === 'setOpacity') return node.opacity ?? 1;
  if (setter === 'setCharacters') return node.textData?.characters ?? node.characters;
  if (setter === 'setFills') return node.fillPaints ?? node.fills ?? [];
  return node.strokePaints ?? node.strokes ?? [];
}

export function diffForBackport(beforeRaw, afterRaw, options = {}) {
  const beforeVariants = new Map(variantRoots(beforeRaw).map((v) => [stateKey(v), v]));
  const afterVariants = new Map(variantRoots(afterRaw).map((v) => [stateKey(v), v]));

  const deltas = [];
  const variantRules = [];
  const forbidden = [];
  const addedVariants = [];

  for (const [k, bv] of beforeVariants.entries()) {
    const state = { ...propsOfVariantNode(bv) };
    const av = afterVariants.get(k);
    if (!av) {
      forbidden.push(state);
      deltas.push({ kind: 'variant-removed', state });
      continue;
    }
    const bNodes = flattenVariantNodes(bv);
    const aNodes = flattenVariantNodes(av);
    for (const [nodePath, bn] of bNodes.entries()) {
      const an = aNodes.get(nodePath);
      if (!an) {
        deltas.push({ kind: 'node-removed', state, path: nodePath });
        continue;
      }
      for (const [field, read, setter] of FIELDS) {
        const bVal = read(bn);
        const aVal = read(an);
        if (JSON.stringify(bVal) !== JSON.stringify(aVal)) {
          deltas.push({ kind: `field-${field}`, state, path: nodePath, before: bVal, after: aVal });
          variantRules.push({
            when: state,
            target: { name: an.name, nodePath },
            [setter]: ruleValue(setter, an),
          });
        }
      }
    }
    for (const [nodePath, an] of aNodes.entries()) {
      if (!bNodes.has(nodePath)) {
        deltas.push({ kind: 'node-added', state, path: nodePath, type: an.type, name: an.name });
      }
    }
  }

  for (const [k, av] of afterVariants.entries()) {
    if (!beforeVariants.has(k)) {
      const state = { ...propsOfVariantNode(av) };
      addedVariants.push(state);
      deltas.push({ kind: 'variant-added', state, name: av.name });
    }
  }

  let waivedFindings = [];
  if (typeof options.lint === 'function') {
    const lint = options.lint(afterRaw, {
      rulesDoc: options.rulesDoc,
      waiversDoc: options.waiversDoc,
      replaceDefaults: options.replaceDefaults,
    });
    waivedFindings = (lint?.findings ?? [])
      .filter((f) => f.waived)
      .map((f) => ({ ruleId: f.ruleId, nodeId: f.nodeId, nodeName: f.nodeName, reason: f.waiverReason }));
  } else if (options.rulesDoc || options.waiversDoc) {
    throw new Error('diffForBackport: options.lint callback is required when rulesDoc or waiversDoc is provided');
  }

  return {
    schema: BACKPORT_SCHEMA,
    deltaCount: deltas.length,
    deltas,
    candidates: {
      stateSpacePatch: {
        forbidden,
        addedVariants,
        variantRules,
      },
      waivedFindings,
    },
  };
}
