// Shapes shared by the page, IndexedDB and the .NET Workers. Wire formats follow Interchange (schemaVersion 1).

export type CellState = 'unknown' | 'filled' | 'empty';
export type Known = 'filled' | 'empty';
export type Axis = 'row' | 'column';

export interface Cell { x: number; y: number }
export interface LineRef { axis: Axis; index: number }
export interface Assignment extends Cell { state: Known }

export interface Evidence { cells: Cell[]; lines: LineRef[]; explanation: string }

export interface StepEvent {
  stepIndex: number;
  beforeRevision: number;
  afterRevision: number;
  pluginId: string;
  pluginVersion: string;
  assignments: Assignment[];
  alreadyKnown: Assignment[];
  evidence: Evidence;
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
  deductionIndex: number | null;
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

export interface PluginRef { pluginId: string; version: string; artifactHash: string | null }

export interface Limits {
  maxSteps: number | null;
  maxDeductionsPerCall: number;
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
  status: RunStatus;
  termination: Termination | null;
  steps: StepEvent[];
}

export interface PluginStatistics {
  pluginId: string;
  calls: number;
  acceptedSteps: number;
  examinedDeductions: number;
  newCells: number;
  newFilled: number;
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
  id: string; // e.g. human.my-rule
  title: string;
  description: string;
  rationale: string;
  origin: Origin;
  author: string;
  methodCategory: string;
  mastery: string;
  notes: string;
  draft: string;
  draftUpdatedAt: string;
  createdAt: string;
  latestVersion: number;
}

export interface PluginVersionRecord {
  key: string; // `${pluginId}@${version}`
  pluginId: string;
  version: string;
  source: string;
  sourceHash: string;
  artifactHash: string;
  entryType: string;
  apiVersion: number;
  compiler: string;
  compiledAt: string;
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

export interface LineupEntry { pluginId: string; version: string; enabled: boolean }

export interface Settings {
  id: 'settings';
  lineup: LineupEntry[];
  limits: Limits;
  watchdogMs: number;
  cellSize: number;
  lastPuzzleId: string | null;
}

export const defaultSettings: Settings = {
  id: 'settings',
  lineup: [],
  limits: { maxSteps: null, maxDeductionsPerCall: 100_000, perCallMs: 2000, runMs: 30_000 },
  watchdogMs: 8000,
  cellSize: 26,
  lastPuzzleId: null,
};

export const PLUGIN_API_VERSION = 1;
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
