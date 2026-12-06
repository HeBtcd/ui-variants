#!/usr/bin/env node
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs as nodeParseArgs } from 'node:util';
import {
  cloneJson,
  flattenVariantNodes,
  isPlainObject,
  propsOfVariantNode,
  validateCompDoc,
} from '../shared.mjs';
import { triggerMatchesState } from './operators.mjs';
import { synthesizeComponentSet } from './synthesize.mjs';

export const STATE_SPACE_SCHEMA = 'state-space/1';
export const RESTORE_BUNDLE_SCHEMA = 'component-restore-bundle/1';

export const DEFAULT_PLACEMENT = Object.freeze({
  pageName: 'Generated States',
  startX: 48,
  startY: 48,
  gapX: 32,
  gapY: 32,
  columns: 4,
});

function sha1Hex(input) {
  return createHash('sha1').update(String(input)).digest('hex');
}

function finiteNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function normalizeSynthesizedDesignNode(node) {
  const out = cloneJson(isPlainObject(node) ? node : {});
  if (typeof out.type !== 'string' || !out.type) {
    out.type = Array.isArray(out.children) && out.children.length > 0 ? 'FRAME' : 'RECTANGLE';
  }
  out.children = Array.isArray(out.children) ? out.children.map(normalizeSynthesizedDesignNode) : [];
  if (!isPlainObject(out.transform)) {
    out.transform = {
      m00: 1,
      m01: 0,
      m02: finiteNumber(out.x) ?? 0,
      m10: 0,
      m11: 1,
      m12: finiteNumber(out.y) ?? 0,
    };
  }
  if (!isPlainObject(out.size)) {
    const width = finiteNumber(out.width) ?? finiteNumber(out.layout?.width) ?? finiteNumber(out.absoluteBoundingBox?.width);
    const height = finiteNumber(out.height) ?? finiteNumber(out.layout?.height) ?? finiteNumber(out.absoluteBoundingBox?.height);
    if (width !== null && height !== null) out.size = { x: width, y: height };
  }
  if (!Array.isArray(out.fillPaints)) out.fillPaints = out.fills ?? out.paints?.fills ?? out.style?.fills ?? [];
  if (!Array.isArray(out.strokePaints)) out.strokePaints = out.strokes ?? out.paints?.strokes ?? out.style?.strokes ?? [];
  if (out.stackMode === undefined && typeof (out.layoutMode ?? out.layout?.mode) === 'string') out.stackMode = out.layoutMode ?? out.layout?.mode;
  if (out.stackSpacing === undefined && typeof (out.itemSpacing ?? out.layout?.spacing) === 'number') out.stackSpacing = out.itemSpacing ?? out.layout?.spacing;
  if (out.stackPrimarySizing === undefined && typeof (out.primaryAxisSizingMode ?? out.layout?.primarySizing) === 'string') out.stackPrimarySizing = out.primaryAxisSizingMode ?? out.layout?.primarySizing;
  if (out.stackCounterSizing === undefined && typeof (out.counterAxisSizingMode ?? out.layout?.counterSizing) === 'string') out.stackCounterSizing = out.counterAxisSizingMode ?? out.layout?.counterSizing;
  if (out.stackPrimaryAlignItems === undefined && typeof (out.primaryAxisAlignItems ?? out.layout?.primaryAlign) === 'string') out.stackPrimaryAlignItems = out.primaryAxisAlignItems ?? out.layout?.primaryAlign;
  if (out.stackCounterAlignItems === undefined && typeof (out.counterAxisAlignItems ?? out.layout?.counterAlign) === 'string') out.stackCounterAlignItems = out.counterAxisAlignItems ?? out.layout?.counterAlign;
  const pad = isPlainObject(out.layout?.padding) ? out.layout.padding : null;
  if (out.stackHorizontalPadding === undefined && typeof (out.paddingLeft ?? pad?.left) === 'number') out.stackHorizontalPadding = out.paddingLeft ?? pad?.left;
  if (out.stackPaddingRight === undefined && typeof (out.paddingRight ?? pad?.right) === 'number') out.stackPaddingRight = out.paddingRight ?? pad?.right;
  if (out.stackVerticalPadding === undefined && typeof (out.paddingTop ?? pad?.top) === 'number') out.stackVerticalPadding = out.paddingTop ?? pad?.top;
  if (out.stackPaddingBottom === undefined && typeof (out.paddingBottom ?? pad?.bottom) === 'number') out.stackPaddingBottom = out.paddingBottom ?? pad?.bottom;
  const clips = out.clipsContent ?? out.layout?.clipsContent ?? out.style?.clipsContent;
  if (out.frameMaskDisabled === undefined && typeof clips === 'boolean') out.frameMaskDisabled = !clips;
  const c = isPlainObject(out.constraints) ? out.constraints : out.layout?.constraints;
  if (isPlainObject(c)) {
    if (out.horizontalConstraint === undefined && c.horizontal !== undefined) out.horizontalConstraint = c.horizontal;
    if (out.verticalConstraint === undefined && c.vertical !== undefined) out.verticalConstraint = c.vertical;
  }
  if (out.type === 'TEXT') {
    if (!isPlainObject(out.textData)) out.textData = { characters: String(out.characters ?? out.richText?.characters ?? '') };
    if (typeof out.fontName === 'string') {
      const [family, style] = out.fontName.split('/');
      out.fontName = { family, style: style || 'Regular' };
    }
  }
  if (out.type === 'INSTANCE' && out.componentId === undefined && typeof out.componentKey === 'string' && out.componentKey) {
    out.componentId = `key:${out.componentKey}`;
  }
  return out;
}

function measureDesignNodes(nodes) {
  let maxX = 0;
  let maxY = 0;
  const visit = (node, baseX, baseY) => {
    const x = baseX + (finiteNumber(node.transform?.m02) ?? finiteNumber(node.x) ?? 0);
    const y = baseY + (finiteNumber(node.transform?.m12) ?? finiteNumber(node.y) ?? 0);
    const w = finiteNumber(node.size?.x) ?? finiteNumber(node.width) ?? 0;
    const h = finiteNumber(node.size?.y) ?? finiteNumber(node.height) ?? 0;
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
    for (const child of node.children ?? []) visit(child, x, y);
  };
  for (const node of nodes) visit(node, 0, 0);
  return { width: maxX, height: maxY };
}

