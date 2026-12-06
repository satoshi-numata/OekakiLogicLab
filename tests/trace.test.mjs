// Unit tests of replaying a recorded trace (pure TypeScript, loaded by Node's type stripping).
// Run with `node --test tests/trace.test.mjs`. The trace below is a synthetic record, not reasoning.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decisionMap, explanationOf, linesOf, operationsOf, snapshotAt, tagEntries, usedLayers } from '../ui/src/trace.ts';

test('replay: operations in order, tags and partway through a step; API v7 explain entries are left out', () => {
  const step = (stepIndex, operations, extra = {}) => ({
    stepIndex, beforeRevision: stepIndex - 1, afterRevision: stepIndex, pluginId: 'a', pluginVersion: '1', line: null, operations,
    assignments: operations.filter(o => o.op === 'cell').map(({ x, y, state }) => ({ x, y, state })), alreadyKnown: [],
    explanation: [...new Set(operations.flatMap(o => (o.reason ? [o.reason] : [])))].join('\n'), ...extra,
  });
  const trace = {
    schemaVersion: 1, strategy: 's', engineVersion: '0.5.0', apiVersion: 8,
    puzzle: { width: 3, height: 1, rowClues: [[1]], columnClues: [[1], [], []], initialCells: [] },
    plugins: [{ pluginId: 'a', version: '1', artifactHash: 'sha256:a' }], limits: {}, initialBoard: ['...'], initialTags: [{ x: 2, y: 0, layer: 1, tag: 'start' }],
    status: 'STALLED', termination: null,
    steps: [
      step(1, [{ op: 'tag', x: 0, y: 0, layer: 0, tag: '1', reason: 'left' }, { op: 'explain', text: 'v7' }, { op: 'tag', x: 0, y: 0, layer: 1, tag: '1', reason: 'left' }]),
      step(2, [{ op: 'cell', x: 0, y: 0, state: 'black' }, { op: 'tag', x: 0, y: 0, layer: 0, tag: null }, { op: 'cell', x: 1, y: 0, state: 'white' }],
        { line: { axis: 'row', index: 0 } }),
    ],
  };
  assert.deepEqual([...snapshotAt(trace, 0).tags], [['2,0,1', 'start']]);
  assert.deepEqual([...snapshotAt(trace, 1).tags].sort(), [['0,0,0', '1'], ['0,0,1', '1'], ['2,0,1', 'start']]);
  assert.deepEqual(snapshotAt(trace, 2, 1).rows, ['#..'], 'one write of step 2');
  assert.equal(snapshotAt(trace, 2, 1).tags.get('0,0,0'), '1');
  assert.equal(snapshotAt(trace, 2, 2).tags.get('0,0,0'), undefined, 'the second write cleared the tag');
  assert.deepEqual(snapshotAt(trace, 2).rows, ['#x.']);
  assert.deepEqual(snapshotAt(trace, 2, 0).rows, ['...'], 'no write of step 2 yet');
  assert.deepEqual(tagEntries(snapshotAt(trace, 2).tags), [{ x: 0, y: 0, layer: 1, tag: '1' }, { x: 2, y: 0, layer: 1, tag: 'start' }]);
  assert.deepEqual([...usedLayers(snapshotAt(trace, 2).tags)], [1]);
  assert.equal(explanationOf(trace.steps[0]), 'left');
  assert.deepEqual(operationsOf(trace.steps[0]).map(o => o.layer), [0, 1], 'the v7 explain entry is not an operation');
  assert.equal(snapshotAt(trace, 1, 2).tags.get('0,0,1'), '1', 'the second write of step 1 skips the explain entry');
  assert.deepEqual(linesOf(trace.steps[1]), [{ axis: 'row', index: 0 }]);
  assert.deepEqual(linesOf(trace.steps[0]), []);
});

test('decision map: the step and plugin that decided each cell; cells known at the start are step 0', () => {
  const trace = {
    puzzle: { width: 2, height: 1 }, initialBoard: ['x.'],
    steps: [{ stepIndex: 1, pluginId: 'a', assignments: [{ x: 1, y: 0, state: 'black' }] }],
  };
  assert.deepEqual(decisionMap(trace), { step: [[0, 1]], plugin: [[null, 'a']] });
  assert.deepEqual(decisionMap({ ...trace, steps: [] }), { step: [[0, null]], plugin: [[null, null]] });
});
