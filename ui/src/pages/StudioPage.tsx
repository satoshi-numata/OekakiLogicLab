import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Empty, useApp, useData, useWorker } from '../app';
import type { Marker } from '../dotnet';
import { now, puzzleJson } from '../model';
import { buildPlugin, checkClass, classSources, needsBuild } from '../pluginBuild';
import { applyEditorSettings, editorOptions, formatOnPaste, monaco, setClassesProvider, setMarkers } from '../monaco';
import { rubberBand } from '../rubberBand';
import { useEditorSettings } from '../editorSettings';
import { pluginTemplate } from '../samples';
import { isClassFile, kindLabels, kindOf, puzzleKindOf, roleOfKind, type FileKind, type PluginBuild, type PluginRecord } from '../types';
import { LineRunView, type LineRun } from '../components/LineRunView';
import { Divider } from '../components/Divider';
import { PluginExplorer } from '../components/PluginExplorer';
import { NewFolderDialog } from '../components/NewFolderDialog';
import { allFolders, baseName, classNameError, fileName, folderNameError, joinPath, movedPath, parentOf, renameClass, simpleName } from '../files';
import { identifierRanges } from '../outline';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { NewPluginDialog, type NewPlugin } from '../components/NewPluginDialog';
import { ApiReference, type CursorSymbol, type ReferenceTarget } from '../components/ApiReference';
import { JumpMenu } from '../components/JumpMenu';
import { EditorSettingsMenu } from '../components/EditorSettingsMenu';
import { Icon, type IconName } from '../components/Icon';
import { resolve, typeNames } from '../reference/apiReference';

// ---- Pane layout (per viewer, kept in localStorage) ----------------------------------------------
type BottomTab = 'diagnostics' | 'line';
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

/** The plugin open in the editor, so a reload opens it again (per viewer). */
const SELECTED_KEY = 'oekaki-logic-lab.studio-selected';
function loadSelected(): string | null {
  try { return localStorage.getItem(SELECTED_KEY); } catch { return null; }
}

