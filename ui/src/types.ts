// Shapes shared by the page, IndexedDB and the .NET Workers. Wire formats follow Interchange (schemaVersion 1).

export type CellState = 'unknown' | 'black' | 'white';
export type Known = 'black' | 'white';
export type Axis = 'row' | 'column';

export interface Cell { x: number; y: number }
export interface LineRef { axis: Axis; index: number }
export interface Assignment extends Cell { state: Known }

/** Inference-tag layers per cell (Board.LayerCount). */
export const LAYER_COUNT = 8;

/** A tag on one layer of one cell (null: cleared). */
export interface TagEntry extends Cell { layer: number; tag: string | null }

/** A clue: the `index`-th (0-based) clue of a row or column. */
export interface ClueRef { line: LineRef; index: number }

/**
 * One write a plugin made during a step, in order. A cell write may name the clue it was drawn from (API v6); either
 * write may carry the reason the plugin gave for it (API v8).
 */
export type Operation =
  | { op: 'cell'; x: number; y: number; state: Known; clue?: ClueRef | null; reason?: string | null }
  | { op: 'tag'; x: number; y: number; layer: number; tag: string | null; reason?: string | null };

export interface StepEvent {
  stepIndex: number;
  beforeRevision: number;
  afterRevision: number;
  pluginId: string;
  /** The writes in order. */
  operations: Operation[];
  /** The line a line-unit plugin was called on (null for a board-unit plugin). */
  line: LineRef | null;
  /** Cells this step set (derived from the operations). */
  assignments: Assignment[];
  alreadyKnown: Assignment[];
  /** The writes' distinct reasons joined by newlines (derived from the operations). */
  explanation: string;
  /** What plugins logged since the previous step, this step's call included (API v10; absent when nothing was logged). */
  logs?: LogEntry[];
}

/** One message a plugin wrote with Log (API v10); `line` is the line a line-unit call was on. */
export interface LogEntry { pluginId: string; line?: LineRef | null; message: string }

export type RunStatus =
  | 'RUNNING' | 'SOLVED' | 'STALLED' | 'INVALID_INPUT' | 'INVALID_DEDUCTION'
  | 'CONTRADICTION' | 'PLUGIN_ERROR' | 'TIMEOUT' | 'LIMIT_REACHED' | 'CANCELLED';

export interface PuzzleIssue { code: string; message: string; line?: LineRef; cell?: Cell }

export interface Termination {
  status: RunStatus;
  code: string;
  message: string;
  pluginId: string | null;
  exceptionType: string | null;
  cell: Cell | null;
  lines: LineRef[];
  puzzleIssues: PuzzleIssue[];
}

export interface PuzzleBody {
  width: number;
  height: number;
  rowClues: number[][];
  columnClues: number[][];
  initialCells: Assignment[];
}

export type PluginRole = 'deduction' | 'completion' | 'strategy';
export const roleLabels = { deduction: 'Deduction（推論）', completion: 'Completion（完成判定）', strategy: 'Strategy（選択戦略）' };
/** The unit a Deduction reads: the whole board, or one row or column at a time. */
export type DeductionUnit = 'board' | 'line';
/** What a person picks when creating a plugin: a role, with the Deduction role split by unit. */
export type PluginKind = DeductionUnit | 'completion' | 'strategy';
/**
 * What a file in the studio is: a plugin of one of the kinds, or a general class ('class'): a class with no parent
 * class, for helper functions and the like. A general class is never built or run by itself: it is compiled with every
 * plugin, so any plugin can use it.
 */
export type FileKind = PluginKind | 'class';
/** A file's role: a plugin's role, or 'class' for a general class. */
export type FileRole = PluginRole | 'class';
export const kindLabels: Record<FileKind, string> = {
  board: 'Deduction（ボード単位）', line: 'Deduction（ライン単位）', completion: 'Completion（完成判定）', strategy: 'Strategy（選択戦略）',
  class: '一般クラス',
};
/** The kind of a file. Deductions without a recorded unit (API v1/v2) read the board. */
export const kindOf = (p: { role?: FileRole; unit?: DeductionUnit }): FileKind =>
  (p.role ?? 'deduction') === 'deduction' ? (p.unit ?? 'board') : (p.role as 'completion' | 'strategy' | 'class');
export const roleOfKind = (kind: FileKind): FileRole => (kind === 'board' || kind === 'line' ? 'deduction' : kind);
/** A general class (no parent class): compiled with every plugin, never built or run by itself. */
export const isClassFile = (p: { role?: FileRole }) => p.role === 'class';
/**
 * A plugin as a run names it: its ID and role. A run does not name the code: before it starts, every plugin whose
 * source changed since its last build is built again, so it always uses the latest builds.
 */
export interface PluginRef { role?: PluginRole; pluginId: string }

export interface Limits {
  maxSteps: number | null;
  perCallMs: number | null;
  runMs: number | null;
}

