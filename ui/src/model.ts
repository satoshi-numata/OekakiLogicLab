// Pure helpers for the page. None of these deduce cells: they parse input, apply recorded steps and format text.
import { applyAssignments, emptyRows, operationsOf, symbolOf } from './trace';
import type { Assignment, Cell, CellState, ClueRef, LineRef, Operation, PuzzleBody, PuzzleRecord, RunStatus, StepEvent } from './types';

// Replaying recorded steps lives in trace.ts (shared with the experiment modules and Node tests).
export { applyAssignments, boardAt, countKnown, emptyRows, explanationOf, linesOf, operationsOf, snapshotAt, symbolOf, tagKey } from './trace';

export const statusLabels: Record<RunStatus, string> = {
  RUNNING: '実行中',
  SOLVED: '解答完了',
  STALLED: '手詰まり',
  INVALID_INPUT: '入力異常',
  INVALID_DEDUCTION: '推論の形式違反',
  CONTRADICTION: '矛盾',
  PLUGIN_ERROR: 'プラグイン例外',
  TIMEOUT: '時間切れ',
  LIMIT_REACHED: '制限到達',
  CANCELLED: '中断',
};

export const now = () => new Date().toISOString();

export function newId(prefix: string): string {
  const random = crypto.getRandomValues(new Uint32Array(2));
  return `${prefix}-${Date.now().toString(36)}-${random[0].toString(36)}${random[1].toString(36)}`;
}

