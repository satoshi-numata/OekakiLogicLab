import { useState } from 'react';
import { Field, useApp, useData } from '../app';
import { applyImport, exportBackup, planImport, type ImportPlan } from '../db';
import { download, readFile } from '../model';
import { samplePuzzles } from '../samples';
import type { Limits } from '../types';

const optionalNumber = (text: string) => (text.trim() === '' ? null : Math.max(1, Math.round(Number(text)) || 1));

export function DataPage() {
  const { db, settings, updateSettings, notify, dataChanged, run } = useApp();
  const [counts, reload] = useData(async () => ({
    puzzles: (await db.all('puzzles')).length,
    plugins: (await db.all('plugins')).length,
    versions: (await db.all('pluginVersions')).length,
    artifacts: (await db.all('artifacts')).length,
    runs: (await db.all('runs')).length,
    experiments: (await db.all('experiments')).length,
    estimate: await navigator.storage?.estimate?.().catch(() => null),
    persisted: await navigator.storage?.persisted?.().catch(() => false),
  }), []);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [limits, setLimits] = useState(settings.limits);
  const [watchdogMs, setWatchdogMs] = useState(settings.watchdogMs);
  const [cellSize, setCellSize] = useState(settings.cellSize);
  const [withSettings, setWithSettings] = useState(true);

  const exportAll = async () => {
    const backup = await exportBackup(db);
    const stamp = backup.exportedAt.replace(/[:.]/g, '-');
    download(`oekaki-logic-lab-backup-${stamp}.json`, JSON.stringify(backup, null, 2));
  };

  const chooseImport = async () => {
    const text = await readFile('.json,application/json');
    if (text === null) return;
    try {
      setPlan(await planImport(db, text));
    } catch (error) {
      notify('バックアップを読み込めません: ' + (error instanceof Error ? error.message : String(error)), 'error');
    }
  };

  const confirmImport = async (overwrite: boolean) => {
    if (!plan) return;
    try {
      const written = await applyImport(db, plan, overwrite);
      // Add imported plugins to the lineup (disabled): imported code is not compiled or run until the person chooses to.
      // The backup's lineup order and versions are kept for plugins not already in the lineup.
      const versions = plan.backup.pluginVersions;
      const replaced = new Set(overwrite ? plan.conflicts.filter(c => c.store === 'pluginVersions').map(c => c.key) : []);
      const lineup = settings.lineup.filter(e => {
        const version = versions.find(v => v.key === e.pluginId + '@' + e.version);
        return !version || !replaced.has(version.key) || (version.role ?? 'deduction') === 'deduction';
      }).map(e => replaced.has(e.pluginId + '@' + e.version) ? { ...e, enabled: false } : e);
      const backupLineup = plan.backup.settings?.lineup ?? [];
      const ordered = [...plan.backup.plugins].sort((a, b) => {
        const rank = (id: string) => { const i = backupLineup.findIndex(e => e.pluginId === id); return i < 0 ? Infinity : i; };
        return rank(a.id) - rank(b.id);
      });
      for (const plugin of ordered) {
        if (lineup.some(e => e.pluginId === plugin.id)) continue;
        const own = versions.filter(v => v.pluginId === plugin.id && (v.role ?? 'deduction') === 'deduction');
        const chosen = backupLineup.find(e => e.pluginId === plugin.id)?.version;
        const version = own.find(v => v.version === chosen) ?? own.sort((a, b) => Number(b.version) - Number(a.version))[0];
        if (version) lineup.push({ pluginId: plugin.id, version: version.version, enabled: false });
      }
      const imported = withSettings && plan.backup.settings
        ? { limits: { ...settings.limits, ...plan.backup.settings.limits }, watchdogMs: plan.backup.settings.watchdogMs ?? settings.watchdogMs, cellSize: plan.backup.settings.cellSize ?? settings.cellSize }
        : {};
      const next = await updateSettings({ lineup, ...imported,
        completion: settings.completion && replaced.has(settings.completion) ? null : settings.completion,
        strategy: settings.strategy && replaced.has(settings.strategy) ? null : settings.strategy,
      });
      setLimits(next.limits);
      setWatchdogMs(next.watchdogMs);
      setCellSize(next.cellSize);
      setPlan(null);
      reload();
      dataChanged();
      notify(`${written} 件を取り込みました。取り込んだ版は「推論」画面で選べます。成果物は「再コンパイルして照合」で再生成してください。`);
    } catch (error) {
      notify('取り込みに失敗しました（何も変更していません）: ' + (error instanceof Error ? error.message : String(error)), 'error');
    }
  };

  const saveLimits = async () => {
    await updateSettings({ limits, watchdogMs: Math.max(1000, watchdogMs), cellSize: Math.max(12, Math.min(48, cellSize)) });
    notify('設定を保存しました。次の実行から使われます。');
  };

  const clearArtifacts = async () => {
    if (!confirm('コンパイル済み成果物のキャッシュを削除しますか？ 版のソースとハッシュは残り、再コンパイルで照合・再生成できます。')) return;
    const artifacts = await db.all('artifacts');
    await db.batch((_, remove) => artifacts.forEach(a => remove('artifacts', a.hash)));
    reload();
    dataChanged();
  };

  const addSamples = async () => {
    const existing = new Set((await db.all('puzzles')).map(p => p.id));
    const missing = samplePuzzles().filter(p => !existing.has(p.id));
    await db.batch(put => missing.forEach(p => put('puzzles', p)));
    reload();
    dataChanged();
    notify(missing.length ? `サンプル問題を ${missing.length} 件追加しました。` : 'サンプル問題は全てあります。');
  };

  const setLimit = (key: keyof Limits, value: number | null) => setLimits(l => ({ ...l, [key]: value }));
  const mb = (n?: number) => (n === undefined ? '—' : `${(n / 1024 / 1024).toFixed(1)} MB`);

  return (
    <section className="page data">
      <div className="page-head"><h1>データと設定</h1></div>
      <div className="cards">
        <section className="panel">
          <h2>保存データ（このブラウザの IndexedDB）</h2>
          {counts && (
            <dl className="summary">
              <dt>問題</dt><dd>{counts.puzzles}</dd>
              <dt>プラグイン</dt><dd>{counts.plugins}（版 {counts.versions}・成果物 {counts.artifacts}）</dd>
              <dt>実行記録</dt><dd>{counts.runs}</dd>
              <dt>実験</dt><dd>{counts.experiments}</dd>
              <dt>使用量</dt><dd>{mb(counts.estimate?.usage)} / 上限の目安 {mb(counts.estimate?.quota)}</dd>
              <dt>永続化</dt><dd>{counts.persisted ? '許可済み（自動削除されにくい）' : '未許可（ブラウザが容量不足時に削除する場合があります）'}</dd>
            </dl>
          )}
          <div className="toolbar">
            <button className="primary" onClick={exportAll}>バックアップを書き出す</button>
            <button onClick={chooseImport}>バックアップを読み込む</button>
            {!counts?.persisted && navigator.storage?.persist && <button onClick={async () => { await navigator.storage.persist(); reload(); }}>永続化を要求</button>}
          </div>
          <p className="note">バックアップには問題・プラグインのソースと版・実行記録・設定が入ります。コンパイル済み成果物は含めず、読み込み後に自動でコンパイル・実行することもありません。</p>
          {plan && (
            <div className="import-plan" role="dialog" aria-label="取り込みの確認">
              <h3>取り込みの確認</h3>
              <p>問題 {plan.counts.puzzles}・プラグイン {plan.counts.plugins}・版 {plan.counts.pluginVersions}・実行記録 {plan.counts.runs}・実験 {plan.counts.experiments} 件（{plan.backup.exportedAt} に書き出し）</p>
              {plan.conflicts.length > 0 ? <p className="warn">既存と ID が重なるものが {plan.conflicts.length} 件あります（例: {plan.conflicts.slice(0, 3).map(c => c.key).join('、')}）。</p> : <p>既存のデータとの重複はありません。</p>}
              {plan.backup.settings && <label className="check"><input type="checkbox" checked={withSettings} onChange={e => setWithSettings(e.target.checked)} /> 実行の制限・表示設定も取り込む</label>}
              <div className="toolbar">
                <button className="primary" onClick={() => confirmImport(false)}>{plan.conflicts.length ? '重複は既存を残して取り込む' : '取り込む'}</button>
                {plan.conflicts.length > 0 && <button className="danger" onClick={() => confirmImport(true)}>重複を上書きして取り込む</button>}
                <button onClick={() => setPlan(null)}>やめる</button>
              </div>
            </div>
          )}
        </section>

        <section className="panel">
          <h2>実行の制限</h2>
          <div className="form-grid">
            <Field label="最大手数" hint="空欄で無制限"><input type="number" min={1} value={limits.maxSteps ?? ''} onChange={e => setLimit('maxSteps', optionalNumber(e.target.value))} /></Field>
            <Field label="1 回の呼出しで検査する推論の上限"><input type="number" min={1} value={limits.maxDeductionsPerCall} onChange={e => setLimit('maxDeductionsPerCall', optionalNumber(e.target.value) ?? 1)} /></Field>
            <Field label="1 回の呼出しの時間上限 (ms)" hint="空欄で無制限。列挙の合間で判定"><input type="number" min={1} value={limits.perCallMs ?? ''} onChange={e => setLimit('perCallMs', optionalNumber(e.target.value))} /></Field>
            <Field label="実行全体の計算時間上限 (ms)" hint="空欄で無制限"><input type="number" min={1} value={limits.runMs ?? ''} onChange={e => setLimit('runMs', optionalNumber(e.target.value))} /></Field>
            <Field label="Worker の監視時間 (ms)" hint="プラグインが戻らないとき Worker を終了して TIMEOUT にする"><input type="number" min={1000} value={watchdogMs} onChange={e => setWatchdogMs(Number(e.target.value))} /></Field>
            <Field label="マスの大きさ (px)"><input type="number" min={12} max={48} value={cellSize} onChange={e => setCellSize(Number(e.target.value))} /></Field>
          </div>
          <div className="toolbar">
            <button className="primary" onClick={saveLimits}>設定を保存</button>
            {run.active && <span className="muted">実行中の推論には開始時の制限が使われます。</span>}
          </div>
        </section>

        <section className="panel">
          <h2>保守</h2>
          <div className="toolbar">
            <button onClick={addSamples}>サンプル問題を追加</button>
            <button onClick={clearArtifacts}>成果物キャッシュを削除</button>
          </div>
        </section>
      </div>
    </section>
  );
}
