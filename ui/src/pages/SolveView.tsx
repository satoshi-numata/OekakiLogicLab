import { useEffect, useMemo, useState } from 'react';
import { Empty, useApp, useData, useRun, useWorker } from '../app';
import { BoardView } from '../components/BoardView';
import { HistoryList, LogList, StatisticsTable, StepDetail, TagLayerPicker, TerminationView, stepHighlights, tagHighlights, type TagView } from '../components/TraceView';
import { cellKey, countKnown, lineLabel, linesOf, operationsOf, setCell, snapshotAt, statusLabels } from '../model';
import { applyOperations, tagEntries, tagMapOf, usedLayers } from '../trace';
import { puzzleKindOf, type CellState, type LineupEntry, type LineRef, type PluginRecord } from '../types';
import { Icon } from '../components/Icon';

export const phaseLabels = { idle: '未開始', starting: '準備中', ready: '開始済み', running: '実行中', paused: '一時停止中', done: '終了' };

/** The live run in 実験広場: choose a puzzle and run the lineup on it, step by step or to the end. */
export function SolveView({ params }: { params: URLSearchParams }) {
  const { db, run, settings, updateSettings, navigate, executionWorker } = useApp();
  const state = useRun();
  // Line puzzles are run from the studio, by a line-unit Deduction: the solve page lists board puzzles only.
  const [puzzles] = useData(async () => (await db.all('puzzles')).filter(p => puzzleKindOf(p) === 'board'), []);
  // Reloaded after the builds made before a run (their descriptions may have changed).
  const [catalog] = useData(async () => ({ plugins: await db.all('plugins') }), [state.builds]);
  const [viewRevision, setViewRevision] = useState<number | null>(null);
  /** Writes of the selected step shown so far (undefined: the whole step). */
  const [viewOperation, setViewOperation] = useState<number | undefined>(undefined);
  const [tagView, setTagView] = useState<TagView>('all');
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

  useEffect(() => { setViewRevision(null); setViewOperation(undefined); }, [state.trace === null, state.puzzle?.id]);

  const trace = state.trace;
  const last = trace?.steps.length ?? 0;
  const revision = trace ? Math.min(viewRevision ?? last, last) : 0;
  // Following the newest step while 実行 shows its writes one at a time: show as many as it has shown.
  const following = viewRevision === null && state.shownOperation !== null;
  const operation = trace && revision > 0 ? (following ? state.shownOperation! : viewOperation) : undefined;
  // The board and tags shown: the start board, or the record replayed up to the selected step (and operation).
  const snapshot = useMemo(() => {
    if (trace) return snapshotAt(trace, revision, operation);
    const start = run.startBoard();
    return start ? { rows: start, tags: tagMapOf(state.startTags) } : null;
  }, [trace, revision, operation, state.startRows, state.startTags, state.puzzle]);
  const rows = snapshot?.rows ?? null;
  const select = (r: number, op?: number) => {
    setViewRevision(r >= last && op === undefined ? null : r);
    setViewOperation(op);
  };
  const highlights = useMemo(() => {
    const preview = state.preview?.step;
    if (preview && revision === last && snapshot) {
      // A Try shows the cells it would set and the tags as they would be after it.
      const ops = operationsOf(preview);
      return {
        preview: new Map<string, CellState>(preview.assignments.map(a => [cellKey(a), a.state])), lines: linesOf(preview),
        tagChanged: new Set(ops.flatMap(o => (o.op === 'tag' ? [cellKey(o)] : []))),
        tags: tagHighlights(applyOperations(snapshot, ops).tags, tagView),
      };
    }
    return { ...stepHighlights(trace, revision, operation), tags: snapshot ? tagHighlights(snapshot.tags, tagView) : undefined };
  }, [trace, revision, operation, last, state.preview, snapshot, tagView]);
  const layersInUse = useMemo(() => usedLayers(snapshot?.tags ?? new Map()), [snapshot]);

  const puzzle = state.puzzle;
  if (!puzzles) return <p className="loading">読み込み中…</p>;
  if (!puzzle || !rows) {
    return <Empty>問題がありません。<a href="#/puzzles">問題を作成</a>してください。</Empty>;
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
    // Opened from a link to another puzzle (?puzzle=): drop it so a reload keeps this choice (no hashchange).
    const [path, query = ''] = location.hash.split('?');
    const rest = new URLSearchParams(query);
    if (rest.has('puzzle') && rest.get('puzzle') !== id) {
      rest.delete('puzzle');
      history.replaceState(history.state, '', rest.size ? `${path}?${rest}` : path);
    }
  };

  const branch = () => {
    if (!trace) return;
    if (active && !confirm(`${revision} 手目の盤面を開始盤面にして、やり直します。実行中の推論（未保存）は破棄されます。`)) return;
    const { rows: start, tags } = snapshotAt(trace, revision);
    run.reset(start, tagEntries(tags));
  };

  return (
    <div className="editor-pane solve">
      <div className="lab-puzzle">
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
            <button onClick={() => { select(last); run.step(); }} disabled={busy || finished || editing || !workerReady}><Icon name="step_over" />1 手進める</button>
            <button className="primary" onClick={() => { select(last); run.run(); }} disabled={busy || finished || editing || !workerReady}><Icon name="play_arrow" />実行</button>
            <button onClick={() => run.pause()} disabled={state.phase !== 'running'}><Icon name="pause" />一時停止</button>
            <button onClick={() => run.stop()} disabled={!active}><Icon name="stop" />停止</button>
            <button onClick={() => { setEditing(false); run.reset(); }} disabled={busy || (!trace && !state.error)}><Icon name="restart_alt" />リセット</button>
            <span className="sep" />
            <button onClick={() => setEditing(e => !e)} disabled={busy || trace !== null} aria-pressed={editing}><Icon name={editing ? 'check' : 'edit'} />{editing ? '編集を終える' : '開始盤面を編集'}</button>
            {state.startRows && !trace && <button onClick={() => run.reset(null)} disabled={busy}><Icon name="settings_backup_restore" />問題の初期盤面に戻す</button>}
            {trace && revision > 0 && <button onClick={branch} disabled={busy}><Icon name="call_split" />この盤面から分岐</button>}
          </div>
          {editing && <p className="note">マスをクリックすると 未確定 → 黒 → 白 と切り替わります（右クリック・Shift で白）。ドラッグで連続して塗れます。</p>}
          <div className="board-scroll">
            <BoardView
              width={puzzle.width} height={puzzle.height} rowClues={puzzle.rowClues} columnClues={puzzle.columnClues}
              rows={rows} cellSize={settings.cellSize} highlights={editing ? {} : highlights}
              label={`${puzzle.title} の盤面（${revision} 手目${operation !== undefined ? `・操作 ${operation}` : ''}）`}
              paint={editing ? {
                next: (current, secondary) => secondary ? (current === 'white' ? 'unknown' : 'white') : current === 'unknown' ? 'black' : current === 'black' ? 'white' : 'unknown',
                apply: (cell, s) => run.reset(setCell(run.startBoard()!, cell, s)),
              } : undefined}
            />
          </div>
          {state.preview && revision === last
            ? <CurrentPlugin label="試行中のプラグイン" pluginId={state.preview.pluginId} line={state.preview.step?.line} />
            : <CurrentPlugin label={state.phase === 'running' && revision === last ? '実行中のプラグイン' : 'この手のプラグイン'}
                pluginId={selectedStep?.pluginId ?? null} line={selectedStep?.line} empty={trace ? 'なし（開始盤面）' : 'なし（未開始）'} />}
          <p className="legend"><span className="sw black" />黒 <span className="sw white" />白（×） <span className="sw changed" />この手で確定 <span className="sw tag-changed" />この手でタグを変更 <span className="sw preview" />試行プレビュー</p>
          <TagLayerPicker view={tagView} used={layersInUse} onChange={setTagView} />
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
            {state.savedRunId && <p className="saved">記録を保存しました。<a href={`#/lab?run=${state.savedRunId}`}>記録を開く</a></p>}
            {state.notice && <p className="note run-notice" role="status">{state.notice}</p>}
            {state.error && <p className="error" role="alert">{state.error}</p>}
            {finished && trace?.termination && revision === last && <TerminationView termination={trace.termination} />}
            {trace && revision === last && <LogList logs={trace.logs} title={last > 0 ? '最後の手のあとのログ' : 'ログ'} />}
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
                  {catalog?.plugins.filter(p => p.build?.role === role).map(p =>
                    <option key={p.id} value={p.id}>{p.id}</option>)}
                </select>
                {trace && <small>この実行：{fixed ? fixed.pluginId : basic}</small>}
              </label>;
            })}
          </section>

          <LineupPanel
            lineup={lineup} pinned={pinned} catalog={catalog} disabled={busy || active}
            onChange={next => updateSettings({ lineup: next })}
            onTry={id => { select(last); run.tryPlugin(id); }}
            canTry={!busy && !finished && !editing && workerReady}
            onOpen={id => navigate(`studio?id=${encodeURIComponent(id)}`)}
          />

          {state.preview && (
            <section className="panel preview-panel" aria-label="試行の結果">
              <div className="panel-head"><h2>試行: {state.preview.pluginId}</h2><button onClick={() => run.clearPreview()}><Icon name="close" />閉じる</button></div>
              {state.preview.step ? <StepDetail step={state.preview.step} title="この盤面で最初に採用される一手" />
                : state.preview.failure ? <TerminationView termination={state.preview.failure} />
                : <p>盤面を変える書込みはありませんでした（新しく確定するマスも、新しいタグもありません）。</p>}
              <LogList logs={state.preview.logs} title="試行のログ" />
            </section>
          )}

          {trace && (
            <section className="panel" aria-label="履歴">
              <h2>履歴</h2>
              <HistoryList trace={trace} revision={revision} operation={operation} onSelect={select} />
              {selectedStep && <StepDetail step={selectedStep} operation={operation} onSelectOperation={op => select(revision, op)} />}
            </section>
          )}
          {trace && <StatisticsTable statistics={state.statistics} />}
        </aside>
      </div>
    </div>
  );
}

