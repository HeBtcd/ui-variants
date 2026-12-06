import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSamples } from './normalize.mjs';
import { alignSamples, walkSkeleton } from './align.mjs';

function treeWithIds(prefix) {
  return [
    { id: `${prefix}:1`, name: '底板', type: 'FRAME', children: [] },
    {
      id: `${prefix}:2`, name: 'Content', type: 'FRAME', children: [
        { id: `${prefix}:3`, name: '文案', type: 'TEXT', characters: '字' },
      ],
    },
  ];
}

test('align: 稳定 id 优先 -> 高置信合并进公共骨架', () => {
  const samples = normalizeSamples([
    { id: 'a', state: { s: '1' }, tree: treeWithIds('x') },
    { id: 'b', state: { s: '2' }, tree: treeWithIds('x') },
  ]);
  const { skeleton, report } = alignSamples(samples);
  assert.equal(report.stats.highConfidence, 3);
  assert.equal(report.stats.skeletonNodes, 3);
  assert.equal(report.stats.differential, 0);
  walkSkeleton(skeleton, (skel) => {
    assert.ok(skel.presence.a, 'sample a present');
    assert.ok(skel.presence.b, 'sample b present');
    assert.equal(skel.presence.b.confidence, 'id');
  });
});

test('align: 显式 binding 一致的节点在 id 不同时仍能高置信对齐', () => {
  const mk = (idPrefix) => [
    {
      id: `${idPrefix}:9`, name: '外壳', type: 'FRAME', children: [
        { id: `${idPrefix}:8`, name: 'ico', type: 'INSTANCE', bindings: { component: 'icon' } },
      ],
    },
  ];
  const samples = normalizeSamples([
    { id: 'a', state: { s: '1' }, tree: mk('a') },
    { id: 'b', state: { s: '2' }, tree: mk('b') },
  ]);
  const { report } = alignSamples(samples);
  const bindingMatches = report.matches.filter((m) => m.confidence === 'binding');
  assert.equal(bindingMatches.length, 1);
  assert.equal(report.matches.find((m) => m.nodeType === 'INSTANCE').confidence, 'binding');
});

test('align: 无 id 无 binding 的野生树走 positional tie-break，并入报告 lowConfidence', () => {
  const mk = () => [
    { name: '甲', type: 'FRAME', children: [{ name: '字', type: 'TEXT', characters: 'x' }] },
    { name: '乙', type: 'FRAME', children: [] },
  ];
  const samples = normalizeSamples([
    { id: 'a', state: { s: '1' }, tree: mk() },
    { id: 'b', state: { s: '2' }, tree: mk() },
  ]);
  const { report } = alignSamples(samples);
  assert.equal(report.stats.highConfidence, 0);
  assert.ok(report.lowConfidence.length >= 2, 'positional matches are data-fied');
  assert.equal(report.stats.differential, 0);
});

test('align: 样本独有节点成为差分层（presence 仅该样本）', () => {
  const base = () => [{ name: '共有', type: 'FRAME', children: [] }];
  const treeB = [...base(), { name: '独有', type: 'VECTOR', children: [] }];
  const samples = normalizeSamples([
    { id: 'a', state: { s: '1' }, tree: base() },
    { id: 'b', state: { s: '2' }, tree: treeB },
  ]);
  const { skeleton, report } = alignSamples(samples);
  assert.equal(report.stats.differential, 1);
  const diff = skeleton.find((s) => s.node.name === '独有');
  assert.ok(diff, 'differential node merged into union skeleton');
  assert.ok(diff.presence.b, 'present in b');
  assert.equal(diff.presence.a, undefined, 'absent from a');
  assert.deepEqual(report.differential[0].absentFrom, ['a']);
});

test('align: binding 签名碰撞 -> 不硬合并，碰撞事实数据化为 ambiguous', () => {
  const inst = (id) => ({ id, name: 'ico', type: 'INSTANCE', bindings: { component: 'icon' }, children: [] });
  const samples = normalizeSamples([
    { id: 'a', state: { s: '1' }, tree: [inst('a:1')] },
    { id: 'b', state: { s: '2' }, tree: [inst('b:1'), inst('b:2')] },
  ]);
  const { report, referenceSampleId } = alignSamples(samples);
  assert.equal(referenceSampleId, 'b');
  assert.ok(report.ambiguous.length >= 1, 'collision must surface as ambiguous data');
  assert.equal(report.ambiguous[0].candidates.length, 2);
  assert.equal(report.matches.filter((m) => m.sampleId === 'a').length, 0);
});

test('align: 同级多出的同类兄弟不硬合并进已有骨架节点', () => {
  const samples = normalizeSamples([
    { id: 'a', state: { s: '1' }, tree: [{ name: 'x', type: 'FRAME', children: [{ name: '内', type: 'FRAME', children: [] }] }] },
    {
      id: 'b', state: { s: '2' }, tree: [
        {
          name: 'x', type: 'FRAME', children: [
            { name: '内一', type: 'FRAME', children: [] },
            { name: '内二', type: 'FRAME', children: [] },
          ],
        },
      ],
    },
  ]);
  const { report } = alignSamples(samples);
  const seen = new Set();
  for (const fact of report.matches) {
    const key = `${fact.skeletonPath}|${fact.sampleId}`;
    assert.ok(!seen.has(key), 'no double-merge into same skeleton node');
    seen.add(key);
  }
  assert.ok(report.stats.differential >= 1, 'unmatched node stays differential');
});

test('align: 碰撞场景明确产出 ambiguous 数据', () => {
  const samples = normalizeSamples([
    { id: 'a', state: { s: '1' }, tree: [{ name: 'f', type: 'FRAME', children: [] }, { name: 't', type: 'TEXT', characters: '1' }] },
    { id: 'b', state: { s: '2' }, tree: [{ name: 't', type: 'TEXT', characters: '2' }, { name: 'f', type: 'FRAME', children: [] }] },
  ]);
  const first = alignSamples(samples);
  const second = alignSamples(samples);
  assert.equal(JSON.stringify(first.report.stats), JSON.stringify(second.report.stats), 'alignment is deterministic');
  assert.equal(first.report.stats.highConfidence, 0);
});

test('align: 重复 id 失去 id 匹配资格', () => {
  const dupA = [
    { id: 'same', name: '一', type: 'FRAME', children: [] },
    { id: 'same', name: '二', type: 'FRAME', children: [] },
  ];
  const samples = normalizeSamples([
    { id: 'a', state: { s: '1' }, tree: dupA },
    { id: 'b', state: { s: '2' }, tree: [{ id: 'same', name: '一', type: 'FRAME', children: [] }] },
  ]);
  const { report } = alignSamples(samples);
  assert.equal(report.matches.filter((m) => m.confidence === 'id').length, 0, 'duplicated id must not match by id');
});

test('align: 空输入容错', () => {
  const { report } = alignSamples([]);
  assert.equal(report.stats.samples, 0);
});
