// Plugin files and folders in the studio's explorer. A plugin is one C# file: its ID is its class name and its file
// name is `${id}.cs`, as in C#. Renaming the file renames the plugin and its class (`renameClass`). Folders are made
// and named by the person; they only arrange the files (a plugin keeps its ID when moved or when its folder is renamed). Older data named plugins with dotted IDs ("human.edge-fill"); `upgradeIds` turns those into
// class names and folders once. Pure functions (importing only outline.ts at run time), so Node can test them directly.
import type { PluginRecord, Settings } from './types';
import { identifierRanges } from './outline.ts';

// ---- Class names ----------------------------------------------------------------------------------

/** C# reserved keywords: not usable as a class name. */
const KEYWORDS = new Set(`abstract as base bool break byte case catch char checked class const continue decimal default
delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int
interface internal is lock long namespace new null object operator out override params private protected public
readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint
ulong unchecked unsafe ushort using virtual void volatile while`.split(/\s+/));

/** Names the engine uses for its own defaults: a plugin with one of these would be mistaken for them in records. */
const SYSTEM_NAMES = ['BasicCompletion', 'BasicStrategy'];

export const fileName = (id: string) => `${id}.cs`;

/**
 * Why a class name cannot be used, or null if it can. `existing` are the other plugins' IDs; `apiTypes` the public API
 * types (a class with the same name would hide one of them in the plugin's own code).
 */
export function classNameError(name: string, existing: Iterable<string>, apiTypes: Iterable<string> = []): string | null {
  if (!name) return 'クラス名を入れてください。';
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return 'クラス名は英字か _ で始め、英数字と _ だけで書いてください（例: EdgeFill）。';
  if (KEYWORDS.has(name)) return `${name} は C# のキーワードなので、クラス名にできません。`;
  if (SYSTEM_NAMES.includes(name) || [...apiTypes].includes(name)) return `${name} はアプリや API の型と同じ名前なので使えません。`;
  const taken = [...existing].find(id => id.toLowerCase() === name.toLowerCase());
  if (taken) return taken === name ? `${name} は既にあります。` : `${taken} があります（大文字と小文字の違いだけの名前は使えません）。`;
  return null;
}

/**
 * The source with the class renamed: every use of the name `from` as code (its declaration, constructors, uses of the
 * type) becomes `to`. Comments and string literals are left as they are.
 */
export function renameClass(source: string, from: string, to: string): string {
  let result = source;
  for (const { from: start, to: end } of identifierRanges(source, from).reverse()) result = result.slice(0, start) + to + result.slice(end);
  return result;
}

/** The simple name of a compiled entry type ("Ns.Outer+EdgeFill" → "EdgeFill"). */
export const simpleName = (entryType: string) => entryType.split(/[.+]/).pop() ?? entryType;

// ---- Folders --------------------------------------------------------------------------------------

export const joinPath = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
export const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
export const baseName = (path: string) => path.split('/').pop() ?? path;

/** `path` after the folder `from` is renamed to `to`: paths in or under `from` move with it, others stay. */
export const movedPath = (path: string, from: string, to: string) =>
  path === from ? to : path.startsWith(from + '/') ? to + path.slice(from.length) : path;

/** Why a folder name cannot be used in `parent`, or null. `folders` are all folder paths. */
export function folderNameError(name: string, parent: string, folders: Iterable<string>): string | null {
  if (!name.trim()) return 'フォルダー名を入れてください。';
  if (name !== name.trim()) return '前後に空白のない名前にしてください。';
  if (name.includes('/') || name.includes('\\')) return 'フォルダー名に / や \\ は使えません。';
  if (name === '.' || name === '..') return 'その名前は使えません。';
  const path = joinPath(parent, name).toLowerCase();
  if ([...folders].some(f => f.toLowerCase() === path)) return `${joinPath(parent, name)} は既にあります。`;
  return null;
}

/** Every folder: those made in the explorer, those holding a plugin, and all their parents. Sorted. */
export function allFolders(made: Iterable<string>, plugins: Pick<PluginRecord, 'folder'>[]): string[] {
  const set = new Set<string>();
  for (const path of [...made, ...plugins.map(p => p.folder ?? '')]) {
    const parts = path.split('/').filter(Boolean);
    parts.forEach((_, i) => set.add(parts.slice(0, i + 1).join('/')));
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

// ---- Data from before class names (dotted IDs) ------------------------------------------------------

type OldPlugin = Partial<PluginRecord> & { id: string; title?: string };

const pascal = (text: string) =>
  text.split(/[^A-Za-z0-9]+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('');

/** The class a source declares first (`class X`), or null. */
export const declaredClass = (source: string) => /\bclass\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(source)?.[1] ?? null;

/**
 * Turns plugins named by dotted IDs ("human.edge-fill") into plugins named by their class: the class of the last
 * compile, else the class the draft declares, else the ID's last part in PascalCase. The ID's other parts become the
 * folder ("human"). A name that is taken or unusable gets a number. Plugins that already have a folder are kept.
 * `renamed` maps old IDs to new ones, for settings that name plugins.
 */
export function upgradeIds<T extends OldPlugin>(plugins: T[]): { plugins: (Omit<T, 'title'> & PluginRecord)[]; renamed: Map<string, string>; folders: string[] } {
  const renamed = new Map<string, string>();
  const taken = new Set(plugins.filter(p => typeof p.folder === 'string').map(p => p.id.toLowerCase()));
  const folders = new Set<string>();
  const result = plugins.map(plugin => {
    const { title: _title, description: _d, author: _a, methodCategory: _m, ...rest } = plugin as T & Record<string, unknown>;
    if (typeof plugin.folder === 'string') return rest as unknown as Omit<T, 'title'> & PluginRecord;
    const parts = plugin.id.split('.');
    const folder = parts.slice(0, -1).join('/');
    const wanted = (plugin.build && simpleName(plugin.build.entryType)) || declaredClass(plugin.draft ?? '') || pascal(parts.at(-1) ?? '') || 'Plugin';
    let id = /^[A-Za-z_]/.test(wanted) ? wanted : 'P' + wanted;
    for (let n = 2; taken.has(id.toLowerCase()) || KEYWORDS.has(id) || SYSTEM_NAMES.includes(id); n++) id = `${wanted}${n}`;
    taken.add(id.toLowerCase());
    if (id !== plugin.id) renamed.set(plugin.id, id);
    if (folder) folders.add(folder);
    return { ...rest, id, folder } as unknown as Omit<T, 'title'> & PluginRecord;
  });
  return { plugins: result, renamed, folders: [...folders] };
}

/** Settings that name plugins by old IDs, renamed; the new folders are added. */
export function renameInSettings<T extends Partial<Settings>>(settings: T, renamed: Map<string, string>, folders: string[] = []): T {
  const name = (id: string | null | undefined) => (id ? renamed.get(id) ?? id : id ?? null);
  return {
    ...settings,
    ...(settings.lineup ? { lineup: settings.lineup.map(e => ({ ...e, pluginId: name(e.pluginId)! })) } : {}),
    ...('completion' in settings ? { completion: name(settings.completion) } : {}),
    ...('strategy' in settings ? { strategy: name(settings.strategy) } : {}),
    folders: [...new Set([...(settings.folders ?? []), ...folders])],
  };
}
