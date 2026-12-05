// Statistics over finished experiment runs (design document 12.3). Everything here is computed from recorded
// traces and run summaries only: it counts outcomes and cells, it never decides a cell.
// No runtime imports, so Node can load it directly for tests (type stripping).
import type {
  Condition, ExperimentDefinition, ExperimentRun, PluginContribution, PluginStatistics, RunStatus, Trace,
} from '../types';

export type Outcome = 'solved' | 'stalled' | 'abnormal' | 'limit' | 'cancelled';

export const outcomeLabels: Record<Outcome, string> = {
  solved: '完答', stalled: '手詰まり', abnormal: '異常', limit: '制限', cancelled: '中断',
};

/** SOLVED and STALLED are observations; abnormal ends and limits are kept apart (design 12.3). */
export function outcomeOf(status: RunStatus): Outcome {
  switch (status) {
    case 'SOLVED': return 'solved';
    case 'STALLED': return 'stalled';
    case 'TIMEOUT': case 'LIMIT_REACHED': return 'limit';
    case 'CANCELLED': case 'RUNNING': return 'cancelled';
    default: return 'abnormal';
  }
}

export const runKey = (conditionId: string, puzzleId: string) => conditionId + '\u0000' + puzzleId;

export function indexRuns(runs: ExperimentRun[]): Map<string, ExperimentRun> {
  return new Map(runs.map(r => [runKey(r.conditionId, r.puzzleId), r]));
}

// ---- One run ------------------------------------------------------------------------------

const knownIn = (rows: string[]) => rows.reduce((n, r) => n + [...r].filter(c => c !== '.').length, 0);

/** Final rows of a trace: the recorded start with every recorded assignment applied. */
export function finalRowsOf(trace: Trace): string[] | null {
  if (!trace.initialBoard) return null;
  const grid = trace.initialBoard.map(r => r.split(''));
  for (const step of trace.steps) for (const a of step.assignments) grid[a.y][a.x] = a.state === 'filled' ? '#' : 'x';
  return grid.map(r => r.join(''));
}

/** Per-plugin contribution counted from the accepted steps of a trace. */
export function contributionsOf(trace: Trace): PluginContribution[] {
  const byId = new Map<string, PluginContribution>();
  for (const p of trace.plugins) if ((p.role ?? 'deduction') === 'deduction') byId.set(p.pluginId, { pluginId: p.pluginId, steps: 0, cells: 0, filled: 0 });
  for (const step of trace.steps) {
    const c = byId.get(step.pluginId) ?? { pluginId: step.pluginId, steps: 0, cells: 0, filled: 0 };
    c.steps++;
    c.cells += step.assignments.length;
    c.filled += step.assignments.filter(a => a.state === 'filled').length;
    byId.set(step.pluginId, c);
  }
  return [...byId.values()];
}

/** The summary fields of a run that depend only on its trace (no timings, no hashes). */
export function summarizeTrace(trace: Trace) {
  const total = trace.puzzle.width * trace.puzzle.height;
  const finalRows = finalRowsOf(trace);
  return {
    status: trace.status,
    code: trace.termination?.code ?? '',
    steps: trace.steps.length,
    initialKnown: trace.initialBoard ? knownIn(trace.initialBoard) : 0,
    known: finalRows ? knownIn(finalRows) : 0,
    total,
    contributions: contributionsOf(trace),
    finalRows,
  };
}

/** JSON with sorted object keys, for hashing conditions and traces independently of property order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return '{' + entries.map(([k, v]) => JSON.stringify(k) + ':' + canonicalJson(v)).join(',') + '}';
}

// ---- Conditions ---------------------------------------------------------------------------

export interface ContributionTotal extends PluginContribution { calls: number; examined: number; elapsedMs: number }

export interface ConditionSummary {
  condition: Condition;
  size: number;
  runs: number;
  expected: number;
  outcomes: Record<Outcome, number>;
  byStatus: Partial<Record<RunStatus, number>>;
  /** Solved runs / runs. null with no runs. */
  solvedRate: number | null;
  /** Mean of known / total over the runs. */
  knownRate: number | null;
  /** Mean of newly known / initially unknown (equals knownRate without initial cells). */
  newKnownRate: number | null;
  steps: number;
  cellsPerStep: number | null;
  medianComputeMs: number | null;
  verification: { proven: number; refuted: number; unknown: number; unsat: number; notChecked: number };
  /** SOLVED and every step PROVEN. */
  verifiedSolved: number;
  contributions: ContributionTotal[];
  solvedPuzzles: Set<string>;
}

