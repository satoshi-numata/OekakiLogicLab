// The studio's plugin list, shown as a file tree like the C/C++ Playground's explorer. Each plugin is one file named
// after its class (EdgeFill.cs). Folders are made and named by the person; a file is moved by dragging it onto a
// folder (or onto the empty part of the list for the top level). A file or folder is renamed in place, as in the
// Playground: its pencil button, a double click or F2 turns the name into a field; Return renames, Escape keeps the
// name. Folding is kept per viewer.
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { allFolders, baseName, fileName, joinPath, movedPath, parentOf } from '../files';
import { kindLabels, kindOf, type PluginRecord } from '../types';
import { Icon } from './Icon';

const FOLDED_KEY = 'oekaki-logic-lab.studio-explorer-folded';
const DRAG_TYPE = 'application/x-oekaki-plugin';

interface Folder { name: string; path: string; folders: Folder[]; files: PluginRecord[] }

function buildTree(plugins: PluginRecord[], made: string[]): Folder {
  const root: Folder = { name: '', path: '', folders: [], files: [] };
  const byPath = new Map<string, Folder>([['', root]]);
  for (const path of allFolders(made, plugins)) {
    const parent = byPath.get(path.split('/').slice(0, -1).join('/'))!;
    const folder: Folder = { name: baseName(path), path, folders: [], files: [] };
    parent.folders.push(folder);
    byPath.set(path, folder);
  }
  for (const plugin of plugins) byPath.get(plugin.folder ?? '')!.files.push(plugin);
  const sort = (folder: Folder) => {
    folder.folders.sort((a, b) => a.name.localeCompare(b.name));
    folder.files.sort((a, b) => a.id.localeCompare(b.id));
    folder.folders.forEach(sort);
  };
  sort(root);
  return root;
}

function loadFolded(): Set<string> {
  try {
    const stored = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]');
    return new Set(Array.isArray(stored) ? stored.filter((p): p is string => typeof p === 'string') : []);
  } catch {
    return new Set();
  }
}

// ---- Icons (Material Symbols, bundled inline: the app makes no requests to other origins) ----------------------
export const NewFileIcon = () => <Icon name="note_add" />;
const NewFolderIcon = () => <Icon name="create_new_folder" />;
const Chevron = () => <Icon name="keyboard_arrow_down" size={16} />;
const FolderIcon = ({ open }: { open: boolean }) => <Icon name={open ? 'folder_open' : 'folder'} />;
/** The C/C++ Playground's icon for .cpp files: Material Symbols Rounded "description". */
const SourceFileIcon = () => <Icon name="description" />;
/** A general class (no parent class): "data_object" ({ }). */
const ClassFileIcon = () => <Icon name="data_object" />;
const TrashIcon = () => <Icon name="delete" size={16} />;
const RenameIcon = () => <Icon name="edit" size={16} />;

interface Props {
  plugins: PluginRecord[] | undefined;
  /** Folders made in the explorer (folders holding a plugin are shown anyway). */
  folders: string[];
  selectedId: string | null;
  /** Where a new plugin or folder goes: the folder last chosen, or the open plugin's folder. */
  targetFolder: string;
  onSelect: (id: string) => void;
  onSelectFolder: (path: string) => void;
  onCreate: () => void;
  onCreateFolder: () => void;
  /** Asks to delete a plugin (the page confirms first). */
  onDelete: (id: string) => void;
  onDeleteFolder: (path: string) => void;
  onMove: (id: string, folder: string) => void;
  /** Why a plugin cannot be renamed to this class name, or null (shown under the field while typing). */
  fileNameError: (id: string, name: string) => string | null;
  /** Renames a plugin (the page says why when it cannot); resolves to whether it was renamed. */
  onRenameFile: (id: string, name: string) => Promise<boolean>;
  folderNameError: (path: string, name: string) => string | null;
  onRenameFolder: (path: string, name: string) => Promise<boolean>;
  style?: React.CSSProperties;
}

/** The file or folder whose name is being edited. */
type Renaming = { kind: 'file'; id: string } | { kind: 'folder'; path: string };

