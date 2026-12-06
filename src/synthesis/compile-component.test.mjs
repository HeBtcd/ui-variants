import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  RESTORE_BUNDLE_SCHEMA,
  checkTemplateAgainstConstraints,
  compileComponent,
  compileSynthesizedSamples,
  enumerateLegalStates,
  expandStateSpaceToPage,
} from './compile-component.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const COMPILER_CLI = path.join(HERE, 'compile-component.mjs');

function makeGenericButtonDesign() {
  return {
    name: 'Generic UI Kit',
    document: {
      id: '0:0',
      type: 'DOCUMENT',
      name: 'Generic UI Kit',
      children: [
        {
          id: '0:dependencies',
          type: 'CANVAS',
          name: '_Dependencies',
          children: [
            {
              id: '20:1',
              type: 'SYMBOL',
              name: 'Icon/Check',
              transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
              size: { x: 16, y: 16 },
              opacity: 1,
              visible: true,
              fillPaints: [],
              strokePaints: [],
              children: [
                {
                  id: '20:2',
                  type: 'VECTOR',
                  name: 'Glyph',
                  transform: { m00: 1, m01: 0, m02: 2, m10: 0, m11: 1, m12: 3 },
                  size: { x: 12, y: 10 },
                  visible: true,
                  fillPaints: [],
                  strokePaints: [{ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 1, g: 1, b: 1 } }],
                  strokeWeight: 2,
                  vectorNetwork: {
                    vertices: [{ x: 0, y: 5 }, { x: 4, y: 9 }, { x: 12, y: 1 }],
                    segments: [{ start: 0, end: 1 }, { start: 1, end: 2 }],
                  },
                },
              ],
            },
          ],
        },
        {
          id: '0:1',
          type: 'CANVAS',
          name: 'Controls',
          children: [
            {
              id: '10:1',
              type: 'SYMBOL',
              name: 'Control/ActionButton',
              transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
              size: { x: 148, y: 40 },
              opacity: 1,
              visible: true,
              cornerRadius: 8,
              stackMode: 'HORIZONTAL',
              stackSpacing: 8,
              stackPrimaryAlignItems: 'CENTER',
              stackCounterAlignItems: 'CENTER',
              stackPrimarySizing: 'FIXED',
              stackCounterSizing: 'FIXED',
              stackHorizontalPadding: 16,
              stackVerticalPadding: 10,
              stackPaddingRight: 16,
              stackPaddingBottom: 10,
              fillPaints: [{ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 0.16, g: 0.42, b: 0.94 } }],
              strokePaints: [],
              children: [
                {
                  id: '10:2',
                  type: 'INSTANCE',
                  name: 'LeadingIcon',
                  transform: { m00: 1, m01: 0, m02: 16, m10: 0, m11: 1, m12: 12 },
                  size: { x: 16, y: 16 },
                  visible: true,
                  fillPaints: [],
                  strokePaints: [],
                  componentId: '20:1',
                },
                {
                  id: '10:3',
                  type: 'TEXT',
                  name: 'Label',
                  transform: { m00: 1, m01: 0, m02: 40, m10: 0, m11: 1, m12: 10 },
                  size: { x: 76, y: 20 },
                  visible: true,
                  fillPaints: [{ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 1, g: 1, b: 1 } }],
                  strokePaints: [],
                  textData: { characters: 'Continue' },
                  fontName: { family: 'Inter', style: 'SemiBold', postscript: 'Inter-SemiBold' },
                  fontSize: 14,
                  textAlignHorizontal: 'CENTER',
                  textAlignVertical: 'CENTER',
                  textAutoResize: 'WIDTH_AND_HEIGHT',
                },
                {
                  id: '10:4',
                  type: 'ELLIPSE',
                  name: 'FocusIndicator',
                  transform: { m00: 1, m01: 0, m02: 124, m10: 0, m11: 1, m12: 16 },
                  size: { x: 8, y: 8 },
                  visible: false,
                  fillPaints: [{ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 0.98, g: 0.8, b: 0.2 } }],
                  strokePaints: [],
                },
              ],
            },
          ],
        },
      ],
    },
  };
}

