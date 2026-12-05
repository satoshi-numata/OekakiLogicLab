// Batch execution of an experiment (design document 8.2 Batch, 12). Runs go one after another on a dedicated
// execution Worker, so the interactive run on the Solve page keeps its own session. Each run uses the standard
// engine with the versions pinned in the experiment definition. A plugin that does not return is stopped by the
// watchdog (Worker terminated and rebooted) and the run is recorded as TIMEOUT, like an interactive run.
import type { Database } from '../db';
import { DotnetWorker, ExecutionClient, WatchdogError, WorkerStoppedError } from '../dotnet';
import { now, sha256 } from '../model';
import type {
  ExperimentDefinition, ExperimentPuzzle, ExperimentRecord, ExperimentRun, PluginRef, PluginStatistics, RunStatus, Termination, Trace,
} from '../types';
import { canonicalJson, runKey, summarizeTrace } from './analysis';

const CHUNK_STEPS = 1000;
const CHUNK_BUDGET_MS = 250;
const SAVE_EVERY_MS = 1500;

export interface BatchState {
  experimentId: string | null;
  phase: 'idle' | 'running' | 'stopping';
  done: number;
  total: number;
  current: { conditionId: string; puzzleId: string } | null;
  startedAt: number | null;
  error: string | null;
}

export interface ExecutedRun { trace: Trace; statistics: PluginStatistics[]; computeMs: number | null }

const terminal = (status: RunStatus) => status !== 'RUNNING';

function localTermination(status: RunStatus, code: string, message: string): Termination {
  return { status, code, message, pluginId: null, deductionIndex: null, exceptionType: null, cell: null, lines: [], puzzleIssues: [] };
}

/** Every pinned version a condition runs with: its deductions, then the experiment's completion and strategy. */
export function pinnedPlugins(definition: ExperimentDefinition, deductions: PluginRef[]): PluginRef[] {
  return [
    ...deductions.map(p => ({ ...p, role: 'deduction' as const })),
    ...(definition.completion ? [{ ...definition.completion, role: 'completion' as const }] : []),
    ...(definition.strategy ? [{ ...definition.strategy, role: 'strategy' as const }] : []),
  ];
}

class Stopped extends Error {}

export class BatchRunner {
  state: BatchState = { experimentId: null, phase: 'idle', done: 0, total: 0, current: null, startedAt: null, error: null };
  private listeners = new Set<() => void>();
  private worker: DotnetWorker | null = null;
  private exec: ExecutionClient | null = null;
  private stopRequested = false;

  constructor(private readonly db: Database) {}

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private set(update: Partial<BatchState>) {
    this.state = { ...this.state, ...update };
    for (const l of this.listeners) l();
  }

  /** The batch Worker is booted on first use; it never runs anything for the Solve page. */
  get executionWorker(): DotnetWorker {
    if (!this.worker) {
      this.worker = new DotnetWorker('execution');
      this.exec = new ExecutionClient(this.worker);
    }
    return this.worker;
  }

  get busy() {
    return this.state.phase !== 'idle';
  }

  stop() {
    if (this.state.phase === 'running') {
      this.stopRequested = true;
      this.set({ phase: 'stopping' });
    }
  }

  private async load(refs: PluginRef[], watchdogMs: number) {
    const artifacts = [];
    for (const ref of refs) {
      if (!ref.artifactHash) throw new Error(`${ref.pluginId} v${ref.version} の成果物ハッシュがありません。`);
      const artifact = await this.db.get('artifacts', ref.artifactHash);
      if (!artifact) throw new Error(`${ref.pluginId} v${ref.version} の成果物がありません。プラグインで「再コンパイルして照合」してください。`);
      artifacts.push({ hash: artifact.hash, image: artifact.image, entryType: artifact.entryType });
    }
    await this.exec!.ensureLoaded(artifacts, watchdogMs);
  }

