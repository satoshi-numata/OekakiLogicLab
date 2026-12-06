// 実験広場: running the reasoning and the saved runs on one screen. The list at the left starts with 推論 (the live run:
// #/lab, or #/lab?puzzle=… to choose a puzzle) followed by the saved runs (#/lab?run=…, replayed without running a
// plugin). A live run goes on while a saved run is shown, and appears in the list once it is saved.
import { useMemo, useState } from 'react';
import { Empty, useApp, useData, useRun } from '../app';
import { formatTime, statusLabels } from '../model';
import { RunView } from './RunView';
import { SolveView, phaseLabels } from './SolveView';

export function LabPage({ params }: { params: URLSearchParams }) {
  const { db, navigate } = useApp();
  const live = useRun();
  // Reload the list when the live run is saved.
  const [runs, reload] = useData(() => db.all('runs'), [live.savedRunId]);
  const [filter, setFilter] = useState('');

  const sorted = useMemo(() => [...(runs ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [runs]);
  const shown = sorted.filter(r => !filter || r.puzzleTitle.includes(filter) || r.trace.status.includes(filter.toUpperCase())
    || r.trace.plugins.some(p => p.pluginId.includes(filter)));
  const wanted = params.get('run');
  const selected = wanted ? sorted.find(r => r.id === wanted) ?? null : null;
  const liveStatus = live.trace ? `${statusLabels[live.trace.status]} · ${live.trace.steps.length} 手` : phaseLabels[live.phase];

  return (
    <section className="page lab">
      <div className="page-head">
        <h1>実験広場</h1>
      </div>
      <div className="split">
        <div className="list lab-list">
          <button className="lab-live" aria-current={selected ? undefined : 'true'} onClick={() => navigate('lab')}>
            <strong>推論</strong>
            <small>{live.puzzle ? `${live.puzzle.title} · ${liveStatus}` : '問題を選んで推論を実行します'}</small>
          </button>
          <h2 className="lab-list-title">実行記録</h2>
          <input type="search" value={filter} onChange={e => setFilter(e.target.value)} placeholder="記録を絞り込み" title="問題名・状態・プラグインで絞り込みます" aria-label="記録を絞り込む" />
          <nav className="lab-runs" aria-label="実行記録の一覧">
            {runs && shown.length === 0 && <Empty>記録がありません。推論を最後まで実行するか停止すると、自動で保存されます。</Empty>}
            {shown.map(r => (
              <button key={r.id} aria-current={selected?.id === r.id ? 'true' : undefined} onClick={() => navigate(`lab?run=${encodeURIComponent(r.id)}`)}>
                <strong>{r.puzzleTitle} <span className={`status status-${r.trace.status}`}>{statusLabels[r.trace.status]}</span></strong>
                <small>{formatTime(r.createdAt)} · {r.trace.steps.length} 手 · {r.trace.plugins.filter(p => (p.role ?? 'deduction') === 'deduction').map(p => p.pluginId).join('、') || 'プラグインなし'}</small>
              </button>
            ))}
          </nav>
        </div>
        {selected
          ? <RunView key={selected.id} run={selected} reload={reload} onDeleted={() => navigate('lab')} />
          : <SolveView params={params} />}
      </div>
    </section>
  );
}
