import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Empty, Field, useApp, useData, useWorker } from '../app';
import { decodeBase64, type Marker } from '../dotnet';
import { download, fileSafe, formatTime, now, sha256, shortHash } from '../model';
import { nextVersion } from '../versions';
import { editorOptions, monaco, setMarkers } from '../monaco';
import { pluginTemplate } from '../samples';
import { COMPILER, PLUGIN_API_VERSION, masteryLevels, roleLabels, type PluginRole, type Origin, type PluginRecord, type PluginVersionRecord } from '../types';

const ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;
const origins: Record<Origin, string> = { human: '人間', ai: 'AI', joint: '共同', fixture: 'テスト用' };

export const assemblyName = (pluginId: string, version: string | number) => `Plugin_${pluginId.replace(/[^A-Za-z0-9_]/g, '_')}_v${version}`;

const className = (id: string, role: PluginRole) => {
  const last = id.split('.').pop() ?? 'My';
  const name = last.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('').replace(/[^A-Za-z0-9_]/g, '');
  const suffix = { deduction: 'Deduction', completion: 'Completion', strategy: 'Strategy' }[role];
  return (/^[A-Za-z_]/.test(name) ? name : 'P' + name) + suffix;
};

type CompileState =
  | { kind: 'idle' }
  | { kind: 'busy'; message: string }
  | { kind: 'ok'; message: string }
  | { kind: 'error'; message: string; markers?: Marker[] };

