// Clients for the two .NET Workers (same script, different role). Requests time out on a watchdog: the Worker is
// terminated and a fresh one is booted, because a plugin stuck in a loop cannot be interrupted from inside.
import type { ClassSource, DeductionUnit, FileKind, LogEntry, PluginRole, PluginStatistics, PuzzleIssue, RunStatus, StepEvent, Termination, Trace } from './types';

export type WorkerState = 'booting' | 'ready' | 'failed';

export class WatchdogError extends Error {
  constructor(readonly method: string, readonly ms: number) {
    super(`${method} が ${ms} ms 以内に応答しませんでした。Worker を終了して再起動しました。`);
  }
}

export class WorkerStoppedError extends Error {
  constructor() { super('Worker を停止しました。'); }
}

interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: number; method: string }

export class DotnetWorker {
  state: WorkerState = 'booting';
  error = '';
  /** Increments on every (re)start; artifacts loaded into an older generation are gone. */
  generation = 0;
  private worker!: Worker;
  private ready!: Promise<void>;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private listeners = new Set<() => void>();

  constructor(readonly role: 'compiler' | 'execution') {
    this.start();
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private emit() {
    for (const l of this.listeners) l();
  }

  private start() {
    this.generation++;
    this.state = 'booting';
    this.error = '';
    this.emit();
    const worker = new Worker(`./dotnet-worker.js?role=${this.role}`, { type: 'module' });
    this.worker = worker;
    this.ready = new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => {
        if (data.ready) {
          this.state = 'ready';
          this.emit();
          resolve();
        } else if (data.bootError !== undefined) {
          this.fail(data.bootError);
          reject(new Error(data.bootError));
        } else {
          const entry = this.pending.get(data.id);
          if (!entry) return;
          this.pending.delete(data.id);
          clearTimeout(entry.timer);
          if (data.error !== undefined) entry.reject(new Error(data.error));
          else entry.resolve(data.result);
        }
      };
      worker.onerror = event => {
        event.preventDefault();
        const message = event.message || 'Worker でエラーが発生しました。';
        if (this.state === 'booting') {
          this.fail(message);
          reject(new Error(message));
        }
      };
    });
    this.ready.catch(() => undefined);
  }

  private fail(message: string) {
    this.state = 'failed';
    this.error = message;
    this.emit();
  }

  get busy() {
    return this.pending.size > 0;
  }

  /** Terminates the Worker (rejecting in-flight calls with `reason`) and boots a new one. */
  restart(reason: Error = new WorkerStoppedError()) {
    this.worker.terminate();
    const entries = [...this.pending.values()];
    this.pending.clear();
    for (const entry of entries) {
      clearTimeout(entry.timer);
      entry.reject(reason);
    }
    this.start();
  }

  async call<T>(method: string, args: unknown[], timeoutMs?: number): Promise<T> {
    await this.ready;
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = { resolve: resolve as (v: unknown) => void, reject, method };
      if (timeoutMs) entry.timer = window.setTimeout(() => this.restart(new WatchdogError(method, timeoutMs)), timeoutMs);
      this.pending.set(id, entry);
      this.worker.postMessage({ id, method, args });
    });
  }
}

// ---- Compiler -------------------------------------------------------------------------------

export interface Marker { id: string; message: string; severity: 'Error' | 'Warning'; line: number; column: number; endLine: number; endColumn: number }
/** A public API type (`member` absent) or member; `variable` names the person's local typed by it. */
export interface ApiSymbol { type: string; member?: string; variable?: string }
export interface Completion { start: number; end: number; items: { label: string; kind: string; insertText: string; detail?: string; api?: ApiSymbol }[] }
export type BuildResult =
  /** `classErrors`: the general classes (file names) with compile errors. */
  | { status: 'compile'; markers: Marker[]; classErrors: string[] }
  | { status: 'contract'; message: string; markers: Marker[] }
  | { status: 'ok'; role: PluginRole; unit: DeductionUnit | null; entryType: string; image: string; markers: Marker[] };

/** How the formatter lays out code (the editor settings 整形での括弧の位置 and switch 文の case の位置). */
export interface FormatStyle { braceStyle: 'kr' | 'attach' | 'allman'; switchCaseIndent: 'flush' | 'indented' }
export interface TextChange { start: number; end: number; text: string }

const COMPILER_TIMEOUT = 120_000;

/** The general classes compiled with a source, as the compiler takes them (file names and sources). */
const classesJson = (classes: ClassSource[]) => JSON.stringify(classes.map(c => ({ name: `${c.id}.cs`, source: c.source })));

/**
 * Language services and builds. `classes` are the general classes compiled with the source (without the source's own
 * file): the plugin can use them, and the editor knows them. Problems are reported for the source only.
 */
