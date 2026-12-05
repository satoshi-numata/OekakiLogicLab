// Experiment Lab (design document 10.1, 12): batch runs over a fixed puzzle set, statistics by condition,
// combination search, order effects, stall analysis and the visualization of single runs.
import { useEffect, useMemo, useState } from 'react';
import { Empty, useApp, useBatch, useData } from '../app';
import { BoardView } from '../components/BoardView';
import { Legend, StackedBars, outcomeColors, pluginColor, sequential, useTooltip } from '../components/Charts';
import { ReasoningInsight } from '../components/ReasoningInsight';
import { TerminationView } from '../components/TraceView';
import {
  analyzeCombinations, analyzeOrders, conditionsCsv, indexRuns, outcomeLabels, outcomeOf, runKey, runsCsv, summarize, unknownFrequency,
  type ConditionSummary, type ExperimentSummary, type Outcome,
} from '../experiment/analysis';
import { BatchRunner, type ExecutedRun } from '../experiment/batch';
import { designLabels } from '../experiment/design';
import { verifyExperiment, type VerifyProgress } from '../experiment/verify';
import { cellKey, download, fileSafe, formatTime, newId, now, statusLabels } from '../model';
import type { ExperimentRecord, ExperimentRun, RunRecord } from '../types';
import { NewExperiment } from './NewExperiment';

const stateLabels = { ready: '未実行', running: '実行中', paused: '中断（再開できます）', done: '完了' };
const outcomeOrder: Outcome[] = ['solved', 'stalled', 'limit', 'abnormal'];
const pct = (v: number | null | undefined, digits = 0) => (v === null || v === undefined ? '—' : (v * 100).toFixed(digits) + '%');
const signed = (v: number | null | undefined, unit = '') => (v === null || v === undefined ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v) + unit);
const signedPct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v * 100).toFixed(1) + ' pt');

