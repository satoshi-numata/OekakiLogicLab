// The page-side controller of one reasoning run. The execution Worker owns the authoritative session; this keeps a
// display copy (trace header + accepted steps) so that a Worker terminated by the watchdog or by Stop still leaves a
// complete record. Before a run starts, every plugin in it whose source changed since its last build (or that has none)
// is built again (pluginBuild.ts), so a run always uses the latest builds; building a plugin the live run uses resets
// that run. The record therefore names plugins by ID only.
import type { Database } from './db';
import { ExecutionError, WatchdogError, WorkerStoppedError, type CompilerClient, type ExecutionClient, type TryResult } from './dotnet';
import { initialRows, newId, now, puzzleBody } from './model';
import { buildPlugin, classSources, needsBuild } from './pluginBuild';
import { boardAt, hostTermination, isTerminal as terminal } from './trace';
import { refOf } from './builds';
import type { PluginRef, PluginRole, LogEntry, PluginStatistics, PuzzleRecord, RunRecord, Settings, TagEntry, Trace } from './types';

export type Phase = 'idle' | 'starting' | 'ready' | 'running' | 'paused' | 'done';

export interface RunState {
  puzzle: PuzzleRecord | null;
  /** Custom start board (manual edit or branch). null: the puzzle's initial cells. */
  startRows: string[] | null;
  /** Tags on the start board (a branch from a tagged board). null: none. */
  startTags: TagEntry[] | null;
  phase: Phase;
  busy: boolean;
  trace: Trace | null;
  statistics: PluginStatistics[];
  computeMs: number | null;
  error: string | null;
  savedRunId: string | null;
  preview: (TryResult & { pluginId: string }) | null;
  /** What the app did on its own: built plugins before the run, or reset the run after a build. */
  notice: string | null;
  /** Counts the builds made before runs, so views of the plugins can reload. */
  builds: number;
}

const CHUNK_STEPS = 50;
const CHUNK_BUDGET_MS = 100;
const STOP_GRACE_MS = 600;

export class RunController {
  state: RunState = {
    puzzle: null, startRows: null, startTags: null, phase: 'idle', busy: false, trace: null, statistics: [], computeMs: null,
    error: null, savedRunId: null, preview: null, notice: null, builds: 0,
  };
  private listeners = new Set<() => void>();
  private pauseRequested = false;
  private stopRequested = false;
  /** Increments whenever a session is started, so a delayed action can tell that its run is gone. */
  private session = 0;
  /** The compiled code of each plugin of the live run (plugin ID → artifact hash), for Try. */
  private loaded = new Map<string, string>();

  constructor(private readonly db: Database, private readonly compiler: CompilerClient, private readonly exec: ExecutionClient,
    private readonly settings: () => Settings) {}

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private set(update: Partial<RunState>) {
    this.state = { ...this.state, ...update };
    for (const l of this.listeners) l();
  }

  get active() {
    return this.state.trace !== null && !terminal(this.state.trace.status);
  }

  /** Rows the run starts from (before any step). */
  startBoard(): string[] | null {
    const { puzzle, startRows } = this.state;
    if (!puzzle) return null;
    return startRows ?? initialRows(puzzle);
  }

  currentBoard(): string[] | null {
    const { trace } = this.state;
    return trace ? boardAt(trace, trace.steps.length) : this.startBoard();
  }

  setPuzzle(puzzle: PuzzleRecord | null) {
    this.set({ puzzle, startRows: null, startTags: null, phase: 'idle', trace: null, statistics: [], computeMs: null, error: null, savedRunId: null, preview: null, notice: null });
  }

  /** Discards the session (the Worker session is replaced on the next start). Editing the start cells keeps its tags. */
  reset(startRows: string[] | null = this.state.startRows, startTags: TagEntry[] | null = startRows === null ? null : this.state.startTags) {
    if (this.state.busy) return;
    this.set({ startRows, startTags: startTags?.length ? startTags : null, phase: 'idle', trace: null, statistics: [], computeMs: null, error: null, savedRunId: null, preview: null, notice: null });
  }

  /**
   * Called before a plugin is built: if the live run uses it, the run is reset (not recorded), since it would go on
   * with code that is no longer the latest. A run in progress is paused first. Returns whether a run was reset.
   */
  async discardIfUsing(pluginId: string): Promise<boolean> {
    const uses = () => this.active && this.state.trace!.plugins.some(p => p.pluginId === pluginId);
    if (!uses()) return false;
    if (this.state.busy) {
      this.pauseRequested = true;
      await new Promise<void>(resolve => {
        const off = this.subscribe(() => { if (!this.state.busy) { off(); resolve(); } });
      });
    }
    if (!uses()) return false; // it finished meanwhile (and was recorded)
    this.reset();
    this.set({ notice: `${pluginId} をビルドし直したため、推論をリセットしました。` });
    return true;
  }