/** Under the board: the plugin whose step the board shows (while 実行 runs, the newest step), and its line. */
function CurrentPlugin({ label, pluginId, line, empty = '' }: { label: string; pluginId: string | null; line?: LineRef | null; empty?: string }) {
  return (
    <p className="current-plugin" data-testid="current-plugin">
      <span className="label">{label}</span>
      {pluginId
        ? <><strong>{pluginId}</strong>{line && <span className="line">{lineLabel(line)}</span>}</>
        : <span className="none">{empty}</span>}
    </p>
  );
}

interface LineupProps {
  lineup: LineupEntry[];
  pinned: { pluginId: string }[] | null;
  catalog: { plugins: PluginRecord[] } | undefined;
  disabled: boolean;
  canTry: boolean;
  onChange: (lineup: LineupEntry[]) => void;
  onTry: (pluginId: string) => void;
  onOpen: (pluginId: string) => void;
}

function LineupPanel({ lineup, pinned, catalog, disabled, canTry, onChange, onTry, onOpen }: LineupProps) {
  /** What each plugin says it does (its Describe(), recorded at its last compile). */
  const descriptions = new Map(catalog?.plugins.map(p => [p.id, p.build?.description ?? '']) ?? []);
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
      <p className="note">BasicStrategy は上から順に試し、最初に盤面を変えた（マスを確定したかタグを書き換えた）呼出しを一手として採用して、先頭からやり直します（priority-restart-v1）。</p>
      <p className="note">実行を始めるとき、ソースが前回のビルドから変わったプラグインは、ビルドし直してから使います。</p>
      {pinned && <p className="note pinned">この実行のプラグイン: {pinned.length ? pinned.map(p => p.pluginId).join('、') : 'なし'}。並びの変更はリセット後に反映されます。</p>}
      {lineup.length === 0 ? (
        <Empty>ビルドしたプラグインがありません。<a href="#/studio">プラグインの開発</a>でビルドすると、ここに追加されます。</Empty>
      ) : (
        <ol className="lineup">
          {lineup.map((entry, index) => (
            <li key={entry.pluginId} className={entry.enabled ? '' : 'off'}>
              <label className="check">
                <input type="checkbox" checked={entry.enabled} disabled={disabled} onChange={e => update(index, { enabled: e.target.checked })} />
                <span className="description">{descriptions.get(entry.pluginId) || entry.pluginId}</span>
              </label>
              <button className="link" onClick={() => onOpen(entry.pluginId)} title="プラグインを開く">{entry.pluginId}</button>
              <span className="order">
                <button onClick={() => move(index, -1)} disabled={disabled || index === 0} aria-label={`${entry.pluginId} を上へ`} title="上へ"><Icon name="arrow_upward" size={16} /></button>
                <button onClick={() => move(index, 1)} disabled={disabled || index === lineup.length - 1} aria-label={`${entry.pluginId} を下へ`} title="下へ"><Icon name="arrow_downward" size={16} /></button>
              </span>
              <button onClick={() => onTry(entry.pluginId)} disabled={!canTry || !entry.enabled || (pinned !== null && !pinnedIds.has(entry.pluginId))} title="現在の盤面でこのプラグインだけを試します（盤面は変わりません）"><Icon name="experiment" size={16} />試す</button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