export async function sha256(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return 'sha256:' + [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export const shortHash = (hash: string | null | undefined) => (hash ? hash.replace('sha256:', '').slice(0, 10) : '—');

// ---- Clue text ------------------------------------------------------------------------------

export interface ClueParse { clues: number[][]; errors: string[] }

/** One line per row/column. Numbers separated by spaces, commas or dots. An empty line or "0" means no filled cells. */
export function parseClueText(text: string, count: number, label: string): ClueParse {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  while (lines.length > count && lines[lines.length - 1].trim() === '') lines.pop();
  const errors: string[] = [];
  if (lines.length !== count) errors.push(`${label}ヒントが ${lines.length} 行あります。${count} 行にしてください。`);
  const clues = lines.slice(0, count).map((line, i) => {
    const tokens = line.trim().split(/[\s,、.・]+/).filter(Boolean);
    const values: number[] = [];
    for (const token of tokens) {
      if (!/^\d+$/.test(token)) {
        errors.push(`${label} ${i + 1}: 「${token}」は 0 以上の整数ではありません。`);
        continue;
      }
      values.push(Number(token));
    }
    if (values.length === 1 && values[0] === 0) return [];
    if (values.includes(0)) errors.push(`${label} ${i + 1}: 0 は単独でのみ（空ヒントとして）使えます。`);
    return values;
  });
  while (clues.length < count) clues.push([]);
  return { clues, errors };
}

export const clueText = (clues: number[][]) => clues.map(c => c.join(' ')).join('\n');

/** Clues of a drawn picture (authoring aid for the puzzle editor). The picture is not stored. */
export function cluesFromPicture(rows: boolean[][]): { rowClues: number[][]; columnClues: number[][] } {
  const runs = (cells: boolean[]) => {
    const result: number[] = [];
    let run = 0;
    for (const filled of [...cells, false]) {
      if (filled) run++;
      else if (run > 0) { result.push(run); run = 0; }
    }
    return result;
  };
  const height = rows.length;
  const width = rows[0]?.length ?? 0;
  return {
    rowClues: rows.map(runs),
    columnClues: Array.from({ length: width }, (_, x) => runs(Array.from({ length: height }, (_, y) => rows[y][x]))),
  };
}

// ---- Boards ---------------------------------------------------------------------------------

export const stateOf = (symbol: string): CellState => (symbol === '#' ? 'black' : symbol === 'x' ? 'white' : 'unknown');

export function initialRows(puzzle: PuzzleBody): string[] {
  return applyAssignments(emptyRows(puzzle.width, puzzle.height), puzzle.initialCells);
}

export function setCell(rows: string[], cell: Cell, state: CellState): string[] {
  return rows.map((row, y) => (y === cell.y ? row.slice(0, cell.x) + symbolOf(state) + row.slice(cell.x + 1) : row));
}

export const cellKey = (c: Cell) => `${c.x},${c.y}`;

export const lineLabel = (l: LineRef) => (l.axis === 'row' ? `${l.index + 1} 行目` : `${l.index + 1} 列目`);

export const cellLabel = (c: Cell) => `列${c.x + 1}・行${c.y + 1}`;

/** A clue in words, counted from 1 ("3 行目の 1 つ目のヒント"). */
export const clueLabel = (c: ClueRef) => `${lineLabel(c.line)}の ${c.index + 1} つ目のヒント`;

export function describeStep(step: StepEvent): string {
  const filled = step.assignments.filter(a => a.state === 'black').length;
  const empty = step.assignments.length - filled;
  const tags = operationsOf(step).filter(o => o.op === 'tag').length;
  const parts = [];
  if (filled) parts.push(`黒 ${filled}`);
  if (empty) parts.push(`白 ${empty}`);
  const cells = parts.length ? `${parts.join('・')} マス` : '';
  return [cells, tags ? `タグ ${tags}` : ''].filter(Boolean).join(' · ');
}

/** A step's operation in words, for the history. */
export function describeOperation(o: Operation): string {
  const what = o.op === 'cell'
    ? `${cellLabel(o)} を${o.state === 'black' ? '黒' : '白'}に確定${o.clue ? `（${clueLabel(o.clue)}から）` : ''}`
    : o.tag === null ? `${cellLabel(o)} のレイヤー ${o.layer} のタグを消す` : `${cellLabel(o)} のレイヤー ${o.layer} にタグ「${o.tag}」`;
  return o.reason ? `${what} — ${o.reason}` : what;
}

/** A write on a line puzzle, named by its position on the line (the line is carried as row 0). */
export function describeLineOperation(o: Operation): string {
  const at = `${o.x + 1} マス目`;
  const what = o.op === 'cell'
    ? `${at}を${o.state === 'black' ? '黒' : '白'}に確定${o.clue ? `（${o.clue.index + 1} つ目のヒントから）` : ''}`
    : o.tag === null ? `${at}のレイヤー ${o.layer} のタグを消す` : `${at}のレイヤー ${o.layer} にタグ「${o.tag}」`;
  return o.reason ? `${what} — ${o.reason}` : what;
}

// ---- Puzzle JSON (design document 13.2) -----------------------------------------------------

export function puzzleBody(p: PuzzleBody): PuzzleBody {
  return { width: p.width, height: p.height, rowClues: p.rowClues, columnClues: p.columnClues, initialCells: p.initialCells };
}

export function puzzleJson(p: PuzzleRecord | PuzzleBody): string {
  const record = p as Partial<PuzzleRecord>;
  return JSON.stringify({
    schemaVersion: 1,
    ...(record.kind === 'line' ? { kind: 'line' } : {}),
    ...(record.id ? { puzzleId: record.id } : {}),
    ...(record.title ? { title: record.title } : {}),
    ...puzzleBody(p),
    ...(record.source !== undefined ? { source: record.source } : {}),
    ...(record.tags ? { tags: record.tags } : {}),
  }, null, 2);
}

/** Reads a puzzle JSON file. Shape only; structural validation is done by Contracts in the compiler Worker. */
export function readPuzzleJson(text: string): Omit<PuzzleRecord, 'createdAt' | 'updatedAt'> {
  const data = JSON.parse(text);
  if (data?.schemaVersion !== 1) throw new Error('schemaVersion 1 の問題 JSON ではありません。');
  const ints = (v: unknown, name: string) => {
    if (!Number.isInteger(v)) throw new Error(`${name} は整数です。`);
    return v as number;
  };
  const clues = (v: unknown, name: string) => {
    if (!Array.isArray(v) || v.some(line => !Array.isArray(line))) throw new Error(`${name} は整数の配列の配列です。`);
    return (v as unknown[][]).map(line => {
      const values = line.map(n => ints(n, name));
      return values.length === 1 && values[0] === 0 ? [] : values;
    });
  };
  const initial = Array.isArray(data.initialCells) ? data.initialCells : [];
  if (data.kind !== undefined && data.kind !== 'board' && data.kind !== 'line') throw new Error('kind は board か line です。');
  return {
    ...(data.kind === 'line' ? { kind: 'line' as const } : {}),
    id: typeof data.puzzleId === 'string' && data.puzzleId ? data.puzzleId : newId('puzzle'),
    title: typeof data.title === 'string' ? data.title : '無題の問題',
    width: ints(data.width, 'width'),
    height: ints(data.height, 'height'),
    rowClues: clues(data.rowClues, 'rowClues'),
    columnClues: data.kind === 'line' && data.columnClues === undefined ? [] : clues(data.columnClues, 'columnClues'),
    initialCells: initial.map((c: Assignment) => {
      if (c.state !== 'black' && c.state !== 'white') throw new Error('initialCells の state は black か white です。');
      return { x: ints(c.x, 'x'), y: ints(c.y, 'y'), state: c.state };
    }),
    source: data.source && typeof data.source.kind === 'string' ? data.source : null,
    tags: Array.isArray(data.tags) ? data.tags.filter((t: unknown) => typeof t === 'string') : [],
  };
}

export function download(name: string, text: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function readFile(accept: string): Promise<string | null> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      file.text().then(resolve, () => resolve(null));
    };
    input.click();
  });
}

export const fileSafe = (name: string) => name.replace(/[^\w.-]+/g, '_');

export function formatTime(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