export function ExperimentsPage({ params }: { params: URLSearchParams }) {
  const { db, navigate } = useApp();
  const batch = useBatch();
  const [experiments, reload] = useData(() => db.all('experiments'), [batch.done, batch.phase]);
  const selectedId = params.get('id');
  const creating = params.get('new') !== null || (!selectedId && experiments !== undefined && experiments.length === 0);
  const sorted = useMemo(() => [...(experiments ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [experiments]);
  // A requested ID that is not loaded yet (just created) shows nothing rather than another experiment.
  const selected = creating ? null : selectedId ? sorted.find(e => e.id === selectedId) ?? null : sorted[0] ?? null;
  const { batch: runner } = useApp();

  return (
    <section className="page experiments">
      <div className="page-head">
        <h1>実験</h1>
        <button onClick={() => navigate('experiments?new')} disabled={creating}>新しい実験</button>
        {batch.phase !== 'idle' && <span className="meta">実行中: {batch.done} / {batch.total}</span>}
      </div>
      <div className="split">
        <nav className="list" aria-label="実験の一覧">
          {experiments && sorted.length === 0 && <Empty>実験はまだありません。</Empty>}
          {sorted.map(e => {
            const live = batch.experimentId === e.id && batch.phase !== 'idle';
            const state = live ? 'running' : e.state === 'running' ? 'paused' : e.state;
            return (
              <button key={e.id} aria-current={selected?.id === e.id && !creating ? 'true' : undefined} onClick={() => navigate('experiments?id=' + encodeURIComponent(e.id))}>
                <strong>{e.definition.title}</strong>
                <small>{designLabels[e.definition.design.kind]} · {e.definition.conditions.length} 条件 × {e.definition.puzzles.length} 問 · {stateLabels[state]}</small>
                <small>{formatTime(e.createdAt)} · {(live ? batch.done : e.runs.length)} / {e.definition.conditions.length * e.definition.puzzles.length} 実行</small>
              </button>
            );
          })}
        </nav>
        {creating ? (
          <NewExperiment onCreated={(id, start) => {
            navigate('experiments?id=' + encodeURIComponent(id));
            if (start) runner.run(id).finally(reload);
          }} />
        ) : selected ? <ExperimentView key={selected.id} experiment={selected} reload={reload} /> : experiments && <Empty>左の一覧から実験を選んでください。</Empty>}
      </div>
    </section>
  );
}

type Tab = 'summary' | 'matrix' | 'combinations' | 'orders' | 'stalls' | 'run';

function ExperimentView({ experiment, reload }: { experiment: ExperimentRecord; reload: () => void }) {
  const { db, batch: runner, notify, dataChanged, navigate } = useApp();
  const batch = useBatch();
  const { definition } = experiment;
  const live = batch.experimentId === experiment.id && batch.phase !== 'idle';
  const state = live ? 'running' : experiment.state === 'running' ? 'paused' : experiment.state;
  const planned = definition.conditions.length * definition.puzzles.length;
  const [tab, setTab] = useState<Tab>('summary');
  const [focus, setFocus] = useState<{ conditionId: string; puzzleId: string } | null>(null);
  const [note, setNote] = useState(experiment.note);
  const [verifying, setVerifying] = useState<VerifyProgress | null>(null);
  const [verifyTime, setVerifyTime] = useState(2000);
  const [stopVerify, setStopVerify] = useState(false);
  const stopRef = useMemo(() => ({ current: false }), []);

  const summary = useMemo(() => summarize(definition, experiment.runs), [definition, experiment.runs]);
  const pluginOrder = definition.design.plugins.map(p => p.pluginId);
  const withTraces = experiment.runs.filter(r => r.trace).length;

  const open = (conditionId: string, puzzleId: string) => { setFocus({ conditionId, puzzleId }); setTab('run'); };

  const start = () => runner.run(experiment.id).catch(e => notify(String(e), 'error')).finally(() => { reload(); dataChanged(); });
  const remove = async () => {
    if (live || !confirm('この実験と結果を削除しますか？')) return;
    await db.delete('experiments', experiment.id);
    dataChanged();
    navigate('experiments');
  };
  const duplicate = async () => {
    const time = now();
    const copy: ExperimentRecord = { ...experiment, id: newId('exp'), createdAt: time, updatedAt: time, state: 'ready', runs: [], note: '',
      definition: { ...definition, title: definition.title + '（再実行）' } };
    await db.put('experiments', copy);
    dataChanged();
    navigate('experiments?id=' + encodeURIComponent(copy.id));
  };
  const saveNote = async () => {
    const stored = await db.get('experiments', experiment.id);
    if (!stored) return;
    await db.put('experiments', { ...stored, note, updatedAt: now() });
    reload();
    notify('メモを保存しました。');
  };
  const verify = async () => {
    stopRef.current = false;
    setStopVerify(false);
    try {
      const result = await verifyExperiment(db, experiment.id, verifyTime, setVerifying, () => stopRef.current);
      notify(`${result.runs} 実行の履歴を検証しました（重複を除いて ${result.checks} 手）。`);
    } catch (e) {
      notify('検証を中断しました: ' + (e instanceof Error ? e.message : String(e)), 'error');
    } finally {
      setVerifying(null);
      reload();
    }
  };
  const base = fileSafe(definition.title) + '-' + experiment.id;
  const exportJson = () => download(base + '.json', JSON.stringify({
    format: 'oekaki-logic-lab-experiment-results', schemaVersion: 1, exportedAt: now(), experiment,
    summary: summary.conditions.map(s => ({ ...plainSummary(s), delta: summary.deltas.get(s.condition.id) ?? null })),
  }, null, 2));

  const tabs: [Tab, string][] = [
    ['summary', '条件別の集計'], ['matrix', '問題 × 条件'], ['combinations', '組合せ・最小集合'],
    ...(definition.design.kind === 'orders' ? [['orders', '順序の影響'] as [Tab, string]] : []),
    ['stalls', '手詰まり分析'], ['run', '実行の詳細'],
  ];

  return (
    <div className="editor-pane experiment-view">
      <section className="panel">
        <div className="panel-head">
          <h2>{definition.title} <small>{designLabels[definition.design.kind]}</small></h2>
          <span className="meta">{stateLabels[state]}</span>
        </div>
        <Progress done={live ? batch.done : experiment.runs.length} total={planned} />
        <dl className="summary">
          <dt>規模</dt><dd>{definition.conditions.length.toLocaleString()} 条件 × {definition.puzzles.length} 問 = {planned.toLocaleString()} 実行</dd>
          <dt>候補</dt><dd>{definition.design.plugins.map(p => `${p.pluginId} v${p.version}`).join('、') || 'なし'}</dd>
          {definition.design.base && <><dt>基準集合 S</dt><dd>{definition.design.base.join('、') || '空集合'}</dd></>}
          {definition.design.sample && <><dt>順列の抽出</dt><dd>{definition.design.sample} 通り（種 {definition.design.seed}）</dd></>}
          <dt>完成判定・戦略</dt><dd>{definition.completion ? `${definition.completion.pluginId} v${definition.completion.version}` : 'BasicCompletion'} · {definition.strategy ? `${definition.strategy.pluginId} v${definition.strategy.version}` : 'BasicStrategy'}</dd>
          <dt>制限</dt><dd>手数 {definition.limits.maxSteps ?? '無制限'} · {definition.limits.perCallMs ?? '—'} ms / 呼出し · {definition.limits.runMs ?? '—'} ms / 実行 · 監視 {definition.watchdogMs} ms</dd>
          <dt>履歴</dt><dd>{experiment.keepTraces ? `保存する（${withTraces} 件）` : '保存しない（要約と最終盤面のみ）'}</dd>
        </dl>
        <div className="toolbar">
          {state !== 'done' && <button className="primary" onClick={start} disabled={batch.phase !== 'idle'}>{experiment.runs.length ? '再開' : '実行'}</button>}
          {live && <button onClick={() => runner.stop()} disabled={batch.phase === 'stopping'}>{batch.phase === 'stopping' ? '停止中…' : '停止'}</button>}
          <span className="sep" />
          <button onClick={exportJson}>結果 JSON</button>
          <button onClick={() => download(base + '-runs.csv', '﻿' + runsCsv(definition, experiment.runs), 'text/csv')}>実行 CSV</button>
          <button onClick={() => download(base + '-conditions.csv', '﻿' + conditionsCsv(summary), 'text/csv')}>条件 CSV</button>
          <span className="sep" />
          <button onClick={duplicate} disabled={live}>同じ定義で新しく実行</button>
          <button className="danger" onClick={remove} disabled={live}>削除</button>
        </div>
        {live && batch.current && <p className="meta" role="status">実行中: {definition.conditions.find(c => c.id === batch.current!.conditionId)?.label} / {definition.puzzles.find(p => p.id === batch.current!.puzzleId)?.title}{batch.startedAt && batch.done > 0 ? ` · 経過 ${((Date.now() - batch.startedAt) / 1000).toFixed(0)} 秒` : ''}</p>}
        {batch.error && batch.experimentId === experiment.id && <p className="error" role="alert">{batch.error}</p>}
        <div className="toolbar verify-bar">
          <span>正当性の検証（保存した履歴の各手）:</span>
          <select value={verifyTime} disabled={!!verifying} onChange={e => setVerifyTime(Number(e.target.value))} aria-label="1 手あたりの探索時間">
            <option value={500}>0.5 秒 / 手</option><option value={2000}>2 秒 / 手</option><option value={10000}>10 秒 / 手</option>
          </select>
          {verifying ? <>
            <span role="status">{verifying.checked} / {verifying.total} 手 · {verifying.runsDone} / {verifying.runsTotal} 実行</span>
            <button onClick={() => { stopRef.current = true; setStopVerify(true); }} disabled={stopVerify}>中止</button>
          </> : <button onClick={verify} disabled={live || withTraces === 0}>未検証の履歴を検証</button>}
        </div>
      </section>

      <div className="mode-tabs result-tabs" role="tablist" aria-label="結果の表示">
        {tabs.map(([t, label]) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{label}</button>)}
      </div>

      {experiment.runs.length === 0 && tab !== 'run' ? <Empty>まだ結果がありません。「実行」を押すと、条件ごとに全問を順に実行します。</Empty> : <>
        {tab === 'summary' && <SummaryTab experiment={experiment} summary={summary} pluginOrder={pluginOrder} />}
        {tab === 'matrix' && <MatrixTab experiment={experiment} summary={summary} onOpen={open} />}
        {tab === 'combinations' && <CombinationsTab experiment={experiment} />}
        {tab === 'orders' && <OrdersTab experiment={experiment} />}
        {tab === 'stalls' && <StallsTab experiment={experiment} onOpen={open} />}
      </>}
      {tab === 'run' && <RunTab experiment={experiment} focus={focus} onFocus={setFocus} pluginOrder={pluginOrder} />}

      <section className="panel">
        <h2>メモ</h2>
        <textarea rows={3} value={note} onChange={e => setNote(e.target.value)} aria-label="実験のメモ" />
        <div className="toolbar"><button onClick={saveNote} disabled={note === experiment.note}>メモを保存</button></div>
      </section>
    </div>
  );
}

function plainSummary(s: ConditionSummary) {
  const { solvedPuzzles, condition, ...rest } = s;
  return { conditionId: condition.id, label: condition.label, baseline: !!condition.baseline, ...rest, solvedPuzzles: [...solvedPuzzles] };
}

function Progress({ done, total }: { done: number; total: number }) {
  return (
    <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="実験の進み具合">
      <span style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      <em>{done.toLocaleString()} / {total.toLocaleString()}</em>
    </div>
  );
}

// ---- Summary ------------------------------------------------------------------------------

const CHART_LIMIT = 40;
const TABLE_LIMIT = 300;

function SummaryTab({ experiment, summary, pluginOrder }: { experiment: ExperimentRecord; summary: ExperimentSummary; pluginOrder: string[] }) {
  const [sort, setSort] = useState<'design' | 'solved' | 'known'>('design');
  const rows = useMemo(() => {
    const list = [...summary.conditions];
    if (sort === 'solved') list.sort((a, b) => b.outcomes.solved - a.outcomes.solved || (b.knownRate ?? 0) - (a.knownRate ?? 0) || a.size - b.size);
    if (sort === 'known') list.sort((a, b) => (b.knownRate ?? -1) - (a.knownRate ?? -1) || a.size - b.size);
    return list;
  }, [summary, sort]);
  const titles = new Map(experiment.definition.puzzles.map(p => [p.id, p.title]));
  const baseline = summary.baseline;
  const charted = rows.slice(0, CHART_LIMIT);
  const usedPlugins = pluginOrder.filter(id => summary.conditions.some(c => c.contributions.some(x => x.pluginId === id && x.cells > 0)));

  return <>
    <section className="panel">
      <div className="panel-head">
        <h2>結果の内訳 <small>{baseline ? `基準: ${baseline.condition.label}` : '基準なし'}</small></h2>
        <label className="inline"><span>並べ替え</span>
          <select value={sort} onChange={e => setSort(e.target.value as typeof sort)}>
            <option value="design">設計の順</option><option value="solved">完答の多い順</option><option value="known">確定率の高い順</option>
          </select>
        </label>
      </div>
      <Legend items={outcomeOrder.map(o => ({ label: outcomeLabels[o], color: outcomeColors[o] }))} />
      <StackedBars scale="share" unit="実行" rows={charted.map(s => ({
        id: s.condition.id, label: s.condition.label + (s.condition.baseline ? '（基準）' : ''),
        note: `${s.outcomes.solved}/${s.runs}`,
        segments: outcomeOrder.map(o => ({ key: o, label: outcomeLabels[o], value: s.outcomes[o], color: outcomeColors[o] })),
      }))} />
      {rows.length > CHART_LIMIT && <p className="note">図は先頭の {CHART_LIMIT} 条件のみ。全条件は下の表にあります。</p>}
    </section>

    <section className="panel">
      <h2>条件別の集計</h2>
      <p className="note">完答率は SOLVED の数 / 実行数。異常（形式違反・矛盾・例外・入力異常）と制限（時間切れ・上限）は手詰まりと分けて数えます。差は基準と同じ問題についての比較です。検証済み完答は、全手が PROVEN の SOLVED です。</p>
      <div className="table-scroll">
        <table className="stats" data-testid="condition-table">
          <thead><tr>
            <th>条件</th><th>数</th><th>完答</th><th>手詰まり</th><th>異常</th><th>制限</th><th>完答率</th><th>Δ完答</th>
            <th>平均確定率</th><th>Δ確定率</th><th>手数</th><th>マス/手</th><th>検証済み完答</th><th>得た問題</th><th>失った問題</th>
          </tr></thead>
          <tbody>
            {rows.slice(0, TABLE_LIMIT).map(s => {
              const d = summary.deltas.get(s.condition.id);
              return (
                <tr key={s.condition.id} className={s.condition.baseline ? 'baseline' : ''}>
                  <td title={s.condition.deductions.map(p => `${p.pluginId} v${p.version}`).join(' > ')}>{s.condition.label}{s.condition.baseline && <span className="tag">基準</span>}</td>
                  <td>{s.size}</td><td>{s.outcomes.solved}</td><td>{s.outcomes.stalled}</td><td>{s.outcomes.abnormal}</td><td>{s.outcomes.limit}</td>
                  <td>{pct(s.solvedRate)}</td><td>{d ? signed(d.solved) : '—'}</td>
                  <td>{pct(s.knownRate, 1)}</td><td>{d ? signedPct(d.knownRate) : '—'}</td>
                  <td>{s.steps}</td><td>{s.cellsPerStep?.toFixed(1) ?? '—'}</td>
                  <td>{s.verifiedSolved} <small className="muted">/ 未検証 {s.verification.notChecked}{s.verification.refuted ? ` · 反例 ${s.verification.refuted}` : ''}</small></td>
                  <td>{d?.gained.map(id => titles.get(id) ?? id).join('、') || ''}</td>
                  <td>{d?.lost.map(id => titles.get(id) ?? id).join('、') || ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > TABLE_LIMIT && <p className="note">表示は {TABLE_LIMIT} 条件まで。全条件は条件 CSV に書き出せます。</p>}
    </section>

    {usedPlugins.length > 0 && <section className="panel">
      <h2>プラグイン別の寄与 <small>新しく確定したマス数</small></h2>
      <p className="note">寄与は採用された手で確定したマスの数です。標準の方式では先に試すプラグインほど採用されやすいため、単独の因果的な寄与とは区別してください（差は追加・除外の比較で測ります）。</p>
      <Legend items={usedPlugins.map(id => ({ label: id, color: pluginColor(pluginOrder.indexOf(id)) }))} />
      <StackedBars scale="count" unit="マス" rows={charted.map(s => ({
        id: s.condition.id, label: s.condition.label,
        segments: pluginOrder.map(id => {
          const c = s.contributions.find(x => x.pluginId === id);
          return { key: id, label: id, value: c?.cells ?? 0, color: pluginColor(pluginOrder.indexOf(id)) };
        }),
      }))} />
      <PluginTable summary={summary} pluginOrder={pluginOrder} />
    </section>}
  </>;
}

function PluginTable({ summary, pluginOrder }: { summary: ExperimentSummary; pluginOrder: string[] }) {
  const totals = pluginOrder.map(id => {
    const list = summary.conditions.flatMap(s => s.contributions.filter(c => c.pluginId === id));
    const sum = (f: (c: typeof list[number]) => number) => list.reduce((a, c) => a + f(c), 0);
    return { id, steps: sum(c => c.steps), cells: sum(c => c.cells), filled: sum(c => c.filled), calls: sum(c => c.calls), elapsed: sum(c => c.elapsedMs) };
  });
  return (
    <table className="stats">
      <caption>全条件の合計</caption>
      <thead><tr><th>プラグイン</th><th>呼出し</th><th>採用</th><th>採用率</th><th>新マス</th><th>黒</th><th>白</th><th>マス/手</th><th>時間</th></tr></thead>
      <tbody>{totals.map(t => (
        <tr key={t.id}><td><span className="key" style={{ background: pluginColor(pluginOrder.indexOf(t.id)) }} />{t.id}</td>
          <td>{t.calls}</td><td>{t.steps}</td><td>{t.calls ? pct(t.steps / t.calls, 1) : '—'}</td><td>{t.cells}</td><td>{t.filled}</td><td>{t.cells - t.filled}</td>
          <td>{t.steps ? (t.cells / t.steps).toFixed(1) : '—'}</td><td>{t.elapsed.toFixed(0)} ms</td></tr>
      ))}</tbody>
    </table>
  );
}

// ---- Matrix -------------------------------------------------------------------------------

const MATRIX_LIMIT = 120;

function MatrixTab({ experiment, summary, onOpen }: { experiment: ExperimentRecord; summary: ExperimentSummary; onOpen: (c: string, p: string) => void }) {
  const { definition, runs } = experiment;
  const index = useMemo(() => indexRuns(runs), [runs]);
  const { box, show, hide, layer } = useTooltip();
  const conditions = summary.conditions.slice(0, MATRIX_LIMIT).map(s => s.condition);
  const size = 22;
  return (
    <section className="panel">
      <h2>問題 × 条件</h2>
      <p className="note">色は結果、濃さは確定率です（完答は常に最も濃い）。マスを選ぶと、その実行の詳細を開きます。</p>
      <Legend items={outcomeOrder.map(o => ({ label: outcomeLabels[o], color: outcomeColors[o] }))} />
      <div className="chart matrix-scroll" ref={box}>
        <table className="matrix" aria-label="問題と条件ごとの結果">
          <thead><tr><th />{conditions.map(c => <th key={c.id} title={c.label}><span>{c.label}</span></th>)}</tr></thead>
          <tbody>
            {definition.puzzles.map(p => (
              <tr key={p.id}>
                <th scope="row">{p.title}</th>
                {conditions.map(c => {
                  const r = index.get(runKey(c.id, p.id));
                  const outcome = r ? outcomeOf(r.status) : null;
                  const rate = r ? r.known / r.total : 0;
                  const label = r ? `${c.label} / ${p.title}: ${statusLabels[r.status]}、確定 ${pct(rate)}、${r.steps} 手` : `${c.label} / ${p.title}: 未実行`;
                  return (
                    <td key={c.id}>
                      <button style={{ width: size, height: size, background: outcome ? outcomeColors[outcome] : 'transparent', opacity: outcome && outcome !== 'solved' ? 0.35 + 0.65 * rate : 1 }}
                        className={outcome ? '' : 'missing'} aria-label={label} disabled={!r}
                        onPointerMove={e => show(e, <><strong>{p.title}</strong><div>{c.label}</div><div>{r ? `${statusLabels[r.status]} · 確定 ${r.known}/${r.total} · ${r.steps} 手` : '未実行'}</div></>)}
                        onPointerLeave={hide} onFocus={e => show(e, label)} onBlur={hide}
                        onClick={() => r && onOpen(c.id, p.id)} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {layer}
      </div>
      {summary.conditions.length > MATRIX_LIMIT && <p className="note">先頭の {MATRIX_LIMIT} 条件を表示しています。</p>}
    </section>
  );
}

// ---- Combinations -------------------------------------------------------------------------

function SetChips({ sets }: { sets: string[][] }) {
  if (!sets.length) return <span className="muted">なし</span>;
  return <span className="set-chips">{sets.map(s => <code key={s.join('+')}>{s.length ? '{' + s.join(', ') + '}' : '∅'}</code>)}</span>;
}

function CombinationsTab({ experiment }: { experiment: ExperimentRecord }) {
  const { definition, runs } = experiment;
  const analysis = useMemo(() => analyzeCombinations(definition, runs), [definition, runs]);
  const titles = new Map(definition.puzzles.map(p => [p.id, p.title]));
  const exhaustive = definition.design.kind === 'subsets';
  return <>
    <section className="panel">
      <h2>観測された最小集合</h2>
      <p className="note">
        {exhaustive ? '候補のすべての部分集合を実行した結果です。' : 'この実験で実行した集合だけを比べています。実行していない集合は解けるとも解けないとも推定しません。'}
        包含最小は「解けた集合のうち、真部分集合で解けたものがない集合」、個数最小は要素数が最も少ない集合です。
        いずれもこの版・実行方式・制限の下での観測であり、数学的な最小性を保証するものではありません。
      </p>
      <dl className="summary">
        <dt>全問題での最多完答</dt><dd>{analysis.corpus.best} / {definition.puzzles.length} 問（{analysis.corpus.tested} 集合を比較）</dd>
        <dt>それを達成する包含最小集合</dt><dd><SetChips sets={analysis.corpus.family.minimal} /></dd>
        <dt>個数最小</dt><dd>{analysis.corpus.family.smallest ?? '—'} 個</dd>
        <dt>すべてに含まれるもの</dt><dd>{analysis.corpus.family.essential.join('、') || 'なし'}</dd>
      </dl>
      <div className="table-scroll">
        <table className="stats" data-testid="minimal-sets">
          <thead><tr><th>問題</th><th>解けた集合</th><th>個数最小</th><th>包含最小集合</th><th>必須（全ての解けた集合に含まれる）</th></tr></thead>
          <tbody>{analysis.perPuzzle.map(p => (
            <tr key={p.puzzleId}><td>{titles.get(p.puzzleId)}</td><td>{p.family.solving.length} / {p.tested}</td><td>{p.family.smallest ?? '—'}</td>
              <td><SetChips sets={p.family.minimal} /></td><td>{p.family.solving.length ? p.family.essential.join('、') || 'なし' : '—'}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </section>
    <section className="panel">
      <h2>単調でない組合せ <small>{analysis.nonMonotone.length} 件</small></h2>
      <p className="note">集合 A で解けたのに、A に 1 つ加えた集合では解けなかった例です。優先順位・早期打切り・制限などで起こり得るため、下位集合の結果から上位集合を推定して枝刈りすることはしません。</p>
      {analysis.nonMonotone.length === 0 ? <p className="muted">この実験では見つかりませんでした。</p> : (
        <table className="stats"><thead><tr><th>問題</th><th>解けた集合 A</th><th>解けなかった A＋1</th><th>結果</th></tr></thead>
          <tbody>{analysis.nonMonotone.slice(0, 100).map((n, i) => (
            <tr key={i}><td>{titles.get(n.puzzleId)}</td><td><SetChips sets={[n.subset]} /></td><td><SetChips sets={[n.superset]} /></td><td>{statusLabels[n.supersetStatus]}</td></tr>
          ))}</tbody></table>
      )}
    </section>
  </>;
}

// ---- Orders -------------------------------------------------------------------------------

function OrdersTab({ experiment }: { experiment: ExperimentRecord }) {
  const { definition, runs } = experiment;
  const analysis = useMemo(() => analyzeOrders(definition, runs), [definition, runs]);
  const titles = new Map(definition.puzzles.map(p => [p.id, p.title]));
  return <>
    <section className="panel">
      <h2>順序の影響</h2>
      <p className="note">同じ集合を異なる優先順位で実行し、問題ごとに最終盤面と結果の種類を数えます。1 種類なら、試した順序の範囲では順序に依存しませんでした。{definition.design.sample ? ` 順列は ${definition.design.sample} 通りを無作為に抽出したもので、すべての順序ではありません。` : ''}</p>
      <p><strong>{analysis.invariant}</strong> / {definition.puzzles.length} 問で結果が順序によらず一致</p>
      <table className="stats" data-testid="order-table">
        <thead><tr><th>問題</th><th>順序</th><th>結果の種類</th><th>完答</th><th>手詰まり</th><th>その他</th><th>手数（最小・中央・最大）</th></tr></thead>
        <tbody>{analysis.perPuzzle.map(p => {
          const solved = p.statuses.SOLVED ?? 0;
          const stalled = p.statuses.STALLED ?? 0;
          return <tr key={p.puzzleId}><td>{titles.get(p.puzzleId)}</td><td>{p.orders}</td><td>{p.finals}</td><td>{solved}</td><td>{stalled}</td><td>{p.orders - solved - stalled}</td>
            <td>{p.steps ? `${p.steps.min} · ${p.steps.median} · ${p.steps.max}` : '—'}</td></tr>;
        })}</tbody>
      </table>
    </section>
    <section className="panel">
      <h2>先頭に置いたプラグイン別</h2>
      <table className="stats"><thead><tr><th>先頭</th><th>実行</th><th>完答</th><th>平均手数</th></tr></thead>
        <tbody>{analysis.firstPlace.map(f => <tr key={f.pluginId}><td>{f.pluginId}</td><td>{f.runs}</td><td>{f.solved}</td><td>{f.meanSteps?.toFixed(1) ?? '—'}</td></tr>)}</tbody>
      </table>
    </section>
  </>;
}

// ---- Stalls -------------------------------------------------------------------------------

function StallsTab({ experiment, onOpen }: { experiment: ExperimentRecord; onOpen: (c: string, p: string) => void }) {
  const { settings } = useApp();
  const { definition, runs } = experiment;
  const candidates = definition.puzzles.filter(p => runs.some(r => r.puzzleId === p.id && r.status !== 'SOLVED'));
  const [puzzleId, setPuzzleId] = useState(candidates[0]?.id ?? definition.puzzles[0]?.id);
  const [scope, setScope] = useState<'all' | 'stalled'>('all');
  const puzzle = definition.puzzles.find(p => p.id === puzzleId);
  if (!puzzle) return <Empty>問題がありません。</Empty>;
  const list = runs.filter(r => r.puzzleId === puzzle.id && (scope === 'all' || r.status === 'STALLED'));
  const { counts, runs: n } = unknownFrequency(list, puzzle.body.width, puzzle.body.height);
  const overlay = new Map<string, { color: string; text?: string; title?: string }>();
  counts.forEach((row, y) => row.forEach((c, x) => {
    if (c > 0) overlay.set(cellKey({ x, y }), { color: sequential(c / Math.max(1, n)), text: String(c), title: `${n} 実行中 ${c} 実行で未確定` });
  }));
  const blank = Array.from({ length: puzzle.body.height }, () => '.'.repeat(puzzle.body.width));
  const stalled = list.filter(r => r.status === 'STALLED');
  const conditionLabel = new Map(definition.conditions.map(c => [c.id, c.label]));
  return (
    <section className="panel">
      <h2>手詰まり分析</h2>
      <p className="note">最終盤面で未確定のまま残ったマスを、条件をまたいで数えます。数字と濃さは「未確定だった実行の数」です。どの条件でも残るマスが、今の推論集合の限界を示す候補になります。</p>
      <div className="toolbar">
        <label className="inline"><span>問題</span>
          <select value={puzzle.id} onChange={e => setPuzzleId(e.target.value)} aria-label="分析する問題">
            {definition.puzzles.map(p => <option key={p.id} value={p.id}>{p.title}{candidates.includes(p) ? '' : '（全条件で完答）'}</option>)}
          </select>
        </label>
        <label className="inline"><span>対象</span>
          <select value={scope} onChange={e => setScope(e.target.value as typeof scope)}>
            <option value="all">すべての条件</option><option value="stalled">手詰まりの実行のみ</option>
          </select>
        </label>
        <span className="meta">{n} 実行</span>
      </div>
      <div className="board-scroll">
        <BoardView width={puzzle.body.width} height={puzzle.body.height} rowClues={puzzle.body.rowClues} columnClues={puzzle.body.columnClues}
          rows={blank} cellSize={Math.max(settings.cellSize, 22)} highlights={{ overlay }} label={`${puzzle.title} の未確定マスの頻度`} />
      </div>
      <p className="legend"><span className="sw" style={{ background: sequential(1 / 7) }} />少ない <span className="sw" style={{ background: sequential(0.5) }} /> <span className="sw" style={{ background: sequential(1) }} />すべての実行で未確定</p>
      {stalled.length > 0 && <>
        <h3>手詰まりで終わった条件（{stalled.length}）</h3>
        <ul className="stall-list">{stalled.slice(0, 60).map(r => (
          <li key={r.conditionId}><button className="link" onClick={() => onOpen(r.conditionId, r.puzzleId)}>{conditionLabel.get(r.conditionId)}</button> · 確定 {r.known}/{r.total}</li>
        ))}</ul>
      </>}
    </section>
  );
}

// ---- One run ------------------------------------------------------------------------------

function RunTab({ experiment, focus, onFocus, pluginOrder }: {
  experiment: ExperimentRecord; focus: { conditionId: string; puzzleId: string } | null;
  onFocus: (f: { conditionId: string; puzzleId: string }) => void; pluginOrder: string[];
}) {
  const { db, batch, settings, notify, dataChanged } = useApp();
  const batchState = useBatch();
  const { definition, runs } = experiment;
  const conditionId = focus?.conditionId ?? runs[0]?.conditionId ?? definition.conditions[0]?.id;
  const puzzleId = focus?.puzzleId ?? runs[0]?.puzzleId ?? definition.puzzles[0]?.id;
  const condition = definition.conditions.find(c => c.id === conditionId);
  const puzzle = definition.puzzles.find(p => p.id === puzzleId);
  const run: ExperimentRun | undefined = runs.find(r => r.conditionId === conditionId && r.puzzleId === puzzleId);
  const [replayed, setReplayed] = useState<(ExecutedRun & { hash: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  useEffect(() => { setReplayed(null); setSavedId(null); }, [conditionId, puzzleId]);
  if (!condition || !puzzle) return <Empty>条件か問題がありません。</Empty>;
  const trace = run?.trace ?? replayed?.trace ?? null;

  const rerun = async () => {
    setBusy(true);
    try {
      const executed = await batch.execute(definition, condition.deductions, puzzle);
      const recorded = await BatchRunner.record(definition, condition.id, puzzle, executed, false);
      setReplayed({ ...executed, hash: recorded.traceHash });
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const saveAsRun = async () => {
    if (!trace) return;
    const record: RunRecord = {
      id: newId('run'), puzzleId: puzzle.id, puzzleTitle: puzzle.title, createdAt: now(), trace,
      computeMs: replayed?.computeMs ?? run?.computeMs ?? null, statistics: replayed?.statistics ?? run?.statistics ?? [],
      note: `実験「${definition.title}」の条件「${condition.label}」から保存`,
    };
    await db.put('runs', record);
    dataChanged();
    setSavedId(record.id);
  };

  return <>
    <section className="panel">
      <h2>実行の詳細</h2>
      <div className="toolbar">
        <label className="inline"><span>条件</span>
          <select value={condition.id} onChange={e => onFocus({ conditionId: e.target.value, puzzleId: puzzle.id })} aria-label="条件を選ぶ">
            {definition.conditions.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label className="inline"><span>問題</span>
          <select value={puzzle.id} onChange={e => onFocus({ conditionId: condition.id, puzzleId: e.target.value })} aria-label="問題を選ぶ">
            {definition.puzzles.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </label>
      </div>
      {run ? <dl className="summary">
        <dt>結果</dt><dd><span className={`status status-${run.status}`}>{statusLabels[run.status]}（{run.status}）</span> <code>{run.code}</code></dd>
        <dt>手数・確定</dt><dd>{run.steps} 手 · {run.known} / {run.total} マス</dd>
        <dt>計算時間</dt><dd>{run.computeMs === null ? '—（監視時間で打切り）' : run.computeMs.toFixed(1) + ' ms'}</dd>
        <dt>検証</dt><dd>{run.verification ? `${run.verification.status}（PROVEN ${run.verification.proven} · 反例 ${run.verification.refuted} · 不明 ${run.verification.unknown}）` : 'NOT_CHECKED'}</dd>
        <dt>条件ハッシュ</dt><dd><code>{run.conditionHash.slice(7, 23)}</code></dd>
        <dt>履歴ハッシュ</dt><dd><code>{run.traceHash.slice(7, 23)}</code></dd>
      </dl> : <p className="muted">この組合せはまだ実行していません。</p>}
      <div className="toolbar">
        <button onClick={rerun} disabled={busy || batchState.phase !== 'idle'} title="同じ版・条件で 1 回だけ実行し直します（結果は実験に書き込みません）">{busy ? '実行中…' : run?.trace ? '再実行して再現性を確認' : '再実行して履歴を表示'}</button>
        <button onClick={saveAsRun} disabled={!trace}>記録として保存</button>
        {savedId && <a href={`#/runs?id=${savedId}`}>記録を開く（再生・検証）</a>}
      </div>
      {replayed && run && <p className={replayed.hash === run.traceHash ? 'ok' : 'error'} role="status">
        {replayed.hash === run.traceHash ? '再実行の履歴は保存された結果と一致しました（時間を除く）。' : `再実行の履歴が一致しません（${replayed.trace.status}、${replayed.trace.steps.length} 手）。時間制限・監視時間の影響を確認してください。`}
      </p>}
      {trace?.termination && <TerminationView termination={trace.termination} />}
    </section>
    {trace?.initialBoard ? <ReasoningInsight key={conditionId + '/' + puzzleId + (replayed ? '/r' : '')} trace={trace} pluginOrder={pluginOrder} cellSize={settings.cellSize} /> : run && (
      <section className="panel"><p className="muted">この実験は履歴を保存していません。「再実行して履歴を表示」で同じ条件の履歴を作れます。</p></section>
    )}
  </>;
}