function makeGenericGrammar() {
  return {
    component: 'Control/ActionButton',
    axes: [
      { name: 'Tone', values: ['Primary', 'Secondary'] },
      { name: 'Availability', values: ['Enabled', 'Disabled'] },
      { name: 'Feedback', values: ['Idle', 'Hover', 'Pressed'] },
    ],
    forbidden: [
      { Availability: 'Disabled', Feedback: ['Hover', 'Pressed'] },
    ],
    rules: [
      {
        when: { Tone: 'Secondary' },
        set: {
          fill: { r: 0.22, g: 0.25, b: 0.31, a: 1 },
          stroke: { r: 0.42, g: 0.47, b: 0.56, a: 1 },
          strokeWeight: 1,
        },
      },
      {
        when: { Availability: 'Enabled', Feedback: 'Hover' },
        set: {
          targets: {
            FocusIndicator: { visible: true },
          },
        },
      },
      {
        when: { Tone: 'Primary', Availability: 'Enabled', Feedback: 'Hover' },
        set: { fill: { r: 0.24, g: 0.5, b: 0.98, a: 1 } },
      },
      {
        when: { Tone: 'Primary', Availability: 'Enabled', Feedback: 'Pressed' },
        set: { fill: { r: 0.11, g: 0.31, b: 0.78, a: 1 } },
      },
      {
        when: { Availability: 'Disabled' },
        set: {
          opacity: 0.48,
          targets: {
            Label: { textColor: { r: 0.8, g: 0.84, b: 0.9, a: 1 } },
          },
        },
      },
    ],
    layout: {
      columns: 4,
      gapX: 24,
      gapY: 24,
      padding: 24,
    },
  };
}

function makeWildTree({ disableVisible, label, iconKey }) {
  return [
    { id: 'n:base', name: '底板', type: 'FRAME', visible: true, width: 120, height: 44, children: [] },
    {
      id: 'n:content',
      name: 'Content',
      type: 'FRAME',
      visible: true,
      x: 12,
      y: 10,
      width: 96,
      height: 24,
      layoutMode: 'HORIZONTAL',
      itemSpacing: 8,
      primaryAxisSizingMode: 'FIXED',
      counterAxisSizingMode: 'FIXED',
      primaryAxisAlignItems: 'CENTER',
      counterAxisAlignItems: 'CENTER',
      paddingLeft: 12,
      paddingRight: 12,
      paddingTop: 4,
      paddingBottom: 4,
      clipsContent: false,
      constraints: { horizontal: 'MIN', vertical: 'CENTER' },
      fills: [{ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 0.2, g: 0.4, b: 0.9 } }],
      children: [
        { id: 'n:text', name: '文案', type: 'TEXT', visible: true, x: 0, y: 0, width: 56, height: 18, characters: label, fontName: 'Inter/Regular', children: [] },
        { id: 'n:icon', name: '图标', type: 'INSTANCE', visible: true, x: 68, y: 1, width: 16, height: 16, componentKey: iconKey, children: [] },
      ],
    },
    { id: 'n:disable', name: 'Disable', type: 'FRAME', visible: disableVisible, x: 0, y: 0, width: 120, height: 44, layoutPositioning: 'ABSOLUTE', children: [] },
  ];
}

function makeWildSamples() {
  return [
    { id: 'a', state: { Availability: 'Enabled', State: 'Idle' }, tree: makeWildTree({ disableVisible: false, label: '确定', iconKey: 'icon-a' }) },
    { id: 'b', state: { Availability: 'Disabled', State: 'Idle' }, tree: makeWildTree({ disableVisible: true, label: '已满', iconKey: 'icon-b' }) },
  ];
}

