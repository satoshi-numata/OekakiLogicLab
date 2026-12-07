// The studio's plugin list, shown as a file tree like the C/C++ Playground's explorer. Each plugin is one file named
// after its class (EdgeFill.cs). Folders are made and named by the person; a file is moved by dragging it onto a
// folder (or onto the empty part of the list for the top level). Folding is kept per viewer.
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { allFolders, baseName, fileName } from '../files';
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
const TrashIcon = () => <Icon name="delete" size={16} />;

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
  style?: React.CSSProperties;
}

export function PluginExplorer(props: Props) {
  const { plugins, folders, selectedId, targetFolder, onSelect, onSelectFolder, onCreate, onCreateFolder, onDelete, onDeleteFolder, onMove, style } = props;
  const tree = useMemo(() => buildTree(plugins ?? [], folders), [plugins, folders]);
  const [folded, setFolded] = useState(loadFolded);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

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
        return (
          <li key={child.path} role="none" className="tree-folder">
            <button type="button" className={`tree-row is-folder${child.path === targetFolder ? ' is-target' : ''}${dropTarget === child.path ? ' is-drop' : ''}`}
              style={indent(depth)} aria-expanded={open} data-folder={child.path}
              onClick={() => { toggle(child.path); onSelectFolder(child.path); }} title={`${child.path}（${countFiles(child)} 個）`} {...dropProps(child.path)}>
              <span className={`tree-chevron${open ? '' : ' folded'}`}><Chevron /></span>
              <span className="tree-folder-icon"><FolderIcon open={open} /></span>
              <span className="tree-name">{child.name}</span>
            </button>
            {empty && (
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
        return (
          <li key={plugin.id} role="none" className="tree-file">
            <button
              type="button" className="tree-row is-file" style={indent(depth)} data-plugin-id={plugin.id}
              aria-current={plugin.id === selectedId ? 'true' : undefined} onClick={() => onSelect(plugin.id)}
              draggable onDragStart={e => { e.dataTransfer.setData(DRAG_TYPE, plugin.id); e.dataTransfer.effectAllowed = 'move'; }}
              onDragEnd={() => setDropTarget(null)}
              title={`${name}${description ? `\n${description}` : ''}\n${kindLabels[kind]} · ${plugin.build ? 'コンパイル済み' : '未コンパイル'}`}
            >
              <span className="tree-chevron" />
              <span className="tree-file-icon"><SourceFileIcon /></span>
              <span className="tree-name">{name}</span>
            </button>
            {/* Shown while the row is hovered or has the keyboard focus. */}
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
      <ul className={`tree${dropTarget === '' ? ' is-drop' : ''}`} role="list" {...dropProps('')}
        onClick={e => { if (e.target === e.currentTarget) onSelectFolder(''); }}>
        {renderFolder(tree, 0)}
      </ul>
      {plugins && plugins.length === 0 && (
        <p className="explorer-empty">プラグインがありません。右上の <button type="button" className="icon-button inline" onClick={onCreate} aria-label="新しいプラグイン"><NewFileIcon /></button> から作成します。</p>
      )}
    </nav>
  );
}

function countFiles(folder: Folder): number {
  return folder.files.length + folder.folders.reduce((n, f) => n + countFiles(f), 0);
}