export function PluginExplorer(props: Props) {
  const { plugins, folders, selectedId, targetFolder, onSelect, onSelectFolder, onCreate, onCreateFolder, onDelete, onDeleteFolder, onMove, style } = props;
  const tree = useMemo(() => buildTree(plugins ?? [], folders), [plugins, folders]);
  const [folded, setFolded] = useState(loadFolded);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<Renaming | null>(null);
  const list = useRef<HTMLUListElement>(null);

  /** Ends the editing of a name and puts the keyboard focus back on the row (found by its new name). */
  const endRename = (selector: string | null) => {
    setRenaming(null);
    if (selector) requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(selector)?.focus());
  };
  const renameFile = async (id: string, name: string) => {
    const renamed = await props.onRenameFile(id, name);
    endRename(`[data-plugin-id="${CSS.escape(renamed ? name : id)}"]`);
  };
  const renameFolder = async (path: string, name: string) => {
    const to = joinPath(parentOf(path), name);
    const renamed = await props.onRenameFolder(path, name);
    // The folding follows the folder (and its subfolders) to the new name.
    if (renamed && to !== path) setFolded(f => new Set([...f].map(p => movedPath(p, path, to))));
    endRename(`[data-folder="${CSS.escape(renamed ? to : path)}"]`);
  };
  /** F2 on a row starts renaming it (as in VS Code). */
  const renameKey = (start: Renaming) => (e: KeyboardEvent) => {
    if (e.key !== 'F2') return;
    e.preventDefault();
    setRenaming(start);
  };

  useEffect(() => {
    try { localStorage.setItem(FOLDED_KEY, JSON.stringify([...folded])); } catch { /* a per-viewer convenience */ }
  }, [folded]);

  // Keep the selected plugin visible: open the folders it is in.
  const selectedFolder = plugins?.find(p => p.id === selectedId)?.folder ?? '';
  useEffect(() => {
    if (!selectedFolder) return;
    const parts = selectedFolder.split('/');
    const ancestors = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
    setFolded(f => (ancestors.some(a => f.has(a)) ? new Set([...f].filter(p => !ancestors.includes(p))) : f));
  }, [selectedId, selectedFolder]);

  const toggle = (path: string) => setFolded(f => {
    const next = new Set(f);
    if (next.has(path)) next.delete(path); else next.add(path);
    return next;
  });

  // Drag a file onto a folder row (or the list's empty part for the top level) to move it.
  const dropProps = (path: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      setDropTarget(path);
    },
    onDragLeave: (e: DragEvent) => { e.stopPropagation(); setDropTarget(t => (t === path ? null : t)); },
    onDrop: (e: DragEvent) => {
      const id = e.dataTransfer.getData(DRAG_TYPE);
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(null);
      onMove(id, path);
    },
  });

  const indent = (depth: number) => ({ paddingLeft: 10 + depth * 14 });

  const renderFolder = (folder: Folder, depth: number): React.ReactNode => (
    <>
      {folder.folders.map(child => {
        const open = !folded.has(child.path);
        const empty = child.folders.length === 0 && child.files.length === 0;
        const editing = renaming?.kind === 'folder' && renaming.path === child.path;
        return (
          <li key={child.path} role="none" className="tree-folder">
            {editing ? (
              <div className="tree-row is-folder is-renaming" style={indent(depth)}>
                <span className={`tree-chevron${open ? '' : ' folded'}`}><Chevron /></span>
                <span className="tree-folder-icon"><FolderIcon open={open} /></span>
                <RenameField initial={child.name} label={`フォルダー ${child.path} の新しい名前`}
                  error={name => props.folderNameError(child.path, name)}
                  onCommit={name => renameFolder(child.path, name)} onCancel={() => endRename(`[data-folder="${CSS.escape(child.path)}"]`)} />
              </div>
            ) : (
              <button type="button" className={`tree-row is-folder${child.path === targetFolder ? ' is-target' : ''}${dropTarget === child.path ? ' is-drop' : ''}`}
                style={indent(depth)} aria-expanded={open} data-folder={child.path}
                onClick={() => { toggle(child.path); onSelectFolder(child.path); }} title={`${child.path}（${countFiles(child)} 個）`} {...dropProps(child.path)}
                // The double click's two clicks fold and unfold the folder: it ends as it was, with its name in a field.
                onDoubleClick={() => setRenaming({ kind: 'folder', path: child.path })} onKeyDown={renameKey({ kind: 'folder', path: child.path })}>
                <span className={`tree-chevron${open ? '' : ' folded'}`}><Chevron /></span>
                <span className="tree-folder-icon"><FolderIcon open={open} /></span>
                <span className="tree-name">{child.name}</span>
              </button>
            )}
            {!editing && (
              <button type="button" className="tree-rename" onClick={() => setRenaming({ kind: 'folder', path: child.path })}
                aria-label={`フォルダー ${child.path} の名前を変更`} title={`${child.name} の名前を変更`}>
                <RenameIcon />
              </button>
            )}
            {empty && !editing && (
              <button type="button" className="tree-delete" onClick={() => onDeleteFolder(child.path)}
                aria-label={`フォルダー ${child.path} を削除`} title={`${child.name} を削除`}>
                <TrashIcon />
              </button>
            )}
            {open && <ul role="group">{renderFolder(child, depth + 1)}</ul>}
          </li>
        );
      })}
      {folder.files.map(plugin => {
        const kind = kindOf(plugin);
        const name = fileName(plugin.id);
        const description = plugin.build?.description;
        if (renaming?.kind === 'file' && renaming.id === plugin.id) {
          return (
            <li key={plugin.id} role="none" className="tree-file">
              <div className="tree-row is-file is-renaming" style={indent(depth)} aria-current={plugin.id === selectedId ? 'true' : undefined}>
                <span className="tree-chevron" />
                <span className={`tree-file-icon${kind === 'class' ? ' is-class' : ''}`}>{kind === 'class' ? <ClassFileIcon /> : <SourceFileIcon />}</span>
                {/* The class name only: the file name is always the class name and .cs. */}
                <RenameField initial={plugin.id} suffix=".cs" label={`${name} の新しいクラス名`}
                  error={value => props.fileNameError(plugin.id, value)}
                  onCommit={value => renameFile(plugin.id, value)} onCancel={() => endRename(`[data-plugin-id="${CSS.escape(plugin.id)}"]`)} />
              </div>
            </li>
          );
        }
        return (
          <li key={plugin.id} role="none" className="tree-file">
            <button
              type="button" className="tree-row is-file" style={indent(depth)} data-plugin-id={plugin.id}
              aria-current={plugin.id === selectedId ? 'true' : undefined} onClick={() => onSelect(plugin.id)}
              onDoubleClick={() => setRenaming({ kind: 'file', id: plugin.id })} onKeyDown={renameKey({ kind: 'file', id: plugin.id })}
              draggable onDragStart={e => { e.dataTransfer.setData(DRAG_TYPE, plugin.id); e.dataTransfer.effectAllowed = 'move'; }}
              onDragEnd={() => setDropTarget(null)}
              title={`${name}${description ? `\n${description}` : ''}\n${kindLabels[kind]}${kind === 'class' ? '（プラグインと一緒にコンパイル）' : ` · ${plugin.build ? 'コンパイル済み' : '未コンパイル'}`}`}
            >
              <span className="tree-chevron" />
              <span className={`tree-file-icon${kind === 'class' ? ' is-class' : ''}`}>{kind === 'class' ? <ClassFileIcon /> : <SourceFileIcon />}</span>
              <span className="tree-name">{name}</span>
            </button>
            {/* Shown while the row is hovered or has the keyboard focus. */}
            <button type="button" className="tree-rename" onClick={() => setRenaming({ kind: 'file', id: plugin.id })}
              aria-label={`${name} の名前を変更`} title={`${name} の名前を変更`}>
              <RenameIcon />
            </button>
            <button type="button" className="tree-delete" onClick={() => onDelete(plugin.id)}
              aria-label={`${name} を削除`} title={`${name} を削除`}>
              <TrashIcon />
            </button>
          </li>
        );
      })}
    </>
  );

  return (
    <nav id="studio-list" className="explorer" aria-label="プラグインの一覧" style={style}>
      <div className="explorer-head">
        <span className="explorer-title">プラグイン{plugins && <small>{plugins.length}</small>}</span>
        <button type="button" className="icon-button" onClick={onCreate} aria-label="新しいプラグイン" title={`新しいプラグインを作成（${targetFolder || '最上位'}）`}>
          <NewFileIcon />
        </button>
        <button type="button" className="icon-button" onClick={onCreateFolder} aria-label="新しいフォルダー" title={`新しいフォルダーを作成（${targetFolder || '最上位'}）`}>
          <NewFolderIcon />
        </button>
      </div>
      <ul ref={list} className={`tree${dropTarget === '' ? ' is-drop' : ''}`} role="list" {...dropProps('')}
        onClick={e => { if (e.target === e.currentTarget) onSelectFolder(''); }}>
        {renderFolder(tree, 0)}
      </ul>
      {plugins && plugins.length === 0 && (
        <p className="explorer-empty">プラグインがありません。右上の <button type="button" className="icon-button inline" onClick={onCreate} aria-label="新しいプラグイン"><NewFileIcon /></button> から作成します。</p>
      )}
    </nav>
  );
}