function makeWildFramework() {
  return {
    schema: 'design-framework/1',
    tokens: {},
    componentGrammar: {
      components: [{
        component: '测试按钮',
        stateAxes: [
          { name: 'Availability', values: ['Enabled', 'Disabled'] },
          { name: 'State', values: ['Idle', 'Hover'] },
        ],
        legalStates: [],
        forbiddenStates: [],
        behaviorAssertions: [],
        transforms: [{ id: 't-disable', kind: 'overlay', trigger: { Availability: 'Disabled' }, target: 'Disable', operation: 'show' }],
      }],
    },
    layoutPatterns: [],
  };
}

test('enumerateLegalStates filters forbidden combinations deterministically', () => {
  const { axes, legalStates, forbiddenExcludedCount } = enumerateLegalStates(makeGenericGrammar());
  assert.equal(axes.length, 3);
  assert.equal(legalStates.length, 8);
  assert.equal(forbiddenExcludedCount, 4);
  for (const state of legalStates) {
    assert.equal(state.Availability === 'Disabled' && state.Feedback !== 'Idle', false);
  }
});

test('compileComponent synthesizes legal variants, tiles matrix directly in design.json, and validates constraints', () => {
  const baseDesign = makeGenericButtonDesign();
  const grammar = makeGenericGrammar();
  const constraints = {
    schema: 'prefab-structure-constraints/1',
    constraints: [
      {
        id: 'prefab-constraint:1',
        prefabPath: 'UI/Controls/ActionButton.prefab',
        rootName: 'ActionButton',
        requiredSlots: [
          { nodePath: 'ActionButton', role: 'layout', component: 'HorizontalLayoutGroup', source: 'component' },
          { nodePath: 'ActionButton/Label', role: 'text', component: 'TextMeshProUGUI', source: 'component' },
          { nodePath: 'ActionButton/LeadingIcon', role: 'instance', component: 'Instance', source: 'component' },
        ],
        nestedBoundaries: [
          { instanceId: '1', sourceGuid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', parentNodePath: 'ActionButton', overrideSlotCount: 0, overrideSlots: [] },
        ],
      },
    ],
  };

  const compiled = compileComponent({ baseDesign, grammar, prefabConstraints: constraints }, {
    generatedAt: '2026-12-02T00:00:00.000Z',
  });

  assert.equal(compiled.ok, true);
  assert.equal(compiled.variantCount, 8);
  assert.equal(compiled.forbiddenExcludedCount, 4);
  assert.equal(compiled.manifest.sources[0].fileKey, 'compiled-component-source');
  assert.equal(compiled.constraintCheck.ok, true);
  assert.equal(compiled.constraintCheck.matchedSlotCount, 3);

  const mainPage = compiled.designDoc.document.children.find((p) => p.id === '0:1');
  assert.equal(mainPage.children.length, 1);
  const componentSet = mainPage.children[0];
  assert.equal(componentSet.type, 'COMPONENT_SET');
  assert.equal(componentSet.children.length, 8);

  const positions = new Set();
  for (const variant of componentSet.children) {
    positions.add(`${variant.transform.m02},${variant.transform.m12}`);
    assert.ok(variant.name.includes('Tone='));
    const focus = variant.children.find((n) => n.name === 'FocusIndicator');
    if (variant.variantProps.Feedback === 'Hover') {
      assert.equal(focus.visible, true);
    } else {
      assert.equal(focus.visible, false);
    }
  }
  assert.equal(positions.size, 8, 'every variant occupies a distinct tiled cell');

  assert.equal(compiled.manifest.schema, RESTORE_BUNDLE_SCHEMA);
  assert.equal(compiled.manifest.sources[0].components[0].variants.length, 8);
  assert.equal(compiled.restorePlanSummary.schema, 'component-restore-plan/1');
  assert.equal(compiled.restorePlanSummary.dependencies, 1);
  assert.equal(compiled.restorePlanSummary.roots, 1);
  assert.equal(compiled.restorePlanSummary.variants, 8);
});

test('compileComponent fails closed when specified template is missing', () => {
  const baseDesign = makeGenericButtonDesign();
  const grammar = makeGenericGrammar();
  assert.throws(
    () => compileComponent({ baseDesign, grammar }, { templateName: 'Control/DoesNotExist' }),
    /specified template node not found/,
  );
  assert.throws(
    () => compileComponent({ baseDesign, grammar }, { templateNodeId: '999:999' }),
    /specified template node not found/,
  );
});

test('checkTemplateAgainstConstraints checks all entries and fails closed on unknown slot roles', () => {
  const baseDesign = makeGenericButtonDesign();
  const grammar = makeGenericGrammar();
  const template = baseDesign.document.children[1].children[0];

  const badConstraints = {
    schema: 'prefab-structure-constraints/1',
    constraints: [
      {
        id: 'prefab-constraint:1',
        prefabPath: 'UI/ScrollPanel.prefab',
        requiredSlots: [
          { nodePath: 'ScrollPanel/Viewport', role: 'scroll', component: 'ScrollRect', source: 'component' },
          { nodePath: 'ScrollPanel/Mask', role: 'mask', component: 'RectMask2D', source: 'component' },
          { nodePath: 'ScrollPanel/Hero', role: 'image', component: 'Image', source: 'component' },
        ],
      },
    ],
  };

  const check = checkTemplateAgainstConstraints(template, badConstraints);
  assert.equal(check.ok, false);
  assert.equal(check.missingSlots.length, 3);

  const multiConstraints = {
    schema: 'prefab-structure-constraints/1',
    constraints: [
      {
        id: 'c1',
        prefabPath: 'UI/First.prefab',
        requiredSlots: [{ nodePath: 'First/Label', role: 'text' }],
      },
      {
        id: 'c2',
        prefabPath: 'UI/Second.prefab',
        requiredSlots: [{ nodePath: 'Second/Mystery', role: 'unknown-slot-role' }],
      },
    ],
  };
  const multiCheck = checkTemplateAgainstConstraints(template, multiConstraints);
  assert.equal(multiCheck.ok, false);
  assert.equal(multiCheck.entryCount, 2);
  assert.equal(multiCheck.matchedSlotCount, 1);
  assert.equal(multiCheck.missingSlots.length, 1);
  assert.equal(multiCheck.missingSlots[0].role, 'unknown-slot-role');

  assert.throws(() => compileComponent(
    { baseDesign, grammar, prefabConstraints: badConstraints },
    { strictConstraints: true },
  ), /violates prefab constraints/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'compile-strict-cli-'));
  try {
    const designFile = path.join(tmpDir, 'design.json');
    const grammarFile = path.join(tmpDir, 'grammar.json');
    const constraintsFile = path.join(tmpDir, 'constraints.json');
    const outDir = path.join(tmpDir, 'out');
    fs.writeFileSync(designFile, JSON.stringify(baseDesign));
    fs.writeFileSync(grammarFile, JSON.stringify(grammar));
    fs.writeFileSync(constraintsFile, JSON.stringify(badConstraints));
    assert.throws(() => execFileSync(process.execPath, [
      COMPILER_CLI,
      '--design', designFile,
      '--grammar', grammarFile,
      '--constraints', constraintsFile,
      '--strict-constraints',
      '--out', outDir,
    ], { stdio: 'pipe' }));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('compileSynthesizedSamples preserves type COMPONENT and children when variant.style is present (P0-20)', () => {
  const styledSamples = makeWildSamples().map((s) => ({
    ...s,
    style: {
      cornerRadius: 10,
      fills: [{ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 0.1, g: 0.2, b: 0.3 } }],
    },
  }));
  const compiled = compileSynthesizedSamples({
    samples: styledSamples,
    framework: makeWildFramework(),
    componentName: '测试按钮',
    meta: { fileKey: 'wild-style-fixture' },
  });
  const setNode = compiled.designDoc.document.children.find((p) => p.id === '0:1').children[0];
  assert.equal(setNode.type, 'COMPONENT_SET');
  let styledCount = 0;
  for (const variant of setNode.children) {
    assert.equal(variant.type, 'COMPONENT');
    assert.ok(variant.children.length >= 3);
    if (variant.variantProps['State'] === 'Idle') {
      styledCount += 1;
      assert.equal(variant.cornerRadius, 10);
      assert.equal(variant.fillPaints[0].color.r, 0.1);
    }
  }
  assert.equal(styledCount, 2);
});

test('compileSynthesizedSamples joins multi-sample synthesis to a tiled bundle', () => {
  const compiled = compileSynthesizedSamples({
    samples: makeWildSamples(),
    framework: makeWildFramework(),
    componentName: '测试按钮',
    meta: { fileKey: 'wild-fixture' },
  }, {
    generatedAt: '2026-12-02T00:00:00.000Z',
  });

  assert.equal(compiled.ok, true);
  assert.equal(compiled.variantCount, 4);
  assert.equal(compiled.manifest.sources[0].fileKey, 'wild-fixture');
  assert.equal(compiled.manifest.sources[0].components[0].variants.length, 4);

  const propDefs = Object.values(compiled.manifest.sources[0].components[0].propDefs);
  assert.equal(propDefs.filter((p) => p.type === 'VARIANT').length, 2);
  assert.equal(propDefs.filter((p) => p.type === 'TEXT').length, 1);
  assert.equal(propDefs.filter((p) => p.type === 'INSTANCE_SWAP').length, 1);

  const setNode = compiled.designDoc.document.children.find((p) => p.id === '0:1').children[0];
  assert.equal(setNode.type, 'COMPONENT_SET');
  assert.equal(setNode.children.length, 4);

  const positions = new Set();
  const findByName = (node, name) => {
    if (node.name === name) return node;
    for (const child of node.children ?? []) {
      const found = findByName(child, name);
      if (found) return found;
    }
    return null;
  };
  for (const variant of setNode.children) {
    assert.equal(variant.type, 'COMPONENT');
    positions.add(`${variant.transform.m02},${variant.transform.m12}`);
    const disable = findByName(variant, 'Disable');
    const text = findByName(variant, '文案');
    const icon = findByName(variant, '图标');
    const content = findByName(variant, 'Content');
    assert.equal(disable.visible, variant.variantProps['Availability'] === 'Disabled');
    assert.equal(typeof icon.componentKey, 'string');
    assert.equal(content.stackMode, 'HORIZONTAL');
    assert.equal(content.stackSpacing, 8);
    assert.equal(content.stackPrimarySizing, 'FIXED');
    assert.equal(content.stackCounterAlignItems, 'CENTER');
    assert.equal(content.stackHorizontalPadding, 12);
    assert.equal(content.frameMaskDisabled, true);
    assert.equal(content.horizontalConstraint, 'MIN');
    assert.equal(content.fillPaints[0].color.r, 0.2);
    if (variant.variantProps['Availability'] === 'Enabled' && variant.variantProps['State'] === 'Idle') {
      assert.equal(text.textData.characters, '确定');
    }
    if (variant.variantProps['Availability'] === 'Disabled' && variant.variantProps['State'] === 'Idle') {
      assert.equal(text.textData.characters, '已满');
    }
  }
  assert.equal(positions.size, 4, 'synthesized variants are tiled into distinct cells');
  assert.equal(compiled.restorePlanSummary.variants, 4);
});

test('expandStateSpaceToPage delegates lint when callback provided and fails closed when rulesDoc passed without lint', () => {
  const baseDesign = makeGenericButtonDesign();
  const stateSpace = { schema: 'state-space/1', axes: [{ name: 'Tone', values: ['Primary', 'Secondary'] }] };
  assert.throws(
    () => expandStateSpaceToPage(baseDesign, { stateSpace, rulesDoc: { rules: [] } }),
    /options\.lint callback is required/,
  );
  const res = expandStateSpaceToPage(baseDesign, {
    stateSpace,
    lint: (doc) => ({
      ok: true,
      errorCount: 0,
      warningCount: 0,
      suppressedCount: 0,
      findings: [],
      checkedPages: doc.document.children.length,
    }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.lint.checkedPages, 1);
});

test('CLI compiles synthesized multi-sample, comp-doc, and design+grammar inputs into bundles', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'compile-synthesized-test-'));
  try {
    const samplesFile = path.join(tmpDir, 'samples.json');
    const frameworkFile = path.join(tmpDir, 'framework.json');
    const outBundle = path.join(tmpDir, 'bundle');
    fs.writeFileSync(samplesFile, JSON.stringify({
      componentName: '测试按钮',
      meta: { fileKey: 'wild-fixture' },
      samples: makeWildSamples(),
    }, null, 2));
    fs.writeFileSync(frameworkFile, JSON.stringify(makeWildFramework(), null, 2));

    execFileSync(process.execPath, [
      COMPILER_CLI,
      '--samples', samplesFile,
      '--framework', frameworkFile,
      '--out', outBundle,
    ], { stdio: 'pipe' });

    const manifest = JSON.parse(fs.readFileSync(path.join(outBundle, 'manifest.json'), 'utf8'));
    const designDoc = JSON.parse(fs.readFileSync(path.join(outBundle, manifest.sources[0].designPath), 'utf8'));
    const report = JSON.parse(fs.readFileSync(path.join(outBundle, 'synthesis-report.json'), 'utf8'));
    assert.equal(manifest.sources[0].components[0].variants.length, 4);
    assert.ok(report.assumptions.some((a) => String(a.detail ?? a).includes('component properties') || String(a.kind ?? '').includes('binding')));
    const canvas = designDoc.document.children.find((c) => c.id === '0:1');
    assert.equal(canvas.children[0].type, 'COMPONENT_SET');
    assert.equal(canvas.children[0].children.length, 4);

    const designFile = path.join(tmpDir, 'base-design.json');
    const grammarFile = path.join(tmpDir, 'grammar.json');
    const outDesignBundle = path.join(tmpDir, 'design-bundle');
    fs.writeFileSync(designFile, JSON.stringify(makeGenericButtonDesign(), null, 2));
    fs.writeFileSync(grammarFile, JSON.stringify(makeGenericGrammar(), null, 2));
    execFileSync(process.execPath, [
      COMPILER_CLI,
      '--design', designFile,
      '--grammar', grammarFile,
      '--out', outDesignBundle,
    ], { stdio: 'pipe' });
    const dgManifest = JSON.parse(fs.readFileSync(path.join(outDesignBundle, 'manifest.json'), 'utf8'));
    assert.equal(dgManifest.sources[0].components[0].variants.length, 8);

    const compDocFile = path.join(tmpDir, 'comp-doc.json');
    const compOut = path.join(tmpDir, 'comp-bundle');
    fs.writeFileSync(compDocFile, JSON.stringify({
      schema: 'comp-doc/1',
      fileKey: 'cli-comp-src',
      observedAt: '2026-12-02T00:00:00.000Z',
      pages: [{ id: '0:1', name: 'Components' }],
      components: [{
        key: 'comp-k',
        nodeId: '10:1',
        type: 'COMPONENT_SET',
        name: 'Btn',
        pageId: '0:1',
        propDefs: { 'State#1': { type: 'VARIANT', name: 'State', options: ['Idle', 'Hover'] } },
        variants: [
          { key: 'v1', nodeId: '10:2', name: 'State=Idle', vp: { State: 'Idle' }, exposed: [], fonts: [], clipsContent: false, tree: [] },
          { key: 'v2', nodeId: '10:3', name: 'State=Hover', vp: { State: 'Hover' }, exposed: [], fonts: [], clipsContent: false, tree: [] },
        ],
        root: null,
        deps: [],
      }],
      instanceUsage: [],
    }));
    execFileSync(process.execPath, [
      COMPILER_CLI,
      '--comp-doc', compDocFile,
      '--out', compOut,
    ], { stdio: 'pipe' });
    const compManifest = JSON.parse(fs.readFileSync(path.join(compOut, 'manifest.json'), 'utf8'));
    assert.equal(compManifest.sources[0].components[0].variants.length, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
