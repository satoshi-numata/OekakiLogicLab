// Unit tests of the experiment design and statistics modules (pure TypeScript, loaded by Node's type stripping).
// Run with `node --test tests/experiment-analysis.test.mjs`. Runs below are synthetic records, not reasoning.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  analyzeCombinations, analyzeOrders, canonicalJson, conditionsCsv, median, outcomeOf, runsCsv, summarize, summarizeTrace, unknownFrequency,
} from '../ui/src/experiment/analysis.ts';
import { buildConditions, conditionCount, permutations, random, randomPictures } from '../ui/src/experiment/design.ts';

const ref = id => ({ pluginId: id, version: '1', artifactHash: 'sha256:' + id });
const plugins = ['a', 'b', 'c'].map(ref);
const ids = c => c.deductions.map(p => p.pluginId);

test('designs: sizes, baseline and order inside conditions', () => {
  for (const kind of ['single', 'ablation', 'subsets', 'orders']) {
    const conditions = buildConditions(kind, plugins);
    assert.equal(conditions.length, conditionCount(kind, 3), kind);
    assert.equal(conditions.filter(c => c.baseline).length, 1, kind);
    assert.equal(new Set(conditions.map(c => c.id)).size, conditions.length, kind);
  }
  assert.deepEqual(buildConditions('single', plugins).map(ids), [[], ['a'], ['b'], ['c']]);
  assert.deepEqual(buildConditions('ablation', plugins).map(ids), [['a', 'b', 'c'], ['b', 'c'], ['a', 'c'], ['a', 'b']]);
  const addition = buildConditions('addition', plugins, { base: ['c'] });
  assert.deepEqual(addition.map(ids), [['c'], ['a', 'c'], ['b', 'c']]); // candidate order is kept
  assert.equal(conditionCount('addition', 3, { base: ['c'] }), 3);
  assert.deepEqual(buildConditions('subsets', plugins).map(ids),
    [[], ['a'], ['b'], ['c'], ['a', 'b'], ['a', 'c'], ['b', 'c'], ['a', 'b', 'c']]);
  const orders = buildConditions('orders', plugins);
  assert.deepEqual(orders[0].deductions.map(p => p.pluginId), ['a', 'b', 'c']);
  assert.equal(new Set(orders.map(c => ids(c).join())).size, 6);
});

test('designs: limits and errors', () => {
  assert.throws(() => buildConditions('single', [ref('a'), ref('a')]), /複数回/);
  assert.throws(() => buildConditions('subsets', Array.from({ length: 13 }, (_, i) => ref('p' + i))), /12 個まで/);
  assert.throws(() => buildConditions('orders', Array.from({ length: 8 }, (_, i) => ref('p' + i))), /抽出数/);
  assert.throws(() => buildConditions('addition', plugins, { base: ['z'] }), /候補にありません/);
  const eight = Array.from({ length: 8 }, (_, i) => ref('p' + i));
  const sampled = buildConditions('orders', eight, { sample: 20, seed: 7 });
  assert.equal(sampled.length, 20);
  assert.equal(new Set(sampled.map(c => ids(c).join())).size, 20);
  assert.deepEqual(buildConditions('orders', eight, { sample: 20, seed: 7 }).map(ids), sampled.map(ids), 'same seed, same orders');
  assert.notDeepEqual(buildConditions('orders', eight, { sample: 20, seed: 8 }).map(ids), sampled.map(ids));
});

test('seeded generator and pictures are reproducible', () => {
  const r = random(20261205);
  const values = [r(), r(), r()];
  assert.ok(values.every(v => v >= 0 && v < 1));
  const again = random(20261205);
  assert.deepEqual([again(), again(), again()], values);
  assert.deepEqual(randomPictures(3, 2, 4, 3, 0.5), randomPictures(3, 2, 4, 3, 0.5));
  assert.equal(randomPictures(3, 2, 4, 3, 0.5)[0].length, 3);
  assert.equal([...permutations([1, 2, 3, 4])].length, 24);
});

// ---- statistics on synthetic runs ----------------------------------------------------------

const puzzle = (id, w = 2, h = 1) => ({ id, title: id.toUpperCase(), tags: [], hash: 'sha256:' + id, body: { width: w, height: h, rowClues: [], columnClues: [], initialCells: [] } });
function definition(kind, conditions, puzzles = [puzzle('p'), puzzle('q')]) {
  return {
    format: 'oekaki-logic-lab-experiment', schemaVersion: 1, title: 't', design: { kind, plugins }, puzzles, conditions,
    completion: null, strategy: null, limits: { maxSteps: null, maxDeductionsPerCall: 1, perCallMs: null, runMs: null }, watchdogMs: 1, compiler: 'x',
  };
}
function run(conditionId, puzzleId, status, known = status === 'SOLVED' ? 2 : 0, extra = {}) {
  return {
    conditionId, puzzleId, status, code: '', steps: known, initialKnown: 0, known, total: 2, computeMs: 1, contributions: [], statistics: [],
    finalRows: [known === 2 ? '#x' : known === 1 ? '#.' : '..'], conditionHash: '', traceHash: '', ...extra,
  };
}