export function StudioPage({ params }: { params: URLSearchParams }) {
  const { db, compiler, compilerWorker, notify, settings, updateSettings, dataChanged, run } = useApp();
  const compilerReady = useWorker(compilerWorker).state === 'ready';
  const [plugins, reloadPlugins] = useData(() => db.all('plugins'), []);
  const [selectedId, setSelectedId] = useState<string | null>(params.get('id'));
  const [versions, reloadVersions] = useData(() => (selectedId ? db.versionsOf(selectedId) : Promise.resolve([])), [selectedId]);
  const [artifactHashes, reloadArtifacts] = useData(async () => new Set((await db.all('artifacts')).map(a => a.hash)), []);
  const [meta, setMeta] = useState<PluginRecord | null>(null);
  const [metaDirty, setMetaDirty] = useState(false);
  const [markers, setMarkerList] = useState<Marker[] | null>(null);
  const [compileState, setCompileState] = useState<CompileState>({ kind: 'idle' });
  const [newRole, setNewRole] = useState<PluginRole>('deduction');
  const [newId, setNewId] = useState('human.');
  const [draftSaved, setDraftSaved] = useState(true);

  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const models = useRef(new Map<string, monaco.editor.ITextModel>());
  const saveTimer = useRef<number | undefined>(undefined);
  const diagnoseTimer = useRef<number | undefined>(undefined);
  const pendingSave = useRef<(() => Promise<void>) | null>(null);
  const creating = useRef(false);

  const sorted = useMemo(() => [...(plugins ?? [])].sort((a, b) => a.id.localeCompare(b.id)), [plugins]);
  const selected = sorted.find(p => p.id === selectedId) ?? null;
  if (selected) creating.current = false;

  useEffect(() => {
    // Pick the first plugin when none is chosen, or when the chosen one no longer exists.
    if (plugins && sorted.length && (!selectedId || (!selected && !creating.current))) setSelectedId(sorted[0].id);
  }, [plugins, selected, selectedId, sorted]);

  useEffect(() => {
    setMeta(selected);
    setMetaDirty(false);
    setCompileState({ kind: 'idle' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  // ---- Editor lifetime ----------------------------------------------------------------------
  useEffect(() => {
    if (!host.current) return;
    const instance = monaco.editor.create(host.current, { ...editorOptions, ariaLabel: 'C# プラグインエディタ', model: null });
    editor.current = instance;
    const owned = models.current;
    return () => {
      clearTimeout(saveTimer.current);
      clearTimeout(diagnoseTimer.current);
      pendingSave.current?.();
      instance.dispose();
      for (const model of owned.values()) model.dispose();
      owned.clear();
      editor.current = null;
    };
  }, [selected !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const diagnose = useCallback((model: monaco.editor.ITextModel) => {
    clearTimeout(diagnoseTimer.current);
    if (!compilerReady) return;
    const version = model.getVersionId();
    diagnoseTimer.current = window.setTimeout(async () => {
      try {
        const result = await compiler.diagnose(model.getValue());
        if (model.isDisposed() || version !== model.getVersionId()) return;
        setMarkers(model, result);
        if (editor.current?.getModel() === model) setMarkerList(result);
      } catch (error) {
        if (editor.current?.getModel() === model) setMarkerList([{ id: 'worker', message: String(error), severity: 'Error', line: 1, column: 1, endLine: 1, endColumn: 1 }]);
      }
    }, 250);
  }, [compiler, compilerReady]);

  // Attach the selected plugin's model (one model per plugin, created from the stored draft).
  useEffect(() => {
    const instance = editor.current;
    if (!instance || !selected) return;
    let model = models.current.get(selected.id);
    if (!model) {
      model = monaco.editor.createModel(selected.draft, 'csharp', monaco.Uri.parse(`file:///plugins/${encodeURIComponent(selected.id)}.cs`));
      const id = selected.id;
      const target = model;
      model.onDidChangeContent(() => {
        setDraftSaved(false);
        clearTimeout(saveTimer.current);
        const save = async () => {
          pendingSave.current = null;
          const draft = target.getValue(); // read now: the model may be disposed before the write
          const current = await db.get('plugins', id);
          if (!current) return;
          await db.put('plugins', { ...current, draft, draftUpdatedAt: now() });
          setDraftSaved(true);
        };
        pendingSave.current = save;
        saveTimer.current = window.setTimeout(save, 600);
        diagnose(target);
      });
      models.current.set(selected.id, model);
    }
    if (instance.getModel() !== model) {
      pendingSave.current?.();
      instance.setModel(model);
    }
    setMarkerList(null);
    diagnose(model);
  }, [selected?.id, diagnose]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentModel = () => (selected ? models.current.get(selected.id) ?? null : null);

  // ---- Actions ------------------------------------------------------------------------------
  const create = async () => {
    const id = newId.trim();
    if (!ID_PATTERN.test(id)) {
      notify('ID は「human.my-rule」のように、小文字・数字・ハイフンをドットで区切って付けてください。', 'error');
      return;
    }
    if (await db.get('plugins', id)) {
      notify(`${id} は既にあります。`, 'error');
      return;
    }
    const time = now();
    const origin: Origin = id.startsWith('ai.') ? 'ai' : id.startsWith('test.') ? 'fixture' : 'human';
    await db.put('plugins', {
      id, title: id.split('.').pop() ?? id, description: '', rationale: '', origin, author: '', methodCategory: '', role: newRole, mastery: masteryLevels[0],
      notes: '', draft: pluginTemplate(className(id, newRole), newRole), draftUpdatedAt: time, createdAt: time, latestVersion: 0,
    });
    creating.current = true;
    setSelectedId(id);
    reloadPlugins();
    dataChanged();
    setNewId('human.');
  };

  const compile = async () => {
    const model = currentModel();
    if (!selected || !model) return;
    const source = model.getValue();
    const sourceHash = await sha256(source);
    const latest = versions?.[versions.length - 1];
    if (latest && latest.sourceHash === sourceHash && artifactHashes?.has(latest.artifactHash)) {
      setCompileState({ kind: 'ok', message: `ソースは v${latest.version} と同じです。新しい版は作りません。` });
      return;
    }
    // Number from what is stored now: an import may have added versions without raising the plugin's counter.
    const version = nextVersion((await db.get('plugins', selected.id))?.latestVersion ?? selected.latestVersion, await db.versionsOf(selected.id));
    setCompileState({ kind: 'busy', message: `v${version} をコンパイル中…` });
    try {
      const result = await compiler.build(source, assemblyName(selected.id, version));
      if (!model.isDisposed() && model.getValue() === source) setMarkers(model, result.markers);
      setMarkerList(result.markers);
      if (result.status === 'compile') {
        setCompileState({ kind: 'error', message: 'コンパイルエラーがあります。版は作られず、実行もされません。', markers: result.markers });
        return;
      }
      if (result.status === 'contract') {
        setCompileState({ kind: 'error', message: result.message });
        return;
      }
      if (result.role !== (selected.role ?? 'deduction')) {
        setCompileState({ kind: 'error', message: `このプラグインの種類は ${roleLabels[selected.role ?? 'deduction']} です。ソースの役割を確認してください。` });
        return;
      }
      const image = decodeBase64(result.image);
      const artifactHash = await sha256(image);
      const record: PluginVersionRecord = {
        key: `${selected.id}@${version}`, pluginId: selected.id, version, source, sourceHash, artifactHash,
        role: result.role, entryType: result.entryType, apiVersion: PLUGIN_API_VERSION, compiler: COMPILER, compiledAt: now(),
      };
      const plugin = (await db.get('plugins', selected.id)) ?? selected;
      const lineup = settings.lineup.some(e => e.pluginId === selected.id)
        ? settings.lineup.map(e => (e.pluginId === selected.id ? { ...e, version } : e))
        : [...settings.lineup, { pluginId: selected.id, version, enabled: true }];
      await db.batch((put, _remove, add) => {
        add('pluginVersions', record); // versions are immutable: never overwrite an existing key
        put('artifacts', { hash: artifactHash, image, entryType: result.entryType });
        put('plugins', { ...plugin, draft: source, draftUpdatedAt: now(), latestVersion: Number(version) });
      });
      if (result.role === 'deduction') await updateSettings({ lineup });
      else if (settings[result.role]?.startsWith(selected.id + '@')) await updateSettings({ [result.role]: record.key });
      reloadPlugins();
      reloadVersions();
      reloadArtifacts();
      dataChanged();
      const pinned = run.active ? '（実行中の推論は開始時の版のまま続きます）' : '';
      setCompileState({ kind: 'ok', message: `v${version} を保存しました。${pinned}` });
    } catch (error) {
      setCompileState({ kind: 'error', message: String(error instanceof Error ? error.message : error) });
    }
  };

  /** Rebuilds a stored version (e.g. imported, without artifact) and keeps the result only if the hash matches. */
  const verify = async (v: PluginVersionRecord) => {
    setCompileState({ kind: 'busy', message: `v${v.version} を再コンパイルして照合中…` });
    try {
      if (v.apiVersion !== 1 && v.apiVersion !== PLUGIN_API_VERSION) throw new Error(`API v${v.apiVersion} はこの環境で再コンパイルできません。`);
      if ((await sha256(v.source)) !== v.sourceHash) throw new Error('ソースのハッシュが記録と一致しません。');
      const result = await compiler.build(v.source, assemblyName(v.pluginId, v.version), v.apiVersion);
      if (result.status !== 'ok') throw new Error(result.status === 'contract' ? result.message : 'コンパイルエラーになりました。');
      const image = decodeBase64(result.image);
      if (result.role !== (v.role ?? 'deduction') || result.entryType !== v.entryType) throw new Error('版に記録された役割またはクラス名が一致しません。');
      const hash = await sha256(image);
      if (hash !== v.artifactHash) throw new Error(`成果物のハッシュが一致しません（記録 ${shortHash(v.artifactHash)}、今回 ${shortHash(hash)}）。コンパイラの版が異なる可能性があります。`);
      await db.put('artifacts', { hash, image, entryType: result.entryType });
      reloadArtifacts();
      setCompileState({ kind: 'ok', message: `v${v.version} の成果物を再生成しました（ハッシュ一致）。` });
    } catch (error) {
      setCompileState({ kind: 'error', message: String(error instanceof Error ? error.message : error) });
    }
  };

  const restore = (v: PluginVersionRecord) => {
    const model = currentModel();
    if (!model || !confirm(`下書きを v${v.version} のソースで置き換えますか？（Ctrl+Z で戻せます）`)) return;
    editor.current?.pushUndoStop();
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text: v.source }], () => null);
    editor.current?.pushUndoStop();
  };

  const saveMeta = async () => {
    if (!meta || meta.id !== selected?.id) return;
    const current = await db.get('plugins', meta.id);
    if (!current) return;
    await db.put('plugins', { ...current, title: meta.title, description: meta.description, rationale: meta.rationale, origin: meta.origin, author: meta.author, methodCategory: meta.methodCategory, mastery: meta.mastery, notes: meta.notes });
    setMetaDirty(false);
    reloadPlugins();
    dataChanged();
    notify('プラグイン情報を保存しました。');
  };

  const remove = async () => {
    if (!selected || !confirm(`${selected.id} と全ての版を削除しますか？ 実行記録は残ります。`)) return;
    await db.deletePlugin(selected.id);
    await updateSettings(await db.settings());
    models.current.get(selected.id)?.dispose();
    models.current.delete(selected.id);
    setSelectedId(null);
    reloadPlugins();
    dataChanged();
  };

  // The form shows the stored record until the person edits it.
  const form = meta && meta.id === selected?.id ? meta : selected;
  const editMeta = (patch: Partial<PluginRecord>) => {
    setMeta(m => (selected ? { ...(m && m.id === selected.id ? m : selected), ...patch } : m));
    setMetaDirty(true);
  };

  const errors = markers?.filter(m => m.severity === 'Error').length ?? 0;
  const warnings = (markers?.length ?? 0) - errors;

  return (
    <section className="page studio">
      <div className="page-head">
        <h1>プラグイン</h1>
        <form className="inline" onSubmit={e => { e.preventDefault(); create(); }}>
          <select aria-label="新しいプラグインの種類" value={newRole} onChange={e => setNewRole(e.target.value as PluginRole)}>
            {Object.entries(roleLabels).map(([role, label]) => <option key={role} value={role}>{label}</option>)}
          </select>
          <input value={newId} onChange={e => setNewId(e.target.value)} aria-label="新しいプラグインの ID" placeholder="human.my-rule" spellCheck={false} />
          <button type="submit">新規作成</button>
        </form>
      </div>
      <div className="split">
        <nav className="list" aria-label="プラグインの一覧">
          {sorted.length === 0 && <Empty>プラグインがありません。ID を入力して新規作成してください（例: human.my-rule）。</Empty>}
          {sorted.map(p => (
            <button key={p.id} aria-current={selected?.id === p.id ? 'true' : undefined} onClick={() => setSelectedId(p.id)}>
              <strong>{p.title || p.id}</strong>
              <small>{roleLabels[p.role ?? 'deduction']} · {p.id} · {p.latestVersion ? `v${p.latestVersion}` : '未コンパイル'} · {origins[p.origin]}</small>
            </button>
          ))}
        </nav>

        {selected && form ? (
          <div className="editor-pane">
            <div className="code">
              <div className="file">
                <span className="lang">C#</span>
                <h2>{selected.id}.cs</h2>
                <span className="muted">{draftSaved ? '下書きは保存済み' : '下書きを保存中…'}</span>
              </div>
              <div ref={host} className="monaco" />
              <div className="actions">
                <button className="primary" onClick={compile} disabled={!compilerReady || compileState.kind === 'busy'}>コンパイルして版を保存</button>
                <button onClick={() => { editor.current?.focus(); editor.current?.getAction('editor.action.formatDocument')?.run(); }} disabled={!compilerReady}>整形</button>
                <button onClick={() => { editor.current?.focus(); editor.current?.trigger('button', 'editor.action.triggerSuggest', {}); }} disabled={!compilerReady}>補完</button>
                <button onClick={() => download(`${fileSafe(selected.id)}.cs`, currentModel()?.getValue() ?? selected.draft, 'text/plain')}>.cs を書き出す</button>
                <span className="muted">{compilerReady ? '' : 'コンパイラを準備中…'}</span>
              </div>
              <div className={`compile-state ${compileState.kind}`} role="status" data-testid="compile-state">
                {compileState.kind === 'idle' ? '下書きは自動保存されます。実行に使うには版を保存してください。' : compileState.message}
              </div>
            </div>

            <section className="panel" aria-label="コード診断">
              <h2>コード診断 <small>{markers === null ? '解析中…' : `エラー ${errors} · 警告 ${warnings}`}</small></h2>
              <div className="diagnostics" data-testid="diagnostics">
                {markers !== null && markers.length === 0 && <p className="ok">エラー・警告なし</p>}
                {markers?.map((m, i) => (
                  <button key={i} className={`diagnostic ${m.severity}`} onClick={() => {
                    editor.current?.setPosition({ lineNumber: m.line, column: m.column });
                    editor.current?.revealLineInCenter(m.line);
                    editor.current?.focus();
                  }}>{m.line} 行 {m.column} 列 · {m.id} {m.message}</button>
                ))}
              </div>
            </section>

            <section className="panel" aria-label="版の履歴">
              <h2>版</h2>
              {!versions?.length ? <Empty>まだ版がありません。「コンパイルして版を保存」で v1 が作られます。</Empty> : (
                <table className="versions">
                  <thead><tr><th>版</th><th>作成</th><th>ソース</th><th>成果物</th><th /></tr></thead>
                  <tbody>
                    {[...versions].reverse().map(v => (
                      <tr key={v.key}>
                        <td>v{v.version}{settings.lineup.find(e => e.pluginId === v.pluginId)?.version === v.version ? <span className="tag">並び</span> : null}</td>
                        <td>{formatTime(v.compiledAt)}</td>
                        <td><code title={v.sourceHash}>{shortHash(v.sourceHash)}</code></td>
                        <td><code title={v.artifactHash}>{shortHash(v.artifactHash)}</code>{artifactHashes && !artifactHashes.has(v.artifactHash) && <span className="tag warn">成果物なし</span>}</td>
                        <td className="row-actions">
                          <button onClick={() => restore(v)}>下書きに戻す</button>
                          <button onClick={() => download(`${fileSafe(v.pluginId)}.v${v.version}.cs`, v.source, 'text/plain')}>.cs</button>
                          {artifactHashes && !artifactHashes.has(v.artifactHash) && <button onClick={() => verify(v)} disabled={!compilerReady}>再コンパイルして照合</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="panel" aria-label="プラグイン情報">
              <h2>プラグイン情報</h2>
              <div className="form-grid">
                <Field label="名前"><input value={form.title} onChange={e => editMeta({ title: e.target.value })} /></Field>
                <Field label="由来">
                  <select value={form.origin} onChange={e => editMeta({ origin: e.target.value as Origin })}>
                    {Object.entries(origins).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </Field>
                <Field label="作者"><input value={form.author} onChange={e => editMeta({ author: e.target.value })} /></Field>
                <Field label="手法の分類"><input value={form.methodCategory} onChange={e => editMeta({ methodCategory: e.target.value })} placeholder="例: 端からの確定" /></Field>
                <Field label="習得度">
                  <select value={form.mastery} onChange={e => editMeta({ mastery: e.target.value })}>
                    {masteryLevels.map(m => <option key={m}>{m}</option>)}
                  </select>
                </Field>
              </div>
              <Field label="説明（何をするルールか）"><textarea rows={2} value={form.description} onChange={e => editMeta({ description: e.target.value })} /></Field>
              <Field label="根拠（なぜ正しいか・紙とペンでの考え方）"><textarea rows={3} value={form.rationale} onChange={e => editMeta({ rationale: e.target.value })} /></Field>
              <Field label="メモ"><textarea rows={2} value={form.notes} onChange={e => editMeta({ notes: e.target.value })} /></Field>
              <div className="toolbar">
                <button className="primary" onClick={saveMeta} disabled={!metaDirty}>情報を保存</button>
                <button className="danger" onClick={remove}>プラグインを削除</button>
              </div>
            </section>
          </div>
        ) : (
          plugins && <Empty>左の一覧からプラグインを選ぶか、新規作成してください。</Empty>
        )}
      </div>
    </section>
  );
}
