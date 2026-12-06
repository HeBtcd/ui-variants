import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSample, normalizeSamples, countNodes } from './normalize.mjs';
import { hashValue } from '../shared.mjs';

test('normalize: 确定性——同输入两次归一化结果逐字节一致', () => {
  const raw = {
    id: 's1',
    state: { a: 'x' },
    tree: [
      { name: '层', type: 'FRAME', children: [{ type: 'TEXT', characters: '字', extraStyle: { fill: '#fff' } }] },
    ],
  };
  const first = normalizeSample(raw, 0);
  const second = normalizeSample(raw, 0);
  assert.equal(hashValue(first), hashValue(second));
});

test('normalize: 缺失字段统一补缺省，几何/样式/绑定不丢', () => {
  const sample = normalizeSample({
    id: 's1',
    tree: [
      {
        name: '图标', type: 'INSTANCE', componentKey: 'k1',
        size: { w: 24, h: 24 }, fills: [{ type: 'SOLID' }],
        bindings: { component: 'icon', visible: 'showIcon' },
        children: [],
      },
      { type: 'TEXT', characters: '有名字吗' },
      { name: '空壳' },
    ],
  }, 0);
  const [icon, text, shell] = sample.tree;
  assert.equal(icon.visible, true);
  assert.deepEqual(icon.size, { w: 24, h: 24 });
  assert.deepEqual(icon.fills, [{ type: 'SOLID' }]);
  assert.deepEqual(icon.bindings, { component: 'icon', visible: 'showIcon' });
  assert.equal(text.name, '');
  assert.equal(text.id, null);
  assert.equal(text.visible, true);
  assert.equal(shell.type, 'RECTANGLE');
  assert.ok(sample.faults.some((f) => f.kind === 'missing-type'));
});

test('normalize: 坏输入容错为 fault 数据，绝不 throw', () => {
  const sample = normalizeSample({
    tree: [
      { name: '坏孩子', type: 'FRAME', children: 'not-an-array', visible: 'yes', bindings: { ok: 'good', bad: 42 } },
      'not-a-node',
    ],
    state: 'broken',
  }, 0);
  assert.equal(sample.tree[0].children.length, 0);
  assert.equal(sample.tree[0].visible, true);
  assert.deepEqual(sample.tree[0].bindings, { ok: 'good' });
  assert.equal(sample.tree[1].type, 'FRAME');
  const kinds = sample.faults.map((f) => f.kind);
  for (const expected of ['bad-children', 'bad-visible', 'bad-binding-entry', 'bad-node', 'bad-state']) {
    assert.ok(kinds.includes(expected), `missing fault kind ${expected}`);
  }
});

test('normalize: 源证据扁平化保留（path/id/name/type/childCount）', () => {
  const sample = normalizeSample({
    id: 's1',
    tree: [
      { id: '1:1', name: '根', type: 'FRAME', children: [{ id: '1:2', name: '叶', type: 'TEXT', characters: 'x' }] },
    ],
  }, 0);
  assert.equal(sample.evidence.length, 2);
  assert.deepEqual(sample.evidence[0], {
    path: '/0', sampleId: 's1', originalId: '1:1', name: '根', type: 'FRAME', childCount: 1,
  });
  assert.equal(sample.evidence[1].path, '/0/0');
  assert.equal(countNodes(sample.tree), 2);
});

test('normalizeSamples: 数组输入批处理，sampleId 缺省按序生成', () => {
  const samples = normalizeSamples([{ tree: [] }, { id: 'given', tree: [] }]);
  assert.equal(samples[0].sampleId, 'sample-0');
  assert.equal(samples[1].sampleId, 'given');
});
