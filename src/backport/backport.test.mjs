import test from 'node:test';
import assert from 'node:assert/strict';
import { expandStateSpaceToPage } from '../synthesis/compile-component.mjs';
import { diffForBackport } from './diff.mjs';

const source = {
  name: 'Lib',
  document: {
    id: '0:0',
    type: 'DOCUMENT',
    children: [{
      id: '0:1',
      type: 'CANVAS',
      name: 'Mother',
      children: [{
        id: '1:1',
        type: 'COMPONENT',
        name: 'Btn',
        componentKey: 'k1',
        transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
        size: { x: 200, y: 60 },
        children: [{
          id: '1:2',
          type: 'TEXT',
          name: 'Label',
          transform: { m00: 1, m01: 0, m02: 10, m10: 0, m11: 1, m12: 10 },
          size: { x: 100, y: 24 },
          textData: { characters: 'Go' },
        }],
      }],
    }],
  },
};

const stateSpace = {
  schema: 'state-space/1',
  axes: [{ name: 'S', values: ['A', 'B'] }],
};

test('expander emits a restore bundle manifest on canonical design.json', () => {
  const res = expandStateSpaceToPage(source, { stateSpace, placement: { pageName: 'P' } });
  assert.equal(res.manifest.schema, 'component-restore-bundle/1');
  assert.equal(res.manifest.sources[0].components[0].variants.length, 2);
  assert.ok(res.restorePlanSummary);
  assert.equal(res.coverage.closed, true);
});

test('diffForBackport turns a designer edit into a minimal variantRules patch with nodePath', () => {
  const before = expandStateSpaceToPage(source, { stateSpace, placement: { pageName: 'P' } }).designDoc;
  const after = structuredClone(before);
  const variant = after.document.children[0].children[0].children.find((v) => v.name === 'S=B');
  variant.children[0].textData.characters = 'Stop';
  const res = diffForBackport(before, after);
  assert.equal(res.deltaCount, 1);
  assert.deepEqual(res.candidates.stateSpacePatch.variantRules, [
    { when: { S: 'B' }, target: { name: 'Label', nodePath: 'Label' }, setCharacters: 'Stop' },
  ]);

  const again = expandStateSpaceToPage(source, {
    stateSpace: { ...stateSpace, variantRules: res.candidates.stateSpacePatch.variantRules },
    placement: { pageName: 'P' },
  }).designDoc;
  assert.equal(diffForBackport(again, after).deltaCount, 0);
});

test('diffForBackport disambiguates duplicate-named siblings via nodePath and round-trips cleanly', () => {
  const dupSource = {
    name: 'DupLib',
    document: {
      id: '0:0',
      type: 'DOCUMENT',
      children: [{
        id: '0:1',
        type: 'CANVAS',
        name: 'Mother',
        children: [{
          id: '1:1',
          type: 'COMPONENT',
          name: 'DualBtn',
          componentKey: 'k-dup',
          transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
          size: { x: 200, y: 60 },
          children: [
            { id: '1:2', type: 'TEXT', name: 'Label', textData: { characters: 'First' } },
            { id: '1:3', type: 'TEXT', name: 'Label', textData: { characters: 'Second' } },
          ],
        }],
      }],
    },
  };
  const before = expandStateSpaceToPage(dupSource, { stateSpace, placement: { pageName: 'P' } }).designDoc;
  const after = structuredClone(before);
  const variantB = after.document.children[0].children[0].children.find((v) => v.name === 'S=B');
  variantB.children[1].textData.characters = 'UpdatedSecond';

  const res = diffForBackport(before, after);
  assert.equal(res.deltaCount, 1);
  assert.deepEqual(res.candidates.stateSpacePatch.variantRules, [
    { when: { S: 'B' }, target: { name: 'Label', nodePath: 'Label#2' }, setCharacters: 'UpdatedSecond' },
  ]);

  const again = expandStateSpaceToPage(dupSource, {
    stateSpace: { ...stateSpace, variantRules: res.candidates.stateSpacePatch.variantRules },
    placement: { pageName: 'P' },
  }).designDoc;
  const roundTrippedB = again.document.children[0].children[0].children.find((v) => v.name === 'S=B');
  assert.equal(roundTrippedB.children[0].textData.characters, 'First');
  assert.equal(roundTrippedB.children[1].textData.characters, 'UpdatedSecond');
  assert.equal(diffForBackport(again, after).deltaCount, 0);
});

test('diffForBackport reports removed variants, added variants, and added nodes', () => {
  const before = expandStateSpaceToPage(source, { stateSpace, placement: { pageName: 'P' } }).designDoc;
  const after = structuredClone(before);
  const setNode = after.document.children[0].children[0];
  setNode.children = setNode.children.filter((v) => v.name !== 'S=A');
  const variantB = setNode.children.find((v) => v.name === 'S=B');
  variantB.children.push({ id: '9:9', type: 'RECTANGLE', name: 'Badge', visible: true });
  setNode.children.push({
    id: '9:10',
    type: 'COMPONENT',
    name: 'S=C',
    variantProps: { S: 'C' },
    children: [],
  });
  const res = diffForBackport(before, after);
  assert.deepEqual(res.candidates.stateSpacePatch.forbidden, [{ S: 'A' }]);
  assert.deepEqual(res.candidates.stateSpacePatch.addedVariants, [{ S: 'C' }]);
  assert.ok(res.deltas.some((d) => d.kind === 'variant-added' && d.state.S === 'C'));
  assert.ok(res.deltas.some((d) => d.kind === 'node-added' && d.path === 'Badge'));
});

test('diffForBackport delegates lint callback and fails closed when rulesDoc passed without lint', () => {
  const before = expandStateSpaceToPage(source, { stateSpace, placement: { pageName: 'P' } }).designDoc;
  assert.throws(
    () => diffForBackport(before, before, { rulesDoc: { rules: [] } }),
    /options\.lint callback is required/,
  );
  const res = diffForBackport(before, before, {
    lint: () => ({
      findings: [{ ruleId: 'R1', nodeId: '1:1', nodeName: 'Btn', waived: true, waiverReason: 'ok' }],
    }),
  });
  assert.deepEqual(res.candidates.waivedFindings, [
    { ruleId: 'R1', nodeId: '1:1', nodeName: 'Btn', reason: 'ok' },
  ]);
});
