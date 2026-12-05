// The studio's plugin list, shown as a file tree like the C/C++ Playground's explorer: each dot-separated part of a
// plugin ID but the last is a folder (human.edge-fill → human/edge-fill.cs). Folders fold; the state is kept per viewer.
import { useEffect, useMemo, useState } from 'react';
import { kindLabels, kindOf, type Origin, type PluginKind, type PluginRecord } from '../types';

const FOLDED_KEY = 'oekaki-logic-lab.studio-explorer-folded';
const origins: Record<Origin, string> = { human: '人間', ai: 'AI', joint: '共同', fixture: 'テスト用' };
const folderHints: Record<string, string> = { human: '人間', ai: 'AI', test: 'テスト用', joint: '共同' };
/** Badges in the list: the two Deduction units, and the other two roles. */
const kindBadges: Record<PluginKind, string> = { board: '盤推論', line: '行推論', completion: '完成判定', strategy: '戦略' };

interface Folder { name: string; path: string; folders: Folder[]; files: PluginRecord[] }

function buildTree(plugins: PluginRecord[]): Folder {
  const root: Folder = { name: '', path: '', folders: [], files: [] };
  for (const plugin of plugins) {
    const parts = plugin.id.split('.');
    let folder = root;
    for (const part of parts.slice(0, -1)) {
      const path = folder.path ? `${folder.path}.${part}` : part;
      let child = folder.folders.find(f => f.name === part);
      if (!child) folder.folders.push(child = { name: part, path, folders: [], files: [] });
      folder = child;
    }
    folder.files.push(plugin);
  }
  const sort = (folder: Folder) => {
    folder.folders.sort((a, b) => a.name.localeCompare(b.name));
    folder.files.sort((a, b) => a.id.localeCompare(b.id));
    folder.folders.forEach(sort);
  };
  sort(root);
  return root;
}

const fileName = (id: string) => `${id.split('.').pop()}.cs`;

/** The folder part of a plugin ID ("human" for "human.edge-fill"). */
export const folderOf = (id: string) => id.split('.').slice(0, -1).join('.');

function loadFolded(): Set<string> {
  try {
    const stored = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]');
    return new Set(Array.isArray(stored) ? stored.filter((p): p is string => typeof p === 'string') : []);
  } catch {
    return new Set();
  }
}

// ---- Icons (inline SVG: the app makes no requests to other origins) ------------------------------
const svg = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
export const NewFileIcon = () => <svg {...svg}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M12 11v6M9 14h6" /></svg>;
const Chevron = () => <svg {...svg} width={14} height={14}><path d="m6 9 6 6 6-6" /></svg>;
const FolderIcon = ({ open }: { open: boolean }) => open
  ? <svg {...svg}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H7.5a2 2 0 0 0-1.9 1.4L3 19z" /><path d="M3 19 5.6 11.4A2 2 0 0 1 7.5 10H22l-2.6 7.6A2 2 0 0 1 17.5 19z" /></svg>
  : <svg {...svg}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>;
/**
 * The C/C++ Playground's icon for .cpp files: Material Symbols Rounded "description" (outlined, weight 400; Apache
 * License 2.0), drawn inline from its glyph outline instead of loading the icon font.
 */
const SourceFileIcon = () => (
  <svg width={18} height={18} viewBox="0 -960 960 960" fill="currentColor" aria-hidden>
    <path d="M360-240h240q17 0 28.5-11.5T640-280q0-17-11.5-28.5T600-320H360q-17 0-28.5 11.5T320-280q0 17 11.5 28.5T360-240Zm0-160h240q17 0 28.5-11.5T640-440q0-17-11.5-28.5T600-480H360q-17 0-28.5 11.5T320-440q0 17 11.5 28.5T360-400ZM240-80q-33 0-56.5-23.5T160-160v-640q0-33 23.5-56.5T240-880h287q16 0 30.5 6t25.5 17l194 194q11 11 17 25.5t6 30.5v447q0 33-23.5 56.5T720-80H240Zm280-560v-160H240v640h480v-440H560q-17 0-28.5-11.5T520-640ZM240-800v200-200 640-640Z" />
  </svg>
);
const TrashIcon = () => <svg {...svg} width={15} height={15}><path d="M4 7h16" /><path d="M10 11v6M14 11v6" /><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" /><path d="M9 7V4h6v3" /></svg>;