/**
 * The field that edits a name in place of the row's name, as in the C/C++ Playground: the name is selected; Return
 * renames (not while the name cannot be used: why is shown under the field), Escape keeps the old name. Leaving the
 * field renames too, or keeps the old name when the new one cannot be used (the page then says why).
 */
function RenameField({ initial, suffix, label, error, onCommit, onCancel }: {
  initial: string;
  /** Text after the field that is not part of the name (.cs). */
  suffix?: string;
  label: string;
  error: (name: string) => string | null;
  onCommit: (name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const problem = error(value);
  const finish = (rename: boolean) => {
    if (finished.current) return;
    finished.current = true;
    if (rename && value !== initial) void onCommit(value);
    else onCancel();
  };
  return (
    <span className="tree-rename-field">
      <span className="tree-rename-line">
        <input ref={input} value={value} onChange={e => setValue(e.target.value)} aria-label={label}
          aria-invalid={problem ? true : undefined} spellCheck={false} autoComplete="off"
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              e.preventDefault();
              if (!problem) finish(true);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              finish(false);
            }
          }}
          onBlur={() => finish(true)} onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} />
        {suffix && <span className="tree-rename-suffix">{suffix}</span>}
      </span>
      {problem && <small className="tree-rename-error" role="alert">{problem}</small>}
    </span>
  );
}

function countFiles(folder: Folder): number {
  return folder.files.length + folder.folders.reduce((n, f) => n + countFiles(f), 0);
}
