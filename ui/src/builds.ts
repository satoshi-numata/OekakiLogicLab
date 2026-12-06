// A plugin's compiled code and the backup format. Each plugin keeps only its last successful compile (`build`); runs
// name the code they ran by its artifact hash. Older data kept numbered versions
// (`pluginVersions`, `${pluginId}@${version}`): those are read here once and turned into a build (the latest one).
// Pure functions with type-only imports, so Node can test them directly (type stripping).
import { renameInSettings, upgradeIds } from './files.ts';
import type { PluginBuild, PluginRecord, PluginRef, PuzzleRecord, RunRecord, Settings } from './types';

/** The trace format's code identifier for a build: the start of its artifact hash. */
export const codeId = (artifactHash: string) => artifactHash.replace('sha256:', '').slice(0, 12);

/** How a run names a compiled plugin. */
export const refOf = (plugin: PluginRecord & { build: PluginBuild }): PluginRef => ({
  role: plugin.build.role, pluginId: plugin.id, version: codeId(plugin.build.artifactHash), artifactHash: plugin.build.artifactHash,
});

/**
 * The assembly name of a compile. It is part of the artifact (and so of its hash), and it differs with the source, so
 * two builds of one plugin never share a name when both are loaded in a Worker.
 */
export const assemblyName = (pluginId: string, sourceHash: string) =>
  `Plugin_${pluginId.replace(/[^A-Za-z0-9_]/g, '_')}_${sourceHash.replace('sha256:', '').slice(0, 12)}`;

// ---- Data from before builds (numbered versions) -------------------------------------------------

/** A stored version of the old format. */
export interface LegacyVersion extends Omit<PluginBuild, 'role'> {
  key: string;
  pluginId: string;
  version: string;
  role?: PluginBuild['role'];
}

/** The latest version of each plugin, as a build. */
export function buildsFromVersions(versions: LegacyVersion[]): Map<string, PluginBuild> {
  const latest = new Map<string, LegacyVersion>();
  for (const v of versions) {
    const current = latest.get(v.pluginId);
    if (!current || Number(v.version) > Number(current.version)) latest.set(v.pluginId, v);
  }
  return new Map([...latest].map(([id, v]) => [id, {
    role: v.role ?? 'deduction', ...(v.unit ? { unit: v.unit } : {}), source: v.source, sourceHash: v.sourceHash,
    artifactHash: v.artifactHash, entryType: v.entryType, apiVersion: v.apiVersion, compiler: v.compiler, compiledAt: v.compiledAt,
  }]));
}

/** Fields of a plugin record that earlier builds kept and this one drops. */
interface LegacyPluginFields {
  /** Numbered versions (before DB v5 and backup schemaVersion 2). */
  latestVersion?: number;
  /** The "プラグイン情報" tab (before DB v9): a plugin's information is now in its C# source. */
  rationale?: string; origin?: string; mastery?: string; notes?: string;
}

/**
 * A plugin record of any earlier format: the old `latestVersion` counter and the information fields (由来・習得度・
 * 根拠・メモ) are dropped, and `build` is filled from versions.
 */
export function upgradePlugin(plugin: PluginRecord & LegacyPluginFields, builds: Map<string, PluginBuild>): PluginRecord {
  const { latestVersion: _v, rationale: _r, origin: _o, mastery: _m, notes: _n, ...rest } = plugin;
  const build = rest.build ?? builds.get(plugin.id);
  return build ? { ...rest, build } : rest;
}

/** Settings of either format: lineup entries and policy selections named versions (`id@3`); now they name plugins. */
export function upgradeSettings<T extends Partial<Settings>>(settings: T): T {
  const plain = (key: string | null | undefined) => (key ? key.split('@')[0] : null);
  const seen = new Set<string>();
  const lineup = (settings.lineup ?? []).flatMap(e => {
    if (seen.has(e.pluginId)) return [];
    seen.add(e.pluginId);
    return [{ pluginId: e.pluginId, enabled: e.enabled }];
  });
  return {
    ...settings,
    ...(settings.lineup ? { lineup } : {}),
    ...('completion' in settings ? { completion: plain(settings.completion) } : {}),
    ...('strategy' in settings ? { strategy: plain(settings.strategy) } : {}),
  };
}

// ---- Backup import planning -------------------------------------------------------------------

export const BACKUP_FORMAT = 'oekaki-logic-lab-backup';

/**
 * A puzzle stored before the cell states were renamed (DB v7, backup schemaVersion 4): its initial cells said
 * "filled" and "empty", now "black" and "white". Other states are kept as they are.
 */
export function upgradeCellStates<P extends { initialCells?: { state: string }[] }>(puzzle: P): P {
  if (!Array.isArray(puzzle.initialCells)) return puzzle;
  const renamed: Record<string, string> = { filled: 'black', empty: 'white' };
  return { ...puzzle, initialCells: puzzle.initialCells.map(c => (c.state in renamed ? { ...c, state: renamed[c.state] } : c)) };
}

export interface Backup {
  format: typeof BACKUP_FORMAT;
  /**
   * 4: cell states are "black" and "white". 3 (read only): states were "filled" and "empty"; plugins are named by
   * class and have a folder. 2 (read only): plugins carry their build, named by dotted IDs. 1 (read only): numbered
   * versions in `pluginVersions`.
   */
  schemaVersion: 4;
  exportedAt: string;
  puzzles: PuzzleRecord[];
  plugins: PluginRecord[];
  runs: RunRecord[];
  settings: Settings | null;
}

