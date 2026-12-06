import { useEffect, useMemo, useState } from 'react';
import { Empty, useApp, useData } from '../app';
import { BoardView } from '../components/BoardView';
import { LabViews } from '../components/LabViews';
import { HistoryList, LogList, StatisticsTable, StepDetail, TerminationView, stepHighlights } from '../components/TraceView';
import { boardAt, countKnown, download, fileSafe, formatTime, statusLabels } from '../model';
import { ValidationPanel } from '../components/ValidationPanel';
import { ReasoningInsight } from '../components/ReasoningInsight';
import type { RunRecord } from '../types';

/** Saved runs. Replay applies the recorded steps to the recorded start board; no plugin is loaded or run. */
export function RunsPage({ params }: { params: URLSearchParams }) {
  const { db, settings, notify, dataChanged } = useApp();
  const [runs, reload] = useData(() => db.all('runs'), []);
  const [selectedId, setSelectedId] = useState<string | null>(params.get('id'));
  const [requestedRevision, setRevision] = useState(0);
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState('');

  const sorted = useMemo(() => [...(runs ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [runs]);
  const shown = sorted.filter(r => !filter || r.puzzleTitle.includes(filter) || r.trace.status.includes(filter.toUpperCase()) || r.trace.plugins.some(p => p.pluginId.includes(filter)));
  const selected: RunRecord | null = sorted.find(r => r.id === selectedId) ?? null;

  useEffect(() => {
    if (runs && !selected && sorted.length) setSelectedId(sorted[0].id);
  }, [runs, selected, sorted]);
  useEffect(() => {
    setRevision(selected?.trace.steps.length ?? 0);
    setNote(selected?.note ?? '');
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const trace = selected?.trace ?? null;
  const revision = Math.min(requestedRevision, trace?.steps.length ?? 0);
  const rows = useMemo(() => (trace ? boardAt(trace, revision) : null), [trace, revision]);
  const highlights = useMemo(() => stepHighlights(trace, revision), [trace, revision]);

  const remove = async () => {
    if (!selected || !confirm('この実行記録を削除しますか？')) return;
    await db.delete('runs', selected.id);
    setSelectedId(null);
    reload();
    dataChanged();
  };

  const saveNote = async () => {
    if (!selected) return;
    try {
      await db.updateRun(selected.id, selected.trace, { note });
      reload();
      notify('メモを保存しました。');
    } catch (error) { notify(String(error), 'error'); }
  };

  return (
    <section className="page runs">
      <div className="page-head">
        <h1>実験広場</h1>
        <LabViews current="runs" />
        <input type="search" value={filter} onChange={e => setFilter(e.target.value)} placeholder="問題名・状態・プラグインで絞り込み" aria-label="記録を絞り込む" />
      </div>
      <div className="split">
        <nav className="list" aria-label="実行記録の一覧">
          {runs && shown.length === 0 && <Empty>記録がありません。推論を最後まで実行するか停止すると、自動で保存されます。</Empty>}
          {shown.map(r => (
            <button key={r.id} aria-current={selected?.id === r.id ? 'true' : undefined} onClick={() => setSelectedId(r.id)}>
              <strong>{r.puzzleTitle} <span className={`status status-${r.trace.status}`}>{statusLabels[r.trace.status]}</span></strong>
              <small>{formatTime(r.createdAt)} · {r.trace.steps.length} 手 · {r.trace.plugins.filter(p => (p.role ?? 'deduction') === 'deduction').map(p => p.pluginId).join('、') || 'プラグインなし'}</small>
            </button>
          ))}
        </nav>

        {selected && trace && rows ? (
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
                    <button onClick={() => download(`run-${fileSafe(selected.puzzleTitle)}-${selected.id}.json`, JSON.stringify(trace, null, 2))}>実行記録 JSON を書き出す</button>
                    <button className="danger" onClick={remove}>削除</button>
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
                  <div className="toolbar"><button onClick={saveNote} disabled={note === selected.note}>メモを保存</button></div>
                </section>
              </div>
            </div>
          </div>
        ) : (
          runs && <Empty>左の一覧から記録を選んでください。</Empty>
        )}
      </div>
    </section>
  );
}
