import { useEffect, useMemo, useState } from 'react';
import { Empty, useApp, useData, useRun, useWorker } from '../app';
import { BoardView, keySet } from '../components/BoardView';
import { HistoryList, StatisticsTable, StepDetail, TerminationView, stepHighlights } from '../components/TraceView';
import { boardAt, cellKey, countKnown, setCell, statusLabels } from '../model';
import type { CellState, LineupEntry, PluginRecord, PluginVersionRecord } from '../types';

const phaseLabels = { idle: '未開始', starting: '準備中', ready: '開始済み', running: '実行中', paused: '一時停止中', done: '終了' };

export function SolvePage({ params }: { params: URLSearchParams }) {
  const { db, run, settings, updateSettings, navigate, executionWorker } = useApp();
  const state = useRun();
  const [puzzles] = useData(() => db.all('puzzles'), []);
  const [catalog] = useData(async () => ({ plugins: await db.all('plugins'), versions: await db.all('pluginVersions') }), []);
  const [viewRevision, setViewRevision] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const workerReady = useWorker(executionWorker).state === 'ready';

  // Choose the puzzle: ?puzzle=id, the last one used, or the first. Refresh it from storage if no run holds it.
  useEffect(() => {
    if (!puzzles) return;
    const wanted = params.get('puzzle') ?? state.puzzle?.id ?? settings.lastPuzzleId;
    const found = puzzles.find(p => p.id === wanted) ?? puzzles[0] ?? null;
    if (run.active && state.puzzle) return;
    if (!found) { if (state.puzzle) run.setPuzzle(null); return; }
    if (found.id !== state.puzzle?.id || found.updatedAt !== state.puzzle.updatedAt) {
      run.setPuzzle(found);
      if (settings.lastPuzzleId !== found.id) updateSettings({ lastPuzzleId: found.id });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puzzles, params]);

  useEffect(() => { setViewRevision(null); }, [state.trace === null, state.puzzle?.id]);

  const trace = state.trace;
  const last = trace?.steps.length ?? 0;
  const revision = trace ? Math.min(viewRevision ?? last, last) : 0;
  const rows = useMemo(() => (trace ? boardAt(trace, revision) : run.startBoard()), [trace, revision, state.startRows, state.puzzle]);
  const highlights = useMemo(() => {
    const h = stepHighlights(trace, revision);
    const preview = state.preview?.deduction;
    if (preview && revision === last) {
      return { preview: new Map<string, CellState>(preview.assignments.map(a => [cellKey(a), a.state])), evidence: keySet(preview.evidence.cells), lines: preview.evidence.lines };
    }
    return h;
  }, [trace, revision, last, state.preview]);

  const puzzle = state.puzzle;
  if (!puzzles) return <p className="loading">読み込み中…</p>;
  if (!puzzle || !rows) {
    return <section className="page"><h1>推論</h1><Empty>問題がありません。<a href="#/puzzles">問題を作成</a>してください。</Empty></section>;
  }

  const busy = state.busy;
  const active = run.active;
  const finished = trace !== null && !active;
  const total = puzzle.width * puzzle.height;
  const selectedStep = trace && revision > 0 ? trace.steps[revision - 1] : null;
  const lineup = settings.lineup;
  const pinned = trace?.plugins.filter(p => (p.role ?? 'deduction') === 'deduction') ?? null;

  const choosePuzzle = (id: string) => {
    const next = puzzles.find(p => p.id === id);
    if (!next) return;
    if (active && trace!.steps.length > 0 && !confirm('実行中の推論（未保存）を破棄して問題を切り替えますか？')) return;
    setEditing(false);
    run.setPuzzle(next);
    updateSettings({ lastPuzzleId: id });
  };

  const branch = () => {
    if (!trace) return;
    if (active && !confirm(`${revision} 手目の盤面を開始盤面にして、やり直します。実行中の推論（未保存）は破棄されます。`)) return;
    run.reset(boardAt(trace, revision));
  };

  return (
    <section className="page solve">
      <div className="page-head">
        <h1>推論</h1>
        <label className="inline">
          <span>問題</span>
          <select value={puzzle.id} onChange={e => choosePuzzle(e.target.value)} disabled={busy} aria-label="問題を選択">
            {puzzles.map(p => <option key={p.id} value={p.id}>{p.title}（{p.width}×{p.height}）</option>)}
          </select>
        </label>
        <a href={`#/puzzles?id=${encodeURIComponent(puzzle.id)}`}>問題を編集</a>
      </div>

      <div className="solve-layout">
        <div className="board-pane">
          <div className="toolbar" role="toolbar" aria-label="推論の操作">
            <button onClick={() => { setViewRevision(null); run.step(); }} disabled={busy || finished || editing || !workerReady}>1 手進める</button>
            <button className="primary" onClick={() => { setViewRevision(null); run.run(); }} disabled={busy || finished || editing || !workerReady}>実行</button>
            <button onClick={() => run.pause()} disabled={state.phase !== 'running'}>一時停止</button>
            <button onClick={() => run.stop()} disabled={!active}>停止</button>
            <button onClick={() => { setEditing(false); run.reset(); }} disabled={busy || (!trace && !state.error)}>リセット</button>
            <span className="sep" />
            <button onClick={() => setEditing(e => !e)} disabled={busy || trace !== null} aria-pressed={editing}>{editing ? '編集を終える' : '開始盤面を編集'}</button>
            {state.startRows && !trace && <button onClick={() => run.reset(null)} disabled={busy}>問題の初期盤面に戻す</button>}
            {trace && revision > 0 && <button onClick={branch} disabled={busy}>この盤面から分岐</button>}
          </div>
          {editing && <p className="note">マスをクリックすると 未確定 → 黒 → 白 と切り替わります（右クリック・Shift で白）。ドラッグで連続して塗れます。</p>}
          <div className="board-scroll">
            <BoardView
              width={puzzle.width} height={puzzle.height} rowClues={puzzle.rowClues} columnClues={puzzle.columnClues}
              rows={rows} cellSize={settings.cellSize} highlights={editing ? {} : highlights}
              label={`${puzzle.title} の盤面（${revision} 手目）`}
              paint={editing ? {
                next: (current, secondary) => secondary ? (current === 'empty' ? 'unknown' : 'empty') : current === 'unknown' ? 'filled' : current === 'filled' ? 'empty' : 'unknown',
                apply: (cell, s) => run.reset(setCell(run.startBoard()!, cell, s)),
              } : undefined}
            />
          </div>
          <p className="legend"><span className="sw filled" />黒 <span className="sw empty" />白（×） <span className="sw changed" />この手で確定 <span className="sw evidence" />根拠 <span className="sw preview" />試行プレビュー</p>
        </div>

        <aside className="side">
          <section className="panel status-panel" aria-label="実行状態">
            <div className="status-line">
              <strong className={`status status-${trace?.status ?? 'none'}`} data-testid="run-status">
                {trace ? `${statusLabels[trace.status]}（${trace.status}）` : phaseLabels[state.phase]}
              </strong>
              <span>{phaseLabels[state.phase]}{busy ? ' · 処理中…' : ''}</span>
            </div>
            <p className="meta" data-testid="run-meta">
              {last} 手 · 確定 {countKnown(rows)} / {total} マス
              {state.computeMs !== null && trace ? ` · 計算 ${state.computeMs.toFixed(1)} ms` : ''}
              {state.startRows ? ' · 開始盤面を編集済み' : ''}
            </p>
            {state.savedRunId && <p className="saved">記録を保存しました。<a href={`#/runs?id=${state.savedRunId}`}>記録を開く</a></p>}
            {state.error && <p className="error" role="alert">{state.error}</p>}
            {finished && trace?.termination && revision === last && <TerminationView termination={trace.termination} />}
          </section>

          <section className="panel" aria-label="完成判定と戦略">
            <h2>完成判定と戦略</h2>
            {(['completion', 'strategy'] as const).map(role => {
              const basic = role === 'completion' ? 'BasicCompletion' : 'BasicStrategy';
              const label = role === 'completion' ? '完成判定' : '選択戦略';
              const fixed = trace?.plugins.find(p => p.role === role);
              return <label key={role} className="field">{label}
                <select value={settings[role] ?? ''} disabled={busy || active}
                  onChange={e => updateSettings({ [role]: e.target.value || null })}>
                  <option value="">{basic}（標準）</option>
                  {catalog?.versions.filter(v => v.role === role).map(v =>
                    <option key={v.key} value={v.key}>{v.pluginId} v{v.version}</option>)}
                </select>
                {trace && <small>この実行：{fixed ? fixed.pluginId + ' v' + fixed.version : basic}</small>}
              </label>;
            })}
          </section>

          <LineupPanel
            lineup={lineup} pinned={pinned} catalog={catalog} disabled={busy || active}
            onChange={next => updateSettings({ lineup: next })}
            onTry={id => { setViewRevision(null); run.tryPlugin(id); }}
            canTry={!busy && !finished && !editing && workerReady}
            onOpen={id => navigate(`studio?id=${encodeURIComponent(id)}`)}
          />

          {state.preview && (
            <section className="panel preview-panel" aria-label="試行の結果">
              <div className="panel-head"><h2>試行: {state.preview.pluginId}</h2><button onClick={() => run.clearPreview()}>閉じる</button></div>
              {state.preview.deduction ? <StepDetail step={state.preview.deduction} title="この盤面で最初に採用される一手" />
                : state.preview.failure ? <TerminationView termination={state.preview.failure} />
                : <p>新しいマスを確定する推論はありませんでした（盤面は変わりません）。</p>}
            </section>
          )}

          {trace && (
            <section className="panel" aria-label="履歴">
              <h2>履歴</h2>
              <HistoryList trace={trace} revision={revision} onSelect={r => setViewRevision(r >= last ? null : r)} />
              {selectedStep && <StepDetail step={selectedStep} />}
            </section>
          )}
          {trace && <StatisticsTable statistics={state.statistics} />}
        </aside>
      </div>
    </section>
  );
}

interface LineupProps {
  lineup: LineupEntry[];
  pinned: { pluginId: string; version: string }[] | null;
  catalog: { plugins: PluginRecord[]; versions: PluginVersionRecord[] } | undefined;
  disabled: boolean;
  canTry: boolean;
  onChange: (lineup: LineupEntry[]) => void;
  onTry: (pluginId: string) => void;
  onOpen: (pluginId: string) => void;
}

function LineupPanel({ lineup, pinned, catalog, disabled, canTry, onChange, onTry, onOpen }: LineupProps) {
  const titles = new Map(catalog?.plugins.map(p => [p.id, p.title]) ?? []);
  const versionsOf = (id: string) => (catalog?.versions ?? []).filter(v => v.pluginId === id && (v.role ?? 'deduction') === 'deduction').sort((a, b) => Number(a.version) - Number(b.version));
  const move = (index: number, delta: number) => {
    const next = [...lineup];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    onChange(next);
  };
  const update = (index: number, patch: Partial<LineupEntry>) => onChange(lineup.map((e, i) => (i === index ? { ...e, ...patch } : e)));
  const pinnedIds = new Set(pinned?.map(p => p.pluginId));

  return (
    <section className="panel" aria-label="推論の並び">
      <h2>推論の並び</h2>
      <p className="note">BasicStrategy は上から順に試し、最初に新しいマスを確定した一手を採用して先頭からやり直します（priority-restart-v1）。</p>
      {pinned && <p className="note pinned">この実行では版が固定されています: {pinned.length ? pinned.map(p => `${p.pluginId} v${p.version}`).join('、') : 'プラグインなし'}。並びの変更はリセット後に反映されます。</p>}
      {lineup.length === 0 ? (
        <Empty>コンパイル済みのプラグインがありません。<a href="#/studio">プラグイン</a>で版を作ると、ここに追加されます。</Empty>
      ) : (
        <ol className="lineup">
          {lineup.map((entry, index) => (
            <li key={entry.pluginId} className={entry.enabled ? '' : 'off'}>
              <label className="check">
                <input type="checkbox" checked={entry.enabled} disabled={disabled} onChange={e => update(index, { enabled: e.target.checked })} />
                <span>{titles.get(entry.pluginId) || entry.pluginId}</span>
              </label>
              <button className="link" onClick={() => onOpen(entry.pluginId)} title="プラグインを開く">{entry.pluginId}</button>
              <select value={entry.version} disabled={disabled} onChange={e => update(index, { version: e.target.value })} aria-label={`${entry.pluginId} の版`}>
                {versionsOf(entry.pluginId).map(v => <option key={v.version} value={v.version}>v{v.version}</option>)}
              </select>
              <span className="order">
                <button onClick={() => move(index, -1)} disabled={disabled || index === 0} aria-label={`${entry.pluginId} を上へ`}>↑</button>
                <button onClick={() => move(index, 1)} disabled={disabled || index === lineup.length - 1} aria-label={`${entry.pluginId} を下へ`}>↓</button>
              </span>
              <button onClick={() => onTry(entry.pluginId)} disabled={!canTry || !entry.enabled || (pinned !== null && !pinnedIds.has(entry.pluginId))} title="現在の盤面でこのプラグインだけを試します（盤面は変わりません）">試す</button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
