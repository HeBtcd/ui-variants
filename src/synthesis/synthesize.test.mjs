import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { synthesizeComponentSet } from './synthesize.mjs';
import { hashValue, validateCompDoc } from '../shared.mjs';

const here = dirname(fileURLToPath(import.meta.url));

function frameworkEntry(overrides = {}) {
  return {
    component: '测试按钮',
    stateAxes: [
      { name: 'Availability', values: ['Enabled', 'Disabled'] },
      { name: 'State', values: ['Idle', 'Hover'] },
    ],
    legalStates: [],
    forbiddenStates: [],
    behaviorAssertions: [],
    transforms: [],
    ...overrides,
  };
}

function frameworkOf(entry) {
  return {
    schema: 'design-framework/1',
    tokens: {},
    componentGrammar: { components: [entry] },
    layoutPatterns: [],
  };
}

function wildTree({ disableVisible, label, iconKey }) {
  return [
    { id: 'n:base', name: '底板', type: 'FRAME', visible: true, children: [] },
    {
      id: 'n:content', name: 'Content', type: 'FRAME', visible: true, children: [
        { id: 'n:text', name: '文案', type: 'TEXT', visible: true, characters: label, fontName: 'F/Regular', children: [] },
        { id: 'n:icon', name: '图标', type: 'INSTANCE', visible: true, componentKey: iconKey, children: [] },
      ],
    },
    { id: 'n:disable', name: 'Disable', type: 'FRAME', visible: disableVisible, layoutPositioning: 'ABSOLUTE', children: [] },
  ];
}

test('synthesize: show/hide + replace-text + swap-instance 全链路合成', () => {
  const result = synthesizeComponentSet({
    samples: [
      { id: 'a', state: { Availability: 'Enabled', State: 'Idle' }, tree: wildTree({ disableVisible: false, label: '确定', iconKey: 'icon-a' }) },
      { id: 'b', state: { Availability: 'Disabled', State: 'Idle' }, tree: wildTree({ disableVisible: true, label: '已满', iconKey: 'icon-b' }) },
    ],
    framework: frameworkOf(frameworkEntry({
      transforms: [{ id: 't-disable', kind: 'overlay', trigger: { Availability: 'Disabled' }, target: 'Disable', operation: 'show' }],
    })),
    componentName: '测试按钮',
  });

  assert.equal(result.ok, true, JSON.stringify(result.validation));
  assert.equal(result.component.variants.length, 4);

  const propDefs = Object.values(result.component.propDefs);
  assert.equal(propDefs.filter((p) => p.type === 'VARIANT').length, 2);
  assert.equal(propDefs.filter((p) => p.type === 'TEXT').length, 1);
  assert.equal(propDefs.filter((p) => p.type === 'INSTANCE_SWAP').length, 1);

  const ops = result.operators.map((o) => o.op);
  assert.ok(ops.includes('replace-text'));
  assert.ok(ops.includes('swap-instance'));
  assert.ok(ops.includes('overlay-layer') || ops.includes('show-hide'));

  for (const variant of result.component.variants) {
    const disable = variant.tree.find((n) => n.name === 'Disable');
    const text = variant.tree.find((n) => n.name === 'Content').children.find((n) => n.type === 'TEXT');
    const icon = variant.tree.find((n) => n.name === 'Content').children.find((n) => n.type === 'INSTANCE');
    if (variant.vp['Availability'] === 'Disabled') assert.equal(disable.visible, true, variant.name);
    else assert.equal(disable.visible, false, variant.name);
    if (variant.vp['Availability'] === 'Enabled' && variant.vp['State'] === 'Idle') assert.equal(text.characters, '确定');
    if (variant.vp['Availability'] === 'Disabled' && variant.vp['State'] === 'Idle') assert.equal(text.characters, '已满');
    const textProp = propDefs.find((p) => p.type === 'TEXT').name;
    const swapProp = propDefs.find((p) => p.type === 'INSTANCE_SWAP').name;
    assert.equal(text.bindings.characters, textProp);
    assert.equal(icon.bindings.component, swapProp);
  }

  assert.deepEqual(result.component.deps.map((d) => d.key).sort(), ['icon-a', 'icon-b']);
});

