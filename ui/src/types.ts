// Shapes shared by the page, IndexedDB and the .NET Workers. Wire formats follow Interchange (schemaVersion 1).

export type CellState = 'unknown' | 'filled' | 'empty';
export type Known = 'filled' | 'empty';
export type Axis = 'row' | 'column';

export interface Cell { x: number; y: number }
export interface LineRef { axis: Axis; index: number }
export interface Assignment extends Cell { state: Known }

/** Evidence as recorded by engine 0.2 (plugin API v4 and earlier), when a Deduction returned it. */
export interface Evidence { cells: Cell[]; lines: LineRef[]; explanation: string }

/** Inference-tag layers per cell (Board.LayerCount). */
export const LAYER_COUNT = 8;

/** A tag on one layer of one cell (null: cleared). */
export interface TagEntry extends Cell { layer: number; tag: string | null }

/** A clue: the `index`-th (0-based) clue of a row or column. */
export interface ClueRef { line: LineRef; index: number }

/** One write a plugin made during a step, in order. A cell write may name the clue it was drawn from (API v6). */
export type Operation =
  | { op: 'cell'; x: number; y: number; state: Known; clue?: ClueRef | null }
  | { op: 'tag'; x: number; y: number; layer: number; tag: string | null }
  | { op: 'explain'; text: string };

export interface StepEvent {
  stepIndex: number;
  beforeRevision: number;
  afterRevision: number;
  pluginId: string;
  pluginVersion: string;
  /** The writes in order (engine 0.3+). Older records have only assignments and evidence: see operationsOf. */
  operations?: Operation[];
  /** The line a line-unit plugin was called on (engine 0.3+). */
  line?: LineRef | null;
  /** Cells this step set (derived from the operations). */
  assignments: Assignment[];
  alreadyKnown: Assignment[];
  /** The Explain texts joined by newlines (engine 0.3+). */
  explanation?: string;
  /** Engine 0.2 only. */
  evidence?: Evidence;
}

export type RunStatus =
  | 'RUNNING' | 'SOLVED' | 'STALLED' | 'INVALID_INPUT' | 'INVALID_DEDUCTION'
  | 'CONTRADICTION' | 'PLUGIN_ERROR' | 'TIMEOUT' | 'LIMIT_REACHED' | 'CANCELLED';

export interface PuzzleIssue { code: string; message: string; line?: LineRef; cell?: Cell }

export interface Termination {
  status: RunStatus;
  code: string;
  message: string;
  pluginId: string | null;
  /** Engine 0.2 only: which listed deduction was invalid. */
  deductionIndex?: number | null;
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
export const kindLabels: Record<PluginKind, string> = {
  board: 'Deduction（ボード単位）', line: 'Deduction（ライン単位）', completion: 'Completion（完成判定）', strategy: 'Strategy（選択戦略）',
};
/** The kind of a plugin. Deductions without a recorded unit (API v1/v2) read the board. */
export const kindOf = (p: { role?: PluginRole; unit?: DeductionUnit }): PluginKind =>
  (p.role ?? 'deduction') === 'deduction' ? (p.unit ?? 'board') : (p.role as 'completion' | 'strategy');
export const roleOfKind = (kind: PluginKind): PluginRole => (kind === 'board' || kind === 'line' ? 'deduction' : kind);
/**
 * A plugin as a run names it. `version` is the trace format's code identifier: the app fills it with the start of the
 * artifact hash (see `codeId`), so it changes whenever the plugin is compiled to different code.
 */
export interface PluginRef { role?: PluginRole; pluginId: string; version: string; artifactHash: string | null }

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
}

export interface PluginStatistics {
  pluginId: string;
  calls: number;
  acceptedSteps: number;
  /** Engine 0.2 only. */
  examinedDeductions?: number;
  newCells: number;
  newFilled: number;
  /** Tag writes (including clears) in accepted steps (engine 0.3+). */
  tagWrites?: number;
  elapsedMs: number;
}

// ---- Stored records -------------------------------------------------------------------------

export interface PuzzleSource { kind: string; license: string | null; reference?: string; author?: string }

export interface PuzzleRecord extends PuzzleBody {
  id: string;
  title: string;
  source: PuzzleSource | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export type Origin = 'human' | 'ai' | 'joint' | 'fixture';
export const masteryLevels = ['未記入', '未理解', '理解', '例題で再現', '未知問題で使用', '定着'] as const;

export interface PluginRecord {
  role?: PluginRole;
  /** For a Deduction: the unit chosen at creation, then the one its latest compile reported. */
  unit?: DeductionUnit;
  /** The C# class name, which is also the file name (`${id}.cs`). Unique among the plugins, ignoring case. */
  id: string;
  /** The folder the file is in: '' for the top, otherwise names joined by '/' (e.g. "rules/lines"). */
  folder: string;
  rationale: string;
  origin: Origin;
  mastery: string;
  notes: string;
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
}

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
  folders: [],
};

export const PLUGIN_API_VERSION = 6;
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
}

// ---- Experiments (design document 12) -------------------------------------------------------

/** How the conditions were generated. Only combinatorics over the chosen deductions; no reasoning. */
export type DesignKind = 'compare' | 'single' | 'addition' | 'ablation' | 'subsets' | 'orders';

export interface ExperimentPuzzle { id: string; title: string; tags: string[]; hash: string; body: PuzzleBody }

export interface Condition {
  id: string;
  label: string;
  /** Deductions in priority order (pinned versions). */
  deductions: PluginRef[];
  /** The baseline the other conditions are compared with (at most one). */
  baseline?: boolean;
  added?: string;
  removed?: string;
}

export interface ExperimentDefinition {
  format: 'oekaki-logic-lab-experiment';
  schemaVersion: 1;
  title: string;
  design: { kind: DesignKind; plugins: PluginRef[]; base?: string[]; seed?: number; sample?: number };
  puzzles: ExperimentPuzzle[];
  conditions: Condition[];
  completion: PluginRef | null;
  strategy: PluginRef | null;
  limits: Limits;
  watchdogMs: number;
  compiler: string;
}

export type VerificationStatus = 'PROVEN' | 'REFUTED' | 'UNSAT_PRESTATE' | 'UNKNOWN' | 'NOT_CHECKED';

export interface PluginContribution { pluginId: string; steps: number; cells: number; filled: number }

export interface ExperimentRun {
  conditionId: string;
  puzzleId: string;
  status: RunStatus;
  code: string;
  steps: number;
  /** Known cells at the start and at the end. */
  initialKnown: number;
  known: number;
  total: number;
  computeMs: number | null;
  contributions: PluginContribution[];
  statistics: PluginStatistics[];
  finalRows: string[] | null;
  /** sha256 of the canonical run condition (puzzle, start, pinned versions, strategy, limits, versions). */
  conditionHash: string;
  /** sha256 of the canonical trace (no timings). */
  traceHash: string;
  trace?: Trace;
  verification?: { status: VerificationStatus; proven: number; refuted: number; unknown: number; unsat: number; oracle: string; timeMs: number };
}

export type ExperimentState = 'ready' | 'running' | 'paused' | 'done';

export interface ExperimentRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  definition: ExperimentDefinition;
  keepTraces: boolean;
  state: ExperimentState;
  runs: ExperimentRun[];
  note: string;
}
