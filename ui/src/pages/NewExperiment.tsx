// Experiment setup: the puzzle set (corpus), the candidate deductions with pinned versions, the design that turns
// them into conditions, and the limits. The definition is frozen when the experiment is created.
import { useEffect, useMemo, useState } from 'react';
import { Empty, Field, useApp, useData } from '../app';
import { canonicalJson } from '../experiment/analysis';
import { MAX_RUNS, buildConditions, conditionCount, designLabels, designNotes, randomPictures } from '../experiment/design';
import { cluesFromPicture, formatTime, newId, now, puzzleBody, sha256 } from '../model';
import {
  COMPILER, type Condition, type DesignKind, type ExperimentDefinition, type ExperimentRecord, type Limits,
  type PluginRecord, type PluginRef, type PluginVersionRecord, type PuzzleRecord,
} from '../types';

interface Candidate { pluginId: string; version: string; selected: boolean }
interface DraftCondition { key: string; label: string; ids: string[]; baseline: boolean }

const latest = (versions: PluginVersionRecord[], id: string) =>
  versions.filter(v => v.pluginId === id).sort((a, b) => Number(b.version) - Number(a.version))[0];

export function NewExperiment({ onCreated }: { onCreated: (id: string, start: boolean) => void }) {
  const { db, settings, notify, dataChanged } = useApp();
  const [catalog, reloadCatalog] = useData(async () => ({
    puzzles: (await db.all('puzzles')).sort((a, b) => a.title.localeCompare(b.title, 'ja')),
    plugins: await db.all('plugins'),
    versions: await db.all('pluginVersions'),
  }), []);
  const [title, setTitle] = useState(() => '実験 ' + formatTime(now()));
  const [puzzleIds, setPuzzleIds] = useState<Set<string>>(new Set());
  const [tag, setTag] = useState('');
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [kind, setKind] = useState<DesignKind>('ablation');
  const [base, setBase] = useState<Set<string>>(new Set());
  const [sample, setSample] = useState('');
  const [seed, setSeed] = useState('20261205');
  const [manual, setManual] = useState<DraftCondition[]>([]);
  const [completion, setCompletion] = useState(settings.completion ?? '');
  const [strategy, setStrategy] = useState(settings.strategy ?? '');
  const [limits, setLimits] = useState<Limits>(settings.limits);
  const [watchdogMs, setWatchdogMs] = useState(settings.watchdogMs);
  const [keepTraces, setKeepTraces] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const deductionVersions = (catalog?.versions ?? []).filter(v => (v.role ?? 'deduction') === 'deduction');
  const plugins = new Map((catalog?.plugins ?? []).map(p => [p.id, p] as [string, PluginRecord]));

  // Candidates start from the Solve page's lineup (enabled first), then every other compiled deduction.
  useEffect(() => {
    if (!catalog || candidates) return;
    const ids = [...new Set(deductionVersions.map(v => v.pluginId))];
    const lineup = settings.lineup.filter(e => ids.includes(e.pluginId));
    const ordered = [...lineup.filter(e => e.enabled), ...lineup.filter(e => !e.enabled)];
    const rest = ids.filter(id => !lineup.some(e => e.pluginId === id)).sort();
    setCandidates([
      ...ordered.map(e => ({ pluginId: e.pluginId, version: e.version, selected: e.enabled })),
      ...rest.map(id => ({ pluginId: id, version: latest(deductionVersions, id).version, selected: false })),
    ]);
    if (catalog.puzzles.length && puzzleIds.size === 0) setPuzzleIds(new Set(catalog.puzzles.map(p => p.id)));
  }, [catalog]); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = (candidates ?? []).filter(c => c.selected);
  const refs: PluginRef[] = chosen.map(c => {
    const v = deductionVersions.find(x => x.pluginId === c.pluginId && x.version === c.version);
    return { pluginId: c.pluginId, version: c.version, artifactHash: v?.artifactHash ?? null };
  });

  // Keep the hand-made conditions in step with the candidate list.
  useEffect(() => {
    if (kind !== 'compare' || manual.length) return;
    const ids = chosen.map(c => c.pluginId);
    setManual([
      { key: 'a', label: '全候補', ids, baseline: true },
      { key: 'b', label: ids.length > 1 ? '全候補 − ' + ids[ids.length - 1] : '（なし）', ids: ids.slice(0, -1), baseline: false },
    ]);
  }, [kind, candidates]); // eslint-disable-line react-hooks/exhaustive-deps

  const options = { base: [...base].filter(id => chosen.some(c => c.pluginId === id)), seed: Number(seed) || 1, sample: Number(sample) || undefined };
  const designed = useMemo((): { conditions: Condition[] } | { error: string } => {
    try {
      if (kind === 'compare') {
        if (!manual.length) return { error: '条件を追加してください。' };
        if (manual.filter(c => c.baseline).length !== 1) return { error: '基準の条件を 1 つ選んでください。' };
        const labels = new Set<string>();
        return {
          conditions: manual.map((c, i) => {
            const label = c.label.trim() || `条件 ${i + 1}`;
            if (labels.has(label)) throw new Error(`条件名「${label}」が重複しています。`);
            labels.add(label);
            return { id: 'cond:' + (i + 1), label, deductions: refs.filter(r => c.ids.includes(r.pluginId)), baseline: c.baseline };
          }),
        };
      }
      if (conditionCount(kind, refs.length, options) * Math.max(1, puzzleIds.size) > MAX_RUNS) return { error: `実行数が上限 ${MAX_RUNS.toLocaleString()} を超えます。` };
      return { conditions: buildConditions(kind, refs, options) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }, [kind, JSON.stringify(refs), JSON.stringify(options), JSON.stringify(manual), puzzleIds.size]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!catalog || !candidates) return <p className="loading">読み込み中…</p>;
  const conditions = 'conditions' in designed ? designed.conditions : [];
  const runCount = conditions.length * puzzleIds.size;
  const traces = keepTraces ?? runCount <= 400;
  const tags = [...new Set(catalog.puzzles.flatMap(p => p.tags))].sort();
  const missingArtifact = refs.find(r => !r.artifactHash);
  const policyVersions = (role: 'completion' | 'strategy') => catalog.versions.filter(v => v.role === role);
  const error = 'error' in designed ? designed.error
    : !puzzleIds.size ? '問題を 1 問以上選んでください。'
      : runCount > MAX_RUNS ? `実行数 ${runCount.toLocaleString()} が上限 ${MAX_RUNS.toLocaleString()} を超えます。`
        : missingArtifact ? `${missingArtifact.pluginId} の版が見つかりません。` : null;

  const move = (index: number, delta: number) => setCandidates(list => {
    const next = [...list!];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    return next;
  });
  const patch = (index: number, update: Partial<Candidate>) => setCandidates(list => list!.map((c, i) => (i === index ? { ...c, ...update } : c)));

  const create = async (start: boolean) => {
    if (error) return;
    setBusy(true);
    try {
      const policy = async (key: string) => {
        if (!key) return null;
        const v = await db.get('pluginVersions', key);
        if (!v) throw new Error(`${key} が見つかりません。`);
        return { pluginId: v.pluginId, version: v.version, artifactHash: v.artifactHash };
      };
      const selectedPuzzles = catalog.puzzles.filter(p => puzzleIds.has(p.id));
      const definition: ExperimentDefinition = {
        format: 'oekaki-logic-lab-experiment', schemaVersion: 1, title: title.trim() || '無題の実験',
        design: { kind, plugins: refs, ...(kind === 'addition' ? { base: options.base } : {}), ...(kind === 'orders' ? { seed: options.seed, sample: options.sample } : {}) },
        puzzles: await Promise.all(selectedPuzzles.map(async p => ({
          id: p.id, title: p.title, tags: p.tags, body: puzzleBody(p), hash: await sha256(canonicalJson(puzzleBody(p))),
        }))),
        conditions,
        completion: await policy(completion), strategy: await policy(strategy),
        limits, watchdogMs, compiler: COMPILER,
      };
      const time = now();
      const record: ExperimentRecord = { id: newId('exp'), createdAt: time, updatedAt: time, definition, keepTraces: traces, state: 'ready', runs: [], note: '' };
      await db.put('experiments', record);
      dataChanged();
      onCreated(record.id, start);
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="editor-pane new-experiment">
      <section className="panel">
        <h2>新しい実験</h2>
        <Field label="実験名"><input value={title} onChange={e => setTitle(e.target.value)} /></Field>
        <p className="note">作成時に問題・版（成果物ハッシュ）・条件・制限を固定します。後でプラグインを編集しても、この実験の結果は変わりません。</p>
      </section>

      <section className="panel" aria-label="問題集合">
        <div className="panel-head"><h2>問題集合 <small>{puzzleIds.size} / {catalog.puzzles.length} 問</small></h2>
          <div className="row-actions">
            <button onClick={() => setPuzzleIds(new Set(catalog.puzzles.map(p => p.id)))}>すべて</button>
            <button onClick={() => setPuzzleIds(new Set())}>解除</button>
            {tags.length > 0 && <select value={tag} aria-label="タグで選ぶ" onChange={e => {
              setTag(e.target.value);
              if (e.target.value) setPuzzleIds(new Set(catalog.puzzles.filter(p => p.tags.includes(e.target.value)).map(p => p.id)));
            }}>
              <option value="">タグで選ぶ…</option>
              {tags.map(t => <option key={t} value={t}>{t}</option>)}
            </select>}
          </div>
        </div>
        {catalog.puzzles.length === 0 ? <Empty>問題がありません。</Empty> : (
          <ul className="pick-list">
            {catalog.puzzles.map(p => (
              <li key={p.id}><label className="check">
                <input type="checkbox" checked={puzzleIds.has(p.id)} onChange={e => setPuzzleIds(s => {
                  const next = new Set(s);
                  if (e.target.checked) next.add(p.id); else next.delete(p.id);
                  return next;
                })} />
                <span>{p.title} <small>{p.width}×{p.height}</small>{p.tags.map(t => <span key={t} className="tag">{t}</span>)}</span>
              </label></li>
            ))}
          </ul>
        )}
        <Generator onAdded={ids => { reloadCatalog(); dataChanged(); setPuzzleIds(s => new Set([...s, ...ids])); }} />
      </section>

      <section className="panel" aria-label="候補のプラグイン">
        <h2>候補の推論プラグイン <small>{chosen.length} 個を選択</small></h2>
        <p className="note">上からの順が各条件の優先順位になります（順序実験を除く）。版は作成時の版に固定されます。</p>
        {candidates.length === 0 ? <Empty>コンパイル済みの Deduction がありません。<a href="#/studio">プラグイン</a>で版を作ってください。</Empty> : (
          <ol className="lineup">
            {candidates.map((c, index) => {
              const record = plugins.get(c.pluginId);
              return (
                <li key={c.pluginId} className={c.selected ? '' : 'off'}>
                  <label className="check">
                    <input type="checkbox" checked={c.selected} onChange={e => patch(index, { selected: e.target.checked })} />
                    <span>{record?.title || c.pluginId}{record && <span className={'tag' + (record.origin === 'ai' ? ' warn' : '')}>{record.origin}</span>}</span>
                  </label>
                  <span className="link">{c.pluginId}</span>
                  <select value={c.version} onChange={e => patch(index, { version: e.target.value })} aria-label={`${c.pluginId} の版`}>
                    {deductionVersions.filter(v => v.pluginId === c.pluginId).sort((a, b) => Number(a.version) - Number(b.version))
                      .map(v => <option key={v.version} value={v.version}>v{v.version}</option>)}
                  </select>
                  <span className="order">
                    <button onClick={() => move(index, -1)} disabled={index === 0} aria-label={`${c.pluginId} を上へ`}>↑</button>
                    <button onClick={() => move(index, 1)} disabled={index === candidates.length - 1} aria-label={`${c.pluginId} を下へ`}>↓</button>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className="panel" aria-label="実験の設計">
        <h2>設計</h2>
        <div className="mode-tabs design-tabs" role="tablist" aria-label="設計の種類">
          {(Object.keys(designLabels) as DesignKind[]).map(k => (
            <button key={k} role="tab" aria-selected={kind === k} onClick={() => setKind(k)}>{designLabels[k]}</button>
          ))}
        </div>
        <p className="note">{designNotes[kind]}</p>
        {kind === 'addition' && (
          <div className="pick-inline" aria-label="基準集合 S">
            <span>基準集合 S:</span>
            {chosen.map(c => <label key={c.pluginId} className="check"><input type="checkbox" checked={base.has(c.pluginId)} onChange={e => setBase(s => {
              const next = new Set(s);
              if (e.target.checked) next.add(c.pluginId); else next.delete(c.pluginId);
              return next;
            })} />{c.pluginId}</label>)}
          </div>
        )}
        {kind === 'orders' && (
          <div className="form-grid">
            <Field label="抽出する順列の数" hint="空欄: すべての順列（候補 7 個まで）"><input type="number" min={1} value={sample} onChange={e => setSample(e.target.value)} /></Field>
            <Field label="乱数の種" hint="同じ種なら同じ順列を抽出します"><input type="number" value={seed} onChange={e => setSeed(e.target.value)} /></Field>
          </div>
        )}
        {kind === 'compare' && <ConditionBuilder ids={chosen.map(c => c.pluginId)} conditions={manual} onChange={setManual} />}
        {'conditions' in designed && conditions.length > 0 && conditions.length <= 40 && (
          <details className="source"><summary>{conditions.length} 条件の内訳</summary>
            <ol className="condition-list">{conditions.map(c => <li key={c.id}>{c.label}{c.baseline && <span className="tag">基準</span>}</li>)}</ol>
          </details>
        )}
      </section>

      <section className="panel" aria-label="実行の条件">
        <h2>実行の条件</h2>
        <div className="form-grid">
          {(['completion', 'strategy'] as const).map(role => (
            <Field key={role} label={role === 'completion' ? '完成判定' : '選択戦略'}>
              <select value={role === 'completion' ? completion : strategy} onChange={e => (role === 'completion' ? setCompletion : setStrategy)(e.target.value)}>
                <option value="">{role === 'completion' ? 'BasicCompletion' : 'BasicStrategy'}（標準）</option>
                {policyVersions(role).map(v => <option key={v.key} value={v.key}>{v.pluginId} v{v.version}</option>)}
              </select>
            </Field>
          ))}
          <Field label="手数の上限"><input type="number" min={0} value={limits.maxSteps ?? ''} placeholder="無制限" onChange={e => setLimits(l => ({ ...l, maxSteps: e.target.value === '' ? null : Number(e.target.value) }))} /></Field>
          <Field label="1 回の呼出し (ms)"><input type="number" min={1} value={limits.perCallMs ?? ''} placeholder="無制限" onChange={e => setLimits(l => ({ ...l, perCallMs: e.target.value === '' ? null : Number(e.target.value) }))} /></Field>
          <Field label="1 実行の計算時間 (ms)"><input type="number" min={1} value={limits.runMs ?? ''} placeholder="無制限" onChange={e => setLimits(l => ({ ...l, runMs: e.target.value === '' ? null : Number(e.target.value) }))} /></Field>
          <Field label="監視時間 (ms)" hint="応答しない Worker を終了するまで"><input type="number" min={500} value={watchdogMs} onChange={e => setWatchdogMs(Number(e.target.value) || 8000)} /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={traces} onChange={e => setKeepTraces(e.target.checked)} />各実行の履歴を保存する（可視化・正当性の検証に使う。実行数が多いと容量が増えます）</label>
      </section>

      <section className="panel run-plan">
        <p><strong>{conditions.length.toLocaleString()} 条件 × {puzzleIds.size} 問 = {runCount.toLocaleString()} 実行</strong></p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="toolbar">
          <button className="primary" disabled={!!error || busy} onClick={() => create(true)}>作成して実行</button>
          <button disabled={!!error || busy} onClick={() => create(false)}>作成のみ</button>
        </div>
      </section>
    </div>
  );
}

function ConditionBuilder({ ids, conditions, onChange }: { ids: string[]; conditions: DraftCondition[]; onChange: (c: DraftCondition[]) => void }) {
  const update = (key: string, patch: Partial<DraftCondition>) => onChange(conditions.map(c => (c.key === key ? { ...c, ...patch } : patch.baseline ? { ...c, baseline: false } : c)));
  return (
    <div className="condition-builder">
      <table className="stats">
        <thead><tr><th>基準</th><th>条件名</th>{ids.map(id => <th key={id}>{id}</th>)}<th /></tr></thead>
        <tbody>
          {conditions.map(c => (
            <tr key={c.key}>
              <td><input type="radio" name="baseline" checked={c.baseline} onChange={() => update(c.key, { baseline: true })} aria-label={`${c.label} を基準にする`} /></td>
              <td><input value={c.label} onChange={e => update(c.key, { label: e.target.value })} aria-label="条件名" /></td>
              {ids.map(id => (
                <td key={id}><input type="checkbox" checked={c.ids.includes(id)} aria-label={`${c.label} に ${id} を含める`}
                  onChange={e => update(c.key, { ids: e.target.checked ? ids.filter(x => x === id || c.ids.includes(x)) : c.ids.filter(x => x !== id) })} /></td>
              ))}
              <td><button className="link" onClick={() => onChange(conditions.filter(x => x.key !== c.key))}>削除</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button onClick={() => onChange([...conditions, { key: newId('c'), label: `条件 ${conditions.length + 1}`, ids: [...ids], baseline: conditions.length === 0 }])}>条件を追加</button>
    </div>
  );
}

/** Random pictures turned into puzzles (corpus aid). Clues come from the picture; the picture is not stored. */
function Generator({ onAdded }: { onAdded: (ids: string[]) => void }) {
  const { db, notify } = useApp();
  const [seed, setSeed] = useState('1');
  const [count, setCount] = useState('10');
  const [width, setWidth] = useState('10');
  const [height, setHeight] = useState('10');
  const [density, setDensity] = useState('0.55');
  const generate = async () => {
    const [s, n, w, h, d] = [Number(seed), Number(count), Number(width), Number(height), Number(density)];
    if (!Number.isInteger(s) || !(n >= 1 && n <= 200) || !(w >= 1 && w <= 100) || !(h >= 1 && h <= 100) || !(d > 0 && d < 1)) {
      notify('種は整数、問題数は 1〜200、寸法は 1〜100、密度は 0〜1 の間にしてください。', 'error');
      return;
    }
    const time = now();
    const puzzles: PuzzleRecord[] = randomPictures(s, n, w, h, d).map((rows, i) => ({
      id: `gen-${s}-${w}x${h}-${d}-${i + 1}`, title: `生成 ${w}×${h} #${i + 1}（種 ${s}）`, width: w, height: h,
      ...cluesFromPicture(rows.map(r => [...r].map(c => c === '#'))), initialCells: [],
      source: { kind: 'generated', license: 'CC0-1.0', reference: `randomPictures(seed=${s}, density=${d})` },
      tags: ['生成', `seed:${s}`], createdAt: time, updatedAt: time,
    }));
    const existing = new Set((await db.all('puzzles')).map(p => p.id));
    const fresh = puzzles.filter(p => !existing.has(p.id));
    await db.batch(put => fresh.forEach(p => put('puzzles', p)));
    notify(`${fresh.length} 問を追加しました${fresh.length < puzzles.length ? `（${puzzles.length - fresh.length} 問は同じ ID が既にあります）` : ''}。`);
    onAdded(puzzles.map(p => p.id));
  };
  return (
    <details className="source generator">
      <summary>ランダムな絵から問題を生成して追加</summary>
      <p className="note">各マスを密度の確率で黒にした絵からヒントを作ります。解が一意とは限りません（「問題」で検証できます）。同じ種と設定なら同じ問題になります。</p>
      <div className="form-grid">
        <Field label="乱数の種"><input type="number" value={seed} onChange={e => setSeed(e.target.value)} /></Field>
        <Field label="問題数"><input type="number" min={1} max={200} value={count} onChange={e => setCount(e.target.value)} /></Field>
        <Field label="幅"><input type="number" min={1} max={100} value={width} onChange={e => setWidth(e.target.value)} /></Field>
        <Field label="高さ"><input type="number" min={1} max={100} value={height} onChange={e => setHeight(e.target.value)} /></Field>
        <Field label="密度"><input type="number" step={0.05} min={0.05} max={0.95} value={density} onChange={e => setDensity(e.target.value)} /></Field>
      </div>
      <button onClick={generate}>生成して追加</button>
    </details>
  );
}