test('outcomes keep stalls, abnormal ends and limits apart', () => {
  assert.equal(outcomeOf('SOLVED'), 'solved');
  assert.equal(outcomeOf('STALLED'), 'stalled');
  assert.equal(outcomeOf('TIMEOUT'), 'limit');
  assert.equal(outcomeOf('LIMIT_REACHED'), 'limit');
  for (const s of ['INVALID_DEDUCTION', 'CONTRADICTION', 'PLUGIN_ERROR', 'INVALID_INPUT']) assert.equal(outcomeOf(s), 'abnormal');
  assert.equal(median([3, 1, 2, 10]), 2.5);
});

test('summary: counts and differences from the baseline', () => {
  const conditions = buildConditions('ablation', plugins);
  const def = definition('ablation', conditions);
  const runs = [
    run('full', 'p', 'SOLVED', 2, { verification: { status: 'PROVEN' } }), run('full', 'q', 'STALLED', 1),
    run('drop:a', 'p', 'STALLED', 1), run('drop:a', 'q', 'SOLVED'),
    run('drop:b', 'p', 'PLUGIN_ERROR'), run('drop:b', 'q', 'TIMEOUT'),
    run('drop:c', 'p', 'SOLVED'), // q not run yet
  ];
  const s = summarize(def, runs);
  assert.equal(s.planned, 8);
  assert.equal(s.complete, 7);
  assert.equal(s.baseline.condition.id, 'full');
  const full = s.conditions[0];
  assert.deepEqual(full.outcomes, { solved: 1, stalled: 1, abnormal: 0, limit: 0, cancelled: 0 });
  assert.equal(full.solvedRate, 0.5);
  assert.equal(full.knownRate, 0.75);
  assert.equal(full.verifiedSolved, 1);
  assert.equal(full.verification.notChecked, 1);
  assert.deepEqual(s.deltas.get('drop:a'), { solved: 0, knownRate: 0, abnormal: 0, gained: ['q'], lost: ['p'] });
  assert.deepEqual(s.deltas.get('drop:b'), { solved: -1, knownRate: -0.75, abnormal: 1, gained: [], lost: ['p'] });
  assert.equal(s.deltas.get('drop:c').solved, 0, 'only puzzles run under both conditions are compared');
  const csv = conditionsCsv(s).trim().split('\n');
  assert.equal(csv.length, 5);
  assert.match(csv[2], /^drop:a,全集合 − a,0,2,2,2,1,1,0,0,0,0\.500000,.*,q,p$/);
});

test('combinations: observed minimal sets, essential plugins, non-monotone pairs', () => {
  const conditions = buildConditions('subsets', plugins);
  const def = definition('subsets', conditions);
  const solved = { p: [['a', 'b'], ['a', 'b', 'c'], ['c']], q: [['a'], ['a', 'c']] };
  const runs = conditions.flatMap(c => ['p', 'q'].map(pid => {
    const set = ids(c).join();
    return run(c.id, pid, solved[pid].some(s => s.join() === set) ? 'SOLVED' : 'STALLED');
  }));
  const a = analyzeCombinations(def, runs);
  const p = a.perPuzzle.find(x => x.puzzleId === 'p').family;
  assert.deepEqual(p.minimal, [['c'], ['a', 'b']]);
  assert.equal(p.smallest, 1);
  assert.deepEqual(p.essential, []);
  const q = a.perPuzzle.find(x => x.puzzleId === 'q').family;
  assert.deepEqual(q.minimal, [['a']]);
  assert.deepEqual(q.essential, ['a']);
  // {a} solves q but {a,b} does not: reported, never pruned.
  assert.ok(a.nonMonotone.some(n => n.puzzleId === 'q' && n.subset.join() === 'a' && n.superset.join() === 'a,b'));
  assert.ok(a.nonMonotone.some(n => n.puzzleId === 'p' && n.subset.join() === 'c' && n.superset.join() === 'a,c'));
  assert.equal(a.corpus.best, 1);
  assert.deepEqual(a.corpus.family.minimal, [['a'], ['c']]);
  // An untested set is never inferred: without the {a,b} and {c} runs only the full set is known to solve p.
  const partial = analyzeCombinations(def, runs.filter(r => r.conditionId !== 'set:a+b' && r.conditionId !== 'set:c'));
  assert.deepEqual(partial.perPuzzle.find(x => x.puzzleId === 'p').family.minimal, [['a', 'b', 'c']]);
  assert.equal(partial.corpus.tested, 6);
});

test('orders: distinct results and first place', () => {
  const conditions = buildConditions('orders', plugins.slice(0, 2));
  const def = definition('orders', conditions);
  const runs = [
    run(conditions[0].id, 'p', 'SOLVED'), run(conditions[1].id, 'p', 'SOLVED'),
    run(conditions[0].id, 'q', 'STALLED', 1), run(conditions[1].id, 'q', 'STALLED', 0),
  ];
  const o = analyzeOrders(def, runs);
  assert.equal(o.invariant, 1);
  assert.deepEqual(o.perPuzzle.map(x => x.finals), [1, 2]);
  assert.deepEqual(o.firstPlace.map(f => [f.pluginId, f.runs, f.solved]), [['a', 2, 1], ['b', 2, 1], ['c', 0, 0]]);
});