export interface ConditionDelta {
  solved: number;
  knownRate: number | null;
  abnormal: number;
  gained: string[];
  lost: string[];
}

export interface ExperimentSummary {
  conditions: ConditionSummary[];
  baseline: ConditionSummary | null;
  deltas: Map<string, ConditionDelta>;
  complete: number;
  planned: number;
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function summarizeCondition(condition: Condition, runs: ExperimentRun[], expected: number): ConditionSummary {
  const outcomes: Record<Outcome, number> = { solved: 0, stalled: 0, abnormal: 0, limit: 0, cancelled: 0 };
  const byStatus: Partial<Record<RunStatus, number>> = {};
  const verification = { proven: 0, refuted: 0, unknown: 0, unsat: 0, notChecked: 0 };
  const contributions = new Map<string, ContributionTotal>(condition.deductions.map(p =>
    [p.pluginId, { pluginId: p.pluginId, steps: 0, cells: 0, filled: 0, calls: 0, examined: 0, elapsedMs: 0 }]));
  let verifiedSolved = 0;
  let steps = 0;
  let cells = 0;
  const solvedPuzzles = new Set<string>();
  for (const run of runs) {
    const outcome = outcomeOf(run.status);
    outcomes[outcome]++;
    byStatus[run.status] = (byStatus[run.status] ?? 0) + 1;
    if (outcome === 'solved') solvedPuzzles.add(run.puzzleId);
    steps += run.steps;
    switch (run.verification?.status ?? 'NOT_CHECKED') {
      case 'PROVEN': verification.proven++; if (outcome === 'solved') verifiedSolved++; break;
      case 'REFUTED': verification.refuted++; break;
      case 'UNKNOWN': verification.unknown++; break;
      case 'UNSAT_PRESTATE': verification.unsat++; break;
      default: verification.notChecked++;
    }
    for (const c of run.contributions) {
      const total = contributions.get(c.pluginId) ?? { pluginId: c.pluginId, steps: 0, cells: 0, filled: 0, calls: 0, examined: 0, elapsedMs: 0 };
      total.steps += c.steps; total.cells += c.cells; total.filled += c.filled;
      cells += c.cells;
      contributions.set(c.pluginId, total);
    }
    for (const s of run.statistics as PluginStatistics[]) {
      const total = contributions.get(s.pluginId);
      if (total) { total.calls += s.calls; total.examined += s.examinedDeductions; total.elapsedMs += s.elapsedMs; }
    }
  }
  return {
    condition, size: condition.deductions.length, runs: runs.length, expected, outcomes, byStatus,
    solvedRate: runs.length ? outcomes.solved / runs.length : null,
    knownRate: mean(runs.map(r => r.known / r.total)),
    newKnownRate: mean(runs.filter(r => r.total > r.initialKnown).map(r => (r.known - r.initialKnown) / (r.total - r.initialKnown))),
    steps, cellsPerStep: steps ? cells / steps : null,
    medianComputeMs: median(runs.flatMap(r => (r.computeMs === null ? [] : [r.computeMs]))),
    verification, verifiedSolved, contributions: [...contributions.values()], solvedPuzzles,
  };
}

/** Per-condition counts and the difference of each condition from the baseline on the puzzles both ran. */
export function summarize(definition: ExperimentDefinition, runs: ExperimentRun[]): ExperimentSummary {
  const byCondition = new Map<string, ExperimentRun[]>(definition.conditions.map(c => [c.id, []]));
  for (const run of runs) byCondition.get(run.conditionId)?.push(run);
  const expected = definition.puzzles.length;
  const conditions = definition.conditions.map(c => summarizeCondition(c, byCondition.get(c.id) ?? [], expected));
  const baseline = conditions.find(c => c.condition.baseline) ?? null;
  const deltas = new Map<string, ConditionDelta>();
  if (baseline) {
    const baseRuns = new Map((byCondition.get(baseline.condition.id) ?? []).map(r => [r.puzzleId, r]));
    for (const summary of conditions) {
      if (summary === baseline) continue;
      const shared = (byCondition.get(summary.condition.id) ?? []).filter(r => baseRuns.has(r.puzzleId));
      const pairs = shared.map(r => [r, baseRuns.get(r.puzzleId)!] as const);
      const solved = (r: ExperimentRun) => r.status === 'SOLVED';
      const known = pairs.map(([r, b]) => r.known / r.total - b.known / b.total);
      deltas.set(summary.condition.id, {
        solved: pairs.filter(([r]) => solved(r)).length - pairs.filter(([, b]) => solved(b)).length,
        knownRate: mean(known),
        abnormal: pairs.filter(([r]) => outcomeOf(r.status) === 'abnormal').length - pairs.filter(([, b]) => outcomeOf(b.status) === 'abnormal').length,
        gained: pairs.filter(([r, b]) => solved(r) && !solved(b)).map(([r]) => r.puzzleId),
        lost: pairs.filter(([r, b]) => !solved(r) && solved(b)).map(([r]) => r.puzzleId),
      });
    }
  }
  return { conditions, baseline, deltas, complete: runs.length, planned: definition.conditions.length * expected };
}

// ---- Combination search -------------------------------------------------------------------

const setKey = (ids: string[]) => [...ids].sort().join('\u0000');
const isSubset = (a: string[], b: Set<string>) => a.every(x => b.has(x));

export interface SetFamily {
  /** Sets (plugin IDs in candidate order) that reached the goal. */
  solving: string[][];
  /** Goal-reaching sets with no goal-reaching proper subset among the tested sets. */
  minimal: string[][];
  /** Size of the smallest goal-reaching set. */
  smallest: number | null;
  /** In every goal-reaching set (removing one breaks every tested solution). */
  essential: string[];
}

function family(solvingSets: string[][]): SetFamily {
  const sets = solvingSets.map(s => ({ ids: s, has: new Set(s) }));
  const minimal = sets.filter(s => !sets.some(t => t.ids.length < s.ids.length && isSubset(t.ids, s.has))).map(s => s.ids);
  const smallest = sets.length ? Math.min(...sets.map(s => s.ids.length)) : null;
  const essential = sets.length ? sets[0].ids.filter(id => sets.every(s => s.has.has(id))) : [];
  return { solving: sets.map(s => s.ids), minimal, smallest, essential };
}

export interface NonMonotone { puzzleId: string; subset: string[]; superset: string[]; supersetStatus: RunStatus }

export interface CombinationAnalysis {
  perPuzzle: { puzzleId: string; tested: number; family: SetFamily }[];
  /** Over the whole corpus: the sets that solved the most puzzles. */
  corpus: { best: number; family: SetFamily; tested: number };
  /** A solving set whose one-larger superset did not solve: the reason not to prune (design 12.2). */
  nonMonotone: NonMonotone[];
}

/**
 * Observed minimal sets. Only tested sets count; a set that was not run is never inferred to solve or fail.
 * Sets are the plugin IDs of each condition, so order inside a condition is ignored here.
 */
export function analyzeCombinations(definition: ExperimentDefinition, runs: ExperimentRun[]): CombinationAnalysis {
  const index = indexRuns(runs);
  const conditions = definition.conditions;
  const ids = (c: Condition) => c.deductions.map(p => p.pluginId);
  const perPuzzle = definition.puzzles.map(p => {
    const tested = conditions.filter(c => index.has(runKey(c.id, p.id)));
    const solving = tested.filter(c => index.get(runKey(c.id, p.id))!.status === 'SOLVED').map(ids);
    return { puzzleId: p.id, tested: tested.length, family: family(solving) };
  });
  const complete = conditions.filter(c => definition.puzzles.every(p => index.has(runKey(c.id, p.id))));
  const solvedCount = (c: Condition) => definition.puzzles.filter(p => index.get(runKey(c.id, p.id))!.status === 'SOLVED').length;
  const best = complete.length ? Math.max(...complete.map(solvedCount)) : 0;
  const corpus = { best, tested: complete.length, family: family(best > 0 ? complete.filter(c => solvedCount(c) === best).map(ids) : []) };

  const byKey = new Map(conditions.map(c => [setKey(ids(c)), c]));
  const nonMonotone: NonMonotone[] = [];
  const all = definition.design.plugins.map(p => p.pluginId);
  for (const p of definition.puzzles) {
    for (const c of conditions) {
      const run = index.get(runKey(c.id, p.id));
      if (run?.status !== 'SOLVED') continue;
      for (const extra of all) {
        if (ids(c).includes(extra)) continue;
        const superset = byKey.get(setKey([...ids(c), extra]));
        const larger = superset && index.get(runKey(superset.id, p.id));
        if (larger && larger.status !== 'SOLVED') nonMonotone.push({ puzzleId: p.id, subset: ids(c), superset: ids(superset), supersetStatus: larger.status });
      }
    }
  }
  return { perPuzzle, corpus, nonMonotone };
}

// ---- Order sensitivity --------------------------------------------------------------------

export interface OrderAnalysis {
  perPuzzle: {
    puzzleId: string;
    orders: number;
    /** Distinct (status, final board) pairs across the orders. */
    finals: number;
    statuses: Partial<Record<RunStatus, number>>;
    steps: { min: number; max: number; median: number } | null;
  }[];
  /** Puzzles whose result did not depend on the order among the tested orders. */
  invariant: number;
  /** Mean step count by the plugin placed first. */
  firstPlace: { pluginId: string; runs: number; meanSteps: number | null; solved: number }[];
}

export function analyzeOrders(definition: ExperimentDefinition, runs: ExperimentRun[]): OrderAnalysis {
  const byPuzzle = new Map<string, ExperimentRun[]>(definition.puzzles.map(p => [p.id, []]));
  for (const r of runs) byPuzzle.get(r.puzzleId)?.push(r);
  const perPuzzle = definition.puzzles.map(p => {
    const list = byPuzzle.get(p.id) ?? [];
    const statuses: Partial<Record<RunStatus, number>> = {};
    for (const r of list) statuses[r.status] = (statuses[r.status] ?? 0) + 1;
    const counts = list.map(r => r.steps);
    return {
      puzzleId: p.id, orders: list.length, statuses,
      finals: new Set(list.map(r => r.status + '\u0000' + (r.finalRows ?? []).join('/'))).size,
      steps: counts.length ? { min: Math.min(...counts), max: Math.max(...counts), median: median(counts)! } : null,
    };
  });
  const conditionById = new Map(definition.conditions.map(c => [c.id, c]));
  const firstPlace = definition.design.plugins.map(plugin => {
    const list = runs.filter(r => conditionById.get(r.conditionId)?.deductions[0]?.pluginId === plugin.pluginId);
    return { pluginId: plugin.pluginId, runs: list.length, meanSteps: mean(list.map(r => r.steps)), solved: list.filter(r => r.status === 'SOLVED').length };
  });
  return { perPuzzle, invariant: perPuzzle.filter(p => p.orders > 1 && p.finals === 1).length, firstPlace };
}

// ---- Cells --------------------------------------------------------------------------------

/** For one puzzle: in how many of the given runs each cell was still unknown at the end. */
export function unknownFrequency(runs: ExperimentRun[], width: number, height: number): { counts: number[][]; runs: number } {
  const counts: number[][] = Array.from({ length: height }, () => new Array<number>(width).fill(0));
  let n = 0;
  for (const r of runs) {
    if (!r.finalRows) continue;
    n++;
    r.finalRows.forEach((row, y) => [...row].forEach((c, x) => { if (c === '.') counts[y][x]++; }));
  }
  return { counts, runs: n };
}

/** Which step decided each cell, and by which plugin (0 = known at the start, null = never decided). */
export function decisionMap(trace: Trace): { step: (number | null)[][]; plugin: (string | null)[][] } {
  const { width, height } = trace.puzzle;
  const start = trace.initialBoard;
  const step: (number | null)[][] = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => (start && start[y][x] !== '.' ? 0 : null)));
  const plugin = Array.from({ length: height }, () => new Array<string | null>(width).fill(null));
  for (const s of trace.steps) for (const a of s.assignments) { step[a.y][a.x] = s.stepIndex; plugin[a.y][a.x] = s.pluginId; }
  return { step, plugin };
}

