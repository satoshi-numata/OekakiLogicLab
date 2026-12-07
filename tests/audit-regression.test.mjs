// Phase 5 audit regressions on the page side. Run with `node --test tests/audit-regression.test.mjs`.
// Pure modules are loaded by Node's type stripping. The run controller uses TypeScript parameter properties,
// which strip-only mode cannot load, so it is bundled with esbuild (a dev dependency) first.
// Everything below uses synthetic records and fake Workers; no plugin runs and no cell is deduced.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { boardAt, countKnown, hostTermination, isTerminal } from '../ui/src/trace.ts';
import {
  assemblyName, buildsFromVersions, importWrites, planBackupImport, refOf, upgradeCellStates, upgradePlugin, upgradeSettings,
} from '../ui/src/builds.ts';
import { allFolders, classNameError, declaredClass, folderNameError, movedPath, renameClass, renameInSettings, simpleName, upgradeIds } from '../ui/src/files.ts';

// ---- One replay of the record ----------------------------------------------------------------

const trace = (steps, initialBoard = ['..', '..']) => ({
  schemaVersion: 1, strategy: 'priority-restart-v1', engineVersion: '0.2.0', apiVersion: 2,
  puzzle: { width: 2, height: 2, rowClues: [[1], [1]], columnClues: [[1], [1]], initialCells: [] },
  plugins: [{ pluginId: 'p' }],
  limits: { maxSteps: null, perCallMs: null, runMs: null },
  initialBoard, status: 'STALLED', termination: null,
  steps: steps.map((assignments, i) => ({
    stepIndex: i + 1, beforeRevision: i, afterRevision: i + 1, pluginId: 'p',
    line: null, operations: assignments.map(a => ({ op: 'cell', ...a })), assignments, alreadyKnown: [], explanation: 'fixture',
  })),
});

test('the board view replays the recorded start and every recorded assignment', () => {
  const t = trace([[{ x: 0, y: 0, state: 'black' }, { x: 1, y: 0, state: 'white' }], [{ x: 1, y: 1, state: 'black' }]], ['..', 'x.']);
  assert.deepEqual(boardAt(t, 0), ['..', 'x.']);
  assert.deepEqual(boardAt(t, 1), ['#x', 'x.']);
  assert.deepEqual(boardAt(t, t.steps.length), ['#x', 'x#']);
  assert.equal(countKnown(boardAt(t, t.steps.length)), 4);
});

test('host terminations carry the plugin only when it is known', () => {
  assert.equal(hostTermination('TIMEOUT', 'timeout.watchdog', 'm').pluginId, null);
  assert.equal(hostTermination('TIMEOUT', 'timeout.watchdog.try', 'm', 'p').pluginId, 'p');
  assert.equal(isTerminal('RUNNING'), false);
  assert.equal(isTerminal(undefined), false);
  assert.equal(isTerminal('STALLED'), true);
});

// ---- Compiled plugins and backups -------------------------------------------------------------------

const version = (pluginId, n, source = 'class A {}') => ({
  key: `${pluginId}@${n}`, pluginId, version: String(n), source, sourceHash: 'sha256:' + source.length,
  artifactHash: 'sha256:a' + source.length, entryType: 'A', role: 'deduction', apiVersion: 2, compiler: 'c', compiledAt: 't',
});

test('a run names a built plugin by its ID and role only (not its code); the assembly name follows the source', () => {
  const build = { role: 'deduction', source: 's', sourceHash: 'sha256:' + '1'.repeat(64), artifactHash: 'sha256:' + 'ab'.repeat(32), entryType: 'A', apiVersion: 3, compiler: 'c', compiledAt: 't' };
  assert.deepEqual(refOf({ id: 'human.x', build }), { role: 'deduction', pluginId: 'human.x' });
  assert.equal(assemblyName('human.edge-fill', build.sourceHash), 'Plugin_human_edge_fill_111111111111');
});

test('numbered versions become one build per plugin: the latest', () => {
  const builds = buildsFromVersions([version('p', 1), version('p', 10, 'class Ten {}'), version('p', 2), version('q', 1)]);
  assert.equal(builds.get('p').source, 'class Ten {}');
  assert.equal(builds.get('q').role, 'deduction');
  const upgraded = upgradePlugin({ id: 'p', draft: '', latestVersion: 10 }, builds);
  assert.equal('latestVersion' in upgraded, false);
  assert.equal(upgraded.build.source, 'class Ten {}');
  // A plugin that already has a build keeps it.
  const own = { role: 'deduction', source: 'mine' };
  assert.equal(upgradePlugin({ id: 'p', draft: '', build: own }, builds).build, own);
  assert.deepEqual(upgradeSettings({ lineup: [{ pluginId: 'p', version: '3', enabled: true }, { pluginId: 'p', version: '4', enabled: false }], completion: 'c@2', strategy: null }),
    { lineup: [{ pluginId: 'p', enabled: true }], completion: 'c', strategy: null });
});