export type ImportStore = 'puzzles' | 'plugins' | 'runs';

export interface ImportPlan {
  backup: Backup;
  /** Existing records with the same ID. Overwritten only on request. */
  conflicts: { store: ImportStore; key: string }[];
  counts: Record<ImportStore, number>;
  /**
   * Records that are not imported: runs of an older backup (schemaVersion 1–3), whose traces use the old cell states,
   * and experiments of any backup (the app no longer has experiments).
   */
  dropped: { runs: number; experiments: number };
}

export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

/**
 * Checks the shape of a backup and compares it with the stored records. `lookup` reads the current record.
 * Older backups are converted: in schemaVersion 1 each plugin gets its latest version as its build, and before
 * schemaVersion 3 dotted IDs become class names and folders (the backup's settings follow). Before schemaVersion 4
 * the puzzles' initial cells are renamed to black and white, and runs are left out (their traces were recorded with the
 * old cell states). Experiments (written by schemaVersion 4 backups of earlier builds) are never imported.
 * Imported code is never compiled or run here.
 */
export async function planBackupImport(
  text: string,
  lookup: (store: ImportStore, key: string) => Promise<unknown>,
): Promise<ImportPlan> {
  if (text.length > MAX_IMPORT_BYTES) throw new Error('バックアップが大きすぎます（上限 50 MB）。');
  const data = JSON.parse(text) as Omit<Backup, 'schemaVersion'> & { schemaVersion: number; pluginVersions?: LegacyVersion[]; experiments?: unknown };
  if (data?.format !== BACKUP_FORMAT || ![1, 2, 3, 4].includes(data.schemaVersion))
    throw new Error('このアプリのバックアップ（schemaVersion 1〜4）ではありません。');
  for (const name of ['puzzles', 'plugins', 'runs'] as const) {
    if (!Array.isArray(data[name])) throw new Error(`${name} が配列ではありません。`);
  }
  const has = (v: unknown, key: string) => typeof (v as Record<string, unknown>)?.[key] === 'string';
  if (!data.puzzles.every(p => has(p, 'id') && Number.isInteger(p.width) && Array.isArray(p.rowClues))) throw new Error('問題の形式が不正です。');
  if (!data.plugins.every(p => has(p, 'id') && has(p, 'draft'))) throw new Error('プラグインの形式が不正です。');
  let builds = new Map<string, PluginBuild>();
  if (data.schemaVersion === 1) {
    const versions = data.pluginVersions;
    if (!Array.isArray(versions) || !versions.every(v => has(v, 'pluginId') && has(v, 'version') && has(v, 'source') && has(v, 'artifactHash')))
      throw new Error('プラグインの版の形式が不正です。');
    builds = buildsFromVersions(versions);
  }
  const upgraded = upgradeIds(data.plugins.map(p => upgradePlugin(p, builds)));
  const plugins: PluginRecord[] = upgraded.plugins;
  if (!plugins.every(p => p.build === undefined || ['source', 'sourceHash', 'artifactHash', 'entryType'].every(k => has(p.build, k))))
    throw new Error('コンパイル済みプラグインの形式が不正です。');
  if (!data.runs.every(r => has(r, 'id') && Array.isArray(r.trace?.steps))) throw new Error('実行記録の形式が不正です。');
  const old = data.schemaVersion < 4;
  const validRole = (role: unknown) => role === undefined || role === 'deduction' || role === 'completion' || role === 'strategy';
  if (!plugins.every(p => validRole(p.role) && validRole(p.build?.role))) throw new Error('未知のプラグインの種類があります。');

  const backup: Backup = {
    format: BACKUP_FORMAT, schemaVersion: 4, exportedAt: data.exportedAt,
    puzzles: old ? data.puzzles.map(upgradeCellStates) : data.puzzles, plugins, runs: old ? [] : data.runs,
    settings: data.settings ? renameInSettings(upgradeSettings(data.settings), upgraded.renamed, upgraded.folders) : null,
  };
  const stores: ImportStore[] = ['puzzles', 'plugins', 'runs'];
  const conflicts: ImportPlan['conflicts'] = [];
  for (const store of stores) {
    const keys = (backup[store] as { id: string }[]).map(r => String(r.id));
    const duplicate = keys.find((k, i) => keys.indexOf(k) !== i);
    if (duplicate !== undefined) throw new Error(`${store} に ${duplicate} が複数あります。`);
    for (const key of keys) if (await lookup(store, key)) conflicts.push({ store, key });
  }
  const dropped = { runs: old ? data.runs.length : 0, experiments: Array.isArray(data.experiments) ? data.experiments.length : 0 };
  return { backup, conflicts, counts: Object.fromEntries(stores.map(s => [s, backup[s].length])) as Record<ImportStore, number>, dropped };
}

/** The records to write. Existing records are kept unless `overwrite`. */
export function importWrites(plan: ImportPlan, overwrite: boolean): { store: ImportStore; value: unknown }[] {
  const skip = new Set(overwrite ? [] : plan.conflicts.map(c => `${c.store}:${c.key}`));
  const writes: { store: ImportStore; value: unknown }[] = [];
  const each = (store: ImportStore, items: { id: string }[]) => {
    for (const item of items) if (!skip.has(`${store}:${item.id}`)) writes.push({ store, value: item });
  };
  each('puzzles', plan.backup.puzzles);
  each('plugins', plan.backup.plugins);
  each('runs', plan.backup.runs);
  return writes;
}
