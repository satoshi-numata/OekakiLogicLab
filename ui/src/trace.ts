// Pure helpers over recorded traces, shared by the page, the experiment modules and Node tests.
// They replay recorded assignments and build host-side terminations; none of them deduces a cell or reads a clue.
// Type-only imports keep this module loadable by Node's type stripping.
import type { Assignment, CellState, RunStatus, Termination, Trace } from './types';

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
  return { status, code, message, pluginId, deductionIndex: null, exceptionType: null, cell: null, lines: [], puzzleIssues: [] };
}