const backup = (extra = {}) => ({
  format: 'oekaki-logic-lab-backup', schemaVersion: 4, exportedAt: 't',
  puzzles: [], plugins: [], runs: [], settings: null, ...extra,
});

const lookupFrom = stored => async (store, key) => stored[store]?.[key];

test('an import keeps existing records unless overwriting', async () => {
  const stored = { plugins: { P: { id: 'P', folder: '', draft: '' } } };
  const incoming = backup({ plugins: [{ id: 'P', folder: '', draft: 'new draft' }, { id: 'Q', folder: 'f', draft: 'q' }] });
  const plan = await planBackupImport(JSON.stringify(incoming), lookupFrom(stored));
  assert.deepEqual(plan.conflicts, [{ store: 'plugins', key: 'P' }]);
  assert.deepEqual(importWrites(plan, true).filter(w => w.store === 'plugins').map(w => w.value.draft), ['new draft', 'q']);
  assert.deepEqual(importWrites(plan, false).filter(w => w.store === 'plugins').map(w => w.value.id), ['Q']);
});

test('plugin information (由来・習得度・根拠・メモ) of earlier builds is dropped: it belongs in the C# source', async () => {
  const info = { rationale: 'why', origin: 'human', mastery: '理解', notes: 'memo' };
  const upgraded = upgradePlugin({ id: 'P', folder: 'f', draft: 'd', ...info }, new Map());
  assert.deepEqual(upgraded, { id: 'P', folder: 'f', draft: 'd' });
  const plan = await planBackupImport(JSON.stringify(backup({ plugins: [{ id: 'P', folder: '', draft: 'd', ...info }] })), lookupFrom({}));
  assert.deepEqual(Object.keys(plan.backup.plugins[0]).sort(), ['draft', 'folder', 'id']);
});

test('a backup with numbered versions (schemaVersion 1) is read with each plugin\'s latest version as its build', async () => {
  const old = { ...backup({ plugins: [{ id: 'human.p', draft: 'd', latestVersion: 2 }], settings: { lineup: [{ pluginId: 'human.p', version: '2', enabled: true }], completion: null, strategy: null } }),
    schemaVersion: 1, pluginVersions: [version('human.p', 1), version('human.p', 2, 'class Two {}')] };
  const plan = await planBackupImport(JSON.stringify(old), lookupFrom({}));
  assert.equal(plan.backup.schemaVersion, 4);
  assert.equal(plan.backup.plugins[0].build.source, 'class Two {}');
  assert.equal('pluginVersions' in plan.backup, false);
  // The dotted ID becomes the compiled class (A) in the folder "human"; the settings follow.
  assert.equal(plan.backup.plugins[0].id, 'A');
  assert.equal(plan.backup.plugins[0].folder, 'human');
  assert.deepEqual(plan.backup.settings.lineup, [{ pluginId: 'A', enabled: true }]);
  assert.deepEqual(plan.backup.settings.folders, ['human']);
});

test('IDs are unique in a backup, and builds must name their code', async () => {
  const puzzles = backup({ puzzles: [{ id: 'x', width: 1, rowClues: [[]] }, { id: 'x', width: 1, rowClues: [[]] }] });
  await assert.rejects(planBackupImport(JSON.stringify(puzzles), lookupFrom({})), /複数あります/);
  const broken = backup({ plugins: [{ id: 'P', folder: '', draft: '', build: { source: 's' } }] });
  await assert.rejects(planBackupImport(JSON.stringify(broken), lookupFrom({})), /形式が不正/);
});

// ---- Plugin files: class names and folders ---------------------------------------------------------

