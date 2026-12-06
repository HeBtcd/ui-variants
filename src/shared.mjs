import { createHash } from 'node:crypto';

export function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function cloneJson(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(cloneJson);
  const out = {};
  for (const key of Object.keys(value)) out[key] = cloneJson(value[key]);
  return out;
}

function jcs(v, seen) {
  if (v !== null && typeof v === 'object') {
    if (seen.has(v)) throw new Error('Circular reference detected');
    if (typeof v.toJSON === 'function') {
      seen.add(v);
      const out = jcs(v.toJSON(), seen);
      seen.delete(v);
      return out;
    }
    if (v instanceof Number || v instanceof String || v instanceof Boolean) return jcs(v.valueOf(), seen);
    seen.add(v);
    let out;
    if (Array.isArray(v)) {
      out = `[${v.map((e) => (e === undefined || typeof e === 'function' || typeof e === 'symbol' ? 'null' : jcs(e, seen) ?? 'null')).join(',')}]`;
    } else {
      const parts = [];
      for (const k of Object.keys(v).sort()) {
        if (!k.isWellFormed()) throw new Error('Lone surrogate is not allowed');
        const val = v[k];
        if (val === undefined || typeof val === 'function' || typeof val === 'symbol') continue;
        const s = jcs(val, seen);
        if (s !== undefined) parts.push(`${JSON.stringify(k)}:${s}`);
      }
      out = `{${parts.join(',')}}`;
    }
    seen.delete(v);
    return out;
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('Non-finite number is not allowed');
    return JSON.stringify(v);
  }
  if (typeof v === 'string') {
    if (!v.isWellFormed()) throw new Error('Lone surrogate is not allowed');
    return JSON.stringify(v);
  }
  return typeof v === 'boolean' || v === null ? JSON.stringify(v) : undefined;
}

export function canon(value) {
  return value === undefined ? undefined : jcs(value, new Set());
}

export function hashValue(value) {
  return createHash('sha256').update(canon(value), 'utf8').digest('hex');
}

export function nodeAtPath(tree, indexPath) {
  const parts = indexPath.split('/').filter((p) => p.length > 0).map(Number);
  let list = tree;
  let node = null;
  for (const part of parts) {
    node = list[part];
    if (!node) return null;
    list = node.children || [];
  }
  return node;
}

export function parseGuid(value) {
  if (isPlainObject(value) && Number.isFinite(Number(value.sessionID))) {
    return { sessionID: Number(value.sessionID), localID: Number(value.localID) };
  }
  const match = String(value ?? '').match(/(\d+):(\d+)$/);
  return match ? { sessionID: Number(match[1]), localID: Number(match[2]) } : null;
}

export function guidKey(guid) {
  if (Array.isArray(guid)) return guid.map((g) => `${g.sessionID}:${g.localID}`).join('>');
  return guid ? `${guid.sessionID}:${guid.localID}` : null;
}

export function propsOfVariantNode(v) {
  if (isPlainObject(v?.variantProps)) return v.variantProps;
  const props = {};
  for (const seg of String(v?.name ?? '').split(',')) {
    const i = seg.indexOf('=');
    if (i > 0) props[seg.slice(0, i).trim()] = seg.slice(i + 1).trim();
  }
  return props;
}

export function flattenVariantNodes(root) {
  const entries = [];
  const walk = (children, prefix) => {
    const counts = new Map();
    for (const child of children ?? []) {
      const name = String(child?.name ?? '');
      const seen = counts.get(name) ?? 0;
      counts.set(name, seen + 1);
      const seg = seen === 0 ? name : `${name}#${seen + 1}`;
      const nodePath = prefix ? `${prefix}/${seg}` : seg;
      entries.push([nodePath, child]);
      walk(child?.children, nodePath);
    }
  };
  walk(root?.children, '');
  return new Map(entries);
}

export function validateCompDoc(doc) {
  const errors = [];
  if (!isPlainObject(doc)) return { ok: false, errors: ['$: expected object'] };
  if (doc.schema !== 'comp-doc/1') errors.push('$.schema: expected "comp-doc/1"');
  if (typeof doc.fileKey !== 'string') errors.push('$.fileKey: expected string');
  if (typeof doc.observedAt !== 'string') errors.push('$.observedAt: expected string');
  if (!Array.isArray(doc.pages)) errors.push('$.pages: expected array');
  if (!Array.isArray(doc.components)) errors.push('$.components: expected array');
  if (!Array.isArray(doc.instanceUsage)) errors.push('$.instanceUsage: expected array');
  if (Array.isArray(doc.components)) {
    doc.components.forEach((c, i) => {
      if (!isPlainObject(c)) { errors.push(`$.components[${i}]: expected object`); return; }
      if (typeof c.key !== 'string') errors.push(`$.components[${i}].key: expected string`);
      if (typeof c.nodeId !== 'string') errors.push(`$.components[${i}].nodeId: expected string`);
      if (c.type !== 'COMPONENT_SET' && c.type !== 'COMPONENT') errors.push(`$.components[${i}].type: expected COMPONENT_SET or COMPONENT`);
      if (typeof c.name !== 'string') errors.push(`$.components[${i}].name: expected string`);
      if (!isPlainObject(c.propDefs)) errors.push(`$.components[${i}].propDefs: expected object`);
      if (!Array.isArray(c.variants)) errors.push(`$.components[${i}].variants: expected array`);
      if (!Array.isArray(c.deps)) errors.push(`$.components[${i}].deps: expected array`);
    });
  }
  return errors.length === 0 ? { ok: true, doc } : { ok: false, errors };
}
