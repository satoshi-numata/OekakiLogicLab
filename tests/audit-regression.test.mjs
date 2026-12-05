// Phase 5 audit regressions on the page side. Run with `node --test tests/audit-regression.test.mjs`.
// Pure modules are loaded by Node's type stripping. The run controller uses TypeScript parameter properties,
// which strip-only mode cannot load, so it is bundled with esbuild (a dev dependency) first.
// Everything below uses synthetic records and fake Workers; no plugin runs and no cell is deduced.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { finalRowsOf, summarizeTrace } from '../ui/src/experiment/analysis.ts';
import { boardAt, countKnown, hostTermination, isTerminal } from '../ui/src/trace.ts';
import { importWrites, nextVersion, planBackupImport, sameVersion } from '../ui/src/versions.ts';

// ---- One replay of the record ----------------------------------------------------------------

const trace = (steps, initialBoard = ['..', '..']) => ({
  schemaVersion: 1, strategy: 'priority-restart-v1', engineVersion: '0.2.0', apiVersion: 2,
  puzzle: { width: 2, height: 2, rowClues: [[1], [1]], columnClues: [[1], [1]], initialCells: [] },
  plugins: [{ pluginId: 'p', version: '1', artifactHash: 'sha256:p' }],
  limits: { maxSteps: null, maxDeductionsPerCall: 100000, perCallMs: null, runMs: null },
  initialBoard, status: 'STALLED', termination: null,
  steps: steps.map((assignments, i) => ({
    stepIndex: i + 1, beforeRevision: i, afterRevision: i + 1, pluginId: 'p', pluginVersion: '1',
    assignments, alreadyKnown: [], evidence: { cells: [], lines: [], explanation: 'fixture' },
  })),
});

test('the board view and the experiment statistics replay a trace the same way', () => {
  const t = trace([[{ x: 0, y: 0, state: 'filled' }, { x: 1, y: 0, state: 'empty' }], [{ x: 1, y: 1, state: 'filled' }]], ['..', 'x.']);
  assert.deepEqual(finalRowsOf(t), boardAt(t, t.steps.length));
  assert.deepEqual(finalRowsOf(t), ['#x', 'x#']);
  assert.equal(summarizeTrace(t).known, countKnown(['#x', 'x#']));
  assert.equal(summarizeTrace(t).initialKnown, 1);
  assert.equal(finalRowsOf({ ...t, initialBoard: null }), null); // INVALID_INPUT has no board
});

test('host terminations carry the plugin only when it is known', () => {
  assert.equal(hostTermination('TIMEOUT', 'timeout.watchdog', 'm').pluginId, null);
  assert.equal(hostTermination('TIMEOUT', 'timeout.watchdog.try', 'm', 'p').pluginId, 'p');
  assert.equal(isTerminal('RUNNING'), false);
  assert.equal(isTerminal(undefined), false);
  assert.equal(isTerminal('STALLED'), true);
});

// ---- Pinned versions are immutable ---------------------------------------------------------------

const version = (pluginId, n, source = 'class A {}') => ({
  key: `${pluginId}@${n}`, pluginId, version: String(n), source, sourceHash: 'sha256:' + source.length,
  artifactHash: 'sha256:a' + source.length, entryType: 'A', role: 'deduction', apiVersion: 2, compiler: 'c', compiledAt: 't',
});

test('the next version number is above every stored version, not only the plugin counter', () => {
  assert.equal(nextVersion(0, []), '1');
  assert.equal(nextVersion(3, [version('p', 1), version('p', 2), version('p', 3)]), '4');
  // An import added v4 and v5 but kept the local plugin record (counter 3): v4 must not be reused.
  assert.equal(nextVersion(3, [version('p', 1), version('p', 4), version('p', 5)]), '6');
  // An overwritten plugin record lowered the counter.
  assert.equal(nextVersion(1, [version('p', 7)]), '8');
  assert.equal(nextVersion(undefined, []), '1');
});

const backup = (extra = {}) => ({
  format: 'oekaki-logic-lab-backup', schemaVersion: 1, exportedAt: 't',
  puzzles: [], plugins: [], pluginVersions: [], runs: [], settings: null, ...extra,
});

const lookupFrom = stored => async (store, key) => stored[store]?.[key];

test('an import never replaces a stored version, even when overwriting', async () => {
  const local = version('p', 1, 'class A { /* local */ }');
  const same = version('p', 2);
  const stored = { pluginVersions: { 'p@1': local, 'p@2': same }, plugins: { p: { id: 'p', draft: '' } } };
  const incoming = backup({
    plugins: [{ id: 'p', draft: 'new draft' }],
    pluginVersions: [version('p', 1, 'class A { /* other machine */ }'), version('p', 2), version('p', 3)],
  });
  const plan = await planBackupImport(JSON.stringify(incoming), lookupFrom(stored));
  assert.deepEqual(plan.divergentVersions, ['p@1']);
  assert.deepEqual(plan.identicalVersions, ['p@2']);
  assert.deepEqual(plan.conflicts, [{ store: 'plugins', key: 'p' }]); // only mutable records are offered for overwrite
  for (const overwrite of [false, true]) {
    const versions = importWrites(plan, overwrite).filter(w => w.store === 'pluginVersions').map(w => w.value.key);
    assert.deepEqual(versions, ['p@3'], `overwrite=${overwrite}`);
  }
  assert.deepEqual(importWrites(plan, true).filter(w => w.store === 'plugins').map(w => w.value.draft), ['new draft']);
  assert.equal(importWrites(plan, false).some(w => w.store === 'plugins'), false);
  assert.equal(sameVersion(local, version('p', 1, 'class A { /* other machine */ }')), false);
});

