import test from 'node:test';
import assert from 'node:assert/strict';

import { runGate, checkOverrideAddresses } from './gate.mjs';

function makeDoc({ swap = true } = {}) {
  const button = {
    id: '40:4',
    type: 'INSTANCE',
    name: '按钮',
    componentId: '10:1',
    size: { x: 100, y: 100 },
  };
  if (swap) {
    button.symbolData = {
      symbolOverrides: [{ guidPath: { guids: [{ sessionID: 10, localID: 2 }] }, name: '底', size: { x: 30, y: 30 } }],
    };
  }
  return {
    document: {
      children: [
        {
          id: '0:dependencies',
          type: 'CANVAS',
          children: [
            {
              id: '10:1',
              type: 'SYMBOL',
              name: '按钮',
              size: { x: 100, y: 100 },
              children: [{ id: '10:2', type: 'FRAME', name: '底', size: { x: 40, y: 40 } }],
            },
            { id: '20:1', type: 'SYMBOL', name: '图形=默认', size: { x: 60, y: 60 }, children: [] },
            { id: '20:2', type: 'SYMBOL', name: '图形=高亮', size: { x: 60, y: 60 }, children: [] },
          ],
        },
        {
          id: '0:1',
          type: 'CANVAS',
          children: [
            {
              id: '50:1',
              type: 'COMPONENT_SET',
              name: '卡片',
              size: { x: 160, y: 100 },
              children: [{
                id: '50:2',
                type: 'SYMBOL',
                name: '状态=开',
                size: { x: 140, y: 40 },
                transform: { m00: 1, m01: 0, m02: 20, m10: 0, m11: 1, m12: 30 },
                children: [{ id: '50:3', type: 'TEXT', name: '标题', size: { x: 80, y: 20 } }, button],
              }],
            },
          ],
        },
      ],
    },
  };
}

const capture = (swap) => ({
  root: {
    id: '50:1',
    type: 'COMPONENT_SET',
    name: '卡片',
    children: [{
      id: '50:2',
      type: 'COMPONENT',
      name: '状态=开',
      children: [
        { id: '50:3', type: 'TEXT', name: '标题', children: [] },
        {
          id: 'I50:4;10:1',
          type: 'INSTANCE',
          name: '按钮',
          children: [{ id: 'I50:4;10:3', type: 'FRAME', name: '底', children: [] }],
        },
      ],
    }],
  },
});

test('runGate passes on a consistent export', () => {
  const result = runGate({ doc: makeDoc(), target: '50:1', capture: capture(true) });
  assert.equal(result.ok, true, JSON.stringify(result.problems));
  assert.deepEqual(result.dependencies, ['10:1']);
});

test('runGate reports a swap target missing from the dependency closure', () => {
  const doc = makeDoc();
  doc.document.children[1].children[0].children[0].children[1].symbolData = {
    symbolOverrides: [{ guidPath: { guids: [] }, overriddenSymbolID: { sessionID: 20, localID: 9 } }],
  };
  const result = runGate({ doc, target: '50:1' });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.check === 'override.swapTargetMissing'));
});

test('runGate reports a structural divergence against the live capture', () => {
  const doc = makeDoc();
  doc.document.children[0].children[0].children = [];
  const result = runGate({ doc, target: '50:1', capture: capture(true) });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((problem) => problem.check.startsWith('nameChain')));
});

test('checkOverrideAddresses reports the same address used twice', () => {
  const sample = {
    id: 'sample-1',
    tree: [{
      id: '50:4',
      type: 'INSTANCE',
      name: '按钮',
      symbolData: {
        symbolOverrides: [
          { guidPath: { guids: [{ sessionID: 10, localID: 3 }] }, name: '底', size: { x: 1, y: 1 } },
          { guidPath: { guids: [{ sessionID: 10, localID: 3 }] }, name: '底', size: { x: 2, y: 2 } },
        ],
      },
      children: [],
    }],
  };
  const problems = checkOverrideAddresses([sample], []);
  assert.ok(problems.some((problem) => problem.check === 'override.duplicateAddress'));
});

test('checkOverrideAddresses reports a swap target outside the closure', () => {
  const sample = {
    id: 'sample-1',
    tree: [{
      id: '50:4',
      type: 'INSTANCE',
      name: '按钮',
      symbolData: { symbolOverrides: [{ guidPath: { guids: [] }, overriddenSymbolID: { sessionID: 20, localID: 2 } }] },
      children: [],
    }],
  };
  assert.ok(checkOverrideAddresses([sample], []).some((problem) => problem.check === 'override.swapTargetMissing'));
});

test('checkOverrideAddresses rejects an empty guidPath, which restore cannot resolve', () => {
  const sample = {
    id: 'sample-1',
    tree: [{ id: '50:4', type: 'INSTANCE', name: '按钮', componentId: '10:1',
      symbolData: { symbolOverrides: [{ guidPath: { guids: [] }, name: '按钮', visible: false }] }, children: [] }],
  };
  assert.ok(checkOverrideAddresses([sample], []).some((problem) => problem.check === 'override.badAddress'));
});

test('checkOverrideAddresses reports a guid that is not a sublayer of the master', () => {
  const master = { id: '10:1', type: 'COMPONENT', children: [{ id: '10:2', type: 'FRAME', name: '底' }] };
  const sample = {
    id: 'sample-1',
    tree: [{ id: '50:4', type: 'INSTANCE', name: '按钮', componentId: '10:1',
      symbolData: { symbolOverrides: [
        { guidPath: { guids: [{ sessionID: 10, localID: 2 }] }, name: '底' },
        { guidPath: { guids: [{ sessionID: 99, localID: 9 }] }, name: '幽灵' },
      ] }, children: [] }],
  };
  const problems = checkOverrideAddresses([sample], [master]);
  assert.deepEqual(problems.map((problem) => problem.check), ['override.unresolved']);
  assert.equal(problems[0].name, '幽灵');
});
