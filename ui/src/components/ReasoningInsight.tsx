// Visualization of one recorded run: which plugin decided each cell and in which order, and how the number of
// known cells grew step by step. Everything is read from the trace; no plugin is run.
import { useMemo, useState } from 'react';
import { boardAt, cellKey, countKnown } from '../model';
import { decisionMap } from '../trace';
import type { Trace } from '../types';
import { BoardView } from './BoardView';
import { Icon } from './Icon';
import { Legend, ProgressChart, pluginColor, sequential } from './Charts';
import { stepHighlights } from './TraceView';

type Mode = 'plugin' | 'order' | 'none';

export function ReasoningInsight({ trace, pluginOrder, cellSize, title = '推論の可視化' }: {
  trace: Trace; pluginOrder: string[]; cellSize: number; title?: string;
}) {
  const [mode, setMode] = useState<Mode>('plugin');
  const last = trace.steps.length;
  const [revision, setRevision] = useState(last);
  const shown = Math.min(revision, last);
  const colorOf = (id: string) => pluginColor(pluginOrder.indexOf(id));
  const map = useMemo(() => decisionMap(trace), [trace]);
  const rows = useMemo(() => boardAt(trace, shown), [trace, shown]);
  const points = useMemo(() => {
    let known = trace.initialBoard ? countKnown(trace.initialBoard) : 0;
    return [{ step: 0, known, pluginId: null as string | null, cells: 0 },
      ...trace.steps.map(s => ({ step: s.stepIndex, known: (known += s.assignments.length), pluginId: s.pluginId, cells: s.assignments.length }))];
  }, [trace]);

  const overlay = useMemo(() => {
    const result = new Map<string, { color: string; text?: string; title?: string }>();
    if (mode === 'none') return result;
    map.step.forEach((row, y) => row.forEach((step, x) => {
      if (step === null || step === 0 || step > shown) return;
      const plugin = map.plugin[y][x]!;
      result.set(cellKey({ x, y }), mode === 'plugin'
        ? { color: colorOf(plugin), text: String(step), title: `${step} 手目 · ${plugin}` }
        : { color: sequential(last <= 1 ? 1 : (step - 1) / (last - 1)), text: String(step), title: `${step} 手目 · ${plugin}` });
    }));
    return result;
  }, [map, mode, shown, last, pluginOrder]); // eslint-disable-line react-hooks/exhaustive-deps

  const used = [...new Set(trace.steps.map(s => s.pluginId))].sort((a, b) => pluginOrder.indexOf(a) - pluginOrder.indexOf(b));
  const highlights = { ...stepHighlights(trace, shown), overlay };
  const total = trace.puzzle.width * trace.puzzle.height;

  return (
    <section className="panel insight" aria-label={title}>
      <div className="panel-head">
        <h2>{title}</h2>
        <div className="mode-tabs" role="tablist" aria-label="色分け">
          {([['plugin', 'プラグイン別', 'extension'], ['order', '確定した順', 'format_list_numbered'], ['none', '色分けなし', 'format_color_reset']] as const).map(([m, label, icon]) => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}><Icon name={icon} size={16} />{label}</button>
          ))}
        </div>
      </div>
      <div className="history-controls">
        <button onClick={() => setRevision(0)} disabled={shown === 0} aria-label="可視化を最初の手へ"><Icon name="first_page" /></button>
        <input type="range" min={0} max={last} value={shown} onChange={e => setRevision(Number(e.target.value))} aria-label="可視化する手" />
        <button onClick={() => setRevision(last)} disabled={shown === last} aria-label="可視化を最後の手へ"><Icon name="last_page" /></button>
        <span className="revision">{shown} / {last} 手 · 確定 {countKnown(rows)} / {total}</span>
      </div>
      <div className="board-scroll">
        <BoardView width={trace.puzzle.width} height={trace.puzzle.height} rowClues={trace.puzzle.rowClues} columnClues={trace.puzzle.columnClues}
          rows={rows} cellSize={Math.max(cellSize, 28)} highlights={highlights} label={`${title}（${shown} 手目）`} />
      </div>
      {mode === 'plugin' && used.length > 0 && <Legend items={used.map(id => ({ label: id, color: colorOf(id) }))} />}
      {mode === 'order' && last > 0 && <p className="legend"><span className="sw" style={{ background: sequential(0) }} />早い手 <span className="sw" style={{ background: sequential(0.5) }} /> <span className="sw" style={{ background: sequential(1) }} />遅い手（数字は手番）</p>}
      <p className="note">マスの数字はそのマスを確定した手番です。黒マスは濃い縁、白マスは × で区別します。未確定のまま残ったマスは色が付きません。</p>
      <h3>確定マス数の推移</h3>
      <ProgressChart points={points} total={total} colorOf={colorOf} revision={shown} onSelect={setRevision} />
    </section>
  );
}