test('synthesize: 非法状态（forbiddenStates）不生成', () => {
  const result = synthesizeComponentSet({
    samples: [
      { id: 'a', state: { Availability: 'Enabled', State: 'Idle' }, tree: wildTree({ disableVisible: false, label: 'x', iconKey: 'i' }) },
    ],
    framework: frameworkOf(frameworkEntry({
      forbiddenStates: [{ values: { Availability: 'Disabled', State: 'Hover' } }],
    })),
    componentName: '测试按钮',
  });
  assert.equal(result.component.variants.length, 3, '2x2 minus 1 forbidden');
  for (const variant of result.component.variants) {
    const isForbidden = variant.vp['Availability'] === 'Disabled' && variant.vp['State'] === 'Hover';
    assert.equal(isForbidden, false, `forbidden state generated: ${variant.name}`);
  }
});

test('synthesize: legalStates 非空时严格按 legalStates 生成', () => {
  const result = synthesizeComponentSet({
    samples: [
      { id: 'a', state: { Availability: 'Enabled', State: 'Idle' }, tree: wildTree({ disableVisible: false, label: 'x', iconKey: 'i' }) },
    ],
    framework: frameworkOf(frameworkEntry({
      legalStates: [
        { id: 'only-one', values: { Availability: 'Enabled', State: 'Idle' } },
        { id: 'only-two', values: { Availability: 'Disabled', State: 'Hover' } },
      ],
    })),
    componentName: '测试按钮',
  });
  assert.equal(result.component.variants.length, 2);
});

test('synthesize: 低置信（positional-only）合并不推断 binding，且数据化记录', () => {
  const mk = (label) => [
    { name: 'Content', type: 'FRAME', visible: true, children: [{ name: '文案', type: 'TEXT', visible: true, characters: label, children: [] }] },
  ];
  const result = synthesizeComponentSet({
    samples: [
      { id: 'a', state: { Availability: 'Enabled', State: 'Idle' }, tree: mk('确定') },
      { id: 'b', state: { Availability: 'Disabled', State: 'Idle' }, tree: mk('已满') },
    ],
    framework: frameworkOf(frameworkEntry()),
    componentName: '测试按钮',
  });
  assert.equal(result.operators.filter((o) => o.op === 'replace-text').length, 0, 'positional-only must not lift text binding');
  assert.ok(result.assumptions.some((a) => a.kind === 'low-confidence-not-lifted'), 'low confidence is data-fied');
  assert.ok(result.alignment.lowConfidence.length > 0, 'positional matches data-fied in alignment report');
  assert.equal(Object.values(result.component.propDefs).filter((p) => p.type === 'TEXT').length, 0);
});

test('synthesize: 输出可被 validateCompDoc 解析', () => {
  const result = synthesizeComponentSet({
    samples: [
      { id: 'a', state: { Availability: 'Enabled', State: 'Idle' }, tree: wildTree({ disableVisible: false, label: '确定', iconKey: 'icon-a' }) },
      { id: 'b', state: { Availability: 'Disabled', State: 'Idle' }, tree: wildTree({ disableVisible: true, label: '已满', iconKey: 'icon-b' }) },
    ],
    framework: frameworkOf(frameworkEntry()),
    componentName: '测试按钮',
  });
  const reparsed = validateCompDoc(result.doc);
  assert.equal(reparsed.ok, true, JSON.stringify(reparsed.errors));
  assert.equal(result.validation.ok, true);
});