// ---- CSV ----------------------------------------------------------------------------------

const csvCell = (v: unknown) => {
  const text = v === null || v === undefined ? '' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(6)) : String(v);
  return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
};
const csv = (rows: unknown[][]) => rows.map(r => r.map(csvCell).join(',')).join('\n') + '\n';

/** One row per run (long format). Plugin columns follow the candidate order of the design. */
export function runsCsv(definition: ExperimentDefinition, runs: ExperimentRun[]): string {
  const conditions = new Map(definition.conditions.map(c => [c.id, c]));
  const puzzles = new Map(definition.puzzles.map(p => [p.id, p]));
  const plugins = definition.design.plugins.map(p => p.pluginId);
  const header = [
    'condition_id', 'condition_label', 'baseline', 'deductions', 'puzzle_id', 'puzzle_title', 'puzzle_hash', 'width', 'height',
    'status', 'outcome', 'code', 'steps', 'initial_known', 'known', 'total', 'known_rate', 'compute_ms', 'verification',
    'condition_hash', 'trace_hash', ...plugins.flatMap(id => [id + ':steps', id + ':cells', id + ':filled']),
  ];
  const rows = runs.map(r => {
    const c = conditions.get(r.conditionId);
    const p = puzzles.get(r.puzzleId);
    const contribution = new Map(r.contributions.map(x => [x.pluginId, x]));
    return [
      r.conditionId, c?.label, c?.baseline ? 1 : 0, c?.deductions.map(d => d.pluginId + '@' + d.version).join(' > '),
      r.puzzleId, p?.title, p?.hash, p?.body.width, p?.body.height,
      r.status, outcomeOf(r.status), r.code, r.steps, r.initialKnown, r.known, r.total, r.known / r.total, r.computeMs,
      r.verification?.status ?? 'NOT_CHECKED', r.conditionHash, r.traceHash,
      ...plugins.flatMap(id => {
        const x = contribution.get(id);
        const enabled = c?.deductions.some(d => d.pluginId === id);
        return enabled ? [x?.steps ?? 0, x?.cells ?? 0, x?.filled ?? 0] as unknown[] : ['', '', ''];
      }),
    ];
  });
  return csv([header, ...rows]);
}

