import { useEffect, useRef } from 'react';
import { cellKey, cellLabel, describeOperation, describeStep, explanationOf, lineLabel, linesOf, operationsOf, statusLabels } from '../model';
import type { TagMap } from '../trace';
import { LAYER_COUNT, type LogEntry, type Operation, type PluginStatistics, type StepEvent, type Termination, type Trace } from '../types';
import type { Highlights } from './BoardView';
import { Icon } from './Icon';

/** Which tags the board shows: one layer, every layer, or none. */
export type TagView = number | 'all' | 'none';

/** The reasons of the writes by cell; a cell written more than once with different reasons gets one line each. */
function reasonsByCell(ops: Operation[]): Map<string, string> | undefined {
  const byCell = new Map<string, string[]>();
  for (const o of ops) {
    if (!o.reason) continue;
    const key = cellKey(o);
    const list = byCell.get(key) ?? [];
    if (!list.includes(o.reason)) list.push(o.reason);
    byCell.set(key, list);
  }
  return byCell.size ? new Map([...byCell].map(([key, list]) => [key, list.join('\n')])) : undefined;
}

/**
 * Highlights for the board after `revision` steps: the step that produced it (cells it set, cells whose tags it
 * changed, the line a line-unit plugin was called on, the clues its writes were drawn from). With `operation`, only the
 * first `operation` writes of the step count, and the last of them is marked as the current one.
 */
export function stepHighlights(trace: Trace | null, revision: number, operation?: number): Highlights {
  const step = trace && revision > 0 ? trace.steps[revision - 1] : undefined;
  const termination = trace && revision === trace.steps.length && operation === undefined ? trace.termination : null;
  const ops = step ? operationsOf(step).slice(0, operation) : [];
  const current = operation !== undefined && operation > 0 ? ops[ops.length - 1] : undefined;
  // The clues the writes were drawn from: every one in the step, or only the current write's while stepping through it.
  const named = operation !== undefined ? (current ? [current] : []) : ops;
  const clues = named.flatMap(o => (o.op === 'cell' && o.clue ? [o.clue] : []));
  return {
    reasons: step ? reasonsByCell(ops) : undefined,
    clues: clues.length ? clues : undefined,
    changed: step ? new Set(ops.filter(o => o.op === 'cell').map(cellKey)) : undefined,
    tagChanged: step ? new Set(ops.filter(o => o.op === 'tag').map(cellKey)) : undefined,
    current: current ? cellKey(current) : undefined,
    lines: step ? linesOf(step) : undefined,
    problemCells: termination?.cell ? new Set([cellKey(termination.cell)]) : undefined,
    problemLines: termination ? [...termination.lines, ...termination.puzzleIssues.flatMap(i => (i.line ? [i.line] : []))] : undefined,
  };
}

/** The tags to draw in the cells for a view: the chosen layer's tag, or every layer's tags joined by "/". */
export function tagHighlights(tags: TagMap, view: TagView): Highlights['tags'] {
  if (view === 'none' || tags.size === 0) return undefined;
  const byCell = new Map<string, (string | undefined)[]>();
  for (const [key, tag] of tags) {
    const [x, y, layer] = key.split(',').map(Number);
    const cell = `${x},${y}`;
    const layers = byCell.get(cell) ?? [];
    layers[layer] = tag;
    byCell.set(cell, layers);
  }
  const result = new Map<string, { text: string; title: string }>();
  for (const [cell, layers] of byCell) {
    const title = layers.flatMap((t, l) => (t === undefined ? [] : [`L${l}=${t}`])).join(' ');
    const text = view === 'all' ? layers.filter(t => t !== undefined).join('/') : layers[view];
    if (text) result.set(cell, { text, title });
  }
  return result;
}

/** Chooses which tag layer the board shows. Layers that hold tags are marked. */
export function TagLayerPicker({ view, used, onChange }: { view: TagView; used: Set<number>; onChange: (view: TagView) => void }) {
  return (
    <div className="tag-layers" role="group" aria-label="表示するタグのレイヤー">
      <span>タグ</span>
      <button aria-pressed={view === 'none'} onClick={() => onChange('none')}>なし</button>
      <button aria-pressed={view === 'all'} onClick={() => onChange('all')} title="全レイヤーのタグを / でつないで表示">すべて</button>
      {Array.from({ length: LAYER_COUNT }, (_, layer) => (
        <button key={layer} aria-pressed={view === layer} className={used.has(layer) ? 'used' : undefined}
          onClick={() => onChange(layer)} aria-label={`レイヤー ${layer}${used.has(layer) ? '（タグあり）' : ''}`}>{layer}</button>
      ))}
    </div>
  );
}

