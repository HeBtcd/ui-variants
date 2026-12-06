import { cloneJson, isPlainObject } from '../shared.mjs';

const CONTAINER_TYPES = new Set(['FRAME', 'GROUP', 'INSTANCE', 'COMPONENT', 'COMPONENT_SET', 'SECTION']);

function normalizeBindings(value, path, faults) {
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value)) {
    faults.push({ kind: 'bad-bindings', path, detail: 'bindings is not an object; dropped' });
    return undefined;
  }
  const out = {};
  for (const key of Object.keys(value)) {
    const entry = value[key];
    if (typeof entry === 'string' && entry.length > 0) {
      out[key] = entry;
    } else {
      faults.push({ kind: 'bad-binding-entry', path: `${path}.${key}`, detail: 'binding target is not a non-empty string; dropped' });
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeNode(raw, path, faults) {
  if (!isPlainObject(raw)) {
    faults.push({ kind: 'bad-node', path, detail: 'node is not an object; replaced by placeholder' });
    return {
      id: null, name: '', type: 'FRAME', visible: true, children: [],
    };
  }
  const node = cloneJson(raw);

  if (typeof node.id !== 'string' || node.id.length === 0) {
    if (node.id !== undefined && node.id !== null && node.id !== '') {
      faults.push({ kind: 'bad-id', path, detail: 'node id is not a string; treated as missing' });
    }
    node.id = null;
  }

  if (typeof node.name !== 'string') {
    if (node.name !== undefined) {
      faults.push({ kind: 'bad-name', path, detail: 'node name is not a string; reset to empty' });
    }
    node.name = '';
  }

  if (typeof node.type !== 'string' || node.type.length === 0) {
    if (typeof node.characters === 'string') {
      node.type = 'TEXT';
    } else if (Array.isArray(node.children)) {
      node.type = 'FRAME';
    } else {
      node.type = 'RECTANGLE';
    }
    faults.push({ kind: 'missing-type', path, detail: `node type missing; fell back to ${node.type} from structural cues` });
  } else {
    node.type = node.type.toUpperCase();
  }

  if (typeof node.visible !== 'boolean') {
    if (node.visible !== undefined) {
      faults.push({ kind: 'bad-visible', path, detail: 'visible is not boolean; treated as true' });
    }
    node.visible = true;
  }

  if (!Array.isArray(node.children)) {
    if (node.children !== undefined && node.children !== null) {
      faults.push({ kind: 'bad-children', path, detail: 'children is not an array; dropped' });
    }
    node.children = [];
  }

  if (node.type === 'TEXT' && typeof node.characters !== 'string') {
    if (node.characters !== undefined) {
      faults.push({ kind: 'bad-characters', path, detail: 'characters is not a string; reset to empty' });
    }
    node.characters = '';
  }

  const bindings = normalizeBindings(node.bindings, path, faults);
  if (bindings === undefined) delete node.bindings;
  else node.bindings = bindings;

  const children = node.children;
  node.children = [];
  for (let index = 0; index < children.length; index += 1) {
    node.children.push(normalizeNode(children[index], `${path}/${index}`, faults));
  }
  return node;
}

function collectEvidence(tree, sampleId, pathPrefix, out) {
  for (let index = 0; index < tree.length; index += 1) {
    const node = tree[index];
    const path = `${pathPrefix}/${index}`;
    out.push({
      path,
      sampleId,
      originalId: node.id,
      name: node.name,
      type: node.type,
      childCount: node.children.length,
    });
    collectEvidence(node.children, sampleId, path, out);
  }
}

export function normalizeSample(raw, ordinal) {
  const faults = [];
  const source = isPlainObject(raw) ? raw : {};
  if (!isPlainObject(raw)) {
    faults.push({ kind: 'bad-sample', path: '$', detail: 'sample is not an object; treated as empty' });
  }
  const sampleId = typeof source.id === 'string' && source.id.length > 0
    ? source.id
    : `sample-${ordinal}`;

  const state = isPlainObject(source.state) ? cloneJson(source.state) : {};
  if (source.state !== undefined && !isPlainObject(source.state)) {
    faults.push({ kind: 'bad-state', path: '$.state', detail: 'state is not an object; treated as unlabeled' });
  }

  const rawTree = Array.isArray(source.tree) ? source.tree : [];
  if (source.tree !== undefined && !Array.isArray(source.tree)) {
    faults.push({ kind: 'bad-tree', path: '$.tree', detail: 'tree is not an array; treated as empty' });
  }

  const tree = [];
  for (let index = 0; index < rawTree.length; index += 1) {
    tree.push(normalizeNode(rawTree[index], `/${index}`, faults));
  }

  const evidence = [];
  collectEvidence(tree, sampleId, '', evidence);

  return { sampleId, state, tree, evidence, faults };
}

export function normalizeSamples(rawSamples) {
  const samples = Array.isArray(rawSamples) ? rawSamples : [];
  return samples.map((raw, index) => normalizeSample(raw, index));
}

export function countNodes(tree) {
  let count = 0;
  const stack = Array.isArray(tree) ? [...tree] : [];
  while (stack.length > 0) {
    const node = stack.pop();
    count += 1;
    for (const child of node.children || []) stack.push(child);
  }
  return count;
}

export { CONTAINER_TYPES };
