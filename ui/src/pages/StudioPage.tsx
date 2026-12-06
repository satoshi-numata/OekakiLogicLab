import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Empty, Field, useApp, useData, useWorker } from '../app';
import { decodeBase64, type Marker } from '../dotnet';
import { now, puzzleJson, sha256 } from '../model';
import { assemblyName, codeId } from '../builds';
import { editorOptions, monaco, setMarkers } from '../monaco';
import { pluginTemplate } from '../samples';
import { COMPILER, PLUGIN_API_VERSION, kindLabels, kindOf, masteryLevels, puzzleKindOf, roleLabels, roleOfKind, type Origin, type PluginBuild, type PluginRecord } from '../types';
import { LineRunView, type LineRun } from '../components/LineRunView';
import { Divider } from '../components/Divider';
import { PluginExplorer } from '../components/PluginExplorer';
import { NewFolderDialog } from '../components/NewFolderDialog';
import { allFolders, fileName, simpleName } from '../files';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { NewPluginDialog, type NewPlugin } from '../components/NewPluginDialog';
import { ApiReference, type CursorSymbol, type ReferenceTarget } from '../components/ApiReference';
import { resolve } from '../reference/apiReference';

const origins: Record<Origin, string> = { human: '人間', ai: 'AI', joint: '共同', fixture: 'テスト用' };

// ---- Pane layout (per viewer, kept in localStorage) ----------------------------------------------
type BottomTab = 'diagnostics' | 'info' | 'line';
// The sidebar always shows the plugin list above the API reference; the editor and its bottom panel fill the rest.
// Only the bottom panel folds (to its tab bar).
interface StudioLayout {
  side: number; list: number; bottom: number; bottomCollapsed: boolean;
  tab: BottomTab; follow: boolean;
}
const LAYOUT_KEY = 'oekaki-logic-lab.studio-layout.v2';
const DEFAULT_LAYOUT: StudioLayout = {
  side: 400, list: 200, bottom: 190, bottomCollapsed: false, tab: 'diagnostics', follow: true,
};
const SIDE_MIN = 260, LIST_MIN = 70, REFERENCE_MIN = 180, BOTTOM_MIN = 110, EDITOR_MIN_WIDTH = 360, EDITOR_MIN_HEIGHT = 200, BAR = 8;
/** Dragging the bottom panel lower than this folds it to its tab bar. */
const COLLAPSE_AT = 60;

function loadLayout(): StudioLayout {
  try {
    const stored = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}') as Partial<StudioLayout>;
    const layout = { ...DEFAULT_LAYOUT };
    for (const key of Object.keys(DEFAULT_LAYOUT) as (keyof StudioLayout)[])
      if (typeof stored[key] === typeof DEFAULT_LAYOUT[key] && (typeof stored[key] !== 'number' || Number.isFinite(stored[key]))) (layout as Record<string, unknown>)[key] = stored[key];
    if (!['diagnostics', 'info', 'line'].includes(layout.tab)) layout.tab = 'diagnostics';
    return layout;
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/** Measures an element: pass `ref` as the element's ref; `element` is kept for pointer maths. */
function useMeasured<T extends HTMLElement>() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const element = useRef<T | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((node: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    element.current = node;
    if (!node) return;
    observer.current = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize(s => (s.width === width && s.height === height ? s : { width, height }));
    });
    observer.current.observe(node);
  }, []);
  return { ref, element, size };
}

/** Running a line-unit Deduction on a line puzzle: under way, its result, or why it could not run. */
type LineRunState =
  | { kind: 'busy'; pluginId: string }
  | { kind: 'done'; pluginId: string; run: LineRun }
  | { kind: 'error'; pluginId: string; message: string };

type CompileState =
  | { kind: 'idle' }
  | { kind: 'busy'; message: string }
  | { kind: 'ok'; message: string }
  | { kind: 'error'; message: string; markers?: Marker[] };