  /** Runs one condition on one puzzle from the puzzle's initial cells. */
  async execute(definition: ExperimentDefinition, deductions: PluginRef[], puzzle: ExperimentPuzzle, stoppable = false): Promise<ExecutedRun> {
    void this.executionWorker; // boot on first use
    const exec = this.exec!;
    const plugins = pinnedPlugins(definition, deductions);
    const watchdog = definition.watchdogMs;
    await this.load(plugins, watchdog);
    let trace = await exec.start({ puzzle: { schemaVersion: 1, ...puzzle.body }, startBoard: null, plugins, limits: definition.limits }, watchdog);
    let statistics: PluginStatistics[] = [];
    let computeMs: number | null = 0;
    try {
      while (!terminal(trace.status)) {
        if (stoppable && this.stopRequested) throw new Stopped();
        const snapshot = await exec.step(CHUNK_STEPS, CHUNK_BUDGET_MS, watchdog);
        trace = { ...trace, status: snapshot.status, termination: snapshot.termination, steps: [...trace.steps, ...snapshot.steps] };
        statistics = snapshot.statistics;
        computeMs = snapshot.computeMs;
      }
    } catch (error) {
      if (error instanceof WatchdogError) {
        trace = { ...trace, status: 'TIMEOUT', termination: localTermination('TIMEOUT', 'timeout.watchdog', error.message) };
        computeMs = null;
      } else throw error;
    }
    return { trace, statistics, computeMs };
  }

  /** The stored form of a finished run. Hashes cover the condition and the canonical trace, never timings. */
  static async record(definition: ExperimentDefinition, conditionId: string, puzzle: ExperimentPuzzle, executed: ExecutedRun, keepTrace: boolean): Promise<ExperimentRun> {
    const { trace } = executed;
    const condition = {
      puzzle: puzzle.body, start: trace.initialBoard, plugins: trace.plugins, limits: trace.limits,
      strategy: trace.strategy, engineVersion: trace.engineVersion, apiVersion: trace.apiVersion, compiler: definition.compiler,
    };
    return {
      conditionId, puzzleId: puzzle.id, ...summarizeTrace(trace),
      computeMs: executed.computeMs, statistics: executed.statistics,
      conditionHash: await sha256(canonicalJson(condition)),
      traceHash: await sha256(canonicalJson(trace)),
      ...(keepTrace ? { trace } : {}),
    };
  }

  /**
   * Runs every (condition, puzzle) pair that has no result yet, condition by condition. Progress is saved
   * regularly, so a stopped or interrupted experiment resumes where it left off. A run cut short by Stop is
   * discarded, not recorded as CANCELLED, so it does not enter the statistics.
   */
  async run(experimentId: string) {
    if (this.busy) throw new Error('別の実験を実行中です。');
    this.stopRequested = false;
    const record = await this.db.get('experiments', experimentId);
    if (!record) throw new Error('実験が見つかりません。');
    const { definition } = record;
    const done = new Set(record.runs.map(r => runKey(r.conditionId, r.puzzleId)));
    const pending = definition.conditions.flatMap(c => definition.puzzles.filter(p => !done.has(runKey(c.id, p.id))).map(p => ({ condition: c, puzzle: p })));
    const total = definition.conditions.length * definition.puzzles.length;
    this.set({ experimentId, phase: 'running', done: total - pending.length, total, current: null, startedAt: Date.now(), error: null });
    let current: ExperimentRecord = { ...record, state: 'running', updatedAt: now() };
    let lastSave = 0;
    const save = async (state: ExperimentRecord['state']) => {
      // Re-read so that a note edited meanwhile is kept; runs are owned by this runner while it runs.
      const stored = await this.db.get('experiments', experimentId);
      if (!stored) throw new Error('実行中の実験が削除されました。');
      current = { ...stored, runs: current.runs, state, updatedAt: now() };
      await this.db.put('experiments', current);
      lastSave = Date.now();
    };
    try {
      await save('running');
      for (const { condition, puzzle } of pending) {
        if (this.stopRequested) break;
        this.set({ current: { conditionId: condition.id, puzzleId: puzzle.id } });
        let executed: ExecutedRun;
        try {
          executed = await this.execute(definition, condition.deductions, puzzle, true);
        } catch (error) {
          if (error instanceof Stopped || (error instanceof WorkerStoppedError && this.stopRequested)) break;
          throw error;
        }
        const run = await BatchRunner.record(definition, condition.id, puzzle, executed, record.keepTraces);
        current = { ...current, runs: [...current.runs, run] };
        this.set({ done: this.state.done + 1 });
        if (Date.now() - lastSave > SAVE_EVERY_MS) await save('running');
      }
      await save(current.runs.length >= total ? 'done' : 'paused');
    } catch (error) {
      this.set({ error: error instanceof Error ? error.message : String(error) });
      try { await save('paused'); } catch { /* the error above is reported */ }
    } finally {
      this.stopRequested = false;
      this.set({ phase: 'idle', current: null });
    }
  }
}
