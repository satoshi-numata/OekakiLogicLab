// Rules for pinned plugin versions and for importing backups. A stored version is immutable: runs and experiments
// name it by `${pluginId}@${version}` and its artifact hash, so a key must never point at different code later.
// Pure functions with type-only imports, so Node can test them directly (type stripping).
import type { PluginRecord, PluginVersionRecord, PuzzleRecord, RunRecord, ExperimentRecord, Settings } from './types';

export const versionKey = (pluginId: string, version: string | number) => `${pluginId}@${version}`;

/**
 * The next version number of a plugin. It is above both the plugin record's counter and every stored version,
 * because an import can add versions without raising the counter (or lower it when a record is overwritten).
 */
export function nextVersion(latestVersion: number | undefined, stored: Pick<PluginVersionRecord, 'version'>[]): string {
  const numbers = stored.map(v => Number(v.version)).filter(Number.isInteger);
  return String(Math.max(latestVersion ?? 0, 0, ...numbers) + 1);
}

/** Fields that identify the code of a version. Two records with the same key and fields are the same version. */
const identity = (v: PluginVersionRecord) =>
  JSON.stringify([v.pluginId, v.version, v.sourceHash, v.artifactHash, v.entryType, v.role ?? 'deduction', v.apiVersion]);

export const sameVersion = (a: PluginVersionRecord, b: PluginVersionRecord) => identity(a) === identity(b);

// ---- Backup import planning -------------------------------------------------------------------

export const BACKUP_FORMAT = 'oekaki-logic-lab-backup';

export interface Backup {
  format: typeof BACKUP_FORMAT;
  schemaVersion: 1;
  exportedAt: string;
  puzzles: PuzzleRecord[];
  plugins: PluginRecord[];
  pluginVersions: PluginVersionRecord[];
  runs: RunRecord[];
  /** Added in phase 4; older backups have none. */
  experiments?: ExperimentRecord[];
  settings: Settings | null;
}

export type ImportStore = 'puzzles' | 'plugins' | 'pluginVersions' | 'runs' | 'experiments';

export interface ImportPlan {
  backup: Backup;
  /** Existing records with the same key. Overwritten only on request. Never contains plugin versions. */
  conflicts: { store: ImportStore; key: string }[];
  /** Versions already stored with identical content: nothing to write. */
  identicalVersions: string[];
  /** Versions whose key is stored with different code. They are never written, even when overwriting. */
  divergentVersions: string[];
  counts: Record<ImportStore, number>;
}

export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

/** The IndexedDB key of a record (versions are keyed by `key`, everything else by `id`). */
const keyOf = (store: ImportStore, record: unknown) =>
  String((record as { id?: unknown; key?: unknown })[store === 'pluginVersions' ? 'key' : 'id']);

/**
 * Checks the shape of a backup and compares it with the stored records. `lookup` reads the current record.
 * Imported code is never compiled or run here.
 */
export async function planBackupImport(
  text: string,
  lookup: (store: ImportStore, key: string) => Promise<unknown>,
): Promise<ImportPlan> {
  if (text.length > MAX_IMPORT_BYTES) throw new Error('バックアップが大きすぎます（上限 50 MB）。');
  const data = JSON.parse(text) as Backup;
  if (data?.format !== BACKUP_FORMAT || data.schemaVersion !== 1) throw new Error('このアプリのバックアップ（schemaVersion 1）ではありません。');
  for (const name of ['puzzles', 'plugins', 'pluginVersions', 'runs'] as const) {
    if (!Array.isArray(data[name])) throw new Error(`${name} が配列ではありません。`);
  }
  const has = (v: unknown, key: string) => typeof (v as Record<string, unknown>)?.[key] === 'string';
  if (!data.puzzles.every(p => has(p, 'id') && Number.isInteger(p.width) && Array.isArray(p.rowClues))) throw new Error('問題の形式が不正です。');
  if (!data.plugins.every(p => has(p, 'id') && has(p, 'draft'))) throw new Error('プラグインの形式が不正です。');
  if (!data.pluginVersions.every(v => has(v, 'key') && has(v, 'pluginId') && has(v, 'version') && has(v, 'source') && has(v, 'artifactHash')))
    throw new Error('プラグインの版の形式が不正です。');
  const misnamed = data.pluginVersions.find(v => v.key !== versionKey(v.pluginId, v.version));
  if (misnamed) throw new Error(`版の鍵 ${misnamed.key} が ${versionKey(misnamed.pluginId, misnamed.version)} と一致しません。`);
  if (!data.runs.every(r => has(r, 'id') && Array.isArray(r.trace?.steps))) throw new Error('実行記録の形式が不正です。');
  if (data.experiments === undefined) data.experiments = [];
  if (!Array.isArray(data.experiments) || !data.experiments.every(e => has(e, 'id') && Array.isArray(e.runs) && Array.isArray(e.definition?.conditions)))
    throw new Error('実験の形式が不正です。');
  const validRole = (role: unknown) => role === undefined || role === 'deduction' || role === 'completion' || role === 'strategy';
  if (![...data.plugins, ...data.pluginVersions].every(p => validRole(p.role))) throw new Error('未知のプラグインの種類があります。');

  const stores: ImportStore[] = ['puzzles', 'plugins', 'pluginVersions', 'runs', 'experiments'];
  for (const store of stores) {
    const keys = (data[store] as unknown[]).map(r => keyOf(store, r));
    const duplicate = keys.find((k, i) => keys.indexOf(k) !== i);
    if (duplicate !== undefined) throw new Error(`${store} に ${duplicate} が複数あります。`);
  }

  const conflicts: ImportPlan['conflicts'] = [];
  const identicalVersions: string[] = [];
  const divergentVersions: string[] = [];
  for (const store of stores) {
    for (const record of data[store] as unknown[]) {
      const key = keyOf(store, record);
      const existing = await lookup(store, key);
      if (!existing) continue;
      if (store !== 'pluginVersions') conflicts.push({ store, key });
      else if (sameVersion(existing as PluginVersionRecord, record as PluginVersionRecord)) identicalVersions.push(key);
      else divergentVersions.push(key);
    }
  }
  return {
    backup: data, conflicts, identicalVersions, divergentVersions,
    counts: Object.fromEntries(stores.map(s => [s, (data[s] as unknown[]).length])) as Record<ImportStore, number>,
  };
}

/**
 * The records to write. Existing records are kept unless `overwrite`; plugin versions that already exist are never
 * written. An imported experiment is a record only: one exported while running is imported as paused.
 */
export function importWrites(plan: ImportPlan, overwrite: boolean): { store: ImportStore; value: unknown }[] {
  const skip = new Set([
    ...(overwrite ? [] : plan.conflicts.map(c => `${c.store}:${c.key}`)),
    ...[...plan.identicalVersions, ...plan.divergentVersions].map(k => `pluginVersions:${k}`),
  ]);
  const writes: { store: ImportStore; value: unknown }[] = [];
  const each = (store: ImportStore, items: unknown[]) => {
    for (const item of items) if (!skip.has(`${store}:${keyOf(store, item)}`)) writes.push({ store, value: item });
  };
  each('puzzles', plan.backup.puzzles);
  each('plugins', plan.backup.plugins);
  each('pluginVersions', plan.backup.pluginVersions);
  each('runs', plan.backup.runs);
  each('experiments', (plan.backup.experiments ?? []).map(e => ({ ...e, state: e.state === 'running' ? 'paused' : e.state })));
  return writes;
}
