import { useEffect, useRef, type CSSProperties } from 'react';
import { cellKey, cellLabel, stateOf } from '../model';
import type { Cell, CellState, ClueRef, LineRef } from '../types';

export interface Highlights {
  /** Cells set by the selected step. */
  changed?: Set<string>;
  /** Cells and lines cited as evidence. */
  evidence?: Set<string>;
  lines?: LineRef[];
  /** Cells a Try preview would set, with their states. */
  preview?: Map<string, CellState>;
  /** Cells or lines named by a failure (contradiction, invalid deduction, puzzle issue). */
  problemCells?: Set<string>;
  problemLines?: LineRef[];
  /** Visualization layer: a color (and optional short text) per cell, drawn inside the cell. */
  overlay?: Map<string, { color: string; text?: string; title?: string }>;
  /** Inference tags to show, by cell key (the text drawn in the cell; the title lists every layer). */
  tags?: Map<string, { text: string; title: string }>;
  /** Cells whose tags the selected step (or operation) changed. */
  tagChanged?: Set<string>;
  /** The cell of the selected operation. */
  current?: string;
  /** Clues the shown writes were drawn from (marked in the clue area). */
  clues?: ClueRef[];
  /** The reasons the plugin gave for the shown writes, by cell key (one line per write). */
  reasons?: Map<string, string>;
}

interface Props {
  width: number;
  height: number;
  rowClues: number[][];
  columnClues: number[][];
  rows: string[];
  cellSize: number;
  highlights?: Highlights;
  label: string;
  /** A line puzzle: one row and no column clues; cells are named by their position on the line. */
  line?: boolean;
  /** Painting: on pointer down, `next` picks the state; dragging applies it to the cells passed over. */
  paint?: { next: (current: CellState, secondary: boolean) => CellState; apply: (cell: Cell, state: CellState) => void };
}

const lineHit = (lines: LineRef[] | undefined, axis: 'row' | 'column', index: number) =>
  !!lines?.some(l => l.axis === axis && l.index === index);

const clueHit = (clues: ClueRef[] | undefined, axis: 'row' | 'column', line: number, index: number) =>
  !!clues?.some(c => c.line.axis === axis && c.line.index === line && c.index === index);

const usedLabel = (clues: ClueRef[] | undefined, axis: 'row' | 'column', line: number) => {
  const used = clues?.filter(c => c.line.axis === axis && c.line.index === line).map(c => `${c.index + 1} つ目`) ?? [];
  return used.length ? `（元にしたヒント: ${used.join('・')}）` : '';
};

/** The numbers of a line's clues; one the shown writes were drawn from is marked. */
function ClueNumbers({ clues, axis, line, used }: { clues: number[]; axis: 'row' | 'column'; line: number; used?: ClueRef[] }) {
  if (!clues.length) return <span>0</span>;
  return <>{clues.map((n, i) => clueHit(used, axis, line, i)
    ? <span key={i} className="used" title={`この操作の元にしたヒント（${i + 1} つ目）`}>{n}</span>
    : <span key={i}>{n}</span>)}</>;
}

