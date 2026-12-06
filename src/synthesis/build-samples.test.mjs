import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSynthesisInputs, buildFrameworkFromSamples, selectTargetComponent } from './build-samples.mjs';

function makeDoc() {
  return {
    schema: 'design/1',
    document: {
      children: [
        {
          id: '0:dependencies',
          name: 'Internal Only Canvas',
          type: 'CANVAS',
          children: [
            {
              id: '10:1',
              type: 'SYMBOL',
              name: '按钮',
              size: { x: 100, y: 100 },
              children: [
                { id: '10:2', type: 'FRAME', name: '底', size: { x: 40, y: 40 } },
                { id: '10:3', type: 'INSTANCE', name: '图标', componentId: '20:1', size: { x: 40, y: 40 } },
              ],
            },
            { id: '20:1', type: 'SYMBOL', name: '图形=默认', size: { x: 60, y: 60 }, children: [
              { id: '20:9', type: 'VECTOR', name: 'Union', size: { x: 60, y: 60 } },
            ] },
            { id: '20:2', type: 'SYMBOL', name: '图形=高亮', size: { x: 60, y: 60 }, children: [
              { id: '20:8', type: 'VECTOR', name: 'Union', size: { x: 60, y: 60 } },
            ] },
          ],
        },
        {
          id: '30:1',
          name: 'Page 1',
          type: 'CANVAS',
          children: [
            {
              id: '40:1',
              type: 'COMPONENT_SET',
              name: '卡片',
              size: { x: 340, y: 150 },
              children: [
                {
                  id: '40:2',
                  type: 'SYMBOL',
                  name: '状态=开',
                  size: { x: 140, y: 40 },
                  transform: { m00: 1, m01: 0, m02: 20, m10: 0, m11: 1, m12: 30 },
                  children: [
                    { id: '40:3', type: 'TEXT', name: '标题', size: { x: 80, y: 20 }, fontName: { family: 'Inter', style: 'Bold' } },
                    {
                      id: '40:4',
                      type: 'INSTANCE',
                      name: '按钮',
                      componentId: '10:1',
                      size: { x: 100, y: 100 },
                      symbolData: {
                        symbolOverrides: [
                          { guidPath: { guids: [{ sessionID: 10, localID: 3 }] }, overriddenSymbolID: { sessionID: 20, localID: 2 }, name: '图标' },
                          { guidPath: { guids: [{ sessionID: 10, localID: 2 }] }, name: '底', size: { x: 32, y: 32 } },
                        ],
                      },
                    },
                  ],
                },
                {
                  id: '40:5',
                  type: 'SYMBOL',
                  name: '状态=关',
                  size: { x: 140, y: 40 },
                  transform: { m00: 1, m01: 0, m02: 180, m10: 0, m11: 1, m12: 30 },
                  children: [
                    { id: '40:6', type: 'TEXT', name: '标题', size: { x: 80, y: 20 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  };
}

test('selectTargetComponent resolves by id and by unique name', () => {
  const doc = makeDoc();
  assert.equal(selectTargetComponent(doc, '40:1').component.name, '卡片');
  assert.equal(selectTargetComponent(doc, '卡片').component.id, '40:1');
  const missing = selectTargetComponent(doc, '不存在');
  assert.equal(missing.ok, false);
  assert.match(missing.errors[0], /no component matches/);
});

test('buildSynthesisInputs closes over nested masters and keeps master geometry verbatim', () => {
  const built = buildSynthesisInputs({ doc: makeDoc(), target: '40:1' });
  const ids = built.dependencyNodes.map((node) => node.id);
  assert.deepEqual(ids, ['10:1', '20:1', '20:2']);
  assert.equal(built.samples.length, 2);
  assert.deepEqual(built.unresolvedMasters, []);
  const button = built.samples[0].tree.find((node) => node.type === 'INSTANCE');
  assert.equal(button.children[0].size.x, 40);
});

test('buildSynthesisInputs keeps the outer instance overrides exactly as exported', () => {
  const doc = makeDoc();
  const exported = doc.document.children[1].children[0].children[0].children[1].symbolData.symbolOverrides;
  const built = buildSynthesisInputs({ doc, target: '40:1' });
  const button = built.samples[0].tree.find((node) => node.type === 'INSTANCE');
  assert.deepEqual(button.symbolData.symbolOverrides, exported);
});

test('buildSynthesisInputs drops spec-level overrides on instances nested in an instance', () => {
  const doc = makeDoc();
  const nestedInMaster = doc.document.children[0].children[0].children[1];
  nestedInMaster.symbolData = { symbolOverrides: [{ guidPath: { guids: [{ sessionID: 20, localID: 9 }] }, name: 'Union', visible: false }] };
  const built = buildSynthesisInputs({ doc, target: '40:1' });
  const button = built.samples[0].tree.find((node) => node.type === 'INSTANCE');
  const nested = button.children.find((node) => node.type === 'INSTANCE');
  assert.equal(nested.symbolData, undefined);
  const master = built.dependencyNodes.find((node) => node.id === '10:1');
  assert.ok(master.children[1].symbolData, 'the dependency master keeps its own overrides');
});

test('buildSynthesisInputs normalises wire fonts and drops undefined bindings', () => {
  const built = buildSynthesisInputs({ doc: makeDoc(), target: '40:1' });
  const text = built.samples[0].tree.find((node) => node.type === 'TEXT');
  assert.equal(text.fontName, 'Inter/Bold');
  assert.equal(text.bindings, undefined);
});

test('buildFrameworkFromSamples derives axes and padding from the observed grid', () => {
  const built = buildSynthesisInputs({ doc: makeDoc(), target: '40:1' });
  const framework = buildFrameworkFromSamples(built);
  const grid = framework.componentGrammar.components[0].layout;
  assert.equal(grid.columns, 2);
  assert.equal(grid.paddingX, 20);
  assert.equal(grid.paddingY, 30);
  assert.equal(grid.gapX, 20);
  assert.deepEqual(framework.componentGrammar.components[0].stateAxes.map((axis) => axis.name), ['状态']);
});

test('buildSynthesisInputs respects sampleLimit', () => {
  const built = buildSynthesisInputs({ doc: makeDoc(), target: '40:1', sampleLimit: 1 });
  assert.equal(built.samples.length, 1);
});