test('traces: summaries, unknown cells, canonical JSON and CSV escaping', () => {
  const trace = {
    schemaVersion: 1, strategy: 's', engineVersion: 'e', apiVersion: 2,
    puzzle: { width: 3, height: 1, rowClues: [[1]], columnClues: [[1], [], []], initialCells: [] },
    plugins: [ref('a'), ref('b')], limits: {}, initialBoard: ['..x'], status: 'STALLED', termination: { code: 'stalled' },
    steps: [{ stepIndex: 1, pluginId: 'b', pluginVersion: '1', assignments: [{ x: 0, y: 0, state: 'filled' }], alreadyKnown: [], evidence: { cells: [], lines: [], explanation: '' } }],
  };
  const s = summarizeTrace(trace);
  assert.deepEqual(s.finalRows, ['#.x']);
  assert.equal(s.initialKnown, 1);
  assert.equal(s.known, 2);
  assert.deepEqual(s.contributions, [{ pluginId: 'a', steps: 0, cells: 0, filled: 0 }, { pluginId: 'b', steps: 1, cells: 1, filled: 1 }]);
  const freq = unknownFrequency([{ finalRows: ['#.x'] }, { finalRows: ['..x'] }, { finalRows: null }], 3, 1);
  assert.deepEqual(freq, { counts: [[1, 2, 0]], runs: 2 });
  assert.equal(canonicalJson({ b: 1, a: [{ d: null, c: 'x' }], u: undefined }), '{"a":[{"c":"x","d":null}],"b":1}');
  const def = definition('compare', [{ id: 'c1', label: 'x, "quoted"', deductions: [ref('a')], baseline: true }], [puzzle('p')]);
  const csv = runsCsv(def, [run('c1', 'p', 'SOLVED')]).split('\n');
  assert.match(csv[1], /^c1,"x, ""quoted""",1,a,p,P,/);
  assert.ok(csv[0].endsWith('a:steps,a:cells,a:filled,b:steps,b:cells,b:filled,c:steps,c:cells,c:filled'));
  assert.ok(csv[1].endsWith(',0,0,0,,,,,,'), 'plugins outside the condition are blank, not zero');
});

test('replay: operations in order, tags, partway through a step, and steps recorded before operations', async () => {
  const { explanationOf, linesOf, operationsOf, snapshotAt, tagEntries, usedLayers } = await import('../ui/src/trace.ts');
  const step = (stepIndex, operations, extra = {}) => ({
    stepIndex, beforeRevision: stepIndex - 1, afterRevision: stepIndex, pluginId: 'a', pluginVersion: '1', line: null, operations,
    assignments: operations.filter(o => o.op === 'cell').map(({ x, y, state }) => ({ x, y, state })), alreadyKnown: [],
    explanation: operations.filter(o => o.op === 'explain').map(o => o.text).join('\n'), ...extra,
  });
  const trace = {
    schemaVersion: 1, strategy: 's', engineVersion: '0.3.0', apiVersion: 5,
    puzzle: { width: 3, height: 1, rowClues: [[1]], columnClues: [[1], [], []], initialCells: [] },
    plugins: [ref('a')], limits: {}, initialBoard: ['...'], initialTags: [{ x: 2, y: 0, layer: 1, tag: 'start' }],
    status: 'STALLED', termination: null,
    steps: [
      step(1, [{ op: 'tag', x: 0, y: 0, layer: 0, tag: '1' }, { op: 'explain', text: 'left' }, { op: 'tag', x: 0, y: 0, layer: 1, tag: '1' }]),
      step(2, [{ op: 'cell', x: 0, y: 0, state: 'filled' }, { op: 'tag', x: 0, y: 0, layer: 0, tag: null }, { op: 'cell', x: 1, y: 0, state: 'empty' }],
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
  assert.deepEqual(linesOf(trace.steps[1]), [{ axis: 'row', index: 0 }]);

  // A step of engine 0.2 (plugin API v4): assignments and evidence, no operations.
  const old = { stepIndex: 1, pluginId: 'a', pluginVersion: '1', assignments: [{ x: 1, y: 0, state: 'filled' }], alreadyKnown: [],
    evidence: { cells: [], lines: [{ axis: 'column', index: 1 }], explanation: 'old' } };
  assert.deepEqual(operationsOf(old), [{ op: 'cell', x: 1, y: 0, state: 'filled' }, { op: 'explain', text: 'old' }]);
  assert.equal(explanationOf(old), 'old');
  assert.deepEqual(linesOf(old), [{ axis: 'column', index: 1 }]);
  assert.deepEqual(snapshotAt({ ...trace, initialTags: undefined, steps: [old] }, 1).rows, ['.#.']);
});