export function BoardView({ width, height, rowClues, columnClues, rows, cellSize, highlights = {}, label, line = false, paint }: Props) {
  const painting = useRef<CellState | null>(null);
  useEffect(() => {
    const end = () => { painting.current = null; };
    window.addEventListener('pointerup', end);
    return () => window.removeEventListener('pointerup', end);
  }, []);

  const maxColumnClues = Math.max(1, ...columnClues.map(c => c.length));
  const maxRowClues = Math.max(1, ...rowClues.map(c => c.length));
  const clueFont = Math.max(9, Math.min(13, cellSize * 0.5));
  const style = {
    '--cell': `${cellSize}px`,
    '--clue-font': `${clueFont}px`,
    gridTemplateColumns: `minmax(${Math.ceil(maxRowClues * clueFont * 1.35 + 8)}px, auto) repeat(${width}, var(--cell))`,
    gridTemplateRows: line ? `repeat(${height}, var(--cell))` : `minmax(${Math.ceil(maxColumnClues * clueFont * 1.3 + 6)}px, auto) repeat(${height}, var(--cell))`,
  } as CSSProperties;
  // The grid row of board row y: under the column clues, or at the top of a line.
  const top = line ? 1 : 2;

  const cellAt = (target: EventTarget): Cell | null => {
    const el = (target as HTMLElement).closest?.('[data-x]') as HTMLElement | null;
    return el ? { x: Number(el.dataset.x), y: Number(el.dataset.y) } : null;
  };

  const cells = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const key = `${x},${y}`;
      const state = stateOf(rows[y]?.[x] ?? '.');
      const preview = highlights.preview?.get(key);
      const classes = ['cell', state];
      if (x % 5 === 4 && x !== width - 1) classes.push('edge-r');
      if (y % 5 === 4 && y !== height - 1) classes.push('edge-b');
      if (highlights.changed?.has(key)) classes.push('changed');
      if (highlights.evidence?.has(key)) classes.push('evidence');
      if (lineHit(highlights.lines, 'row', y) || lineHit(highlights.lines, 'column', x)) classes.push('in-line');
      if (highlights.problemCells?.has(key) || lineHit(highlights.problemLines, 'row', y) || lineHit(highlights.problemLines, 'column', x)) classes.push('problem');
      if (preview) classes.push('preview', `preview-${preview}`);
      if (highlights.tagChanged?.has(key)) classes.push('tag-changed');
      if (highlights.current === key) classes.push('current');
      const tag = highlights.tags?.get(key);
      const stateText = state === 'black' ? '黒' : state === 'white' ? '白' : '未確定';
      const mark = highlights.overlay?.get(key);
      const reason = highlights.reasons?.get(key);
      cells.push(
        <div
          key={key}
          className={classes.join(' ')}
          data-x={x}
          data-y={y}
          role="gridcell"
          aria-label={`${line ? `${x + 1} マス目` : cellLabel({ x, y })} ${stateText}${preview ? `（試行: ${preview === 'black' ? '黒' : '白'}）` : ''}${mark?.title ? ` ${mark.title}` : ''}${tag ? ` タグ ${tag.title}` : ''}${reason ? ` 理由 ${reason}` : ''}`}
          title={[mark?.title, tag && `タグ ${tag.title}`, reason && `理由: ${reason}`].filter(Boolean).join('\n') || undefined}
          style={{ gridColumn: x + 2, gridRow: y + top }}
        >
          {mark && <span className="overlay" style={{ background: mark.color }}>{cellSize >= 20 && mark.text}</span>}
          {tag && <span className="tag" data-tag={tag.text}>{tag.text}</span>}
        </div>,
      );
    }
  }

  return (
    <div
      className={'board' + (paint ? ' paintable' : '')}
      style={style}
      role="grid"
      aria-label={label}
      aria-rowcount={height}
      aria-colcount={width}
      onContextMenu={paint ? e => e.preventDefault() : undefined}
      onPointerDown={paint ? e => {
        const cell = cellAt(e.target);
        if (!cell) return;
        e.preventDefault();
        (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
        const next = paint.next(stateOf(rows[cell.y][cell.x]), e.button === 2 || e.shiftKey);
        painting.current = next;
        paint.apply(cell, next);
      } : undefined}
      onPointerOver={paint ? e => {
        if (painting.current === null) return;
        const cell = cellAt(e.target);
        if (cell && stateOf(rows[cell.y][cell.x]) !== painting.current) paint.apply(cell, painting.current);
      } : undefined}
    >
      {!line && <div className="corner" style={{ gridColumn: 1, gridRow: 1 }} />}
      {!line && columnClues.map((clues, x) => (
        <div
          key={'c' + x}
          className={'clue column' + (lineHit(highlights.lines, 'column', x) ? ' active' : '') + (lineHit(highlights.problemLines, 'column', x) ? ' problem' : '') + (x % 5 === 4 && x !== width - 1 ? ' edge-r' : '')}
          style={{ gridColumn: x + 2, gridRow: 1 }}
          aria-label={`${x + 1} 列目のヒント ${clues.length ? clues.join(' ') : '0'}${usedLabel(highlights.clues, 'column', x)}`}
        >
          <ClueNumbers clues={clues} axis="column" line={x} used={highlights.clues} />
        </div>
      ))}
      {rowClues.map((clues, y) => (
        <div
          key={'r' + y}
          className={'clue row' + (lineHit(highlights.lines, 'row', y) ? ' active' : '') + (lineHit(highlights.problemLines, 'row', y) ? ' problem' : '') + (y % 5 === 4 && y !== height - 1 ? ' edge-b' : '')}
          style={{ gridColumn: 1, gridRow: y + top }}
          aria-label={`${line ? 'ライン' : `${y + 1} 行目`}のヒント ${clues.length ? clues.join(' ') : '0'}${usedLabel(highlights.clues, 'row', y)}`}
        >
          <ClueNumbers clues={clues} axis="row" line={y} used={highlights.clues} />
        </div>
      ))}
      {cells}
    </div>
  );
}

export function keySet(cells: Cell[] | undefined): Set<string> {
  return new Set((cells ?? []).map(cellKey));
}
