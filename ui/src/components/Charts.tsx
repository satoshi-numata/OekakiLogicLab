// Small SVG charts for experiment results. Colors: the fixed categorical order for plugins (identity follows the
// plugin's position in the design, never its rank) and the reserved status colors for outcomes, always with a
// legend and labels, so no reading depends on color alone. Each chart has a table elsewhere on the page.
import { useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from 'react';
import type { Outcome } from '../experiment/analysis';

export const seriesColors = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const otherColor = '#9aa6a3';
export const outcomeColors: Record<Outcome, string> = {
  solved: '#0aac23', stalled: '#fbb315', limit: '#f18a59', abnormal: '#dc3c3d', cancelled: '#b7c2bf',
};

/** Plugin color by its index in the design's candidate list. A 9th plugin and later share "other". */
export function pluginColor(index: number): string {
  return index >= 0 && index < seriesColors.length ? seriesColors[index] : otherColor;
}

/** Light-to-dark single-hue ramp (blue) for magnitudes in [0, 1]. */
export function sequential(t: number): string {
  const steps = ['#eef5fe', '#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];
  const i = Math.max(0, Math.min(steps.length - 1, Math.round(t * (steps.length - 1))));
  return steps[i];
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="chart-legend">
      {items.map(i => <li key={i.label}><span className="key" style={{ background: i.color }} />{i.label}</li>)}
    </ul>
  );
}

/** Hover tooltip anchored to the pointer inside a relatively positioned chart box. */
export function useTooltip() {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; content: ReactNode } | null>(null);
  const show = (event: PointerEvent | FocusEvent, content: ReactNode) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    const point = 'clientX' in event ? { x: event.clientX, y: event.clientY } : (() => {
      const r = (event.target as Element).getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top };
    })();
    setTip({ x: point.x - rect.left, y: point.y - rect.top, content });
  };
  const hide = () => setTip(null);
  const layer = tip && (
    <div className="chart-tip" role="tooltip" style={{ left: Math.min(tip.x + 12, (box.current?.clientWidth ?? 400) - 220), top: tip.y + 14 }}>{tip.content}</div>
  );
  return { box, show, hide, layer };
}

export interface StackRow { id: string; label: string; segments: { key: string; label: string; value: number; color: string }[]; note?: string }

/**
 * Horizontal stacked bars, one row per condition. `scale` 'share' stretches each row to 100 %,
 * 'count' uses a common axis. Segments are separated by a 2px surface gap.
 */
export function StackedBars({ rows, scale, unit, onSelect, selected }: {
  rows: StackRow[]; scale: 'share' | 'count'; unit: string; onSelect?: (id: string) => void; selected?: string | null;
}) {
  const { box, show, hide, layer } = useTooltip();
  const labelWidth = 200;
  const width = 640;
  const barHeight = 14;
  const rowHeight = 26;
  const max = Math.max(1, ...rows.map(r => r.segments.reduce((a, s) => a + s.value, 0)));
  const plot = width - labelWidth - 56;
  const tick = (v: number) => labelWidth + (v / (scale === 'share' ? 1 : max)) * plot;
  const ticks = scale === 'share' ? [0, 0.5, 1] : niceTicks(max);
  return (
    <div className="chart" ref={box}>
      <svg viewBox={`0 0 ${width} ${rows.length * rowHeight + 22}`} role="img" aria-label={`条件ごとの${unit}`} className="chart-svg">
        {ticks.map(t => (
          <g key={t}>
            <line x1={tick(t)} x2={tick(t)} y1={0} y2={rows.length * rowHeight} className="grid" />
            <text x={tick(t)} y={rows.length * rowHeight + 15} className="axis" textAnchor="middle">{scale === 'share' ? `${Math.round(t * 100)}%` : t}</text>
          </g>
        ))}
        {rows.map((row, i) => {
          const total = row.segments.reduce((a, s) => a + s.value, 0);
          const denominator = scale === 'share' ? total || 1 : max;
          let x = labelWidth;
          const y = i * rowHeight + (rowHeight - barHeight) / 2;
          const visible = row.segments.filter(s => s.value > 0);
          return (
            <g key={row.id} className={'bar-row' + (selected === row.id ? ' selected' : '') + (onSelect ? ' clickable' : '')}
              onClick={onSelect ? () => onSelect(row.id) : undefined}>
              <rect x={0} y={i * rowHeight} width={width} height={rowHeight} className="hit"
                onPointerMove={e => show(e, <RowTip row={row} unit={unit} />)} onPointerLeave={hide} />
              <text x={labelWidth - 8} y={y + barHeight - 3} textAnchor="end" className="label">{truncate(row.label, 28)}</text>
              {visible.map((s, j) => {
                const w = (s.value / denominator) * plot;
                const rect = <rect key={s.key} x={x} y={y} width={Math.max(0, w - (j < visible.length - 1 ? 2 : 0))} height={barHeight}
                  rx={j === visible.length - 1 ? 4 : 0} fill={s.color} pointerEvents="none" />;
                x += w;
                return rect;
              })}
              <text x={x + 6} y={y + barHeight - 3} className="value">{row.note ?? total}</text>
            </g>
          );
        })}
      </svg>
      {layer}
    </div>
  );
}