test('synthesize: 确定性——同输入两次合成逐字节一致', () => {
  const input = {
    samples: [
      { id: 'a', state: { Availability: 'Enabled', State: 'Idle' }, tree: wildTree({ disableVisible: false, label: '确定', iconKey: 'icon-a' }) },
      { id: 'b', state: { Availability: 'Disabled', State: 'Idle' }, tree: wildTree({ disableVisible: true, label: '已满', iconKey: 'icon-b' }) },
    ],
    framework: frameworkOf(frameworkEntry()),
    componentName: '测试按钮',
  };
  const first = synthesizeComponentSet(input);
  const second = synthesizeComponentSet(input);
  assert.equal(hashValue(first.doc), hashValue(second.doc));
});

test('synthesize: 无 grammar 输入时只生成观测状态并记 assumption', () => {
  const result = synthesizeComponentSet({
    samples: [
      { id: 'a', state: { s: '1' }, tree: wildTree({ disableVisible: false, label: 'x', iconKey: 'i' }) },
    ],
    framework: null,
    componentName: '测试按钮',
  });
  assert.equal(result.component.variants.length, 1);
  assert.ok(result.assumptions.some((a) => a.kind === 'no-grammar'));
});

test('synthesize: 样本命中 forbidden -> fault 数据化', () => {
  const result = synthesizeComponentSet({
    samples: [
      { id: 'a', state: { Availability: 'Disabled', State: 'Hover' }, tree: wildTree({ disableVisible: true, label: 'x', iconKey: 'i' }) },
    ],
    framework: frameworkOf(frameworkEntry({
      forbiddenStates: [{ values: { Availability: 'Disabled', State: 'Hover' } }],
    })),
    componentName: '测试按钮',
  });
  assert.ok(result.faults.some((f) => f.kind === 'forbidden-sample-state'));
});

test('synthesize: 用 fixtures/comp-doc.sample.json 野生化后回归合成', () => {
  const fixture = JSON.parse(readFileSync(join(here, '../../fixtures/comp-doc.sample.json'), 'utf8'));
  const comp = fixture.components[0];
  const strip = (node) => {
    const out = { ...node };
    delete out.id;
    delete out.bindings;
    out.children = (node.children || []).map(strip);
    return out;
  };
  const samples = comp.variants.map((variant, index) => ({
    id: `wild-${index}`,
    state: { ...variant.vp },
    tree: variant.tree.map(strip),
  }));
  const entry = {
    component: comp.name,
    stateAxes: [
      { name: 'Availability', values: ['Enabled', 'Disabled'] },
      { name: 'State', values: ['Idle', 'Hover'] },
    ],
    legalStates: [],
    forbiddenStates: [],
    behaviorAssertions: [],
    transforms: [
      { id: 't-hover', kind: 'overlay', trigger: { State: 'Hover' }, target: 'Hover', operation: 'show' },
      { id: 't-disable', kind: 'overlay', trigger: { Availability: 'Disabled' }, target: 'Disable', operation: 'show' },
    ],
  };
  const result = synthesizeComponentSet({
    samples,
    framework: frameworkOf(entry),
    componentName: comp.name,
  });
  assert.equal(result.ok, true, JSON.stringify(result.validation));
  assert.equal(result.component.variants.length, 4);
  for (const variant of result.component.variants) {
    const names = variant.tree.map((n) => n.name);
    for (const expected of ['Content', 'Hover', 'Disable']) {
      assert.ok(names.includes(expected), `${variant.name} missing layer ${expected}`);
    }
    const hover = variant.tree.find((n) => n.name === 'Hover');
    const disable = variant.tree.find((n) => n.name === 'Disable');
    const expectHover = variant.vp['State'] === 'Hover' && variant.vp['Availability'] !== 'Disabled';
    assert.equal(hover.visible, expectHover, `${variant.name} hover`);
    assert.equal(disable.visible, variant.vp['Availability'] === 'Disabled', `${variant.name} disable`);
  }
  assert.ok(result.faults.some((f) => f.kind === 'transform-evidence-conflict'), 'conflict data-fied');
});