  private watchdog() {
    return this.settings().watchdogMs;
  }

  /**
   * The run's plugins and their compiled code. A plugin whose source changed since its last build, or that has none,
   * is built first; if that fails, nothing runs. The IDs of the plugins built here are added to `built`.
   */
  private async resolveLineup(built: string[]): Promise<{ refs: (PluginRef & { artifactHash: string })[]; artifacts: { hash: string; image: Uint8Array; entryType: string }[] }> {
    const refs: (PluginRef & { artifactHash: string })[] = [];
    const artifacts = [];
    const settings = this.settings();
    const selected: { id: string; role: PluginRole }[] = settings.lineup.filter(e => e.enabled).map(e => ({ id: e.pluginId, role: 'deduction' }));
    for (const role of ['completion', 'strategy'] as const) {
      const id = settings[role];
      if (id) selected.push({ id, role });
    }
    for (const { id, role } of selected) {
      let plugin = await this.db.get('plugins', id);
      if (!plugin) throw new Error(`${id} が見つかりません。`);
      if (needsBuild(plugin, classSources(await this.db.all('plugins')))) {
        const outcome = await buildPlugin({ db: this.db, compiler: this.compiler, exec: this.exec, watchdogMs: this.watchdog() }, id, plugin.draft);
        built.push(id);
        if (!outcome.ok) throw new Error(`${id} をビルドできなかったため、実行していません（${outcome.message}）。「プラグインの開発」で ${id} を開き、ビルド結果を確認してください。`);
        plugin = outcome.plugin;
      }
      const build = plugin.build!;
      if (build.role !== role) throw new Error(`${id} の役割が実行設定と一致しません。`);
      const artifact = await this.db.get('artifacts', build.artifactHash);
      if (!artifact) throw new Error(`${id} のコンパイル済みのコードがありません。「プラグインの開発」でビルドし直してください。`);
      refs.push({ ...refOf({ ...plugin, build }), artifactHash: build.artifactHash });
      artifacts.push({ hash: artifact.hash, image: artifact.image, entryType: artifact.entryType });
    }
    return { refs, artifacts };
  }