interface HistoryProps {
  trace: Trace;
  revision: number;
  /** Writes of the selected step shown so far (undefined: the whole step). */
  operation?: number;
  onSelect: (revision: number, operation?: number) => void;
}

export function HistoryList({ trace, revision, operation, onSelect }: HistoryProps) {
  const list = useRef<HTMLOListElement>(null);
  // Keeps the current step in view by scrolling the list alone. scrollIntoView would also scroll the page,
  // which moves the run status out of sight while the run adds steps.
  useEffect(() => {
    const box = list.current;
    const item = box?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!box || !item) return;
    const top = box.getBoundingClientRect().top + box.clientTop;
    const bottom = top + box.clientHeight;
    const itemRect = item.getBoundingClientRect();
    if (itemRect.top < top) box.scrollTop += itemRect.top - top;
    else if (itemRect.bottom > bottom) box.scrollTop += itemRect.bottom - bottom;
  }, [revision]);
  const last = trace.steps.length;
  const ops = revision > 0 ? operationsOf(trace.steps[revision - 1]).length : 0;
  const at = operation ?? ops;
  // Stepping by operation walks through each step's writes, then on to the next step.
  const previousOperation = () => {
    if (revision === 0) return;
    if (at > 0) onSelect(revision, at - 1);
    else if (revision > 1) onSelect(revision - 1, operationsOf(trace.steps[revision - 2]).length - 1);
    else onSelect(0);
  };
  const nextOperation = () => {
    if (revision > 0 && at < ops) onSelect(revision, at + 1 >= ops ? undefined : at + 1);
    else if (revision < last) onSelect(revision + 1, operationsOf(trace.steps[revision]).length > 1 ? 1 : undefined);
  };
  return (
    <div className="history">
      <div className="history-controls">
        <button onClick={() => onSelect(0)} disabled={revision === 0} aria-label="最初へ" title="最初へ"><Icon name="first_page" /></button>
        <button onClick={() => onSelect(revision - 1)} disabled={revision === 0} aria-label="1 手戻る" title="1 手戻る"><Icon name="keyboard_double_arrow_left" /></button>
        <button onClick={previousOperation} disabled={revision === 0} aria-label="1 操作戻る" title="1 マスの操作ずつ戻る"><Icon name="chevron_left" /></button>
        <input
          type="range" min={0} max={last} value={revision} aria-label="表示する手"
          onChange={e => onSelect(Number(e.target.value))}
        />
        <button onClick={nextOperation} disabled={revision >= last && at >= ops} aria-label="1 操作進む" title="1 マスの操作ずつ進む"><Icon name="chevron_right" /></button>
        <button onClick={() => onSelect(revision + 1)} disabled={revision >= last} aria-label="1 手進む" title="1 手進む"><Icon name="keyboard_double_arrow_right" /></button>
        <button onClick={() => onSelect(last)} disabled={revision >= last && operation === undefined} aria-label="最新へ" title="最新へ"><Icon name="last_page" /></button>
        <span className="revision">{revision} / {last} 手{operation !== undefined ? `（操作 ${operation} / ${ops}）` : ''}</span>
      </div>
      <ol className="steps" ref={list} aria-label="推論の履歴">
        <li aria-current={revision === 0 ? 'step' : undefined}>
          <button onClick={() => onSelect(0)}><span className="num">0</span><span>開始盤面</span></button>
        </li>
        {trace.steps.map(step => (
          <li key={step.stepIndex} aria-current={revision === step.stepIndex ? 'step' : undefined}>
            <button onClick={() => onSelect(step.stepIndex)}>
              <span className="num">{step.stepIndex}</span>
              <span className="plugin">{step.pluginId}{step.line ? ` · ${lineLabel(step.line)}` : ''}</span>
              <span className="what">{describeStep(step)}</span>
              <span className="why">{explanationOf(step)}</span>
              {step.logs?.length ? <span className="log-count" title="この手までにプラグインが Log で書いた件数">ログ {step.logs.length}</span> : null}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

interface StepDetailProps {
  step: StepEvent;
  title?: string;
  /** Writes shown so far, for playing the step back one operation at a time. */
  operation?: number;
  onSelectOperation?: (operation: number | undefined) => void;
}

export function StepDetail({ step, title = '選択中の一手', operation, onSelectOperation }: StepDetailProps) {
  const ops = operationsOf(step);
  const tags = ops.filter(o => o.op === 'tag');
  const lines = linesOf(step);
  return (
    <section className="detail" aria-label={title}>
      <h3>{title}: #{step.stepIndex} · {step.pluginId}</h3>
      <p className="explanation">{explanationOf(step) || '（理由の記録なし）'}</p>
      <dl>
        <dt>確定</dt>
        <dd>{step.assignments.map(a => `${cellLabel(a)}=${a.state === 'black' ? '黒' : '白'}`).join('、') || 'なし'}</dd>
        <dt>タグ</dt>
        <dd>{tags.length ? `${tags.length} 件の書込み` : 'なし'}</dd>
        {step.alreadyKnown.length > 0 && <><dt>既知（進捗に数えない）</dt><dd>{step.alreadyKnown.length} マス</dd></>}
        {lines.length > 0 && <><dt>呼ばれた行・列</dt><dd>{lines.map(lineLabel).join('、')}</dd></>}
      </dl>
      <h4>操作（{ops.length}）</h4>
      <ol className="operations" aria-label="この一手の操作">
        {ops.map((o, i) => {
          const shown = operation === undefined || i < operation;
          return (
            <li key={i} className={shown ? 'applied' : 'pending'} aria-current={operation !== undefined && i === operation - 1 ? 'true' : undefined}>
              {onSelectOperation
                ? <button onClick={() => onSelectOperation(i + 1 >= ops.length ? undefined : i + 1)} title="この操作までを盤面に表示">{describeOperation(o)}</button>
                : <span>{describeOperation(o)}</span>}
            </li>
          );
        })}
      </ol>
      <LogList logs={step.logs} title="この手までのログ" />
    </section>
  );
}

/**
 * What plugins wrote with Log, in order: who wrote it (and on which line), then the message. The text can be selected
 * and copied. Nothing is shown when there are no logs.
 */
export function LogList({ logs, title = 'ログ' }: { logs: LogEntry[] | undefined; title?: string }) {
  if (!logs?.length) return null;
  return (
    <section className="logs" aria-label={title}>
      <h4>{title}（{logs.length}）</h4>
      <ol data-testid="logs">
        {logs.map((log, i) => (
          <li key={i}>
            <span className="log-source">{log.pluginId}{log.line ? ` · ${lineLabel(log.line)}` : ''}</span>
            <span className="log-message">{log.message}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function TerminationView({ termination }: { termination: Termination }) {
  return (
    <section className={`termination status-${termination.status}`} aria-label="終了理由">
      <h3>{statusLabels[termination.status]} <code>{termination.status}</code></h3>
      <p>{termination.message}</p>
      <dl>
        <dt>コード</dt><dd><code>{termination.code}</code></dd>
        {termination.pluginId && <><dt>プラグイン</dt><dd>{termination.pluginId}</dd></>}
        {termination.exceptionType && <><dt>例外</dt><dd><code>{termination.exceptionType}</code></dd></>}
        {termination.cell && <><dt>マス</dt><dd>{cellLabel(termination.cell)}</dd></>}
        {termination.lines.length > 0 && <><dt>行・列</dt><dd>{termination.lines.map(lineLabel).join('、')}</dd></>}
      </dl>
      {termination.puzzleIssues.length > 0 && (
        <ul className="issues">{termination.puzzleIssues.map((i, n) => <li key={n}><code>{i.code}</code> {i.message}</li>)}</ul>
      )}
    </section>
  );
}

export function StatisticsTable({ statistics }: { statistics: PluginStatistics[] }) {
  if (!statistics.length) return null;
  return (
    <table className="stats">
      <caption>プラグイン別の統計（この実行）</caption>
      <thead><tr><th>プラグイン</th><th>呼出し</th><th>採用</th><th>タグの書込み</th><th>新マス</th><th>うち黒</th><th>時間</th></tr></thead>
      <tbody>
        {statistics.map(s => (
          <tr key={s.pluginId}>
            <td>{s.pluginId}</td><td>{s.calls}</td><td>{s.acceptedSteps}</td><td>{s.tagWrites}</td>
            <td>{s.newCells}</td><td>{s.newBlack}</td><td>{s.elapsedMs.toFixed(1)} ms</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