function extractSynthesizedAxes(component) {
  const axes = [];
  const usedNames = new Set();
  for (const [key, prop] of Object.entries(component.propDefs ?? {})) {
    if (prop?.type !== 'VARIANT') continue;
    const values = Array.isArray(prop.options) && prop.options.length > 0
      ? prop.options.map(String)
      : [...new Set((component.variants ?? []).map((v) => String(v.vp?.[prop.name] ?? '')).filter(Boolean))];
    if (!prop.name || values.length === 0) continue;
    axes.push({ key, name: String(prop.name), values });
    usedNames.add(String(prop.name));
  }
  if (axes.length > 0) return axes;

  const names = [];
  for (const variant of component.variants ?? []) {
    for (const name of Object.keys(variant.vp ?? {})) {
      if (!usedNames.has(name) && !names.includes(name)) names.push(name);
    }
  }
  return names.map((name, index) => ({
    key: `${name}#observed:${index}`,
    name,
    values: [...new Set((component.variants ?? []).map((v) => String(v.vp?.[name] ?? '')).filter(Boolean))],
  })).filter((axis) => axis.values.length > 0);
}

function buildSynthesizedPseudoDesign(component, options = {}) {
  const variants = (component.variants ?? []).map((variant, index) => {
    const children = (variant.tree ?? []).map(normalizeSynthesizedDesignNode);
    const measured = measureDesignNodes(children);
    const observed = isPlainObject(variant.layout)
      && Number.isFinite(Number(variant.layout.width))
      && Number.isFinite(Number(variant.layout.height))
      ? { x: Number(variant.layout.width), y: Number(variant.layout.height) }
      : null;
    const hasExplicitStyleSize = isPlainObject(variant.style) && (
      isPlainObject(variant.style.size)
      || (finiteNumber(variant.style.width) !== null && finiteNumber(variant.style.height) !== null)
      || (finiteNumber(variant.style.layout?.width) !== null && finiteNumber(variant.style.layout?.height) !== null)
      || (finiteNumber(variant.style.absoluteBoundingBox?.width) !== null && finiteNumber(variant.style.absoluteBoundingBox?.height) !== null)
    );
    const normalizedStyle = isPlainObject(variant.style)
      ? normalizeSynthesizedDesignNode(variant.style)
      : {};
    return {
      ...normalizedStyle,
      id: variant.nodeId || `synth:variant:${index}`,
      type: 'COMPONENT',
      name: variant.name,
      componentKey: variant.key,
      ...(isPlainObject(variant.vp) ? { variantProps: { ...variant.vp } } : {}),
      visible: normalizedStyle.visible ?? true,
      transform: isPlainObject(variant.style?.transform)
        ? normalizedStyle.transform
        : { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
      size: observed ?? (hasExplicitStyleSize && isPlainObject(normalizedStyle.size)
        ? normalizedStyle.size
        : {
            x: Math.max(1, measured.width || 120),
            y: Math.max(1, measured.height || 44),
          }),
      children,
    };
  });
  return {
    name: component.name,
    document: {
      id: '0:0',
      type: 'DOCUMENT',
      name: component.name,
      children: [
        ...(Array.isArray(options.dependencyNodes) && options.dependencyNodes.length > 0 ? [{
          id: '0:dependencies',
          type: 'CANVAS',
          name: '_Dependencies',
          role: 'dependencies',
          children: cloneJson(options.dependencyNodes),
        }] : []),
        {
          id: '0:1',
          type: 'CANVAS',
          name: 'Components',
          children: [{
            id: component.nodeId || 'synth:component-set',
            type: 'COMPONENT_SET',
            name: component.name,
            visible: true,
            transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
            size: { x: 1, y: 1 },
            children: variants,
          }],
        },
      ],
    },
  };
}

function sizeOfNode(node, fallbackW = 120, fallbackH = 44) {
  return {
    width: finiteNumber(node.size?.x) ?? finiteNumber(node.width) ?? fallbackW,
    height: finiteNumber(node.size?.y) ?? finiteNumber(node.height) ?? fallbackH,
  };
}

function tileVariantsInPlace(variants, axes, layout = {}) {
  const defaultCols = axes.length >= 2
    ? axes[axes.length - 1].values.length
    : Math.min(4, Math.max(1, variants.length));
  const columns = Math.max(1, Number(layout.columns ?? defaultCols));
  const gapX = Number(layout.gapX ?? 24);
  const gapY = Number(layout.gapY ?? 24);
  const startX = Number(layout.startX ?? layout.paddingX ?? layout.padding ?? 24);
  const startY = Number(layout.startY ?? layout.paddingY ?? layout.padding ?? 24);
  const padRight = Number(layout.paddingRight ?? startX);
  const padBottom = Number(layout.paddingBottom ?? startY);
  const rows = Math.ceil(variants.length / columns);

  const colWidths = new Array(columns).fill(0);
  const rowHeights = new Array(rows).fill(0);
  for (let i = 0; i < variants.length; i += 1) {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const { width, height } = sizeOfNode(variants[i]);
    if (width > colWidths[col]) colWidths[col] = width;
    if (height > rowHeights[row]) rowHeights[row] = height;
  }

  const colX = [];
  let cursorX = startX;
  for (let c = 0; c < columns; c += 1) {
    colX.push(cursorX);
    cursorX += colWidths[c] + gapX;
  }
  const rowY = [];
  let cursorY = startY;
  for (let r = 0; r < rows; r += 1) {
    rowY.push(cursorY);
    cursorY += rowHeights[r] + gapY;
  }

  for (let i = 0; i < variants.length; i += 1) {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const { width, height } = sizeOfNode(variants[i]);
    variants[i].transform = {
      m00: 1,
      m01: 0,
      ...(variants[i].transform ?? {}),
      m02: colX[col],
      m10: 0,
      m11: 1,
      m12: rowY[row],
    };
    if (!isPlainObject(variants[i].size)) variants[i].size = { x: width, y: height };
  }

  return {
    width: Math.max(startX + padRight, cursorX - gapX + padRight),
    height: Math.max(startY + padBottom, cursorY - gapY + padBottom),
    columns,
    rows,
  };
}

function normalizeAxes(grammar) {
  const raw = grammar?.axes ?? grammar?.stateAxes ?? [];
  return raw
    .filter((a) => isPlainObject(a) && typeof a.name === 'string' && a.name.trim() && Array.isArray(a.values))
    .map((a) => ({
      name: a.name.trim(),
      values: a.values.map((v) => String(v)),
    }))
    .filter((a) => a.values.length > 0);
}

function normalizeForbidden(grammar) {
  const raw = grammar?.forbidden ?? grammar?.forbiddenStates ?? [];
  return raw
    .filter((item) => isPlainObject(item))
    .map((item) => (isPlainObject(item.values) ? item.values : item));
}

function matchesCondition(condition, state) {
  if (!isPlainObject(condition)) return false;
  const entries = Object.entries(condition);
  if (entries.length === 0) return false;
  for (const [axis, expected] of entries) {
    const actual = state[axis];
    if (Array.isArray(expected)) {
      if (!expected.map(String).includes(String(actual))) return false;
    } else if (String(actual) !== String(expected)) {
      return false;
    }
  }
  return true;
}

export function enumerateLegalStates(grammarOrAxes, forbiddenInput = []) {
  const isArray = Array.isArray(grammarOrAxes);
  const axes = isArray
    ? normalizeAxes({ axes: grammarOrAxes })
    : normalizeAxes(grammarOrAxes);
  const forbidden = isArray
    ? normalizeForbidden({ forbidden: forbiddenInput })
    : normalizeForbidden(grammarOrAxes);
  const explicitLegal = isArray ? [] : (grammarOrAxes?.legal ?? grammarOrAxes?.legalStates ?? []);

  let candidates;
  if (Array.isArray(explicitLegal) && explicitLegal.length > 0) {
    candidates = explicitLegal.map((entry) => {
      const vals = isPlainObject(entry.values) ? { ...entry.values } : { ...entry };
      for (const axis of axes) {
        if (vals[axis.name] === undefined) vals[axis.name] = axis.values[0];
      }
      return vals;
    });
  } else if (axes.length === 0) {
    candidates = [{}];
  } else {
    candidates = [{}];
    for (const axis of axes) {
      const next = [];
      for (const combo of candidates) {
        for (const val of axis.values) {
          next.push({ ...combo, [axis.name]: val });
        }
      }
      candidates = next;
    }
  }

  const legalStates = [];
  const forbiddenExcluded = [];
  for (const state of candidates) {
    if (forbidden.some((rule) => matchesCondition(rule, state))) {
      forbiddenExcluded.push(state);
    } else {
      legalStates.push(state);
    }
  }
  return { axes, legalStates, forbiddenExcludedCount: forbiddenExcluded.length };
}

function getCanvases(designDoc) {
  return Array.isArray(designDoc?.document?.children) ? designDoc.document.children : [];
}

function isDependencyCanvas(canvas) {
  return canvas?.id === '0:dependencies' || canvas?.role === 'dependencies';
}

function findTemplateNode(designDoc, options = {}) {
  const canvases = getCanvases(designDoc);
  const mainPages = canvases.filter((c) => !isDependencyCanvas(c));
  const searchCanvases = mainPages.length > 0 ? mainPages : canvases;
  const allRoots = searchCanvases.flatMap((c) => c.children ?? []);
  if (allRoots.length === 0) {
    throw new Error('compileComponent: base design.json contains no main-page nodes');
  }

  let picked = null;
  const targetKey = options.componentKey;
  const targetId = options.templateNodeId;
  const targetName = options.templateName ?? options.componentName;

  if (targetId || targetKey || targetName) {
    const walk = (n) => {
      if (picked) return;
      if ((targetId && n.id === targetId) || (targetKey && n.componentKey === targetKey) || (targetName && n.name === targetName)) {
        picked = n;
        return;
      }
      for (const child of n.children ?? []) walk(child);
    };
    for (const root of allRoots) walk(root);
  } else {
    picked = allRoots.find((n) => n.type === 'COMPONENT_SET' || n.type === 'COMPONENT' || n.type === 'SYMBOL') ?? allRoots[0];
  }
  if (!picked) {
    throw new Error('compileComponent: specified template node not found in base design.json');
  }
  return picked;
}

function reidSubtree(node, idGen) {
  const cloned = cloneJson(node);
  const assignIds = (n) => {
    n.id = idGen();
    if (Array.isArray(n.children)) {
      for (const child of n.children) assignIds(child);
    }
  };
  assignIds(cloned);
  return cloned;
}

function makeSolidPaint(colorSpec) {
  if (!isPlainObject(colorSpec)) return null;
  return {
    type: 'SOLID',
    visible: true,
    opacity: colorSpec.a === undefined ? 1 : Number(colorSpec.a),
    blendMode: 'NORMAL',
    color: {
      r: Number(colorSpec.r ?? 0),
      g: Number(colorSpec.g ?? 0),
      b: Number(colorSpec.b ?? 0),
    },
  };
}

function applyPatchToNode(node, patch) {
  if (!node || !isPlainObject(patch)) return;
  if (patch.visible !== undefined || patch.setVisible !== undefined) {
    node.visible = Boolean(patch.visible ?? patch.setVisible);
  }
  if (patch.opacity !== undefined || patch.setOpacity !== undefined) {
    node.opacity = Number(patch.opacity ?? patch.setOpacity);
  }
  if (patch.cornerRadius !== undefined) {
    node.cornerRadius = patch.cornerRadius;
  }
  if (Array.isArray(patch.setFills)) {
    node.fillPaints = cloneJson(patch.setFills);
  } else if (patch.fill !== undefined || patch.fillColor !== undefined) {
    const paint = makeSolidPaint(patch.fill ?? patch.fillColor);
    if (paint) node.fillPaints = [paint];
  }
  if (Array.isArray(patch.setStrokes)) {
    node.strokePaints = cloneJson(patch.setStrokes);
  } else if (patch.stroke !== undefined || patch.strokeColor !== undefined) {
    const paint = makeSolidPaint(patch.stroke ?? patch.strokeColor);
    if (paint) node.strokePaints = [paint];
  }
  if (patch.strokeWeight !== undefined) {
    node.strokeWeight = Number(patch.strokeWeight);
  }
  if (isPlainObject(patch.size)) {
    const prev = sizeOfNode(node);
    node.size = {
      x: patch.size.width !== undefined ? Number(patch.size.width) : prev.width,
      y: patch.size.height !== undefined ? Number(patch.size.height) : prev.height,
    };
  }
  if (patch.primarySizing !== undefined) node.stackPrimarySizing = String(patch.primarySizing);
  if (patch.counterSizing !== undefined) node.stackCounterSizing = String(patch.counterSizing);
  if (patch.spacing !== undefined) node.stackSpacing = Number(patch.spacing);
  if (isPlainObject(patch.padding)) {
    if (patch.padding.left !== undefined) node.stackHorizontalPadding = Number(patch.padding.left);
    if (patch.padding.right !== undefined) node.stackPaddingRight = Number(patch.padding.right);
    if (patch.padding.top !== undefined) node.stackVerticalPadding = Number(patch.padding.top);
    if (patch.padding.bottom !== undefined) node.stackPaddingBottom = Number(patch.padding.bottom);
  }
  if (patch.text !== undefined || patch.characters !== undefined || patch.setCharacters !== undefined) {
    const chars = String(patch.text ?? patch.characters ?? patch.setCharacters);
    node.textData = {
      ...(node.textData ?? {}),
      characters: chars,
    };
    node.textAutoResize = String(patch.textAutoResize ?? node.textAutoResize ?? 'WIDTH_AND_HEIGHT');
  }
  if (patch.fontSize !== undefined) node.fontSize = Number(patch.fontSize);
  if (patch.textColor !== undefined) {
    const paint = makeSolidPaint(patch.textColor);
    if (paint) node.fillPaints = [paint];
  }
  if (patch.setComponentId !== undefined && node.type === 'INSTANCE') {
    node.componentId = String(patch.setComponentId);
  }
  if (isPlainObject(patch.instanceSwap) && node.type === 'INSTANCE') {
    if (patch.instanceSwap.componentId !== undefined) node.componentId = String(patch.instanceSwap.componentId);
    if (patch.instanceSwap.componentKey !== undefined) node.componentKey = String(patch.instanceSwap.componentKey);
  }
}

function collectNodesByName(node, map = new Map()) {
  if (!map.has(node.name)) map.set(node.name, []);
  map.get(node.name).push(node);
  for (const child of node.children ?? []) collectNodesByName(child, map);
  return map;
}

function applyGrammarRules(variantRoot, state, grammar) {
  const rules = [
    ...(Array.isArray(grammar?.rules) ? grammar.rules : []),
    ...(Array.isArray(grammar?.transforms) ? grammar.transforms : []),
  ];
  const byName = collectNodesByName(variantRoot);

  for (const rule of rules) {
    const condition = rule?.when ?? rule?.trigger;
    if (condition && !matchesCondition(condition, state)) continue;

    if (isPlainObject(rule.set)) {
      if (isPlainObject(rule.set.targets)) {
        for (const [targetName, patch] of Object.entries(rule.set.targets)) {
          for (const target of byName.get(targetName) ?? []) applyPatchToNode(target, patch);
        }
      }
      const rootPatch = { ...rule.set };
      delete rootPatch.targets;
      applyPatchToNode(variantRoot, rootPatch);
    }

    if (isPlainObject(rule.targets)) {
      for (const [targetName, patch] of Object.entries(rule.targets)) {
        for (const target of byName.get(targetName) ?? []) applyPatchToNode(target, patch);
      }
    }

    if (typeof rule.target === 'string' && rule.operation) {
      const patch = rule.operation === 'show'
        ? { visible: true }
        : rule.operation === 'hide'
          ? { visible: false }
          : null;
      if (patch) {
        for (const target of byName.get(rule.target) ?? []) applyPatchToNode(target, patch);
      }
    }
  }
}

function collectDesignStats(root) {
  const nodes = [];
  const walk = (n) => {
    nodes.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  walk(root);
  const hasImagePaint = (n) => [...(n.fillPaints ?? []), ...(n.fills ?? [])].some((p) => p?.type === 'IMAGE' || Boolean(p?.image?.hash));
  return {
    total: nodes.length,
    texts: nodes.filter((n) => n.type === 'TEXT').length,
    images: nodes.filter((n) => hasImagePaint(n)).length,
    instances: nodes.filter((n) => n.type === 'INSTANCE').length,
    stacks: nodes.filter((n) => ['HORIZONTAL', 'VERTICAL', 'GRID'].includes(n.stackMode ?? n.layoutMode)).length,
    masks: nodes.filter((n) => n.isMask === true || n.mask === true || n.clipsContent === true || n.frameMaskDisabled === false).length,
    scrolls: nodes.filter((n) => Boolean(n.scrollDirection && n.scrollDirection !== 'NONE')).length,
  };
}

function checkConstraintEntry(stats, entry) {
  const requiredSlots = entry.requiredSlots ?? entry.slots ?? [];
  const missingSlots = [];
  const matchedSlots = [];

  for (const slot of requiredSlots) {
    let satisfied = false;
    if (slot.role === 'text') satisfied = stats.texts > 0;
    else if (slot.role === 'image') satisfied = stats.images > 0;
    else if (slot.role === 'layout') satisfied = stats.stacks > 0;
    else if (slot.role === 'mask') satisfied = stats.masks > 0;
    else if (slot.role === 'scroll') satisfied = stats.scrolls > 0;
    else if (slot.role === 'instance') satisfied = stats.instances > 0;
    if (satisfied) matchedSlots.push(slot.nodePath);
    else missingSlots.push({ nodePath: slot.nodePath, role: slot.role, component: slot.component });
  }

  const nestedBoundaries = entry.nestedBoundaries ?? [];
  const missingBoundaries = nestedBoundaries.length > 0 && stats.instances === 0
    ? nestedBoundaries.map((b) => b.sourcePath ?? b.sourceGuid ?? b.instanceId)
    : [];

  return {
    prefabPath: entry.prefabPath ?? '',
    matchedSlotCount: matchedSlots.length,
    missingSlots,
    nestedBoundaryCount: nestedBoundaries.length,
    missingBoundaries,
  };
}

export function checkTemplateAgainstConstraints(templateNode, prefabConstraints) {
  if (!prefabConstraints) return null;
  let entries;
  if (prefabConstraints.schema === 'prefab-structure-constraints/1') {
    entries = Array.isArray(prefabConstraints.constraints)
      ? prefabConstraints.constraints.filter(isPlainObject)
      : [];
  } else if (isPlainObject(prefabConstraints)) {
    entries = [prefabConstraints];
  } else {
    entries = [];
  }
  if (entries.length === 0) {
    return { checked: false, ok: true, reason: 'no constraint entry provided' };
  }

  const stats = collectDesignStats(templateNode);
  const entryResults = entries.map((entry) => checkConstraintEntry(stats, entry));
  const missingSlots = entryResults.flatMap((r) => r.missingSlots);
  const missingBoundaries = entryResults.flatMap((r) => r.missingBoundaries);
  const matchedSlotCount = entryResults.reduce((acc, r) => acc + r.matchedSlotCount, 0);
  const nestedBoundaryCount = entryResults.reduce((acc, r) => acc + r.nestedBoundaryCount, 0);

  return {
    checked: true,
    ok: missingSlots.length === 0 && missingBoundaries.length === 0,
    prefabPath: entryResults[0].prefabPath,
    entryCount: entryResults.length,
    templateSummary: stats,
    matchedSlotCount,
    missingSlots,
    nestedBoundaryCount,
    missingBoundaries,
  };
}

function validateCompiledRestoreBundle(manifest, designDoc, variantCount) {
  const errors = [];
  if (!isPlainObject(manifest) || manifest.schema !== RESTORE_BUNDLE_SCHEMA) {
    errors.push(`manifest.schema must equal "${RESTORE_BUNDLE_SCHEMA}"`);
  }
  const src = manifest?.sources?.[0];
  if (!isPlainObject(src) || typeof src.designPath !== 'string' || !src.designPath) {
    errors.push('manifest.sources[0].designPath is required');
  }
  const canvases = getCanvases(designDoc);
  const mainCanvases = canvases.filter((c) => !isDependencyCanvas(c));
  if (mainCanvases.length === 0) {
    errors.push('designDoc must contain at least one main canvas');
  }
  const depNodes = canvases.filter(isDependencyCanvas).flatMap((c) => c.children ?? []);
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    plan: {
      summary: {
        schema: 'component-restore-plan/1',
        roots: mainCanvases.reduce((acc, c) => acc + (c.children?.length ?? 0), 0),
        variants: variantCount,
        dependencies: depNodes.length,
      },
    },
  };
}

function finalizeCompiledComponent({
  componentName,
  componentKey,
  nodeId,
  axes,
  propDefs,
  variantMeta,
  variantCount,
  designDoc,
  options = {},
  exporter,
  extra = {},
}) {
  const key = componentKey ?? sha1Hex(`set:${componentName}`);
  const sourceFileKey = options.sourceFileKey ?? 'synthesized';
  const manifest = {
    schema: RESTORE_BUNDLE_SCHEMA,
    generatedAt: options.generatedAt ?? null,
    exporter,
    sources: [
      {
        fileKey: sourceFileKey,
        scope: options.scope ?? 'common',
        name: componentName,
        url: `https://www.figma.com/design/${sourceFileKey}`,
        designPath: `${sourceFileKey}/design.json`,
        assetsCount: Object.keys(options.imagesB64 ?? {}).length,
        components: [
          {
            key,
            fileKey: sourceFileKey,
            nodeId,
            name: componentName,
            scope: options.scope ?? 'common',
            propDefs,
            variants: axes.length > 0 ? variantMeta : [],
          },
        ],
      },
    ],
  };

  const restoreCheck = typeof options.createRestorePlan === 'function'
    ? options.createRestorePlan({
        ...manifest,
        sources: [{
          ...manifest.sources[0],
          designDoc,
          imagesB64: options.imagesB64 ?? {},
        }],
      }, {
        targetFileKey: options.validateTargetFileKey ?? 'new',
        pageName: options.pageName ?? 'Compiled Components',
      })
    : validateCompiledRestoreBundle(manifest, designDoc, variantCount);
  if (!restoreCheck.ok) {
    throw new Error(`compileComponent: invalid restore plan: ${(restoreCheck.errors ?? []).join('; ')}`);
  }

  return {
    ...extra,
    ok: true,
    componentName,
    axes,
    variantCount,
    designDoc,
    manifest,
    restorePlanSummary: restoreCheck.plan?.summary ?? {
      schema: 'component-restore-plan/1',
      variants: variantCount,
    },
  };
}

export function compileComponent({ baseDesign, grammar, prefabConstraints = null }, options = {}) {
  if (!isPlainObject(baseDesign)) throw new Error('compileComponent: baseDesign object is required');
  if (!isPlainObject(grammar)) throw new Error('compileComponent: grammar object is required');

  const pickedRoot = findTemplateNode(baseDesign, options);
  const templateRaw = pickedRoot.type === 'COMPONENT_SET' && Array.isArray(pickedRoot.children) && pickedRoot.children.length > 0
    ? pickedRoot.children[0]
    : pickedRoot;
  const constraintCheck = checkTemplateAgainstConstraints(templateRaw, prefabConstraints);
  if (options.strictConstraints && constraintCheck && !constraintCheck.ok) {
    throw new Error(`compileComponent: template violates prefab constraints: ${JSON.stringify(constraintCheck)}`);
  }

  const componentName = String(
    options.componentName ?? grammar.component ?? templateRaw.name ?? 'CompiledComponent',
  );
  const sourceFileKey = String(options.sourceFileKey ?? 'compiled-component-source');
  const { axes, legalStates, forbiddenExcludedCount } = enumerateLegalStates(grammar);
  if (legalStates.length === 0) {
    throw new Error('compileComponent: zero legal states remain after applying forbidden rules');
  }

  let idSeq = 0;
  const nextId = () => {
    idSeq += 1;
    return `100:${idSeq}`;
  };

  const setNodeId = nextId();
  const variantMeta = [];
  const variants = [];

  for (const state of legalStates) {
    const variantRoot = reidSubtree(templateRaw, nextId);
    variantRoot.type = 'COMPONENT';
    const variantName = axes.length > 0
      ? axes.map((a) => `${a.name}=${state[a.name]}`).join(', ')
      : componentName;
    const variantKey = sha1Hex(`${componentName}:${variantName}`);
    variantRoot.name = variantName;
    variantRoot.componentKey = variantKey;
    if (axes.length > 0) variantRoot.variantProps = { ...state };

    applyGrammarRules(variantRoot, state, grammar);
    variants.push(variantRoot);
    variantMeta.push({
      key: variantKey,
      nodeId: variantRoot.id,
      vp: { ...state },
    });
  }

  const matrix = tileVariantsInPlace(variants, axes, {
    columns: grammar.layout?.columns ?? options.columns,
    gapX: grammar.layout?.gapX ?? options.gapX,
    gapY: grammar.layout?.gapY ?? options.gapY,
    padding: grammar.layout?.padding ?? options.padding,
  });

  const propDefs = {};
  for (const axis of axes) {
    propDefs[axis.name] = {
      name: axis.name,
      options: [...axis.values],
      type: 'VARIANT',
    };
  }

  const rootNode = axes.length > 0
    ? {
        id: setNodeId,
        type: 'COMPONENT_SET',
        name: componentName,
        visible: true,
        opacity: 1,
        transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
        size: { x: matrix.width, y: matrix.height },
        frameMaskDisabled: true,
        componentKey: sha1Hex(`set:${componentName}`),
        componentPropertyDefinitions: propDefs,
        fillPaints: [],
        strokePaints: [],
        children: variants,
      }
    : variants[0];

  const depCanvases = getCanvases(baseDesign).filter(isDependencyCanvas).map((c) => cloneJson(c));
  const designDoc = {
    name: componentName,
    document: {
      id: '0:0',
      type: 'DOCUMENT',
      name: componentName,
      children: [
        ...depCanvases,
        {
          id: '0:1',
          type: 'CANVAS',
          name: 'Components',
          children: [rootNode],
        },
      ],
    },
    ...(isPlainObject(baseDesign.images) ? { images: cloneJson(baseDesign.images) } : {}),
  };

  return finalizeCompiledComponent({
    componentName,
    nodeId: rootNode.id,
    axes,
    propDefs,
    variantMeta,
    variantCount: variants.length,
    designDoc,
    options: {
      ...options,
      sourceFileKey,
    },
    exporter: 'ui-variants/src/synthesis/compile-component.mjs',
    extra: {
      forbiddenExcludedCount,
      matrixSize: { width: matrix.width, height: matrix.height, columns: matrix.columns, rows: matrix.rows },
      constraintCheck,
    },
  });
}

export function compileSynthesizedComponent({ compDoc }, options = {}) {
  const parsed = validateCompDoc(compDoc);
  if (!parsed.ok) {
    throw new Error(`compileSynthesizedComponent: invalid comp-doc/1: ${parsed.errors.join('; ')}`);
  }
  const component = options.componentName
    ? compDoc.components.find((c) => c.name === options.componentName)
    : compDoc.components[0];
  if (!component || !Array.isArray(component.variants) || component.variants.length === 0) {
    throw new Error('compileSynthesizedComponent: comp-doc/1 has no variants to compile');
  }

  const axes = extractSynthesizedAxes(component);
  const designDoc = buildSynthesizedPseudoDesign(component, options);
  const page = designDoc.document.children.find((p) => p.id === '0:1') ?? designDoc.document.children[0];
  const rootNode = page?.children?.[0];
  if (!rootNode || rootNode.type !== 'COMPONENT_SET') {
    throw new Error('compileSynthesizedComponent: failed to build COMPONENT_SET');
  }

  const matrix = tileVariantsInPlace(rootNode.children, axes, {
    columns: options.columns,
    gapX: options.gapX,
    gapY: options.gapY,
    padding: options.padding,
    paddingX: options.paddingX,
    paddingY: options.paddingY,
    paddingRight: options.paddingRight,
    paddingBottom: options.paddingBottom,
  });
  rootNode.size = { x: matrix.width, y: matrix.height };
  rootNode.frameMaskDisabled = true;

  const propDefs = cloneJson(component.propDefs ?? {});
  for (const axis of axes) {
    if (!Object.values(propDefs).some((prop) => prop?.type === 'VARIANT' && prop.name === axis.name)) {
      propDefs[axis.key] = {
        type: 'VARIANT',
        name: axis.name,
        options: [...axis.values],
      };
    }
  }
  rootNode.componentPropertyDefinitions = propDefs;

  return finalizeCompiledComponent({
    componentName: component.name,
    componentKey: component.key,
    nodeId: rootNode.id,
    axes,
    propDefs,
    variantMeta: component.variants.map((variant) => ({
      key: variant.key,
      nodeId: variant.nodeId,
      vp: { ...(variant.vp ?? {}) },
    })),
    variantCount: component.variants.length,
    designDoc,
    options: {
      ...options,
      sourceFileKey: options.sourceFileKey ?? compDoc.fileKey ?? 'synthesized',
    },
    exporter: 'ui-variants/src/synthesis/compile-component.mjs#compileSynthesizedComponent',
    extra: {
      matrixSize: { width: matrix.width, height: matrix.height, columns: matrix.columns, rows: matrix.rows },
      assumptions: [
        'component properties are restored as live Figma bindings when their bound nodes and local instance-swap defaults are available',
        'key-only instances are resolved at restore time by componentKey and become placeholders if unavailable',
      ],
    },
  });
}

export function compileSynthesizedSamples({ samples, framework = null, componentName, meta, propDefs = null, dependencyNodes = null }, options = {}) {
  const synthesis = synthesizeComponentSet({
    samples,
    framework,
    ...(componentName ? { componentName } : {}),
    ...(isPlainObject(meta) ? { meta } : {}),
  });
  if (!synthesis.ok) {
    throw new Error(`compileSynthesizedSamples: synthesis validation failed: ${synthesis.validation.errors.join('; ')}`);
  }
  const sourceSamples = Array.isArray(samples) ? samples : [];
  const variantTargets = synthesis.doc.components[0]?.variants ?? [];
  const seenStates = new Set();
  for (const sample of sourceSamples) {
    if (!isPlainObject(sample) || !isPlainObject(sample.state)) continue;
    const stateKey = Object.keys(sample.state).sort().map((key) => `${key}=${sample.state[key]}`).join(',');
    if (seenStates.has(stateKey)) continue;
    const target = variantTargets.find((variant) => isPlainObject(variant.vp)
      && Object.entries(sample.state).every(([key, value]) => variant.vp[key] === value));
    if (!target) continue;
    seenStates.add(stateKey);
    if (isPlainObject(sample.layout)) target.layout = cloneJson(sample.layout);
    if (isPlainObject(sample.style)) target.style = cloneJson(sample.style);
  }
  if (isPlainObject(propDefs)) {
    const target = synthesis.doc.components[0];
    target.propDefs = { ...cloneJson(propDefs), ...(target.propDefs ?? {}) };
  }
  const grammarLayout = framework?.componentGrammar?.components
    ?.find((entry) => isPlainObject(entry) && entry.component === componentName)?.layout;
  const compiled = compileSynthesizedComponent({ compDoc: synthesis.doc }, {
    ...(isPlainObject(grammarLayout) ? grammarLayout : {}),
    ...options,
    ...(Array.isArray(dependencyNodes) ? { dependencyNodes } : {}),
    ...(componentName ? { componentName } : {}),
  });
  return {
    ...compiled,
    assumptions: [
      ...(synthesis.assumptions ?? []),
      ...(compiled.assumptions ?? []),
    ],
    synthesis: {
      faults: synthesis.faults ?? [],
      operators: synthesis.operators ?? [],
      alignment: synthesis.alignment ?? {},
    },
    compDoc: synthesis.doc,
  };
}

function matchTargetNode(node, selector = {}) {
  if (selector.nodeId && node.id !== selector.nodeId) return false;
  if (selector.name && node.name !== selector.name) return false;
  if (selector.namePattern && !new RegExp(selector.namePattern).test(String(node.name ?? ''))) return false;
  if (selector.type && node.type !== selector.type) return false;
  return true;
}

function walkMutate(node, fn) {
  fn(node);
  for (const child of node.children ?? []) walkMutate(child, fn);
}

export function expandStateSpaceToPage(rawSourceDoc, options = {}) {
  if (!isPlainObject(rawSourceDoc) || !isPlainObject(rawSourceDoc.document)) {
    throw new Error('expandStateSpaceToPage: expected canonical design.json document');
  }
  const templateRoot = findTemplateNode(rawSourceDoc, {
    templateNodeId: options.templateNodeId,
    componentKey: options.componentKey,
    componentName: options.componentName,
  });
  const baseVariant = templateRoot.type === 'COMPONENT_SET'
    ? (templateRoot.children?.[0] ?? templateRoot)
    : templateRoot;

  const stateSpace = options.stateSpace ?? {};
  const axes = Array.isArray(stateSpace.axes) ? stateSpace.axes : [];
  const forbidden = Array.isArray(stateSpace.forbidden) ? stateSpace.forbidden : [];
  const variantRules = Array.isArray(stateSpace.variantRules) ? stateSpace.variantRules : [];
  const { axes: normAxes, legalStates: states } = enumerateLegalStates(axes, forbidden);

  const placement = {
    ...DEFAULT_PLACEMENT,
    ...(options.placement ?? {}),
  };
  const cols = Math.max(1, Math.floor(Number(placement.columns) || DEFAULT_PLACEMENT.columns));
  let seq = 100;
  const nextId = () => `exp:${seq++}`;

  const sourceVariants = templateRoot.type === 'COMPONENT_SET' ? (templateRoot.children ?? []) : [];
  const pickBase = (state) => {
    const exact = sourceVariants.find((v) => {
      const vp = propsOfVariantNode(v);
      return Object.entries(state).every(([k, val]) => vp[k] === String(val));
    });
    return { node: exact ?? baseVariant, exact: Boolean(exact), state };
  };
  const picks = states.map(pickBase);

  const expandedVariants = states.map((state, idx) => {
    const picked = picks[idx].node;
    const variant = reidSubtree(picked, nextId);
    variant.type = 'COMPONENT';
    variant.name = normAxes.length > 0
      ? normAxes.map((a) => `${a.name}=${state[a.name]}`).join(', ')
      : 'Default=True';
    variant.variantProps = { ...state };
    const prevSize = sizeOfNode(picked, 200, 60);
    variant.size = { x: prevSize.width, y: prevSize.height };

    const byPath = flattenVariantNodes(variant);
    for (const rule of variantRules) {
      if (rule.when && !triggerMatchesState(rule.when, state)) continue;
      const target = rule.target ?? {};
      if (typeof target.nodePath === 'string' && target.nodePath.length > 0) {
        const hit = byPath.get(target.nodePath);
        if (hit && (!target.type || hit.type === target.type) && (!target.nodeId || hit.id === target.nodeId)) {
          applyPatchToNode(hit, rule);
        }
      } else {
        walkMutate(variant, (n) => {
          if (matchTargetNode(n, target)) applyPatchToNode(n, rule);
        });
      }
    }
    return variant;
  });

  const matrix = tileVariantsInPlace(expandedVariants, normAxes, {
    columns: cols,
    startX: placement.startX,
    startY: placement.startY,
    gapX: placement.gapX,
    gapY: placement.gapY,
    paddingRight: placement.startX,
    paddingBottom: placement.startY,
  });

  const propDefs = cloneJson(templateRoot.componentPropertyDefinitions ?? {});
  for (const axis of normAxes) {
    if (!Object.values(propDefs).some((p) => p?.type === 'VARIANT' && p.name === axis.name)) {
      propDefs[axis.name] = { name: axis.name, type: 'VARIANT', options: [...axis.values] };
    }
  }
  const setKey = templateRoot.componentKey ?? `local:expanded:${templateRoot.name}`;
  const componentSet = {
    id: 'exp:root',
    type: 'COMPONENT_SET',
    name: options.componentName ?? templateRoot.name,
    visible: true,
    opacity: 1,
    transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
    size: { x: matrix.width, y: matrix.height },
    frameMaskDisabled: true,
    componentKey: setKey,
    componentPropertyDefinitions: propDefs,
    fillPaints: [],
    strokePaints: [],
    children: expandedVariants,
  };

  const targetCanvas = {
    id: 'exp:page',
    type: 'CANVAS',
    name: placement.pageName,
    children: placement.sectionName
      ? [{
          id: 'exp:section',
          type: 'SECTION',
          name: placement.sectionName,
          visible: true,
          transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
          size: { x: matrix.width, y: matrix.height },
          children: [componentSet],
        }]
      : [componentSet],
  };

  const depCanvases = getCanvases(rawSourceDoc).filter(isDependencyCanvas).map((c) => cloneJson(c));
  const designDoc = {
    name: `${rawSourceDoc.name ?? 'Design'} -> ${placement.pageName}`,
    document: {
      id: '0:0',
      type: 'DOCUMENT',
      name: `${rawSourceDoc.name ?? 'Design'} -> ${placement.pageName}`,
      children: [...depCanvases, targetCanvas],
    },
    ...(isPlainObject(rawSourceDoc.images) ? { images: cloneJson(rawSourceDoc.images) } : {}),
  };

  let lint;
  if (typeof options.lint === 'function') {
    lint = options.lint({
      ...designDoc,
      document: { ...designDoc.document, children: [targetCanvas] },
    }, {
      fileKey: options.targetFileKey ?? rawSourceDoc._origin?.fileKey ?? null,
      rulesDoc: options.rulesDoc,
      waiversDoc: options.waiversDoc,
      replaceDefaults: options.replaceDefaults,
    });
  } else if (options.rulesDoc || options.waiversDoc) {
    throw new Error('expandStateSpaceToPage: options.lint callback is required when rulesDoc or waiversDoc is provided');
  } else {
    lint = { ok: true, errorCount: 0, warningCount: 0, suppressedCount: 0, findings: [] };
  }

  const bundleFileKey = options.bundleFileKey ?? 'state-expanded';
  const manifest = {
    schema: RESTORE_BUNDLE_SCHEMA,
    generatedAt: options.generatedAt ?? null,
    exporter: 'ui-variants/src/synthesis/compile-component.mjs#expandStateSpaceToPage',
    sources: [{
      fileKey: bundleFileKey,
      scope: options.scope ?? 'common',
      name: componentSet.name,
      url: `https://www.figma.com/design/${bundleFileKey}`,
      designPath: `${bundleFileKey}/design.json`,
      assetsCount: 0,
      components: [{
        key: setKey,
        fileKey: bundleFileKey,
        nodeId: componentSet.id,
        name: componentSet.name,
        scope: options.scope ?? 'common',
        propDefs,
        variants: expandedVariants.map((v) => ({
          key: `${setKey}:${v.id}`,
          nodeId: v.id,
          vp: { ...v.variantProps },
        })),
      }],
    }],
  };

  const restoreCheck = typeof options.createRestorePlan === 'function'
    ? options.createRestorePlan(
        { ...manifest, sources: [{ ...manifest.sources[0], designDoc, imagesB64: {} }] },
        { targetFileKey: options.validateTargetFileKey ?? 'new', pageName: placement.pageName },
      )
    : validateCompiledRestoreBundle(manifest, designDoc, expandedVariants.length);
  if (!restoreCheck.ok) {
    throw new Error(`expandStateSpaceToPage: invalid restore plan: ${(restoreCheck.errors ?? []).join('; ')}`);
  }

  const cartesianCount = normAxes.reduce((acc, axis) => acc * Math.max(axis.values.length, 0), 1);
  const isForbiddenState = (state) => normalizeForbidden({ forbidden }).some((rule) => matchesCondition(rule, state));
  const forbiddenGeneratedStates = expandedVariants.map((v) => v.variantProps ?? {}).filter(isForbiddenState);
  const fallbackPicks = picks.filter((p) => !p.exact);
  const coverage = {
    axisCount: normAxes.length,
    cartesianCount,
    forbiddenCount: cartesianCount - states.length,
    legalCount: states.length,
    generatedCount: expandedVariants.length,
    missingCount: Math.max(0, states.length - expandedVariants.length),
    extraCount: Math.max(0, expandedVariants.length - states.length),
    forbiddenGeneratedCount: forbiddenGeneratedStates.length,
    exactSourceCount: picks.length - fallbackPicks.length,
    fallbackSourceCount: fallbackPicks.length,
    fallbackStates: fallbackPicks.map((p) => ({ ...p.state })),
  };
  coverage.closed = coverage.generatedCount === coverage.legalCount
    && coverage.missingCount === 0
    && coverage.extraCount === 0
    && coverage.forbiddenGeneratedCount === 0;

  return {
    ok: lint.ok,
    targetPageName: placement.pageName,
    variantCount: expandedVariants.length,
    coverage,
    designDoc,
    lint,
    manifest,
    restorePlanSummary: restoreCheck.plan?.summary ?? {
      schema: 'component-restore-plan/1',
      variants: expandedVariants.length,
    },
  };
}

export function writeComponentBundle(compiled, outDir) {
  const dir = path.resolve(outDir);
  const src = compiled.manifest.sources[0];
  const designAbs = path.join(dir, src.designPath);
  fs.mkdirSync(path.dirname(designAbs), { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify(compiled.manifest, null, 2)}\n`, 'utf8');
  fs.writeFileSync(designAbs, `${JSON.stringify(compiled.designDoc, null, 2)}\n`, 'utf8');
  let synthesisReportPath = null;
  if (compiled.synthesis || Array.isArray(compiled.assumptions)) {
    synthesisReportPath = path.join(dir, 'synthesis-report.json');
    fs.writeFileSync(synthesisReportPath, `${JSON.stringify({
      assumptions: compiled.assumptions ?? [],
      synthesis: compiled.synthesis ?? {},
    }, null, 2)}\n`, 'utf8');
  }
  return {
    outDir: dir,
    manifestPath: path.join(dir, 'manifest.json'),
    designPath: designAbs,
    ...(synthesisReportPath ? { synthesisReportPath } : {}),
  };
}

export function parseCompileCliArgs(argv = process.argv.slice(2)) {
  const { values } = nodeParseArgs({
    args: argv,
    strict: false,
    options: {
      help: { type: 'boolean', short: 'h', default: false },
      'strict-constraints': { type: 'boolean', default: false },
      'comp-doc': { type: 'string' },
      design: { type: 'string' },
      grammar: { type: 'string' },
      samples: { type: 'string' },
      framework: { type: 'string' },
      constraints: { type: 'string' },
      name: { type: 'string' },
      out: { type: 'string' },
      columns: { type: 'string' },
      'gap-x': { type: 'string' },
      gapX: { type: 'string' },
      'gap-y': { type: 'string' },
      gapY: { type: 'string' },
      padding: { type: 'string' },
      'padding-x': { type: 'string' },
      paddingX: { type: 'string' },
      'padding-y': { type: 'string' },
      paddingY: { type: 'string' },
      'padding-right': { type: 'string' },
      paddingRight: { type: 'string' },
      'padding-bottom': { type: 'string' },
      paddingBottom: { type: 'string' },
    },
  });
  return values;
}

function usage() {
  console.log([
    'Usage:',
    '  ui-compile --design <design.json> --grammar <grammar.json> --out <bundle-dir>',
    '    [--constraints <constraints.json>] [--name <component-name>] [--strict-constraints]',
    '  ui-compile --samples <samples.json> [--framework <design-framework.json>] --out <bundle-dir>',
    '    [--name <component-name>]',
    '  ui-compile --comp-doc <comp-doc.json> --out <bundle-dir>',
    '    [--name <component-name>]',
  ].join('\n'));
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const args = parseCompileCliArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    process.exit(0);
  }
  if (!args.out || (!args.samples && !args['comp-doc'] && (!args.design || !args.grammar))) {
    console.error('Missing required input mode or --out');
    usage();
    process.exit(2);
  }

  let compiled;
  if (args['comp-doc']) {
    const compDoc = JSON.parse(fs.readFileSync(path.resolve(args['comp-doc']), 'utf8'));
    compiled = compileSynthesizedComponent({ compDoc }, {
      componentName: typeof args.name === 'string' ? args.name : undefined,
    });
  } else if (args.samples) {
    const samplePayload = JSON.parse(fs.readFileSync(path.resolve(args.samples), 'utf8'));
    const samples = Array.isArray(samplePayload) ? samplePayload : samplePayload.samples;
    if (!Array.isArray(samples)) {
      console.error('--samples must be an array or an object with a samples array');
      process.exit(2);
    }
    const framework = args.framework
      ? JSON.parse(fs.readFileSync(path.resolve(args.framework), 'utf8'))
      : null;
    const componentName = typeof args.name === 'string'
      ? args.name
      : (typeof samplePayload.componentName === 'string' ? samplePayload.componentName : undefined);
    if (!componentName) {
      console.error('Missing component name: pass --name or include componentName in the samples file');
      process.exit(2);
    }
    const gapX = args['gap-x'] ?? args.gapX;
    const gapY = args['gap-y'] ?? args.gapY;
    const paddingX = args['padding-x'] ?? args.paddingX;
    const paddingY = args['padding-y'] ?? args.paddingY;
    const paddingRight = args['padding-right'] ?? args.paddingRight;
    const paddingBottom = args['padding-bottom'] ?? args.paddingBottom;
    compiled = compileSynthesizedSamples({
      samples,
      framework,
      componentName,
      meta: isPlainObject(samplePayload.meta) ? samplePayload.meta : undefined,
      propDefs: isPlainObject(samplePayload.propDefs) ? samplePayload.propDefs : undefined,
      dependencyNodes: Array.isArray(samplePayload.dependencyNodes) ? samplePayload.dependencyNodes : undefined,
    }, {
      ...(args.columns !== undefined ? { columns: Number(args.columns) } : {}),
      ...(gapX !== undefined ? { gapX: Number(gapX) } : {}),
      ...(gapY !== undefined ? { gapY: Number(gapY) } : {}),
      ...(args.padding !== undefined ? { padding: Number(args.padding) } : {}),
      ...(paddingX !== undefined ? { paddingX: Number(paddingX) } : {}),
      ...(paddingY !== undefined ? { paddingY: Number(paddingY) } : {}),
      ...(paddingRight !== undefined ? { paddingRight: Number(paddingRight) } : {}),
      ...(paddingBottom !== undefined ? { paddingBottom: Number(paddingBottom) } : {}),
    });
  } else {
    const baseDesign = JSON.parse(fs.readFileSync(path.resolve(args.design), 'utf8'));
    const grammar = JSON.parse(fs.readFileSync(path.resolve(args.grammar), 'utf8'));
    const prefabConstraints = args.constraints
      ? JSON.parse(fs.readFileSync(path.resolve(args.constraints), 'utf8'))
      : null;
    compiled = compileComponent({ baseDesign, grammar, prefabConstraints }, {
      componentName: typeof args.name === 'string' ? args.name : undefined,
      strictConstraints: Boolean(args['strict-constraints']),
    });
  }

  const written = writeComponentBundle(compiled, args.out);
  console.log(
    `compiled=${compiled.componentName} variants=${compiled.variantCount} forbiddenExcluded=${compiled.forbiddenExcludedCount ?? 0} ` +
    `matrix=${compiled.matrixSize.width}x${compiled.matrixSize.height} (${compiled.matrixSize.columns}cols) faults=${compiled.synthesis?.faults?.length ?? 0}`,
  );
  console.log(`wrote ${written.manifestPath}`);
}