  private async ensureSession(): Promise<boolean> {
    if (this.active) return true;
    if (this.state.trace) return false; // finished: Reset first
    const puzzle = this.state.puzzle;
    if (!puzzle) return false;
    this.set({ phase: 'starting', busy: true, error: null, preview: null, notice: null });
    const built: string[] = [];
    try {
      const { refs, artifacts } = await this.resolveLineup(built);
      await this.exec.ensureLoaded(artifacts, this.watchdog());
      const trace = await this.exec.start({
        puzzle: { schemaVersion: 1, ...puzzleBody(puzzle) },
        startBoard: this.state.startRows,
        startTags: this.state.startRows ? this.state.startTags : null,
        plugins: refs,
        limits: this.settings().limits,
      }, this.watchdog());
      this.session++;
      this.loaded = new Map(refs.map(r => [r.pluginId, r.artifactHash]));
      this.set({
        trace, phase: 'ready', busy: false, savedRunId: null, statistics: [], computeMs: 0, builds: this.state.builds + built.length,
        notice: built.length ? `ソースが前回のビルドから変わっていた ${built.join('、')} をビルドしてから開始しました。` : null,
      });
      return true;
    } catch (error) {
      this.set({ phase: 'idle', busy: false, trace: null, builds: this.state.builds + built.length, error: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  private async chunk(maxSteps: number): Promise<void> {
    const trace = this.state.trace!;
    const snapshot = await this.exec.step(maxSteps, CHUNK_BUDGET_MS, this.watchdog());
    const next = withLogs({
      ...trace, status: snapshot.status, termination: snapshot.termination, steps: [...trace.steps, ...snapshot.steps],
    }, snapshot.logs);
    this.set({ trace: next, statistics: snapshot.statistics, computeMs: snapshot.computeMs, preview: null });
  }

  private async guarded(work: () => Promise<void>) {
    this.set({ busy: true, error: null });
    try {
      await work();
      if (this.stopRequested && this.active) await this.cancel();
    } catch (error) {
      this.handleFailure(error);
    } finally {
      this.pauseRequested = false;
      this.stopRequested = false;
      const status = this.state.trace?.status;
      this.set({ busy: false, phase: terminal(status) ? 'done' : this.state.trace ? 'paused' : 'idle' });
      if (terminal(status) && !this.state.savedRunId) await this.save();
    }
  }

  /** `tried` names the plugin of a Try preview: the run's own plugins were not running when the Worker was lost. */
  private handleFailure(error: unknown, tried: string | null = null) {
    const trace = this.state.trace;
    if (trace && !terminal(trace.status)) {
      if (error instanceof WatchdogError) {
        const termination = tried
          ? hostTermination('TIMEOUT', 'timeout.watchdog.try', `${tried} の試行中に${error.message}`, tried)
          : hostTermination('TIMEOUT', 'timeout.watchdog', error.message);
        this.set({ trace: { ...trace, status: 'TIMEOUT', termination } });
        return;
      }
      if (error instanceof WorkerStoppedError) {
        this.set({ trace: { ...trace, status: 'CANCELLED', termination: hostTermination('CANCELLED', 'cancelled.terminated', '停止操作により実行 Worker を終了しました。', tried) } });
        return;
      }
    }
    this.set({ error: error instanceof ExecutionError || error instanceof Error ? error.message : String(error) });
  }

  async step() {
    if (this.state.busy) return;
    if (!(await this.ensureSession())) return;
    await this.guarded(() => this.chunk(1));
  }

  async run() {
    if (this.state.busy) return;
    if (!(await this.ensureSession())) return;
    this.pauseRequested = false;
    await this.guarded(async () => {
      this.set({ phase: 'running' });
      while (this.active && !this.pauseRequested && !this.stopRequested) {
        await this.chunk(CHUNK_STEPS);
        await new Promise(resolve => setTimeout(resolve, 0)); // let the page paint and accept Pause / Stop
      }
    });
  }

  pause() {
    if (this.state.phase === 'running') this.pauseRequested = true;
  }

  /** Stop: between steps the engine records CANCELLED; a busy Worker (plugin not returning) is terminated. */
  async stop() {
    if (!this.active) return;
    if (this.state.busy) {
      // The run loop cancels at its next pause point. If the Worker is still inside a plugin after a grace
      // period, it is terminated and the run is recorded as CANCELLED here.
      this.stopRequested = true;
      const generation = this.exec.worker.generation;
      const session = this.session;
      setTimeout(() => {
        // Only the run that was stopped: a run started after it (same Worker generation) is left alone.
        if (this.session === session && this.active && this.exec.worker.busy && this.exec.worker.generation === generation) {
          this.exec.worker.restart(new WorkerStoppedError());
        }
      }, STOP_GRACE_MS);
    } else {
      await this.guarded(() => this.cancel());
    }
  }

  private async cancel() {
    const snapshot = await this.exec.cancel(this.watchdog());
    const trace = this.state.trace!;
    this.set({ trace: withLogs({ ...trace, status: snapshot.status, termination: snapshot.termination }, snapshot.logs), statistics: snapshot.statistics, computeMs: snapshot.computeMs });
  }

  /** Previews one plugin on the current board without changing the run. */
  async tryPlugin(pluginId: string) {
    if (this.state.busy) return;
    if (!(await this.ensureSession())) return;
    const ref = this.state.trace!.plugins.find(p => p.pluginId === pluginId && (p.role ?? 'deduction') === 'deduction');
    const artifactHash = this.loaded.get(pluginId);
    if (!ref || !artifactHash) {
      this.set({ error: `${pluginId} はこの実行の並びに含まれていません。` });
      return;
    }
    this.set({ busy: true, error: null });
    try {
      const result = await this.exec.try(pluginId, artifactHash, this.watchdog());
      this.set({ preview: { ...result, pluginId } });
    } catch (error) {
      // A stuck Try terminates the Worker; the run itself did not advance, but its session is gone.
      if (error instanceof WatchdogError || error instanceof WorkerStoppedError) this.handleFailure(error, pluginId);
      else this.set({ error: error instanceof Error ? error.message : String(error) });
    } finally {
      const status = this.state.trace?.status;
      this.set({ busy: false, phase: terminal(status) ? 'done' : this.state.phase });
      if (terminal(status) && !this.state.savedRunId) await this.save();
    }
  }

  clearPreview() {
    this.set({ preview: null });
  }

  private async save() {
    const { trace, puzzle, statistics, computeMs } = this.state;
    if (!trace || !puzzle) return;
    const record: RunRecord = {
      id: newId('run'), puzzleId: puzzle.id, puzzleTitle: puzzle.title, createdAt: now(), trace, computeMs, statistics, note: '',
    };
    try {
      await this.db.put('runs', record);
      this.set({ savedRunId: record.id });
    } catch (error) {
      this.set({ error: '実行記録を保存できませんでした: ' + (error instanceof Error ? error.message : String(error)) });
    }
  }
}

/** The logs after the last step, written like the engine's JSON: no `logs` key when there are none. */
function withLogs(trace: Trace, logs: LogEntry[] | undefined): Trace {
  const { logs: _previous, ...rest } = trace;
  return logs?.length ? { ...rest, logs } : rest;
}