/** One row per condition with the difference from the baseline. */
export function conditionsCsv(summary: ExperimentSummary): string {
  const header = [
    'condition_id', 'condition_label', 'baseline', 'size', 'runs', 'planned', 'solved', 'stalled', 'abnormal', 'limit', 'cancelled',
    'solved_rate', 'mean_known_rate', 'mean_new_known_rate', 'steps', 'cells_per_step', 'median_compute_ms',
    'verified_solved', 'proven_runs', 'refuted_runs', 'unknown_runs', 'not_checked_runs',
    'delta_solved', 'delta_known_rate', 'delta_abnormal', 'gained', 'lost',
  ];
  const rows = summary.conditions.map(s => {
    const d = summary.deltas.get(s.condition.id);
    return [
      s.condition.id, s.condition.label, s.condition.baseline ? 1 : 0, s.size, s.runs, s.expected,
      s.outcomes.solved, s.outcomes.stalled, s.outcomes.abnormal, s.outcomes.limit, s.outcomes.cancelled,
      s.solvedRate, s.knownRate, s.newKnownRate, s.steps, s.cellsPerStep, s.medianComputeMs,
      s.verifiedSolved, s.verification.proven, s.verification.refuted, s.verification.unknown, s.verification.notChecked,
      d?.solved, d?.knownRate, d?.abnormal, d?.gained.join(' '), d?.lost.join(' '),
    ];
  });
  return csv([header, ...rows]);
}