export interface Trace {
  schemaVersion: 1;
  strategy: string;
  engineVersion: string;
  apiVersion: number;
  puzzle: PuzzleBody;
  plugins: PluginRef[];
  limits: Limits;
  initialBoard: string[] | null;
  /** Tags on the start board (a branch from a tagged board). */
  initialTags?: TagEntry[];
  status: RunStatus;
  termination: Termination | null;
  steps: StepEvent[];
  /** What plugins logged after the last step (calls that changed nothing or ended the run). */
  logs?: LogEntry[];
}

export interface PluginStatistics {
  pluginId: string;
  calls: number;
  acceptedSteps: number;
  newCells: number;
  newBlack: number;
  /** Tag writes (including clears) in accepted steps. */
  tagWrites: number;
  elapsedMs: number;
}

// ---- Stored records -------------------------------------------------------------------------

/**
 * A board puzzle (rows and columns), or a line puzzle: one line with its clues and no columns, kept in the board shape
 * (height 1, `rowClues` holds its clues, `columnClues` is empty). A line puzzle is run by a line-unit Deduction in the
 * studio; the solve page uses board puzzles only.
 */
export type PuzzleKind = 'board' | 'line';
export const puzzleKindLabels: Record<PuzzleKind, string> = { board: 'ボード', line: 'ライン' };
/** The kind of a puzzle (puzzles saved without one are board puzzles). */
export const puzzleKindOf = (p: { kind?: PuzzleKind }): PuzzleKind => p.kind ?? 'board';

export interface PuzzleRecord extends PuzzleBody {
  /** Absent for a board puzzle. */
  kind?: PuzzleKind;
  id: string;
  title: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PluginRecord {
  /** Absent for a Deduction (older data); 'class' for a general class, which is never built. */
  role?: FileRole;
  /** For a Deduction: the unit chosen at creation, then the one its latest compile reported. */
  unit?: DeductionUnit;
  /** The C# class name, which is also the file name (`${id}.cs`). Unique among the plugins, ignoring case. */
  id: string;
  /** The folder the file is in: '' for the top, otherwise names joined by '/' (e.g. "rules/lines"). */
  folder: string;
  draft: string;
  draftUpdatedAt: string;
  createdAt: string;
  /** The last successful compile. Runs use it; the next compile replaces it. Absent until the first compile. */
  build?: PluginBuild;
}

/** A plugin's compiled code: the source it was built from and the artifact (kept in the artifacts store by hash). */
export interface PluginBuild {
  role: PluginRole;
  /** For a Deduction: board or line (the base class it inherits). */
  unit?: DeductionUnit;
  source: string;
  sourceHash: string;
  artifactHash: string;
  entryType: string;
  apiVersion: number;
  compiler: string;
  compiledAt: string;
  /** What the plugin's Describe() returned after the compile (null for a v1 plugin or when the call failed). */
  description?: string | null;
  /** The general classes compiled with it, by ID (ordinal order): a change to them makes the build out of date. */
  classes?: ClassSource[];
}

/** A general class as compiled with a plugin: its ID (class name; the file is `${id}.cs`) and source. */
export interface ClassSource { id: string; source: string }

export interface ArtifactRecord { hash: string; image: Uint8Array; entryType: string }

export interface RunRecord {
  id: string;
  puzzleId: string;
  puzzleTitle: string;
  createdAt: string;
  trace: Trace;
  validation?: Record<number, ValidationReport>;
  computeMs: number | null;
  statistics: PluginStatistics[];
  note: string;
}

export interface LineupEntry { pluginId: string; enabled: boolean }

export interface Settings {
  id: 'settings';
  lineup: LineupEntry[];
  /** Plugin IDs; null uses the system default. */
  completion: string | null;
  strategy: string | null;
  limits: Limits;
  watchdogMs: number;
  cellSize: number;
  lastPuzzleId: string | null;
  /** The line puzzle chosen for 実行 in the studio (the first line puzzle when null or gone). */
  lastLinePuzzleId: string | null;
  /** Folders made in the studio's explorer ('/'-joined paths). Folders holding a plugin are shown even if absent. */
  folders: string[];
}

export const defaultSettings: Settings = {
  id: 'settings',
  lineup: [], completion: null, strategy: null,
  limits: { maxSteps: null, perCallMs: 2000, runMs: 30_000 },
  watchdogMs: 8000,
  cellSize: 26,
  lastPuzzleId: null,
  lastLinePuzzleId: null,
  folders: [],
};

export const PLUGIN_API_VERSION = 10;
export const COMPILER = 'Roslyn 5.0.0 / .NET 10.0.8 browser-wasm';

export type Verdict = 'PROVEN' | 'REFUTED' | 'UNSAT_PRESTATE' | 'UNKNOWN' | 'NOT_CHECKED';
export interface ValidationReport {
  oracleVersion: string;
  revision: number;
  multiplicity: 'NONE' | 'UNIQUE' | 'MULTIPLE' | 'UNKNOWN' | 'NOT_CHECKED';
  solutionsFound: number;
  status: Verdict | 'SAT';
  reason: string | null;
  limits: { timeMs: number; maxNodes: number };
  nodes: number;
  cells: (Assignment & { status: Verdict; witness: number | null })[];
  witnesses: string[][];
  /** A check of a board alone (a puzzle or a run's start): the solutions found, at most two (absent in older reports). */
  solutions?: string[][];
}