export function StudioPage({ params }: { params: URLSearchParams }) {
  const { db, compiler, compilerWorker, exec, executionWorker, notify, settings, updateSettings, dataChanged, run } = useApp();
  const compilerReady = useWorker(compilerWorker).state === 'ready';
  const executionReady = useWorker(executionWorker).state === 'ready';
  const [linePuzzles] = useData(async () => (await db.all('puzzles')).filter(p => puzzleKindOf(p) === 'line')
    .sort((a, b) => a.title.localeCompare(b.title, 'ja')), []);
  const [linePuzzleId, setLinePuzzleId] = useState('');
  const [lineRun, setLineRun] = useState<LineRunState | null>(null);
  const [plugins, reloadPlugins] = useData(() => db.all('plugins'), []);
  const [selectedId, setSelectedId] = useState<string | null>(params.get('id'));
  const [artifactHashes, reloadArtifacts] = useData(async () => new Set((await db.all('artifacts')).map(a => a.hash)), []);
  const [meta, setMeta] = useState<PluginRecord | null>(null);
  const [metaDirty, setMetaDirty] = useState(false);
  const [markers, setMarkerList] = useState<Marker[] | null>(null);
  const [compileState, setCompileState] = useState<CompileState>({ kind: 'idle' });
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  /** Where a new plugin or folder goes: the folder last clicked in the explorer, or the open plugin's folder. */
  const [targetFolder, setTargetFolder] = useState('');
  /** The plugin waiting for the person to confirm its deletion. */
  const [deleting, setDeleting] = useState<PluginRecord | null>(null);
  /** Bumped by Cmd/Ctrl+S: shows the "saved automatically" notice at the editor's bottom right (0: hidden). */
  const [savedNotice, setSavedNotice] = useState(0);

  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const models = useRef(new Map<string, monaco.editor.ITextModel>());
  const saveTimer = useRef<number | undefined>(undefined);
  const diagnoseTimer = useRef<number | undefined>(undefined);
  const pendingSave = useRef<(() => Promise<void>) | null>(null);
  const creating = useRef(false);

  const [layout, setLayout] = useState(loadLayout);
  const patchLayout = useCallback((patch: Partial<StudioLayout>) => setLayout(l => ({ ...l, ...patch })), []);
  useEffect(() => {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch { /* a per-viewer convenience: ignore blocked storage */ }
  }, [layout]);
  const [cursorSymbol, setCursorSymbol] = useState<CursorSymbol | null>(null);
  const [referenceTarget, setReferenceTarget] = useState<ReferenceTarget | null>(null);
  const workspace = useMeasured<HTMLDivElement>();
  const side = useMeasured<HTMLDivElement>();
  const center = useMeasured<HTMLDivElement>();

  // The API symbol at the caret, named by Roslyn. `explicit` (F1) opens the reference at that entry.
  const lookup = useRef<(explicit: boolean) => Promise<void>>(async () => undefined);
  lookup.current = async (explicit: boolean) => {
    const instance = editor.current;
    const model = instance?.getModel();
    const position = instance?.getPosition();
    if (!instance || !model || !position) return;
    if (!explicit && !layout.follow) return;
    if (!compilerReady) {
      if (explicit) notify('コンパイラを準備中です。少し待ってからもう一度押してください。');
      return;
    }
    const version = model.getVersionId();
    try {
      const symbol = await compiler.symbolAt(model.getValue(), model.getOffsetAt(position));
      if (model.isDisposed() || (!explicit && model.getVersionId() !== version)) return;
      const resolved = resolve(symbol);
      if (resolved) setCursorSymbol({ resolved, variable: symbol?.variable });
      if (!explicit) return;
      if (!resolved) {
        notify('カーソル位置に API の名前がありません。リファレンスの検索欄から探せます。');
        return;
      }
      setReferenceTarget({ type: resolved.type.name, member: resolved.member?.name, seq: Date.now() });
    } catch {
      // The compiler Worker may be restarting; the next caret move tries again.
    }
  };

  const sorted = useMemo(() => [...(plugins ?? [])].sort((a, b) => a.id.localeCompare(b.id)), [plugins]);
  const selected = sorted.find(p => p.id === selectedId) ?? null;
  if (selected) creating.current = false;

  useEffect(() => {
    // Pick the first plugin when none is chosen, or when the chosen one no longer exists.
    if (plugins && sorted.length && (!selectedId || (!selected && !creating.current))) setSelectedId(sorted[0].id);
  }, [plugins, selected, selectedId, sorted]);

  const folders = useMemo(() => allFolders(settings.folders, plugins ?? []), [settings.folders, plugins]);

  useEffect(() => {
    setMeta(selected);
    setMetaDirty(false);
    setCompileState({ kind: 'idle' });
    if (selected) setTargetFolder(selected.folder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  // ---- Editor lifetime ----------------------------------------------------------------------
  useEffect(() => {
    if (!host.current) return;
    const instance = monaco.editor.create(host.current, { ...editorOptions, ariaLabel: 'C# プラグインエディタ', model: null });
    editor.current = instance;
    const owned = models.current;
    instance.addAction({
      id: 'oekaki.api-reference', label: 'API リファレンスで調べる', keybindings: [monaco.KeyCode.F1],
      run: () => lookup.current(true),
    });
    let cursorTimer: number | undefined;
    instance.onDidChangeCursorPosition(() => {
      clearTimeout(cursorTimer);
      cursorTimer = window.setTimeout(() => lookup.current(false), 250);
    });
    return () => {
      clearTimeout(cursorTimer);
      clearTimeout(saveTimer.current);
      clearTimeout(diagnoseTimer.current);
      pendingSave.current?.();
      instance.dispose();
      for (const model of owned.values()) model.dispose();
      owned.clear();
      editor.current = null;
    };
  }, [selected !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cmd/Ctrl+S: drafts save themselves, so instead of the browser's "save page" write any pending draft now and
  // briefly say so at the editor's bottom right (as the C/C++ Playground does). Pressing again restarts the notice.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      if (!editor.current?.getModel()) return;
      clearTimeout(saveTimer.current);
      pendingSave.current?.();
      setSavedNotice(n => n + 1);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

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
        clearTimeout(saveTimer.current);
        const save = async () => {
          pendingSave.current = null;
          const draft = target.getValue(); // read now: the model may be disposed before the write
          const current = await db.get('plugins', id);
          if (!current) return;
          await db.put('plugins', { ...current, draft, draftUpdatedAt: now() });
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
    // The explorer shows which file is open; screen readers hear it from the editor itself.
    instance.updateOptions({ ariaLabel: `C# プラグインエディタ（${selected.id}.cs・${kindLabels[kindOf(selected)]}）` });
    setMarkerList(null);
    diagnose(model);
  }, [selected?.id, diagnose]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentModel = () => (selected ? models.current.get(selected.id) ?? null : null);

  // ---- Actions ------------------------------------------------------------------------------
  const create = async (p: NewPlugin) => {
    if ((await db.all('plugins')).some(other => other.id.toLowerCase() === p.id.toLowerCase())) {
      notify(`${p.id} は既にあります。`, 'error');
      return;
    }
    const time = now();
    await db.put('plugins', {
      id: p.id, folder: p.folder, rationale: '', origin: 'human',
      role: roleOfKind(p.kind), ...(p.kind === 'board' || p.kind === 'line' ? { unit: p.kind } : {}),
      mastery: masteryLevels[0], notes: '', draft: pluginTemplate(p.id, p.kind), draftUpdatedAt: time, createdAt: time,
    });
    creating.current = true;
    setCreatingOpen(false);
    setSelectedId(p.id);
    reloadPlugins();
    dataChanged();
  };

  /** Compiles the draft. On success it becomes the plugin's code for runs, replacing the previous compile. */
  const compile = async () => {
    const model = currentModel();
    if (!selected || !model) return;
    const source = model.getValue();
    const sourceHash = await sha256(source);
    const built = (await db.get('plugins', selected.id))?.build;
    if (built && built.sourceHash === sourceHash && built.apiVersion === PLUGIN_API_VERSION && artifactHashes?.has(built.artifactHash)) {
      setCompileState({ kind: 'ok', message: '前回のコンパイルからソースは変わっていません。' });
      return;
    }
    setCompileState({ kind: 'busy', message: 'コンパイル中…' });
    try {
      const result = await compiler.build(source, assemblyName(selected.id, sourceHash));
      if (!model.isDisposed() && model.getValue() === source) setMarkers(model, result.markers);
      setMarkerList(result.markers);
      if (result.status === 'compile') {
        patchLayout({ tab: 'diagnostics', bottomCollapsed: false });
        const kept = built ? '実行には前回コンパイルしたコードが使われます。' : 'まだ実行には使えません。';
        setCompileState({ kind: 'error', message: `コンパイルエラーがあります。${kept}`, markers: result.markers });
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
      // As in C#, the class is named after its file.
      if (simpleName(result.entryType) !== selected.id) {
        setCompileState({ kind: 'error', message: `クラス名 ${simpleName(result.entryType)} を、ファイル名 ${fileName(selected.id)} と同じ ${selected.id} にしてください。` });
        return;
      }
      const image = decodeBase64(result.image);
      const artifactHash = await sha256(image);
      // The plugin describes itself: Describe() runs in the execution Worker, under the watchdog.
      let description: string | null = null;
      let describeError = '';
      try {
        await exec.ensureLoaded([{ hash: artifactHash, image, entryType: result.entryType }], settings.watchdogMs);
        description = await exec.describe(artifactHash, settings.watchdogMs);
      } catch (error) {
        describeError = `Describe() の結果を取得できませんでした（${error instanceof Error ? error.message : String(error)}）。`;
      }
      const build: PluginBuild = {
        role: result.role, ...(result.unit ? { unit: result.unit } : {}), source, sourceHash, artifactHash,
        entryType: result.entryType, apiVersion: PLUGIN_API_VERSION, compiler: COMPILER, compiledAt: now(), description,
      };
      const plugin = (await db.get('plugins', selected.id)) ?? selected;
      await db.batch(put => {
        put('artifacts', { hash: artifactHash, image, entryType: result.entryType });
        put('plugins', { ...plugin, ...(result.unit ? { unit: result.unit } : {}), draft: source, draftUpdatedAt: now(), build });
      });
      // A Deduction compiled for the first time joins the end of the lineup.
      if (result.role === 'deduction' && !settings.lineup.some(e => e.pluginId === selected.id))
        await updateSettings({ lineup: [...settings.lineup, { pluginId: selected.id, enabled: true }] });
      reloadPlugins();
      reloadArtifacts();
      dataChanged();
      const pinned = run.active ? '（実行中の推論は開始時のコードのまま続きます）' : '';
      setCompileState({ kind: 'ok', message: `コンパイルしました。${pinned}${describeError}` });
    } catch (error) {
      setCompileState({ kind: 'error', message: String(error instanceof Error ? error.message : error) });
    }
  };

  /** Runs the last compiled code of a line-unit Deduction on the chosen line puzzle; the result goes to its own tab. */
  const runLine = async () => {
    const plugin = selected;
    const build = plugin?.build;
    const puzzle = linePuzzles?.find(p => p.id === linePuzzleId) ?? linePuzzles?.[0];
    if (!plugin || !build || !puzzle) return;
    const sourceChanged = (models.current.get(plugin.id)?.getValue() ?? plugin.draft) !== build.source;
    setLineRun({ kind: 'busy', pluginId: plugin.id });
    patchLayout({ tab: 'line', bottomCollapsed: false });
    try {
      const artifact = await db.get('artifacts', build.artifactHash);
      if (!artifact) throw new Error('コンパイル済みのコードが見つかりません。コンパイルし直してください。');
      await exec.ensureLoaded([{ hash: artifact.hash, image: artifact.image, entryType: artifact.entryType }], settings.watchdogMs);
      const result = await exec.runLine({
        puzzle: JSON.parse(puzzleJson(puzzle)),
        plugin: { pluginId: plugin.id, version: codeId(build.artifactHash), artifactHash: build.artifactHash },
        limits: settings.limits,
      }, (settings.limits.runMs ?? 30_000) + settings.watchdogMs);
      setLineRun({ kind: 'done', pluginId: plugin.id, run: { puzzle, pluginId: plugin.id, code: codeId(build.artifactHash), sourceChanged, result } });
    } catch (error) {
      setLineRun({ kind: 'error', pluginId: plugin.id, message: error instanceof Error ? error.message : String(error) });
    }
  };

  const createFolder = async (path: string) => {
    await updateSettings({ folders: [...settings.folders, path] });
    setCreatingFolder(false);
    setTargetFolder(path);
  };

  /** Removes an empty folder. Its parent stays, even if it was only there because of this one. */
  const deleteFolder = async (path: string) => {
    if ((plugins ?? []).some(p => p.folder === path || p.folder.startsWith(path + '/'))) return;
    const parent = path.split('/').slice(0, -1).join('/');
    const rest = settings.folders.filter(f => f !== path && !f.startsWith(path + '/'));
    await updateSettings({ folders: parent && !rest.includes(parent) ? [...rest, parent] : rest });
    if (targetFolder === path || targetFolder.startsWith(path + '/')) setTargetFolder(parent);
  };

  /** Moves a plugin to another folder. Its ID (class name) stays, so runs and settings keep naming it. */
  const move = async (id: string, folder: string) => {
    const plugin = await db.get('plugins', id);
    if (!plugin || plugin.folder === folder) return;
    // The folder it leaves stays in the list.
    const keep = plugin.folder && !settings.folders.includes(plugin.folder) ? [plugin.folder] : [];
    await db.put('plugins', { ...plugin, folder });
    if (keep.length) await updateSettings({ folders: [...settings.folders, ...keep] });
    if (id === selected?.id) {
      setTargetFolder(folder);
      setMeta(m => (m && m.id === id ? { ...m, folder } : m));
    }
    reloadPlugins();
    dataChanged();
  };

  const saveMeta = async () => {
    if (!meta || meta.id !== selected?.id) return;
    const current = await db.get('plugins', meta.id);
    if (!current) return;
    await db.put('plugins', { ...current, rationale: meta.rationale, origin: meta.origin, mastery: meta.mastery, notes: meta.notes });
    setMetaDirty(false);
    reloadPlugins();
    dataChanged();
    notify('プラグイン情報を保存しました。');
  };

  /** Opens the confirmation for deleting a plugin (from the list's trash button or the info tab). */
  const requestDelete = (id: string) => {
    const plugin = sorted.find(p => p.id === id);
    if (plugin) setDeleting(plugin);
  };

  const remove = async (id: string) => {
    if (id === selected?.id) {
      clearTimeout(saveTimer.current);
      pendingSave.current = null;
    }
    await db.deletePlugin(id);
    await updateSettings(await db.settings());
    models.current.get(id)?.dispose();
    models.current.delete(id);
    setDeleting(null);
    if (id === selected?.id) setSelectedId(null);
    reloadPlugins();
    dataChanged();
    notify(`${id} を削除しました。`);
  };

  /** Inserts a reference example at the caret, indented like the caret's line. */
  const insertExample = (code: string) => {
    const instance = editor.current;
    const model = instance?.getModel();
    const selection = instance?.getSelection();
    if (!instance || !model || !selection) return;
    const indent = /^\s*/.exec(model.getLineContent(selection.startLineNumber))?.[0] ?? '';
    const text = code.split('\n').map((line, i) => (i === 0 || !line ? line : indent + line)).join('\n');
    instance.pushUndoStop();
    instance.executeEdits('api-reference', [{ range: selection, text, forceMoveMarkers: true }]);
    instance.pushUndoStop();
    instance.focus();
  };

  const copyExample = (code: string) => {
    navigator.clipboard.writeText(code).then(() => notify('コピーしました。'), () => notify('クリップボードに書き込めませんでした。', 'error'));
  };

  const selectTab = (tab: BottomTab) =>
    patchLayout(layout.tab === tab && !layout.bottomCollapsed ? { bottomCollapsed: true } : { tab, bottomCollapsed: false });

  // Effective pane sizes: stored sizes, fitted to the space available now.
  const sideMax = workspace.size.width ? workspace.size.width - BAR - EDITOR_MIN_WIDTH : Infinity;
  const sideWidth = clamp(layout.side, SIDE_MIN, sideMax);
  const listMax = side.size.height ? side.size.height - BAR - REFERENCE_MIN : 600;
  const listHeight = clamp(layout.list, LIST_MIN, listMax);
  const bottomMax = center.size.height ? center.size.height - BAR - EDITOR_MIN_HEIGHT : 600;
  const bottomHeight = clamp(layout.bottom, BOTTOM_MIN, bottomMax);

  // The form shows the stored record until the person edits it.
  const form = meta && meta.id === selected?.id ? meta : selected;
  const editMeta = (patch: Partial<PluginRecord>) => {
    setMeta(m => (selected ? { ...(m && m.id === selected.id ? m : selected), ...patch } : m));
    setMetaDirty(true);
  };

  const errors = markers?.filter(m => m.severity === 'Error').length ?? 0;
  const warnings = (markers?.length ?? 0) - errors;

  const kind = selected ? kindOf(selected) : 'board';
  // The line-run tab belongs to a line-unit Deduction; the result shown is this plugin's.
  const shownLineRun = lineRun && lineRun.pluginId === selected?.id ? lineRun : null;
  const lineStatus = shownLineRun?.kind === 'done' ? shownLineRun.run.result.status : undefined;
  const tabs: { id: BottomTab; label: string; badge?: string; tone?: string }[] = [
    { id: 'diagnostics', label: 'コード診断', badge: markers === null ? '…' : String(errors + warnings), tone: errors ? 'error' : warnings ? 'warn' : 'ok' },
    { id: 'info', label: 'プラグイン情報', badge: metaDirty ? '未保存' : undefined, tone: metaDirty ? 'warn' : undefined },
    ...(kind === 'line' ? [{
      id: 'line' as const, label: 'ラインの実行',
      badge: shownLineRun?.kind === 'busy' ? '…' : shownLineRun?.kind === 'error' ? '失敗' : lineStatus,
      tone: shownLineRun?.kind === 'error' ? 'error' : lineStatus === 'SOLVED' ? 'ok' : lineStatus === 'STALLED' ? 'warn' : lineStatus ? 'error' : undefined,
    }] : []),
  ];
  const tab: BottomTab = layout.tab === 'line' && kind !== 'line' ? 'diagnostics' : layout.tab;
  const chosenLine = linePuzzles?.find(p => p.id === linePuzzleId) ?? linePuzzles?.[0];
  const lineBlocked = !selected?.build ? 'コンパイルすると実行できます。'
    : !chosenLine ? '「問題」でラインの問題を作成してください。'
    : run.active ? '推論の実行中は使えません（実行を終えるかリセットしてください）。'
    : !executionReady ? '実行 Worker を準備中です。' : '';

  return (
    <section className="page studio">
      <div
        ref={workspace.ref}
        className="studio-workspace"
        style={{ gridTemplateColumns: `${sideWidth}px ${BAR}px minmax(0, 1fr)` }}
      >
        <div ref={side.ref} id="studio-side" className="studio-side">
          <PluginExplorer
            plugins={plugins} folders={settings.folders} selectedId={selected?.id ?? null} targetFolder={targetFolder}
            onSelect={setSelectedId} onSelectFolder={setTargetFolder} onCreate={() => setCreatingOpen(true)} onCreateFolder={() => setCreatingFolder(true)}
            onDelete={requestDelete} onDeleteFolder={deleteFolder} onMove={move} style={{ height: listHeight }}
          />
          <Divider
            orientation="horizontal" label="プラグイン一覧と API リファレンスの境界" controls="studio-list" pane="before"
            size={listHeight} min={LIST_MIN} max={listMax} defaultSize={DEFAULT_LAYOUT.list}
            sizeAt={y => y - (side.element.current?.getBoundingClientRect().top ?? 0)}
            onResize={list => patchLayout({ list })}
          />
          <aside id="studio-reference" className="studio-reference" aria-label="API リファレンス">
            <ApiReference
              kind={kind} cursor={cursorSymbol} target={referenceTarget}
              follow={layout.follow} onFollowChange={follow => patchLayout({ follow })}
              onInsert={selected ? insertExample : undefined} onCopy={copyExample}
            />
          </aside>
        </div>
        <Divider
          orientation="vertical" label="サイドバー（一覧と API リファレンス）の幅" controls="studio-side" pane="before"
          size={sideWidth} min={SIDE_MIN} max={sideMax} defaultSize={DEFAULT_LAYOUT.side}
          sizeAt={x => x - (workspace.element.current?.getBoundingClientRect().left ?? 0)}
          onResize={side => patchLayout({ side })}
        />

        <div ref={center.ref} className="studio-center">
          {selected && form ? (
            <>
              <div className="code">
                <div className="editor-area">
                  <div ref={host} className="monaco" />
                  {savedNotice > 0 && (
                    <div key={savedNotice} className="save-notice" role="status" aria-live="polite" onAnimationEnd={() => setSavedNotice(0)}>
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.8 2.8L16.5 9.5" />
                      </svg>
                      <span>下書きは自動保存されています</span>
                    </div>
                  )}
                </div>
                <div className="actions">
                  <button className="primary" onClick={compile} disabled={!compilerReady || compileState.kind === 'busy'}>コンパイル</button>
                  <button onClick={() => { editor.current?.focus(); editor.current?.trigger('button', 'editor.action.triggerSuggest', {}); }} disabled={!compilerReady}>補完</button>
                  <button onClick={() => { editor.current?.focus(); lookup.current(true); }} disabled={!compilerReady} title="カーソル位置の API をリファレンスで開きます">調べる <kbd>F1</kbd></button>
                  {kind === 'line' && (
                    <span className="line-run" role="group" aria-label="ラインの問題で実行">
                      <select aria-label="ラインの問題" value={chosenLine?.id ?? ''} onChange={e => setLinePuzzleId(e.target.value)} disabled={!linePuzzles?.length}>
                        {linePuzzles?.length
                          ? linePuzzles.map(p => <option key={p.id} value={p.id}>{p.title}（長さ {p.width} · ヒント {p.rowClues[0]?.join(' ') || '0'}）</option>)
                          : <option value="">ラインの問題がありません</option>}
                      </select>
                      <button onClick={runLine} disabled={!!lineBlocked || shownLineRun?.kind === 'busy'}
                        title={lineBlocked || '前回コンパイルしたコードで、選んだラインの問題を解きます。結果は下の「ラインの実行」タブに出ます'}>実行</button>
                    </span>
                  )}
                  <span className="muted">{compilerReady ? '' : 'コンパイラを準備中…'}</span>
                </div>
                <div className={`compile-state ${compileState.kind}`} role="status" data-testid="compile-state">
                  {compileState.kind === 'idle' ? null : compileState.message}
                </div>
              </div>

              <Divider
                orientation="horizontal" label="下の欄（診断・情報）の高さ" controls="studio-bottom" pane="after"
                size={bottomHeight} min={BOTTOM_MIN} max={bottomMax} defaultSize={DEFAULT_LAYOUT.bottom} fold={{ collapsed: layout.bottomCollapsed, below: COLLAPSE_AT, onCollapse: bottomCollapsed => patchLayout({ bottomCollapsed }) }}
                sizeAt={y => (center.element.current?.getBoundingClientRect().bottom ?? 0) - y}
                onResize={bottom => patchLayout({ bottom })}
              />

              <section id="studio-bottom" className={`studio-bottom${layout.bottomCollapsed ? ' collapsed' : ''}`} style={layout.bottomCollapsed ? undefined : { height: bottomHeight }}>
                <div className="bottom-tabs" role="tablist" aria-label="エディタの下の欄">
                  {tabs.map(item => (
                    <button key={item.id} type="button" role="tab" id={`tab-${item.id}`} aria-controls="studio-bottom-panel"
                      aria-selected={tab === item.id && !layout.bottomCollapsed} onClick={() => selectTab(item.id)}>
                      {item.label}{item.badge !== undefined && <span className={`count ${item.tone ?? ''}`}>{item.badge}</span>}
                    </button>
                  ))}
                  <button type="button" className="fold" onClick={() => patchLayout({ bottomCollapsed: !layout.bottomCollapsed })}
                    aria-label={layout.bottomCollapsed ? '下の欄を開く' : '下の欄を折りたたむ'} title={layout.bottomCollapsed ? '開く' : '折りたたむ'}>
                    {layout.bottomCollapsed ? '▴' : '▾'}
                  </button>
                </div>
                {!layout.bottomCollapsed && (
                  <div className="bottom-body" role="tabpanel" id="studio-bottom-panel" aria-labelledby={`tab-${tab}`}>
                    {tab === 'diagnostics' && (
                      <div className="diagnostics" data-testid="diagnostics" aria-label="コード診断">
                        <p className="muted">{markers === null ? '解析中…' : `エラー ${errors} · 警告 ${warnings}`}</p>
                        {markers !== null && markers.length === 0 && <p className="ok">エラー・警告なし</p>}
                        {markers?.map((m, i) => (
                          <button key={i} className={`diagnostic ${m.severity}`} onClick={() => {
                            editor.current?.setPosition({ lineNumber: m.line, column: m.column });
                            editor.current?.revealLineInCenter(m.line);
                            editor.current?.focus();
                          }}>{m.line} 行 {m.column} 列 · {m.id} {m.message}</button>
                        ))}
                      </div>
                    )}

                    {tab === 'line' && (
                      shownLineRun?.kind === 'done' ? <LineRunView run={shownLineRun.run} cellSize={Math.max(settings.cellSize, 24)} />
                        : shownLineRun?.kind === 'busy' ? <p className="muted" role="status">実行中…</p>
                        : shownLineRun?.kind === 'error' ? <p className="error" role="alert" data-testid="line-run-error">実行できませんでした: {shownLineRun.message}</p>
                        : <p className="muted">エディタの下でラインの問題を選んで「実行」を押すと、前回コンパイルしたコードでそのラインを解き、手ごとの書込みと理由をここに表示します。</p>
                    )}

                    {tab === 'info' && (
                      <div aria-label="プラグイン情報">
                        <dl className="summary plugin-feature" data-testid="plugin-feature">
                          <dt>特徴</dt>
                          <dd>{selected.build
                            ? selected.build.description ?? <span className="muted">（なし）</span>
                            : <span className="muted">コンパイルすると、<code>Describe()</code> が返す文字列がここに出ます。</span>}</dd>
                        </dl>
                        <div className="form-grid">
                          <Field label="フォルダー" hint="変えるとすぐに移動します（一覧でドラッグしても移動できます）">
                            <select aria-label="プラグインのフォルダー" value={selected.folder} onChange={e => move(selected.id, e.target.value)}>
                              <option value="">（最上位）</option>
                              {folders.map(f => <option key={f} value={f}>{f}</option>)}
                            </select>
                          </Field>
                          <Field label="由来">
                            <select value={form.origin} onChange={e => editMeta({ origin: e.target.value as Origin })}>
                              {Object.entries(origins).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                            </select>
                          </Field>
                          <Field label="習得度">
                            <select value={form.mastery} onChange={e => editMeta({ mastery: e.target.value })}>
                              {masteryLevels.map(m => <option key={m}>{m}</option>)}
                            </select>
                          </Field>
                        </div>
                        <Field label="根拠（なぜ正しいか・紙とペンでの考え方）"><textarea rows={3} value={form.rationale} onChange={e => editMeta({ rationale: e.target.value })} /></Field>
                        <Field label="メモ"><textarea rows={2} value={form.notes} onChange={e => editMeta({ notes: e.target.value })} /></Field>
                        <div className="toolbar">
                          <button className="primary" onClick={saveMeta} disabled={!metaDirty}>情報を保存</button>
                          <button className="danger" onClick={() => requestDelete(selected.id)}>プラグインを削除</button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </>
          ) : (
            plugins && <Empty>左の一覧からプラグインを選ぶか、一覧の上の「新しいプラグイン」アイコンから作成してください。</Empty>
          )}
        </div>

      </div>
      {deleting && (
        <ConfirmDialog title="プラグインを削除" confirmLabel="削除" danger onConfirm={() => remove(deleting.id)} onCancel={() => setDeleting(null)}>
          <p><code>{fileName(deleting.id)}</code> を削除しますか？</p>
          <p className="muted">
            ソース{deleting.build ? 'とコンパイル済みのコード' : ''}を削除します。元に戻せません。
            実行の設定（推論の並び・完成判定・選択戦略）からも外れます。実行記録は残ります。
          </p>
        </ConfirmDialog>
      )}
      {creatingOpen && (
        <NewPluginDialog
          folder={targetFolder} folders={folders}
          existing={new Set(sorted.map(p => p.id))} onCreate={create} onClose={() => setCreatingOpen(false)}
        />
      )}
      {creatingFolder && (
        <NewFolderDialog parent={targetFolder} folders={folders} onCreate={createFolder} onClose={() => setCreatingFolder(false)} />
      )}
    </section>
  );
}