interface Props {
  plugins: PluginRecord[] | undefined;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate: () => void;
  /** Asks to delete a plugin (the page confirms first). */
  onDelete: (id: string) => void;
  style?: React.CSSProperties;
}

export function PluginExplorer({ plugins, selectedId, onSelect, onCreate, onDelete, style }: Props) {
  const tree = useMemo(() => buildTree(plugins ?? []), [plugins]);
  const [folded, setFolded] = useState(loadFolded);

  useEffect(() => {
    try { localStorage.setItem(FOLDED_KEY, JSON.stringify([...folded])); } catch { /* a per-viewer convenience */ }
  }, [folded]);

  // Keep the selected plugin visible: open the folders it is in.
  useEffect(() => {
    if (!selectedId) return;
    const parts = selectedId.split('.').slice(0, -1);
    const ancestors = parts.map((_, i) => parts.slice(0, i + 1).join('.'));
    setFolded(f => (ancestors.some(a => f.has(a)) ? new Set([...f].filter(p => !ancestors.includes(p))) : f));
  }, [selectedId]);

  const toggle = (path: string) => setFolded(f => {
    const next = new Set(f);
    if (next.has(path)) next.delete(path); else next.add(path);
    return next;
  });

  const indent = (depth: number) => ({ paddingLeft: 10 + depth * 14 });

  const renderFolder = (folder: Folder, depth: number): React.ReactNode => (
    <>
      {folder.folders.map(child => {
        const open = !folded.has(child.path);
        return (
          <li key={child.path} role="none">
            <button type="button" className="tree-row is-folder" style={indent(depth)} aria-expanded={open} onClick={() => toggle(child.path)}
              title={`${child.path}（${countFiles(child)} 個）`}>
              <span className={`tree-chevron${open ? '' : ' folded'}`}><Chevron /></span>
              <span className="tree-folder-icon"><FolderIcon open={open} /></span>
              <span className="tree-name">{child.name}</span>
              {depth === 0 && folderHints[child.name] && <span className="tree-hint">{folderHints[child.name]}</span>}
            </button>
            {open && <ul role="group">{renderFolder(child, depth + 1)}</ul>}
          </li>
        );
      })}
      {folder.files.map(plugin => {
        const kind = kindOf(plugin);
        const name = fileName(plugin.id);
        const titled = plugin.title && plugin.title !== plugin.id.split('.').pop();
        return (
          <li key={plugin.id} role="none" className="tree-file">
            <button
              type="button" className="tree-row is-file" style={indent(depth)} data-plugin-id={plugin.id}
              aria-current={plugin.id === selectedId ? 'true' : undefined} onClick={() => onSelect(plugin.id)}
              title={`${plugin.title || plugin.id}\n${kindLabels[kind]} · ${plugin.id} · ${plugin.latestVersion ? `v${plugin.latestVersion}` : '未コンパイル'} · ${origins[plugin.origin]}`}
            >
              <span className="tree-chevron" />
              <span className="tree-file-icon"><SourceFileIcon /></span>
              <span className="tree-name">{name}{titled && <small>{plugin.title}</small>}</span>
              <span className={`tree-role ${kind}`} title={kindLabels[kind]}>{kindBadges[kind]}</span>
              <span className={`tree-version${plugin.latestVersion ? '' : ' none'}`}>{plugin.latestVersion ? `v${plugin.latestVersion}` : '未'}</span>
            </button>
            {/* Shown while the row is hovered or has the keyboard focus. */}
            <button type="button" className="tree-delete" onClick={() => onDelete(plugin.id)}
              aria-label={`${plugin.id} を削除`} title={`${name} を削除`}>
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
        <button type="button" className="icon-button" onClick={onCreate} aria-label="新しいプラグイン" title="新しいプラグインを作成">
          <NewFileIcon />
        </button>
      </div>
      <ul className="tree" role="list">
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