test('a class name is a C# identifier, not a keyword or an API type, and unique regardless of case', () => {
  assert.equal(classNameError('EdgeFill', ['Other'], ['Deduction']), null);
  assert.match(classNameError('', []), /入れて/);
  assert.match(classNameError('human.edge', []), /英数字/);
  assert.match(classNameError('1st', []), /英数字/);
  assert.match(classNameError('class', []), /キーワード/);
  assert.match(classNameError('Deduction', [], ['Deduction']), /API/);
  assert.match(classNameError('BasicStrategy', []), /API/);
  assert.match(classNameError('EdgeFill', ['EdgeFill']), /既にあります/);
  assert.match(classNameError('edgefill', ['EdgeFill']), /大文字と小文字/);
  assert.equal(simpleName('Ns.Outer+EdgeFill'), 'EdgeFill');
  assert.equal(declaredClass('using X;\npublic sealed class EdgeFill : BoardDeductionPlugin {}'), 'EdgeFill');
});

test('folder names: no slashes, no duplicates in the same parent; every parent of a folder is listed', () => {
  assert.equal(folderNameError('deep', 'rules', ['rules', 'rules/deep2']), null);
  assert.match(folderNameError('Deep', 'rules', ['rules', 'rules/deep']), /既にあります/);
  assert.match(folderNameError('a/b', '', []), /\//);
  assert.match(folderNameError(' a', '', []), /空白/);
  assert.match(folderNameError('..', '', []), /使えません/);
  assert.deepEqual(allFolders(['made'], [{ folder: 'a/b/c' }, { folder: '' }]), ['a', 'a/b', 'a/b/c', 'made']);
});

test('renaming a file renames its class in the code, not in comments or strings', () => {
  const source = `// EdgeFill: fills the edges
public sealed class EdgeFill : LineDeductionPlugin
{
    private static readonly string Name = "EdgeFill";
    private char c = 'E';
    public EdgeFill() { }
    public static EdgeFill Make() => new @EdgeFill();
    private int EdgeFillCount = 0; /* EdgeFill */
}`;
  assert.equal(renameClass(source, 'EdgeFill', 'Edges'), `// EdgeFill: fills the edges
public sealed class Edges : LineDeductionPlugin
{
    private static readonly string Name = "EdgeFill";
    private char c = 'E';
    public Edges() { }
    public static Edges Make() => new @Edges();
    private int EdgeFillCount = 0; /* EdgeFill */
}`);
  assert.equal(renameClass('class A { }', 'B', 'C'), 'class A { }');
});

test('renaming a folder moves the paths in and under it, and no others', () => {
  assert.equal(movedPath('rules', 'rules', 'lines'), 'lines');
  assert.equal(movedPath('rules/deep', 'rules', 'lines'), 'lines/deep');
  assert.equal(movedPath('rules2', 'rules', 'lines'), 'rules2');
  assert.equal(movedPath('other/rules', 'rules', 'lines'), 'other/rules');
  assert.equal(movedPath('a/b/c', 'a/b', 'a/x'), 'a/x/c');
  assert.equal(movedPath('', 'rules', 'lines'), '');
});

test('dotted IDs become class names and folders once; plugins that have a folder are kept', () => {
  const build = entryType => ({ role: 'deduction', source: 's', sourceHash: 'h', artifactHash: 'a', entryType });
  const { plugins, renamed, folders } = upgradeIds([
    { id: 'Kept', folder: 'x', draft: '' },
    { id: 'human.edge-fill', title: '端', author: 'me', description: 'd', methodCategory: 'm', draft: '', build: build('Ns.EdgeFill') },
    { id: 'ai.overlap', draft: 'public sealed class Overlap : LineDeductionPlugin {}' },
    { id: 'test.two-ways', draft: '' },
    { id: 'test.kept', draft: 'class Kept {}' },
    { id: 'class', draft: '' },
  ]);
  assert.deepEqual(plugins.map(p => [p.id, p.folder]), [['Kept', 'x'], ['EdgeFill', 'human'], ['Overlap', 'ai'], ['TwoWays', 'test'], ['Kept2', 'test'], ['Class', '']]);
  assert.equal(['title', 'author', 'description', 'methodCategory'].some(k => k in plugins[1]), false);
  assert.deepEqual([...renamed], [['human.edge-fill', 'EdgeFill'], ['ai.overlap', 'Overlap'], ['test.two-ways', 'TwoWays'], ['test.kept', 'Kept2'], ['class', 'Class']]);
  assert.deepEqual(folders.sort(), ['ai', 'human', 'test']);
  const settings = renameInSettings({ lineup: [{ pluginId: 'human.edge-fill', enabled: true }], completion: 'ai.overlap', strategy: null, folders: ['made'] }, renamed, folders);
  assert.deepEqual(settings, { lineup: [{ pluginId: 'EdgeFill', enabled: true }], completion: 'Overlap', strategy: null, folders: ['made', 'ai', 'human', 'test'] });
});

test('experiments in a backup (from builds that had them) are counted and not imported', async () => {
  const experiment = { id: 'e', state: 'running', runs: [], definition: { conditions: [] } };
  const plan = await planBackupImport(JSON.stringify(backup({ experiments: [experiment] })), lookupFrom({}));
  assert.deepEqual(plan.dropped, { runs: 0, experiments: 1 });
  assert.deepEqual(importWrites(plan, false), []);
  assert.equal('experiments' in plan.backup, false);
  const none = await planBackupImport(JSON.stringify(backup()), lookupFrom({}));
  assert.equal(none.dropped.experiments, 0);
});

test('a backup from before black and white (schemaVersion 3) keeps its puzzles, renamed, and leaves out runs', async () => {
  const puzzle = { id: 'p', width: 2, height: 1, rowClues: [[1]], columnClues: [[1], []],
    initialCells: [{ x: 0, y: 0, state: 'filled' }, { x: 1, y: 0, state: 'empty' }] };
  const old = { ...backup({ puzzles: [puzzle], runs: [{ id: 'r', trace: { steps: [] } }], experiments: [{ id: 'e', state: 'done', runs: [], definition: { conditions: [] } }] }), schemaVersion: 3 };
  const plan = await planBackupImport(JSON.stringify(old), lookupFrom({}));
  assert.deepEqual(plan.backup.puzzles[0].initialCells.map(c => c.state), ['black', 'white']);
  assert.deepEqual(plan.counts, { puzzles: 1, plugins: 0, runs: 0 });
  assert.deepEqual(plan.dropped, { runs: 1, experiments: 1 });
  assert.deepEqual(importWrites(plan, false).map(w => w.store), ['puzzles']);
  // A current backup is taken as it is.
  const current = await planBackupImport(JSON.stringify(backup({ runs: [{ id: 'r', trace: { steps: [] } }] })), lookupFrom({}));
  assert.deepEqual([current.counts.runs, current.dropped.runs], [1, 0]);
  assert.deepEqual(upgradeCellStates({ initialCells: [{ x: 0, y: 0, state: 'black' }] }).initialCells[0].state, 'black');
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
    starts: [],
    start: async config => { exec.starts.push(config); return { ...trace([]), status: 'RUNNING', plugins: config.plugins.map(({ artifactHash: _, ...ref }) => ref) }; },
    describe: async () => 'fixture',
    step: () => { const d = deferred(); pending.push(d); return d.promise.finally(() => pending.splice(pending.indexOf(d), 1)); },
    cancel: async () => ({ status: 'CANCELLED', revision: 0, steps: [], termination: hostTermination('CANCELLED', 'cancelled', 'm'), computeMs: 0, statistics: [] }),
    try: async () => { throw new WatchdogError('Try', 100); },
    pending,
  };
  return exec;
}
const settings = () => ({ id: 'settings', lineup: [], completion: null, strategy: null, limits: {}, watchdogMs: 1000, cellSize: 26, lastPuzzleId: null });
const withP = () => ({ ...settings(), lineup: [{ pluginId: 'p', enabled: true }] });
const builtP = (source = 'class p {}') => ({ role: 'deduction', source, sourceHash: 'h', artifactHash: 'sha256:p', entryType: 'p', apiVersion: 10, compiler: 'c', compiledAt: 't' });
/** An in-memory stand-in for the IndexedDB stores the run controller and pluginBuild.ts use. */
function fakeDb(plugins) {
  const stores = { plugins: new Map(plugins.map(p => [p.id, p])), artifacts: new Map(plugins.filter(p => p.build).map(p => [p.build.artifactHash, { hash: p.build.artifactHash, image: new Uint8Array([1]), entryType: p.build.entryType }])), runs: new Map() };
  return {
    stores,
    get: async (store, key) => stores[store].get(key),
    all: async store => [...stores[store].values()],
    put: async (store, value) => { stores[store].set(value.id ?? value.hash, value); },
    batch: async work => work((store, value) => stores[store].set(value.id ?? value.hash, value), (store, key) => stores[store].delete(key)),
  };
}
/** A compiler that records what it builds and answers with a fixed result. */
const fakeCompiler = result => {
  const compiler = { sources: [], classes: [], build: async (source, _name, classes) => { compiler.sources.push(source); compiler.classes.push(classes); return result; } };
  return compiler;
};
const compiled = { status: 'ok', role: 'deduction', unit: 'board', entryType: 'p', image: Buffer.from([7, 7]).toString('base64'), markers: [] };
const puzzle = { id: 'pz', title: 'fixture', width: 2, height: 2, rowClues: [[1], [1]], columnClues: [[1], [1]], initialCells: [], source: null, tags: [], createdAt: '', updatedAt: '' };
const solved = { status: 'SOLVED', revision: 0, steps: [], termination: hostTermination('SOLVED', 'solved', 'm'), computeMs: 0, statistics: [] };

test('a delayed Stop never terminates a run started after the stopped one', async () => {
  const exec = fakeExecution();
  const saved = [];
  const controller = new RunController({ put: async (_store, record) => { saved.push(record); } }, fakeCompiler(compiled), exec, settings);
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
  const db = fakeDb([{ id: 'p', draft: 'class p {}', build: builtP() }]);
  db.put = async (_store, record) => { saved.push(record); };
  const controller = new RunController(db, fakeCompiler(compiled), exec, withP);
  controller.setPuzzle(puzzle);
  await controller.tryPlugin('p');
  const termination = controller.state.trace.termination;
  assert.equal(controller.state.trace.status, 'TIMEOUT');
  assert.equal(termination.code, 'timeout.watchdog.try');
  assert.equal(termination.pluginId, 'p');
  assert.equal(saved.length, 1);
});

test('a plugin whose source changed since its last build is built (old build deleted first) before the run starts', async () => {
  const exec = fakeExecution();
  const db = fakeDb([{ id: 'p', draft: 'class p { /* new */ }', build: builtP('class p {}') }]);
  const compiler = fakeCompiler(compiled);
  const controller = new RunController(db, compiler, exec, withP);
  controller.setPuzzle(puzzle);
  const stepping = controller.step();
  await until(() => exec.pending.length === 1);
  assert.deepEqual(compiler.sources, ['class p { /* new */ }']);
  const stored = db.stores.plugins.get('p');
  assert.equal(stored.build.source, 'class p { /* new */ }');
  assert.equal(db.stores.artifacts.has('sha256:p'), false, 'the previous code is deleted');
  assert.deepEqual(exec.starts[0].plugins, [{ role: 'deduction', pluginId: 'p', artifactHash: stored.build.artifactHash }]);
  assert.deepEqual(controller.state.trace.plugins, [{ role: 'deduction', pluginId: 'p' }], 'the record names the plugin only');
  assert.match(controller.state.notice, /p をビルドしてから開始しました/);
  exec.pending[0].resolve(solved);
  await stepping;
});

test('a general class is compiled with every plugin; when it changes, the plugin is built again before the run', async () => {
  const exec = fakeExecution();
  const helper = { id: 'Helpers', role: 'class', draft: 'static class Helpers { /* new */ }' };
  const built = { ...builtP(), classes: [{ id: 'Helpers', source: 'static class Helpers {}' }] };
  const db = fakeDb([{ id: 'p', draft: 'class p {}', build: built }, helper]);
  const compiler = fakeCompiler(compiled);
  const controller = new RunController(db, compiler, exec, withP);
  controller.setPuzzle(puzzle);
  const stepping = controller.step();
  await until(() => exec.pending.length === 1);
  assert.deepEqual(compiler.sources, ['class p {}'], 'the plugin is built again though its own source is the same');
  assert.deepEqual(compiler.classes, [[{ id: 'Helpers', source: 'static class Helpers { /* new */ }' }]]);
  assert.deepEqual(db.stores.plugins.get('p').build.classes, [{ id: 'Helpers', source: 'static class Helpers { /* new */ }' }]);
  assert.equal(db.stores.plugins.get('Helpers').build, undefined, 'a general class is never built by itself');
  exec.pending[0].resolve(solved);
  await stepping;
});

test('an unchanged plugin is not built again; a failed build leaves it unbuilt and nothing runs', async () => {
  const exec = fakeExecution();
  const same = fakeCompiler(compiled);
  const controller = new RunController(fakeDb([{ id: 'p', draft: 'class p {}', build: builtP() }]), same, exec, withP);
  controller.setPuzzle(puzzle);
  const stepping = controller.step();
  await until(() => exec.pending.length === 1);
  assert.deepEqual(same.sources, []);
  assert.equal(controller.state.notice, null);
  exec.pending[0].resolve(solved);
  await stepping;

  const failing = fakeCompiler({ status: 'compile', markers: [{ id: 'CS0001', message: 'x', severity: 'Error', line: 1, column: 1, endLine: 1, endColumn: 2 }] });
  const db = fakeDb([{ id: 'p', draft: 'class p { broken', build: builtP() }]);
  const blocked = new RunController(db, failing, fakeExecution(), withP);
  blocked.setPuzzle(puzzle);
  await blocked.step();
  assert.equal(blocked.state.trace, null);
  assert.match(blocked.state.error, /p をビルドできなかったため、実行していません/);
  assert.equal(db.stores.plugins.get('p').build, undefined);
});

test('building a plugin the live run uses resets that run; a run that does not use it goes on', async () => {
  const exec = fakeExecution();
  const controller = new RunController(fakeDb([{ id: 'p', draft: 'class p {}', build: builtP() }]), fakeCompiler(compiled), exec, withP);
  controller.setPuzzle(puzzle);
  const stepping = controller.step();
  await until(() => exec.pending.length === 1);
  exec.pending[0].resolve({ status: 'RUNNING', revision: 0, steps: [], termination: null, computeMs: 0, statistics: [] });
  await stepping;
  assert.equal(controller.active, true);
  assert.equal(await controller.discardIfUsing('other'), false);
  assert.equal(controller.active, true);
  assert.equal(await controller.discardIfUsing('p'), true);
  assert.equal(controller.state.trace, null);
  assert.match(controller.state.notice, /p をビルドし直したため、推論をリセットしました/);
});

// A step of the fixture: `writes` cell writes in order (bookkeeping only).
const stepOf = (index, writes) => ({
  stepIndex: index, pluginId: 'p', assignments: [], explanation: '',
  operations: Array.from({ length: writes }, (_, x) => ({ op: 'cell', x, y: 0, state: 'black' })),
});
const running = steps => ({ status: 'RUNNING', revision: 0, steps, termination: null, computeMs: 0, statistics: [] });

test('実行 shows the writes of a step one at a time, waits between steps, and shows the outcome after the last write', async () => {
  const exec = fakeExecution();
  const controller = new RunController(fakeDb([{ id: 'p', draft: 'class p {}', build: builtP() }]), fakeCompiler(compiled), exec, withP);
  controller.pacing = { stepMs: 120, operationMs: 40 };
  controller.setPuzzle(puzzle);
  const shown = [];
  controller.subscribe(() => {
    const { trace, shownOperation } = controller.state;
    const entry = `${trace?.steps.length ?? 0}:${shownOperation ?? 'all'}:${trace?.status ?? '-'}`;
    if (shown.at(-1) !== entry) shown.push(entry);
  });
  const started = Date.now();
  const running1 = controller.run();
  await until(() => exec.pending.length === 1);
  exec.pending[0].resolve(running([stepOf(1, 3)]));
  await until(() => exec.pending.length === 0);
  while (exec.pending.length === 0 && Date.now() - started < 2000) await new Promise(resolve => setTimeout(resolve, 5));
  const firstStepShown = Date.now() - started;
  exec.pending[0].resolve({ ...solved, steps: [stepOf(2, 1)] });
  await running1;
  assert.ok(firstStepShown >= 80 + 120 - 10, `two write gaps and a step gap before the next step (${firstStepShown} ms)`);
  assert.deepEqual(shown.filter(e => !e.startsWith('0:')), ['1:1:RUNNING', '1:2:RUNNING', '1:all:RUNNING', '2:all:SOLVED']);
  assert.equal(controller.state.shownOperation, null);
});

test('Pause during the writes of a step shows the rest of it at once and stops before the next step', async () => {
  const exec = fakeExecution();
  const controller = new RunController(fakeDb([{ id: 'p', draft: 'class p {}', build: builtP() }]), fakeCompiler(compiled), exec, withP);
  controller.pacing = { stepMs: 5000, operationMs: 5000 };
  controller.setPuzzle(puzzle);
  const run = controller.run();
  await until(() => exec.pending.length === 1);
  exec.pending[0].resolve(running([stepOf(1, 4)]));
  await until(() => controller.state.shownOperation === 1);
  const paused = Date.now();
  controller.pause();
  await run;
  assert.ok(Date.now() - paused < 500);
  assert.equal(controller.state.phase, 'paused');
  assert.equal(controller.state.shownOperation, null);
  assert.equal(controller.state.trace.steps.length, 1);
  assert.equal(exec.pending.length, 0);
});