function loadLayout(): StudioLayout {
  try {
    const stored = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}') as Partial<StudioLayout>;
    const layout = { ...DEFAULT_LAYOUT };
    for (const key of Object.keys(DEFAULT_LAYOUT) as (keyof StudioLayout)[])
      if (typeof stored[key] === typeof DEFAULT_LAYOUT[key] && (typeof stored[key] !== 'number' || Number.isFinite(stored[key]))) (layout as Record<string, unknown>)[key] = stored[key];
    if (!['diagnostics', 'line'].includes(layout.tab)) layout.tab = 'diagnostics';
    return layout;
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

/** The ビルド and 実行 shortcuts as this platform writes them. */
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const shortcutLabel = isMac ? '⌘B' : 'Ctrl+B';
const runShortcutLabel = isMac ? '⌘↩' : 'Ctrl+Enter';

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
  // The line puzzle for 実行: the one chosen last time (kept in the settings across reloads), else the first.
  const [linePuzzleId, setLinePuzzleId] = useState(settings.lastLinePuzzleId ?? '');
  const chooseLinePuzzle = (id: string) => {
    setLinePuzzleId(id);
    void updateSettings({ lastLinePuzzleId: id });
  };
  const [lineRun, setLineRun] = useState<LineRunState | null>(null);
  const [plugins, reloadPlugins] = useData(() => db.all('plugins'), []);
  // The plugin to open: the one the link names (?id=), else the one open last time (kept across reloads).
  const [selectedId, setSelectedId] = useState<string | null>(() => params.get('id') ?? loadSelected());
  useEffect(() => {
    if (!selectedId) return;
    try { localStorage.setItem(SELECTED_KEY, selectedId); } catch { /* a per-viewer convenience: ignore blocked storage */ }
    // Opened from a link to another plugin: drop the ?id= so a reload keeps this choice (no hashchange, no re-route).
    const linked = new URLSearchParams(location.hash.split('?')[1] ?? '').get('id');
    if (linked !== null && linked !== selectedId) history.replaceState(history.state, '', '#/studio');
  }, [selectedId]);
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

  // The API symbol at the caret, named by Roslyn. `explicit` (F1) opens the reference at that entry. Only the latest
  // lookup is applied: an earlier one answering late would change the cursor card while the reference scrolls.
  const lookup = useRef<(explicit: boolean) => Promise<void>>(async () => undefined);
  const lookupSeq = useRef(0);
  /** What Cmd/Ctrl+B does: the same as pressing the ビルド button when it is enabled. */
  const buildShortcut = useRef<() => void>(() => undefined);
  /** What Cmd/Ctrl+Return does: presses the 実行 button when it is enabled; null when there is no 実行 button. */
  const runShortcut = useRef<(() => void) | null>(null);
  /** The editor, for the jump menu (which follows its model, content and caret). */
  const [editorInstance, setEditorInstance] = useState<monaco.editor.IStandaloneCodeEditor | null>(null);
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
    const seq = ++lookupSeq.current;
    try {
      const symbol = await compiler.symbolAt(model.getValue(), model.getOffsetAt(position), classesFor(selected?.id));
      if (seq !== lookupSeq.current || model.isDisposed() || (!explicit && model.getVersionId() !== version)) return;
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
  // An open plugin that was just renamed is found by its new ID as soon as the list is read again, so the editor (and
  // the model's undo history) stays: it is made again whenever no plugin is open.
  const renamedTo = useRef(new Map<string, string>());
  const selected = sorted.find(p => p.id === selectedId) ?? sorted.find(p => p.id === renamedTo.current.get(selectedId ?? '')) ?? null;
  if (selected) creating.current = false;
  useEffect(() => {
    if (!selected || selected.id === selectedId) return;
    renamedTo.current.clear();
    setSelectedId(selected.id);
  }, [selected, selectedId]);

  useEffect(() => {
    // Pick the first plugin when none is chosen, or when the chosen one no longer exists.
    if (plugins && sorted.length && (!selectedId || (!selected && !creating.current))) setSelectedId(sorted[0].id);
  }, [plugins, selected, selectedId, sorted]);

  const folders = useMemo(() => allFolders(settings.folders, plugins ?? []), [settings.folders, plugins]);

  /**
   * The general classes compiled with the file `id` (every one but itself), with the text open in the editor, so the
   * editor's checks, completion and reference know them as the build will.
   */
  const classesFor = (id: string | undefined) =>
    classSources(sorted.map(p => ({ ...p, draft: models.current.get(p.id)?.getValue() ?? p.draft })), id);
  const classesForRef = useRef(classesFor);
  classesForRef.current = classesFor;
  /** Gives a file the kind its source says (set below, where it is defined); the files whose kind is being changed. */
  const applyKindRef = useRef<(id: string, kind: FileKind) => Promise<void>>(async () => {});
  const applyingKind = useRef(new Set<string>());
  useEffect(() => {
    setClassesProvider(model => classesForRef.current([...models.current].find(([, m]) => m === model)?.[0]));
    return () => setClassesProvider(() => []);
  }, []);

  useEffect(() => {
    setCompileState({ kind: 'idle' });
    if (selected) setTargetFolder(selected.folder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  // ---- Editor lifetime ----------------------------------------------------------------------
  useEffect(() => {
    if (!host.current) return;
    const instance = monaco.editor.create(host.current, { ...editorOptions, ariaLabel: 'C# プラグインエディタ', model: null });
    editor.current = instance;
    setEditorInstance(instance);
    const owned = models.current;
    let cursorTimer: number | undefined;
    instance.addAction({
      id: 'oekaki.api-reference', label: 'API リファレンスで調べる', keybindings: [monaco.KeyCode.F1],
      run: () => { clearTimeout(cursorTimer); return lookup.current(true); },
    });
    instance.onDidChangeCursorPosition(() => {
      clearTimeout(cursorTimer);
      cursorTimer = window.setTimeout(() => lookup.current(false), 250);
    });
    formatOnPaste(instance);
    const bounce = rubberBand(instance);
    return () => {
      bounce.dispose();
      clearTimeout(cursorTimer);
      clearTimeout(saveTimer.current);
      clearTimeout(diagnoseTimer.current);
      pendingSave.current?.();
      instance.dispose();
      for (const model of owned.values()) model.dispose();
      owned.clear();
      editor.current = null;
      setEditorInstance(null);
    };
  }, [selected !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  // The editor settings (the ⚙ button right of the jump menu) apply at once, to this editor and the next.
  const editorSettings = useEditorSettings();
  useEffect(() => {
    if (!editorInstance) return;
    const applied = applyEditorSettings(editorInstance, editorSettings);
    return () => applied.dispose();
  }, [editorInstance, editorSettings]);

  // Cmd/Ctrl+S: drafts save themselves, so instead of the browser's "save page" write any pending draft now and
  // briefly say so at the editor's bottom right (as the C/C++ Playground does). Pressing again restarts the notice.
  // Cmd/Ctrl+B presses the ビルド button, wherever the focus is on this page. Cmd/Ctrl+Return presses the 実行 button
  // (line-unit Deductions only); there it is kept from the editor, which would otherwise insert a line below.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === 'enter' && runShortcut.current && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        runShortcut.current();
        return;
      }
      if (key === 'b') {
        event.preventDefault();
        buildShortcut.current();
        return;
      }
      if (key !== 's') return;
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
        const id = [...models.current].find(([, m]) => m === model)?.[0];
        const result = await compiler.diagnose(model.getValue(), classesForRef.current(id), id ?? '');
        if (model.isDisposed() || version !== model.getVersionId()) return;
        setMarkers(model, result.markers);
        if (editor.current?.getModel() === model) setMarkerList(result.markers);
        // The kind follows the source's parent class.
        if (id && result.kind) void applyKindRef.current(id, result.kind);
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
      // A renamed plugin keeps its model (and its undo history) under the old file name: a new plugin given that
      // name gets a free one.
      const path = (n: number) => monaco.Uri.parse(`file:///plugins/${encodeURIComponent(selected.id)}${n > 1 ? `-${n}` : ''}.cs`);
      let n = 1;
      while (monaco.editor.getModel(path(n))) n++;
      model = monaco.editor.createModel(selected.draft, 'csharp', path(n));
      const target = model;
      model.onDidChangeContent(() => {
        clearTimeout(saveTimer.current);
        const save = async () => {
          pendingSave.current = null;
          const draft = target.getValue(); // read now: the model may be disposed before the write
          // The plugin the model belongs to now (renaming the file changes its ID); none once it is deleted.
          const id = [...models.current].find(([, m]) => m === target)?.[0];
          if (!id) return;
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
    setMarkerList(null);
    diagnose(model);
  }, [selected?.id, diagnose]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentModel = () => (selected ? models.current.get(selected.id) ?? null : null);

  // The explorer shows which file is open; screen readers hear it, and its kind (which follows the source), from the editor itself.
  const selectedKind = selected ? kindOf(selected) : null;
  useEffect(() => {
    if (selected && selectedKind) editor.current?.updateOptions({ ariaLabel: `C# プラグインエディタ（${selected.id}.cs・${kindLabels[selectedKind]}）` });
  }, [selected?.id, selectedKind]); // eslint-disable-line react-hooks/exhaustive-deps

  // The open file is checked again when the general classes come or go (a file made one, or one changed to or from
  // one), since they are compiled with it: a name they declare is found, or no longer found.
  const classIds = sorted.filter(isClassFile).map(p => p.id).join('\n');
  useEffect(() => {
    const model = currentModel();
    if (model) diagnose(model);
  }, [classIds]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Actions ------------------------------------------------------------------------------
  const create = async (p: NewPlugin) => {
    if ((await db.all('plugins')).some(other => other.id.toLowerCase() === p.id.toLowerCase())) {
      notify(`${p.id} は既にあります。`, 'error');
      return;
    }
    const time = now();
    await db.put('plugins', {
      id: p.id, folder: p.folder,
      role: roleOfKind(p.kind), ...(p.kind === 'board' || p.kind === 'line' ? { unit: p.kind } : {}),
      draft: pluginTemplate(p.id, p.kind), draftUpdatedAt: time, createdAt: time,
    });
    creating.current = true;
    setCreatingOpen(false);
    setSelectedId(p.id);
    reloadPlugins();
    dataChanged();
  };

  /**
   * Builds the draft (pluginBuild.ts), even when it has not changed since the last build: the previous build and its
   * compiled code are deleted first, so a failed build leaves the plugin unbuilt and it cannot run until a build
   * succeeds. A live run in 実験広場 that uses this plugin is reset first, so no run goes on with code that is no longer
   * the latest. The result is shown at the top of the ビルド結果 tab, which opens. Returns the new build, or null. A general class is only compiled, to check it has no errors.
   */
  const compile = async (): Promise<PluginBuild | null> => {
    const model = currentModel();
    if (!selected || !model) return null;
    // Write the edits waiting to be saved (a general class's among them): the build reads the general classes as stored.
    clearTimeout(saveTimer.current);
    await pendingSave.current?.();
    patchLayout({ tab: 'diagnostics', bottomCollapsed: false });
    setCompileState({ kind: 'busy', message: 'コンパイル中…' });
    const source = model.getValue();
    try {
      // The kind follows the source: take the one its parent class says before building.
      const { kind: sourceKind } = await compiler.diagnose(source, classesFor(selected.id), selected.id);
      if (sourceKind) await applyKind(selected.id, sourceKind);
      // A general class is compiled only to check it: it keeps no code of its own.
      if (isClassFile(await db.get('plugins', selected.id) ?? selected)) {
        const outcome = await checkClass({ db, compiler }, selected.id, source);
        if (outcome.markers) {
          if (!model.isDisposed() && model.getValue() === source) setMarkers(model, outcome.markers);
          setMarkerList(outcome.markers);
        }
        setCompileState(outcome.ok ? { kind: 'ok', message: outcome.message }
          : { kind: 'error', message: outcome.message, ...(outcome.compileErrors && outcome.markers ? { markers: outcome.markers } : {}) });
        return null;
      }
      const reset = await run.discardIfUsing(selected.id);
      const outcome = await buildPlugin({ db, compiler, exec, watchdogMs: settings.watchdogMs }, selected.id, source);
      if (outcome.markers) {
        if (!model.isDisposed() && model.getValue() === source) setMarkers(model, outcome.markers);
        setMarkerList(outcome.markers);
      }
      reloadPlugins();
      dataChanged();
      const resetNote = reset ? '（このプラグインを使っていた実験広場の推論はリセットしました）' : '';
      if (!outcome.ok) {
        setCompileState({ kind: 'error', message: outcome.message + resetNote, ...(outcome.compileErrors && outcome.markers ? { markers: outcome.markers } : {}) });
        return null;
      }
      // A Deduction built for the first time joins the end of the lineup.
      const { lineup } = await db.settings();
      if (outcome.build.role === 'deduction' && !lineup.some(e => e.pluginId === selected.id))
        await updateSettings({ lineup: [...lineup, { pluginId: selected.id, enabled: true }] });
      setCompileState({ kind: 'ok', message: `コンパイルしました。${resetNote}${outcome.describeError}` });
      return outcome.build;
    } catch (error) {
      setCompileState({ kind: 'error', message: String(error instanceof Error ? error.message : error) });
      return null;
    }
  };

  const classFile = selected ? isClassFile(selected) : false;
  const canBuild = compilerReady && compileState.kind !== 'busy';
  buildShortcut.current = () => { if (canBuild) void compile(); };

  /**
   * Runs a line-unit Deduction on the chosen line puzzle; the result goes to its own tab. When the source differs from
   * the last build (or there is none), it is compiled first, as ビルド does (the previous build and its code are deleted
   * before compiling); if that compile fails, nothing runs and the ビルド結果 tab shows why.
   */
  const runLine = async () => {
    const plugin = selected;
    const puzzle = linePuzzles?.find(p => p.id === linePuzzleId) ?? linePuzzles?.[0];
    if (!plugin || !puzzle) return;
    const source = () => models.current.get(plugin.id)?.getValue() ?? plugin.draft;
    setLineRun({ kind: 'busy', pluginId: plugin.id });
    let build = plugin.build ?? null;
    clearTimeout(saveTimer.current);
    await pendingSave.current?.();
    const fresh = await db.get('plugins', plugin.id) ?? plugin;
    if (!build || needsBuild(fresh, classSources(await db.all('plugins')), source())) {
      build = await compile();
      if (!build) {
        setLineRun({ kind: 'error', pluginId: plugin.id, message: 'コンパイルできなかったため、実行していません。「ビルド結果」タブを確認してください。' });
        return;
      }
    }
    patchLayout({ tab: 'line', bottomCollapsed: false });
    try {
      const artifact = await db.get('artifacts', build.artifactHash);
      if (!artifact) throw new Error('コンパイル済みのコードが見つかりません。コンパイルし直してください。');
      await exec.ensureLoaded([{ hash: artifact.hash, image: artifact.image, entryType: artifact.entryType }], settings.watchdogMs);
      const result = await exec.runLine({
        puzzle: JSON.parse(puzzleJson(puzzle)),
        plugin: { pluginId: plugin.id, artifactHash: build.artifactHash },
        limits: settings.limits,
      }, (settings.limits.runMs ?? 30_000) + settings.watchdogMs);
      setLineRun({ kind: 'done', pluginId: plugin.id, run: { puzzle, pluginId: plugin.id, result } });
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
    if (id === selected?.id) setTargetFolder(folder);
    reloadPlugins();
    dataChanged();
  };

  // ---- Renaming (inline in the explorer, as in the C/C++ Playground) ------------------------------------------------
  /** Why a plugin cannot be renamed to `name`, or null (the same name is no change). */
  const fileNameError = (id: string, name: string) =>
    name === id ? null : classNameError(name, sorted.filter(p => p.id !== id).map(p => p.id), typeNames);

  /**
   * Renames a plugin's file, which is its class name and ID. The class is renamed in the source too (as one edit in the
   * editor, which Cmd/Ctrl+Z takes back), and the run settings follow the new ID. The build is dropped, since it was
   * built from the old class name, so the next run or ビルド compiles it again; a live run in 実験広場 that uses the
   * plugin is reset first. Past run records keep the old name. Returns whether it was renamed.
   */
  const renameFile = async (id: string, name: string): Promise<boolean> => {
    if (name === id) return true;
    const error = fileNameError(id, name);
    if (error) {
      notify(error, 'error');
      return false;
    }
    const plugin = sorted.find(p => p.id === id);
    if (!plugin) return false;
    // Write the edits waiting to be saved, so the renamed draft starts from the latest text.
    clearTimeout(saveTimer.current);
    await pendingSave.current?.();
    const reset = await run.discardIfUsing(id);
    const model = models.current.get(id);
    const source = model && !model.isDisposed() ? model.getValue() : (await db.get('plugins', id))?.draft ?? plugin.draft;
    try {
      await db.renamePlugin(id, name, renameClass(source, id, name));
    } catch (e) {
      notify(`名前を変更できませんでした: ${e instanceof Error ? e.message : String(e)}`, 'error');
      return false;
    }
    if (model) {
      models.current.delete(id);
      models.current.set(name, model);
      // The same rename in the editor, as one undoable step (the caret stays where it was). Its save writes the same text.
      const edits = identifierRanges(model.getValue(), id).map(r => ({
        range: monaco.Range.fromPositions(model.getPositionAt(r.from), model.getPositionAt(r.to)), text: name,
      }));
      const instance = editor.current;
      if (edits.length && instance?.getModel() === model) {
        instance.pushUndoStop();
        instance.executeEdits('rename', edits);
        instance.pushUndoStop();
      } else if (edits.length) {
        model.pushStackElement();
        model.pushEditOperations(null, edits, () => null);
        model.pushStackElement();
      }
    }
    if (id === selected?.id) renamedTo.current.set(id, name);
    if (lineRun?.pluginId === id) setLineRun(null);
    await updateSettings(await db.settings());
    reloadPlugins();
    dataChanged();
    notify(`${fileName(id)} の名前を ${fileName(name)} に変更しました。${reset ? '（このプラグインを使っていた実験広場の推論はリセットしました）' : ''}`);
    return true;
  };

  /**
   * Gives the file `id` the kind its source's parent class says, as Roslyn finds it while checking the source and
   * before a build: the kind follows the code, so writing another parent class (or none, for a general class) changes
   * it. The source is not touched. A file that changes role loses its build (a live run in 実験広場 that uses the plugin
   * is reset first), and run settings the new kind does not fit let it go. Edits waiting to be saved are written first.
   */
  const applyKind = async (id: string, kind: FileKind) => {
    if (applyingKind.current.has(id)) return;
    applyingKind.current.add(id);
    try {
      if (id === selected?.id) {
        clearTimeout(saveTimer.current);
        await pendingSave.current?.();
      }
      const plugin = await db.get('plugins', id);
      if (!plugin || kindOf(plugin) === kind) return;
      // A file that changes role loses its build, so a live run that uses it is reset; a Deduction that only changes
      // its unit keeps its build until the next one.
      const reset = roleOfKind(kind) !== (plugin.role ?? 'deduction') && await run.discardIfUsing(id);
      await db.changeKind(id, kind);
      setLineRun(current => (current?.pluginId === id ? null : current));
      await updateSettings(await db.settings());
      reloadPlugins();
      dataChanged();
      notify(`${fileName(id)} の親クラスに合わせて、種類を ${kindLabels[kind]} にしました。`
        + (kind === 'class' ? 'ほかのプラグインから使えます。' : '')
        + (reset ? '（このプラグインを使っていた実験広場の推論はリセットしました）' : ''));
    } catch (e) {
      notify(`種類を変更できませんでした: ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      applyingKind.current.delete(id);
    }
  };
  applyKindRef.current = applyKind;

  /** Why the folder `path` cannot be renamed to `name`, or null (the same name is no change). */
  const folderRenameError = (path: string, name: string) =>
    name === baseName(path) ? null : folderNameError(name, parentOf(path), folders.filter(f => f !== path));

  /** Renames a folder; its subfolders and plugins move with it (the plugins keep their IDs). Returns whether it was renamed. */
  const renameFolder = async (path: string, name: string): Promise<boolean> => {
    if (name === baseName(path)) return true;
    const error = folderRenameError(path, name);
    if (error) {
      notify(error, 'error');
      return false;
    }
    const to = joinPath(parentOf(path), name);
    await db.renameFolder(path, to);
    await updateSettings(await db.settings());
    setTargetFolder(t => movedPath(t, path, to));
    reloadPlugins();
    dataChanged();
    return true;
  };

  /** Opens the confirmation for deleting a plugin (from the list's trash button). */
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

  // ---- The ビルド結果 tab: its text can be selected and copied ------------------------------------
  /**
   * Shows a result's place in the source: the range is selected and scrolled into view. A click leaves the focus in the
   * results (so a triple click or Cmd/Ctrl+A that follows selects text there); Enter or Space moves it to the editor.
   */
  const showMarker = (m: Marker, focus: boolean) => {
    const instance = editor.current;
    if (!instance) return;
    const range = { startLineNumber: m.line, startColumn: m.column, endLineNumber: m.endLine, endColumn: m.endColumn };
    instance.setSelection(range);
    instance.revealRangeInCenter(range);
    if (focus) instance.focus();
  };
  /** A triple click selects exactly the line (one result, the summary or the compile message) it is on. */
  const selectResultLine = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.detail < 3) return;
    const line = (e.target as Element).closest('.diagnostics > *');
    if (!line) return;
    e.preventDefault();
    window.getSelection()?.selectAllChildren(line);
  };
  /** Cmd/Ctrl+A in the results selects all of them (not the whole page). */
  const selectAllResults = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'a') return;
    e.preventDefault();
    window.getSelection()?.selectAllChildren(e.currentTarget);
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

  const errors = markers?.filter(m => m.severity === 'Error').length ?? 0;
  const warnings = (markers?.length ?? 0) - errors;

  const kind = selected ? kindOf(selected) : 'board';
  // The line-run tab belongs to a line-unit Deduction; the result shown is this plugin's.
  const shownLineRun = lineRun && lineRun.pluginId === selected?.id ? lineRun : null;
  const lineStatus = shownLineRun?.kind === 'done' ? shownLineRun.run.result.status : undefined;
  const tabs: { id: BottomTab; label: string; icon: IconName; badge?: string; tone?: string }[] = [
    { id: 'diagnostics', label: 'ビルド結果', icon: 'build', badge: markers === null ? '…' : String(errors + warnings), tone: errors ? 'error' : warnings ? 'warn' : 'ok' },
    ...(kind === 'line' ? [{
      id: 'line' as const, label: '実行結果', icon: 'play_circle' as const,
      badge: shownLineRun?.kind === 'busy' ? '…' : shownLineRun?.kind === 'error' ? '失敗' : lineStatus,
      tone: shownLineRun?.kind === 'error' ? 'error' : lineStatus === 'SOLVED' ? 'ok' : lineStatus === 'STALLED' ? 'warn' : lineStatus ? 'error' : undefined,
    }] : []),
  ];
  const tab: BottomTab = layout.tab === 'line' && kind !== 'line' ? 'diagnostics' : layout.tab;
  const chosenLine = linePuzzles?.find(p => p.id === linePuzzleId) ?? linePuzzles?.[0];
  const lineBlocked = !chosenLine ? '「問題」でラインの問題を作成してください。'
    : run.active ? '推論の実行中は使えません（実行を終えるかリセットしてください）。'
    : !compilerReady ? 'コンパイラを準備中です。'
    : !executionReady ? '実行 Worker を準備中です。' : '';
  const canRun = !lineBlocked && shownLineRun?.kind !== 'busy' && compileState.kind !== 'busy';
  runShortcut.current = selected && kind === 'line' ? () => { if (canRun) void runLine(); } : null;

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
            fileNameError={fileNameError} onRenameFile={renameFile} folderNameError={folderRenameError} onRenameFolder={renameFolder}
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
          {selected ? (
            <>
              <div className="code">
                <div className="actions">
                  <JumpMenu editor={editorInstance} />
                  <EditorSettingsMenu />
                  <span className="toolbar-end">
                    <span className="muted">{compilerReady ? '' : 'コンパイラを準備中…'}</span>
                    <button className="primary" onClick={compile} disabled={!canBuild} aria-label="ビルド" aria-keyshortcuts="Meta+B Control+B"
                      title={classFile ? `一般クラスをコンパイルして、エラーがないか確かめます（${shortcutLabel}）。プラグインをビルドするときにも一緒にコンパイルされます。`
                        : `ソースをコンパイルし、実行に使うコードにします（${shortcutLabel}）`}><Icon name="build" />ビルド <kbd>{shortcutLabel}</kbd></button>
                  </span>
                </div>
                <div className="editor-area">
                  <div ref={host} className="monaco" />
                  {savedNotice > 0 && (
                    <div key={savedNotice} className="save-notice" role="status" aria-live="polite" onAnimationEnd={() => setSavedNotice(0)}>
                      <Icon name="check_circle" size={16} />
                      <span>下書きは自動保存されています</span>
                    </div>
                  )}
                </div>
              </div>

              <Divider
                orientation="horizontal" label="下の欄（診断・情報）の高さ" controls="studio-bottom" pane="after"
                size={bottomHeight} min={BOTTOM_MIN} max={bottomMax} defaultSize={DEFAULT_LAYOUT.bottom} fold={{ collapsed: layout.bottomCollapsed, below: COLLAPSE_AT, onCollapse: bottomCollapsed => patchLayout({ bottomCollapsed }) }}
                sizeAt={y => (center.element.current?.getBoundingClientRect().bottom ?? 0) - y}
                onResize={bottom => patchLayout({ bottom })}
              />

              <section id="studio-bottom" className={`studio-bottom${layout.bottomCollapsed ? ' collapsed' : ''}`} style={layout.bottomCollapsed ? undefined : { height: bottomHeight }}>
                <div className="bottom-heading">
                  <div className="bottom-tabs" role="tablist" aria-label="エディタの下の欄">
                    {tabs.map(item => (
                      <button key={item.id} type="button" role="tab" id={`tab-${item.id}`} aria-controls="studio-bottom-panel"
                        aria-selected={tab === item.id && !layout.bottomCollapsed} onClick={() => selectTab(item.id)}>
                        <Icon name={item.icon} size={16} />{item.label}{item.badge !== undefined && <span className={`count ${item.tone ?? ''}`}>{item.badge}</span>}
                      </button>
                    ))}
                  </div>
                  {kind === 'line' && (
                    <div className="line-run" role="group" aria-label="ラインの問題で実行">
                      <label htmlFor="studio-line-puzzle">ラインの問題</label>
                      <select id="studio-line-puzzle" aria-label="ラインの問題" value={chosenLine?.id ?? ''}
                        title={chosenLine ? `${chosenLine.title}（長さ ${chosenLine.width} · ヒント ${chosenLine.rowClues[0]?.join(' ') || '0'}）` : undefined}
                        onChange={e => chooseLinePuzzle(e.target.value)} disabled={!linePuzzles?.length || shownLineRun?.kind === 'busy'}>
                        {linePuzzles?.length
                          ? linePuzzles.map(p => <option key={p.id} value={p.id}>{p.title}（長さ {p.width} · ヒント {p.rowClues[0]?.join(' ') || '0'}）</option>)
                          : <option value="">ラインの問題がありません</option>}
                      </select>
                      <button type="button" className="primary line-run-button" onClick={runLine} disabled={!canRun}
                        aria-label="実行" aria-keyshortcuts="Meta+Enter Control+Enter" aria-describedby={lineBlocked && tab === 'line' && !layout.bottomCollapsed ? 'line-run-hint' : undefined}
                        title={lineBlocked || `実行（${runShortcutLabel}）— ソースが変わっていれば、ビルドしてから解きます。`}>
                        <Icon name="play_arrow" size={22} />
                      </button>
                    </div>
                  )}
                  <button type="button" className="fold" onClick={() => patchLayout({ bottomCollapsed: !layout.bottomCollapsed })}
                    aria-label={layout.bottomCollapsed ? '下の欄を開く' : '下の欄を折りたたむ'} title={layout.bottomCollapsed ? '開く' : '折りたたむ'}>
                    <Icon name={layout.bottomCollapsed ? 'keyboard_arrow_up' : 'keyboard_arrow_down'} />
                  </button>
                </div>
                {!layout.bottomCollapsed && (
                  <div className="bottom-body" role="tabpanel" id="studio-bottom-panel" aria-labelledby={`tab-${tab}`}>
                    {tab === 'diagnostics' && (
                      <div className="diagnostics" data-testid="diagnostics" aria-label="ビルド結果" tabIndex={-1}
                        onMouseDown={selectResultLine} onKeyDown={selectAllResults}>
                        <p className={`compile-state ${compileState.kind}`} role="status" data-testid="compile-state">
                          {compileState.kind === 'idle' ? null : compileState.message}
                        </p>
                        <p className="muted">{markers === null ? '解析中…' : `エラー ${errors} · 警告 ${warnings}`}</p>
                        {markers !== null && markers.length === 0 && <p className="ok">エラー・警告なし</p>}
                        {markers?.map((m, i) => (
                          <div key={i} role="button" tabIndex={0} className={`diagnostic ${m.severity}`}
                            title="クリックでソースの該当箇所を示します（Enter でエディタへ移ります）"
                            onClick={e => { if (e.detail <= 1) showMarker(m, false); }}
                            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showMarker(m, true); } }}>
                            {m.line} 行 {m.column} 列 · {m.id} {m.message}
                          </div>
                        ))}
                      </div>
                    )}

                    {tab === 'line' && (
                      <>
                        {lineBlocked && <p id="line-run-hint" className="muted" role="status">{!chosenLine ? <><a href="#/puzzles">問題</a>でラインの問題を作成してください。</> : lineBlocked}</p>}
                        {shownLineRun?.kind === 'done' ? <LineRunView run={shownLineRun.run} cellSize={Math.max(settings.cellSize, 24)} />
                          : shownLineRun?.kind === 'busy' ? <p className="muted" role="status">実行中…</p>
                          : shownLineRun?.kind === 'error' ? <p className="error" role="alert" data-testid="line-run-error">実行できませんでした: {shownLineRun.message}</p>
                          : chosenLine && <p className="muted">ラインの問題を選び、▶ 実行（{runShortcutLabel}）で試せます。手ごとの書込みと理由をここに表示します。ソースが変わっていれば、自動でビルドします。</p>}
                      </>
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
