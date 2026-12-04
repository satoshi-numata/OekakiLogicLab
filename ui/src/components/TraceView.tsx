import { useEffect, useRef } from 'react';
import { cellKey, cellLabel, describeStep, lineLabel, statusLabels } from '../model';
import type { PluginStatistics, StepEvent, Termination, Trace } from '../types';
import type { Highlights } from './BoardView';
import { keySet } from './BoardView';

/** Highlights for the board after `revision` steps: the step that produced it and its evidence. */
export function stepHighlights(trace: Trace | null, revision: number): Highlights {
  const step = trace && revision > 0 ? trace.steps[revision - 1] : undefined;
  const termination = trace && revision === trace.steps.length ? trace.termination : null;
  return {
    changed: step ? keySet(step.assignments) : undefined,
    evidence: step ? keySet(step.evidence.cells) : undefined,
    lines: step?.evidence.lines,
    problemCells: termination?.cell ? new Set([cellKey(termination.cell)]) : undefined,
    problemLines: termination ? [...termination.lines, ...termination.puzzleIssues.flatMap(i => (i.line ? [i.line] : []))] : undefined,
  };
}

interface HistoryProps {
  trace: Trace;
  revision: number;
  onSelect: (revision: number) => void;
}

export function HistoryList({ trace, revision, onSelect }: HistoryProps) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest' });
  }, [revision]);
  const last = trace.steps.length;
  return (
    <div className="history">
      <div className="history-controls">
        <button onClick={() => onSelect(0)} disabled={revision === 0} aria-label="最初へ">⏮</button>
        <button onClick={() => onSelect(revision - 1)} disabled={revision === 0} aria-label="1 手戻る">◀</button>
        <input
          type="range" min={0} max={last} value={revision} aria-label="表示する手"
          onChange={e => onSelect(Number(e.target.value))}
        />
        <button onClick={() => onSelect(revision + 1)} disabled={revision >= last} aria-label="1 手進む">▶</button>
        <button onClick={() => onSelect(last)} disabled={revision >= last} aria-label="最新へ">⏭</button>
        <span className="revision">{revision} / {last} 手</span>
      </div>
      <ol className="steps" ref={list} aria-label="推論の履歴">
        <li aria-current={revision === 0 ? 'step' : undefined}>
          <button onClick={() => onSelect(0)}><span className="num">0</span><span>開始盤面</span></button>
        </li>
        {trace.steps.map(step => (
          <li key={step.stepIndex} aria-current={revision === step.stepIndex ? 'step' : undefined}>
            <button onClick={() => onSelect(step.stepIndex)}>
              <span className="num">{step.stepIndex}</span>
              <span className="plugin">{step.pluginId} <small>v{step.pluginVersion}</small></span>
              <span className="what">{describeStep(step)}</span>
              <span className="why">{step.evidence.explanation}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function StepDetail({ step, title = '選択中の一手' }: { step: StepEvent; title?: string }) {
  return (
    <section className="detail" aria-label={title}>
      <h3>{title}: #{step.stepIndex} · {step.pluginId} v{step.pluginVersion}</h3>
      <p className="explanation">{step.evidence.explanation || '（説明なし）'}</p>
      <dl>
        <dt>確定</dt>
        <dd>{step.assignments.map(a => `${cellLabel(a)}=${a.state === 'filled' ? '黒' : '白'}`).join('、') || 'なし'}</dd>
        {step.alreadyKnown.length > 0 && <><dt>既知（進捗に数えない）</dt><dd>{step.alreadyKnown.length} マス</dd></>}
        <dt>根拠の行・列</dt>
        <dd>{step.evidence.lines.map(lineLabel).join('、') || 'なし'}</dd>
        <dt>根拠のマス</dt>
        <dd>{step.evidence.cells.map(cellLabel).join('、') || 'なし'}</dd>
      </dl>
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
        {termination.pluginId && <><dt>プラグイン</dt><dd>{termination.pluginId}{termination.deductionIndex !== null ? `（${termination.deductionIndex + 1} 件目の推論）` : ''}</dd></>}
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
      <thead><tr><th>プラグイン</th><th>呼出し</th><th>採用</th><th>検査した推論</th><th>新マス</th><th>うち黒</th><th>時間</th></tr></thead>
      <tbody>
        {statistics.map(s => (
          <tr key={s.pluginId}>
            <td>{s.pluginId}</td><td>{s.calls}</td><td>{s.acceptedSteps}</td><td>{s.examinedDeductions}</td>
            <td>{s.newCells}</td><td>{s.newFilled}</td><td>{s.elapsedMs.toFixed(1)} ms</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
