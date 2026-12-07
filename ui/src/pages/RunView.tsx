import { useMemo, useState } from 'react';
import { useApp } from '../app';
import { BoardView } from '../components/BoardView';
import { HistoryList, LogList, StatisticsTable, StepDetail, TerminationView, stepHighlights } from '../components/TraceView';
import { boardAt, countKnown, download, fileSafe, formatTime, statusLabels } from '../model';
import { ValidationPanel } from '../components/ValidationPanel';
import { ReasoningInsight } from '../components/ReasoningInsight';
import type { RunRecord } from '../types';
import { Icon } from '../components/Icon';

/**
 * A saved run in 実験広場. Replay applies the recorded steps to the recorded start board; no plugin is loaded or run.
 * Render it with `key={run.id}`: the step shown and the note start from the run.
 */
export function RunView({ run: selected, reload, onDeleted }: { run: RunRecord; reload: () => void; onDeleted: () => void }) {
  const { db, settings, notify, dataChanged } = useApp();
  const [requestedRevision, setRevision] = useState(selected.trace.steps.length);
  const [note, setNote] = useState(selected.note ?? '');

  const trace = selected.trace;
  const revision = Math.min(requestedRevision, trace.steps.length);
  const rows = useMemo(() => boardAt(trace, revision), [trace, revision]);
  const highlights = useMemo(() => stepHighlights(trace, revision), [trace, revision]);

  const remove = async () => {
    if (!confirm('この実行記録を削除しますか？')) return;
    await db.delete('runs', selected.id);
    onDeleted();
    dataChanged();
  };

  const saveNote = async () => {
    try {
      await db.updateRun(selected.id, selected.trace, { note });
      reload();
      notify('メモを保存しました。');
    } catch (error) { notify(String(error), 'error'); }
  };

  return (
    <div className="editor-pane run-view">
      <p className="note">記録の再生は保存された一手を順に盤面へ適用するだけで、プラグインは実行しません。</p>
      <div className="run-columns">
        <div className="board-scroll">
          <BoardView
            width={trace.puzzle.width} height={trace.puzzle.height} rowClues={trace.puzzle.rowClues} columnClues={trace.puzzle.columnClues}
            rows={rows} cellSize={settings.cellSize} highlights={highlights} label={`記録の盤面（${revision} 手目）`}
          />
          <p className="meta" data-testid="replay-meta">{revision} / {trace.steps.length} 手 · 確定 {countKnown(rows)} / {trace.puzzle.width * trace.puzzle.height} マス</p>
          {trace.initialBoard && <ReasoningInsight key={selected.id} trace={trace} cellSize={settings.cellSize}
            pluginOrder={trace.plugins.filter(p => (p.role ?? 'deduction') === 'deduction').map(p => p.pluginId)} />}
        </div>
        <div className="side">
          <section className="panel">
            <h2>概要</h2>
            <dl className="summary">
              <dt>問題</dt><dd>{selected.puzzleTitle} <small>({selected.puzzleId})</small></dd>
              <dt>日時</dt><dd>{formatTime(selected.createdAt)}</dd>
              <dt>結果</dt><dd><span className={`status status-${trace.status}`}>{statusLabels[trace.status]}（{trace.status}）</span></dd>
              <dt>エンジン</dt><dd>{trace.engineVersion} · {trace.strategy} · API v{trace.apiVersion}</dd>
              {(['completion', 'strategy'] as const).map(role => {
                const policy = trace.plugins.find(p => p.role === role);
                return <div style={{ display: 'contents' }} key={role}><dt>{role === 'completion' ? '完成判定' : '選択戦略'}</dt><dd>
                  {policy ? policy.pluginId : role === 'completion' ? 'BasicCompletion' : 'BasicStrategy'}
                </dd></div>;
              })}
              <dt>推論プラグイン</dt><dd>{trace.plugins.filter(p => (p.role ?? 'deduction') === 'deduction').map(p => p.pluginId).join('、') || 'なし'}</dd>
              <dt>制限</dt><dd>手数 {trace.limits.maxSteps ?? '無制限'} · {trace.limits.perCallMs ?? '—'} ms / 呼出し · {trace.limits.runMs ?? '—'} ms / 実行</dd>
              {selected.computeMs !== null && <><dt>計算時間</dt><dd>{selected.computeMs.toFixed(1)} ms</dd></>}
              <dt>開始盤面</dt><dd>{trace.initialBoard ? `${countKnown(trace.initialBoard)} マス確定済み` : '（入力異常のためなし）'}</dd>
            </dl>
            {trace.termination && revision === trace.steps.length && <TerminationView termination={trace.termination} />}
            {revision === trace.steps.length && <LogList logs={trace.logs} title={trace.steps.length > 0 ? '最後の手のあとのログ' : 'ログ'} />}
            <div className="toolbar">
              <button onClick={() => download(`run-${fileSafe(selected.puzzleTitle)}-${selected.id}.json`, JSON.stringify(trace, null, 2))}><Icon name="download" />実行記録 JSON を書き出す</button>
              <button className="danger" onClick={remove}><Icon name="delete" />削除</button>
            </div>
          </section>
          <section className="panel">
            <h2>履歴</h2>
            <HistoryList trace={trace} revision={revision} onSelect={setRevision} />
            {revision > 0 && <StepDetail step={trace.steps[revision - 1]} />}
          </section>
          <ValidationPanel key={selected.id + '/' + revision} run={selected} revision={revision} reload={reload} />
          <StatisticsTable statistics={selected.statistics} />
          <section className="panel">
            <h2>メモ</h2>
            <textarea rows={3} value={note} onChange={e => setNote(e.target.value)} aria-label="記録のメモ" />
            <div className="toolbar"><button onClick={saveNote} disabled={note === selected.note}><Icon name="save" />メモを保存</button></div>
          </section>
        </div>
      </div>
    </div>
  );
}