test('a version key must name its plugin and version, and keys are unique in a backup', async () => {
  const misnamed = { ...version('p', 1), key: 'q@1' };
  await assert.rejects(planBackupImport(JSON.stringify(backup({ pluginVersions: [misnamed] })), lookupFrom({})), /一致しません/);
  const twice = backup({ pluginVersions: [version('p', 1), version('p', 1, 'class B {}')] });
  await assert.rejects(planBackupImport(JSON.stringify(twice), lookupFrom({})), /複数あります/);
  const puzzles = backup({ puzzles: [{ id: 'x', width: 1, rowClues: [[]] }, { id: 'x', width: 1, rowClues: [[]] }] });
  await assert.rejects(planBackupImport(JSON.stringify(puzzles), lookupFrom({})), /複数あります/);
});

test('a running experiment is imported as paused', async () => {
  const experiment = { id: 'e', state: 'running', runs: [], definition: { conditions: [] } };
  const plan = await planBackupImport(JSON.stringify(backup({ experiments: [experiment] })), lookupFrom({}));
  assert.equal(importWrites(plan, false).find(w => w.store === 'experiments').value.state, 'paused');
  const old = await planBackupImport(JSON.stringify(backup()), lookupFrom({})); // phase 3 backups have no experiments
  assert.equal(old.counts.experiments, 0);
});

// ---- Run controller (bundled) ---------------------------------------------------------------------

// One bundle, so the controller and the test share the same WatchdogError class.
const bundle = await build({
  stdin: { contents: "export { RunController } from './run'; export { WatchdogError } from './dotnet';", resolveDir: 'ui/src', loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent',
});
const { RunController, WatchdogError } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const until = async condition => { for (let i = 0; i < 200 && !condition(); i++) await tick(); assert.ok(condition()); };

function fakeExecution() {
  const pending = [];
  const exec = {
    restarts: 0,
    worker: { generation: 1, get busy() { return pending.length > 0; }, restart() { exec.restarts++; } },
    ensureLoaded: async () => {},
    start: async () => ({ ...trace([]), status: 'RUNNING', plugins: [{ pluginId: 'p', version: '1', artifactHash: 'sha256:p' }] }),
    step: () => { const d = deferred(); pending.push(d); return d.promise.finally(() => pending.splice(pending.indexOf(d), 1)); },
    cancel: async () => ({ status: 'CANCELLED', revision: 0, steps: [], termination: hostTermination('CANCELLED', 'cancelled', 'm'), computeMs: 0, statistics: [] }),
    try: async () => { throw new WatchdogError('Try', 100); },
    pending,
  };
  return exec;
}
const settings = () => ({ id: 'settings', lineup: [], completion: null, strategy: null, limits: {}, watchdogMs: 1000, cellSize: 26, lastPuzzleId: null });
const puzzle = { id: 'pz', title: 'fixture', width: 2, height: 2, rowClues: [[1], [1]], columnClues: [[1], [1]], initialCells: [], source: null, tags: [], createdAt: '', updatedAt: '' };
const solved = { status: 'SOLVED', revision: 0, steps: [], termination: hostTermination('SOLVED', 'solved', 'm'), computeMs: 0, statistics: [] };

test('a delayed Stop never terminates a run started after the stopped one', async () => {
  const exec = fakeExecution();
  const saved = [];
  const controller = new RunController({ put: async (_store, record) => { saved.push(record); } }, exec, settings);
  controller.setPuzzle(puzzle);
  const first = controller.run();
  await until(() => exec.pending.length === 1);
  await controller.stop(); // busy: the Worker would be terminated after the grace period if still inside this run
  exec.pending[0].resolve(solved); // ...but the run finishes on its own first
  await first;
  assert.equal(controller.state.trace.status, 'SOLVED');
  controller.reset();
  const second = controller.run();
  await until(() => exec.pending.length === 1);
  await new Promise(resolve => setTimeout(resolve, 800)); // past STOP_GRACE_MS
  assert.equal(exec.restarts, 0);
  exec.pending[0].resolve(solved);
  await second;
  assert.equal(saved.length, 2);
});

test('a Try that hangs is recorded against the tried plugin, not as a run step timeout', async () => {
  const exec = fakeExecution();
  const saved = [];
  const controller = new RunController({ put: async (_store, record) => { saved.push(record); } }, exec, settings);
  controller.setPuzzle(puzzle);
  await controller.tryPlugin('p');
  const termination = controller.state.trace.termination;
  assert.equal(controller.state.trace.status, 'TIMEOUT');
  assert.equal(termination.code, 'timeout.watchdog.try');
  assert.equal(termination.pluginId, 'p');
  assert.equal(saved.length, 1);
});