function RowTip({ row, unit }: { row: StackRow; unit: string }) {
  const total = row.segments.reduce((a, s) => a + s.value, 0);
  return <>
    <strong>{row.label}</strong>
    {row.segments.map(s => <div key={s.key}><span className="key" style={{ background: s.color }} />{s.label}: {s.value}{total ? `（${Math.round((s.value / total) * 100)}%）` : ''}</div>)}
    <div className="muted">合計 {total} {unit}</div>
  </>;
}

/** Round tick values from 0 up to max (1, 2 or 5 times a power of ten), always including max itself. */
export function niceTicks(max: number): number[] {
  if (max <= 0) return [0];
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(m => m * power).find(s => s >= raw) ?? raw;
  const ticks = [];
  for (let t = 0; t < max - step * 0.4; t += step) ticks.push(Math.round(t));
  return [...ticks, max];
}

const truncate = (text: string, n: number) => (text.length > n ? text.slice(0, n - 1) + '…' : text);

/** Cumulative known cells by step for one run. Each step's marker carries its plugin's color. */
export function ProgressChart({ points, total, colorOf, revision, onSelect }: {
  points: { step: number; known: number; pluginId: string | null; cells: number }[];
  total: number;
  colorOf: (pluginId: string) => string;
  revision?: number;
  onSelect?: (step: number) => void;
}) {
  const { box, show, hide, layer } = useTooltip();
  const width = 640;
  const height = 200;
  const pad = { left: 44, right: 12, top: 10, bottom: 26 };
  const last = Math.max(1, points[points.length - 1]?.step ?? 1);
  const x = (s: number) => pad.left + (s / last) * (width - pad.left - pad.right);
  const y = (k: number) => pad.top + (1 - k / Math.max(1, total)) * (height - pad.top - pad.bottom);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.step).toFixed(1)},${y(p.known).toFixed(1)}`).join('');
  const nearest = (clientX: number) => {
    const rect = box.current!.querySelector('svg')!.getBoundingClientRect();
    const step = Math.round(((clientX - rect.left) / rect.width * width - pad.left) / (width - pad.left - pad.right) * last);
    return points[Math.max(0, Math.min(points.length - 1, step))];
  };
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div className="chart" ref={box}>
      <svg viewBox={`0 0 ${width} ${height}`} className="chart-svg" role="img" aria-label="手ごとの確定マス数"
        onPointerMove={e => {
          const p = nearest(e.clientX);
          setHover(p.step);
          show(e, <><strong>{p.step} 手目</strong><div>確定 {p.known} / {total} マス</div>{p.pluginId && <div><span className="key" style={{ background: colorOf(p.pluginId) }} />{p.pluginId}（+{p.cells}）</div>}</>);
        }}
        onPointerLeave={() => { setHover(null); hide(); }}
        onClick={onSelect ? e => onSelect(nearest(e.clientX).step) : undefined}>
        {niceTicks(total).map(t => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.left - 6} y={y(t) + 4} textAnchor="end" className="axis">{t}</text>
          </g>
        ))}
        <text x={x(last)} y={height - 6} textAnchor="end" className="axis">{last} 手</text>
        <text x={pad.left} y={height - 6} className="axis">0</text>
        <path d={path} fill="none" stroke="#506762" strokeWidth={2} />
        {points.length <= 400 && points.filter(p => p.pluginId).map(p => (
          <circle key={p.step} cx={x(p.step)} cy={y(p.known)} r={4} fill={colorOf(p.pluginId!)} stroke="#fff" strokeWidth={2} />
        ))}
        {revision !== undefined && <line x1={x(revision)} x2={x(revision)} y1={pad.top} y2={height - pad.bottom} className="cursor" />}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={height - pad.bottom} className="crosshair" />}
      </svg>
      {layer}
    </div>
  );
}
