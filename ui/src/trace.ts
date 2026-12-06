// Pure helpers over recorded traces, shared by the pages and Node tests.
// They replay recorded writes (cells and tags) and build host-side terminations; none of them deduces a cell or reads a clue.
// Type-only imports keep this module loadable by Node's type stripping.
import type { Assignment, CellState, LineRef, Operation, RunStatus, StepEvent, TagEntry, Termination, Trace } from './types';

export const symbolOf = (state: CellState) => (state === 'black' ? '#' : state === 'white' ? 'x' : '.');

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

/** A step's writes in order. Records from API v7 may also hold "explain" entries, which are left out. */
export const operationsOf = (step: StepEvent): Operation[] =>
  step.operations.filter(o => o.op === 'cell' || o.op === 'tag');

/** A step's explanation (the distinct reasons of its writes, joined by newlines). */
export const explanationOf = (step: StepEvent) => step.explanation;

/** The lines to highlight for a step: the line a line-unit plugin was called on. */
export const linesOf = (step: StepEvent): LineRef[] => (step.line ? [step.line] : []);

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

/** Which step decided each cell, and by which plugin (0 = known at the start, null = never decided). */
export function decisionMap(trace: Trace): { step: (number | null)[][]; plugin: (string | null)[][] } {
  const { width, height } = trace.puzzle;
  const start = trace.initialBoard;
  const step: (number | null)[][] = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => (start && start[y][x] !== '.' ? 0 : null)));
  const plugin = Array.from({ length: height }, () => new Array<string | null>(width).fill(null));
  for (const s of trace.steps) for (const a of s.assignments) { step[a.y][a.x] = s.stepIndex; plugin[a.y][a.x] = s.pluginId; }
  return { step, plugin };
}