export class CompilerClient {
  constructor(readonly worker: DotnetWorker) {}
  /**
   * The source's problems, and the kind its parent class gives the file named `name` (its class name): a plugin kind,
   * 'class' for a general class, or null while the source does not say yet (no such class, a parent class being typed,
   * or errors in what would be a general class).
   */
  async diagnose(source: string, classes: ClassSource[] = [], name = ''): Promise<{ markers: Marker[]; kind: FileKind | null }> {
    return JSON.parse(await this.worker.call<string>('Diagnose', [source, classesJson(classes), name], COMPILER_TIMEOUT));
  }
  /** The whole source formatted in the editor's style (where braces go, and whether case labels are indented). */
  format(source: string, style: FormatStyle): Promise<string> {
    return this.worker.call<string>('Format', [source, style.braceStyle, style.switchCaseIndent], COMPILER_TIMEOUT);
  }
  /** The changes that format the text between the offsets `start` and `end` (in offsets of `source`). */
  async formatRange(source: string, start: number, end: number, style: FormatStyle): Promise<TextChange[]> {
    return JSON.parse(await this.worker.call<string>('FormatRange', [source, start, end, style.braceStyle, style.switchCaseIndent], COMPILER_TIMEOUT));
  }
  async complete(source: string, offset: number, classes: ClassSource[] = []): Promise<Completion> {
    return JSON.parse(await this.worker.call<string>('Complete', [source, offset, classesJson(classes)], COMPILER_TIMEOUT));
  }
  /** The public API symbol at the caret (or just after an identifier), resolved by Roslyn; null elsewhere. */
  async symbolAt(source: string, offset: number, classes: ClassSource[] = []): Promise<ApiSymbol | null> {
    return JSON.parse(await this.worker.call<string>('SymbolAt', [source, offset, classesJson(classes)], COMPILER_TIMEOUT));
  }
  /**
   * Compiles a general class with the other general classes to check it; no code is kept. `classErrors` names the other
   * general classes with errors, and `types` the types the file declares outside other types.
   */
  async checkClass(source: string, classes: ClassSource[] = []): Promise<{ ok: boolean; markers: Marker[]; classErrors: string[]; types: string[] }> {
    return JSON.parse(await this.worker.call<string>('CheckClass', [source, classesJson(classes)], COMPILER_TIMEOUT));
  }
  async build(source: string, assemblyName: string, classes: ClassSource[] = []): Promise<BuildResult> {
    return JSON.parse(await this.worker.call<string>('Build', [source, assemblyName, classesJson(classes)], COMPILER_TIMEOUT));
  }
  async validatePuzzle(json: string): Promise<{ ok: true; issues: PuzzleIssue[] } | { ok: false; message: string }> {
    return JSON.parse(await this.worker.call<string>('ValidatePuzzle', [json], COMPILER_TIMEOUT));
  }
}

export const decodeBase64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));

// ---- Execution ------------------------------------------------------------------------------

export class ExecutionError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export interface Snapshot {
  status: RunStatus;
  revision: number;
  steps: StepEvent[];
  /** What plugins logged after the last step so far. */
  logs: LogEntry[];
  termination: Termination | null;
  computeMs: number;
  statistics: PluginStatistics[];
}

/** A line-unit Deduction run on a line puzzle (studio): its steps, how it ended, and the line it started from. */
export interface LineRunResult {
  status: RunStatus;
  termination: Termination | null;
  steps: StepEvent[];
  /** What the plugin logged after the last step (the call that changed nothing or ended the run). */
  logs: LogEntry[];
  /** The line at the start: "#" black, "x" white, "." unknown. */
  initialLine: string;
  computeMs: number;
}

/** A Try: the step the plugin would make on the current board (null if it changes nothing), or its failure. */
export interface TryResult { failure: Termination | null; step: StepEvent | null; logs: LogEntry[] }

type Reply<T> = ({ ok: true } & T) | { ok: false; code: string; message: string };

export class ExecutionClient {
  constructor(readonly worker: DotnetWorker) {}

  private async invoke<T>(method: string, args: unknown[], timeoutMs: number): Promise<T> {
    const reply = JSON.parse(await this.worker.call<string>(method, args, timeoutMs)) as Reply<T>;
    if (!reply.ok) throw new ExecutionError(reply.code, reply.message);
    return reply;
  }

  async ensureLoaded(artifacts: { hash: string; image: Uint8Array; entryType: string }[], timeoutMs: number) {
    for (const a of artifacts) {
      if (await this.worker.call<boolean>('IsLoaded', [a.hash], timeoutMs)) continue;
      await this.invoke('Load', [a.image, a.hash, a.entryType], timeoutMs);
    }
  }

  async start(config: unknown, timeoutMs: number): Promise<Trace> {
    return (await this.invoke<{ trace: Trace }>('Start', [JSON.stringify(config)], timeoutMs)).trace;
  }

  step(maxSteps: number, budgetMs: number, timeoutMs: number): Promise<Snapshot> {
    return this.invoke<Snapshot>('Step', [maxSteps, budgetMs], timeoutMs);
  }

  cancel(timeoutMs: number): Promise<Snapshot> {
    return this.invoke<Snapshot>('Cancel', [], timeoutMs);
  }

  try(pluginId: string, artifactHash: string, timeoutMs: number): Promise<TryResult> {
    return this.invoke<TryResult>('Try', [pluginId, artifactHash], timeoutMs);
  }

  /**
   * Runs a line-unit Deduction on a line puzzle to the end, apart from the run that `start` began (which it leaves as it
   * is). Config: { puzzle: line puzzle JSON, plugin: { pluginId, artifactHash }, limits }.
   */
  runLine(config: unknown, timeoutMs: number): Promise<LineRunResult> {
    return this.invoke<LineRunResult>('RunLine', [JSON.stringify(config)], timeoutMs);
  }

  /** The plugin's own description (Plugin.Describe), or null for a v1 plugin. Runs plugin code: use the watchdog. */
  async describe(artifactHash: string, timeoutMs: number): Promise<string | null> {
    return (await this.invoke<{ description: string | null }>('Describe', [artifactHash], timeoutMs)).description;
  }

  async trace(timeoutMs: number): Promise<Trace> {
    const parsed = JSON.parse(await this.worker.call<string>('Trace', [], timeoutMs));
    if (parsed.ok === false) throw new ExecutionError(parsed.code, parsed.message);
    return parsed as Trace;
  }
}
