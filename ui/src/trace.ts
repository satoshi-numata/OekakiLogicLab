// Pure helpers over recorded traces, shared by the page, the experiment modules and Node tests.
// They replay recorded writes (cells and tags) and build host-side terminations; none of them deduces a cell or reads a clue.
// Type-only imports keep this module loadable by Node's type stripping.
import type { Assignment, CellState, LineRef, Operation, RunStatus, StepEvent, TagEntry, Termination, Trace } from './types';

export const symbolOf = (state: CellState) => (state === 'filled' ? '#' : state === 'empty' ? 'x' : '.');

export function emptyRows(width: number, height: number): string[] {
  return Array.from({ length: height }, () => '.'.repeat(width));
}

export function applyAssignments(rows: string[], assignments: Assignment[]): string[] {
  const grid = rows.map(r => r.split(''));
  for (const a of assignments) grid[a.y][a.x] = symbolOf(a.state);
  return grid.map(r => r.join(''));
}

/** Board after the first `revision` recorded steps. Replays the record only; no plugin runs. */
export function boardAt(trace: Trace, revision: number): string[] {
  const start = trace.initialBoard ?? emptyRows(trace.puzzle.width, trace.puzzle.height);
  return applyAssignments(start, trace.steps.slice(0, revision).flatMap(s => s.assignments));
}

/** Final rows of a trace: the recorded start with every recorded assignment applied. null without a start (INVALID_INPUT). */
export function finalRowsOf(trace: Trace): string[] | null {
  return trace.initialBoard ? boardAt(trace, trace.steps.length) : null;
}

export const countKnown = (rows: string[]) => rows.reduce((n, r) => n + [...r].filter(c => c !== '.').length, 0);

export const isTerminal = (status: RunStatus | undefined) => status !== undefined && status !== 'RUNNING';

/**
 * A termination recorded by the page when the Worker could not report one (watchdog, terminated Worker).
 * `pluginId` is set only when the page knows which plugin was running.
 */
export function hostTermination(status: RunStatus, code: string, message: string, pluginId: string | null = null): Termination {
  return { status, code, message, pluginId, exceptionType: null, cell: null, lines: [], puzzleIssues: [] };
}

// ---- Steps as operations, and tags ----------------------------------------------------------

/** A step's writes in order. A step recorded by engine 0.2 becomes its assignments, then its explanation. */
export function operationsOf(step: StepEvent): Operation[] {
  if (step.operations) return step.operations;
  const cells: Operation[] = step.assignments.map(a => ({ op: 'cell', x: a.x, y: a.y, state: a.state }));
  return step.evidence?.explanation ? [...cells, { op: 'explain', text: step.evidence.explanation }] : cells;
}

/** A step's explanation (its Explain texts, or the evidence of an engine 0.2 step). */
export const explanationOf = (step: StepEvent) => step.explanation ?? step.evidence?.explanation ?? '';

/** The lines to highlight for a step: the line a line-unit plugin was called on, or an engine 0.2 step's evidence lines. */
export const linesOf = (step: StepEvent): LineRef[] => (step.line ? [step.line] : step.evidence?.lines ?? []);

/** Tags by cell and layer: key "x,y,layer". */
export type TagMap = Map<string, string>;

export const tagKey = (x: number, y: number, layer: number) => `${x},${y},${layer}`;

/** The tags of a map as entries (sorted by layer, then row, then column), the form the Worker reads. */
export function tagEntries(tags: TagMap): TagEntry[] {
  return [...tags].map(([key, tag]) => {
    const [x, y, layer] = key.split(',').map(Number);
    return { x, y, layer, tag };
  }).sort((a, b) => a.layer - b.layer || a.y - b.y || a.x - b.x);
}

/** A replayed board: rows of # x . and the tags. */
export interface Snapshot { rows: string[]; tags: TagMap }

/** Applies writes to a board and its tags (a copy). */
export function applyOperations(snapshot: Snapshot, operations: Operation[]): Snapshot {
  const grid = snapshot.rows.map(r => r.split(''));
  const tags = new Map(snapshot.tags);
  for (const o of operations) {
    if (o.op === 'cell') grid[o.y][o.x] = symbolOf(o.state);
    else if (o.op === 'tag') {
      if (o.tag === null || o.tag === '') tags.delete(tagKey(o.x, o.y, o.layer));
      else tags.set(tagKey(o.x, o.y, o.layer), o.tag);
    }
  }
  return { rows: grid.map(r => r.join('')), tags };
}

/**
 * The board and tags after `revision` steps; with `operations`, after only that many writes of step `revision`
 * (1-based), i.e. partway through it. Replays the record only; no plugin runs.
 */
export function snapshotAt(trace: Trace, revision: number, operations?: number): Snapshot {
  let snapshot: Snapshot = { rows: trace.initialBoard ?? emptyRows(trace.puzzle.width, trace.puzzle.height), tags: tagMapOf(trace.initialTags) };
  const steps = trace.steps.slice(0, revision);
  steps.forEach((step, i) => {
    const ops = operationsOf(step);
    snapshot = applyOperations(snapshot, i === steps.length - 1 && operations !== undefined ? ops.slice(0, operations) : ops);
  });
  return snapshot;
}

/** The tags after `revision` steps. */
export const tagsAt = (trace: Trace, revision: number) => snapshotAt(trace, revision).tags;

/** Tags of entries (as the Worker writes them for a start board). */
export function tagMapOf(entries: TagEntry[] | null | undefined): TagMap {
  const tags: TagMap = new Map();
  for (const t of entries ?? []) if (t.tag) tags.set(tagKey(t.x, t.y, t.layer), t.tag);
  return tags;
}

/** Layers that hold at least one tag. */
export function usedLayers(tags: TagMap): Set<number> {
  return new Set([...tags.keys()].map(k => Number(k.split(',')[2])));
}
