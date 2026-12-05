// IndexedDB storage (design document 13.1). Sources and compiled artifacts are kept apart; artifacts are a cache
// that can always be rebuilt from a stored version's source and checked against its recorded hash.
import {
  defaultSettings, type ArtifactRecord, type PluginRecord, type PluginVersionRecord, type PuzzleRecord,
  type RunRecord, type Settings, type Trace, type ValidationReport,
} from './types';

export const DB_NAME = 'oekaki-logic-lab';
export const DB_VERSION = 2;

export interface Stores {
  puzzles: PuzzleRecord;
  plugins: PluginRecord;
  pluginVersions: PluginVersionRecord;
  artifacts: ArtifactRecord;
  runs: RunRecord;
  settings: Settings;
}
export type StoreName = keyof Stores;

const keyPaths: Record<StoreName, string> = {
  puzzles: 'id', plugins: 'id', pluginVersions: 'key', artifacts: 'hash', runs: 'id', settings: 'id',
};

const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('トランザクションが中断されました。'));
  });

export class Database {
  private constructor(private readonly db: IDBDatabase) {}

  static open(name = DB_NAME): Promise<Database> {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(name, DB_VERSION);
      open.onupgradeneeded = event => {
        const db = open.result;
        // Migrations run by old version and only add structure, so existing data is never dropped.
        // v2 adds optional run.validation. An absent map means no checks yet.
        if (event.oldVersion < 1) {
          for (const [store, keyPath] of Object.entries(keyPaths)) {
            const created = db.createObjectStore(store, { keyPath });
            if (store === 'pluginVersions') created.createIndex('pluginId', 'pluginId');
            if (store === 'runs') created.createIndex('puzzleId', 'puzzleId');
          }
        }
      };
      open.onsuccess = () => resolve(new Database(open.result));
      open.onerror = () => reject(open.error);
      open.onblocked = () => reject(new Error('別のタブがデータベースを使用中です。'));
    });
  }

  async get<S extends StoreName>(store: S, key: string): Promise<Stores[S] | undefined> {
    return request(this.db.transaction(store).objectStore(store).get(key)) as Promise<Stores[S] | undefined>;
  }

  async all<S extends StoreName>(store: S): Promise<Stores[S][]> {
    return request(this.db.transaction(store).objectStore(store).getAll()) as Promise<Stores[S][]>;
  }

  async versionsOf(pluginId: string): Promise<PluginVersionRecord[]> {
    const index = this.db.transaction('pluginVersions').objectStore('pluginVersions').index('pluginId');
    const list = (await request(index.getAll(pluginId))) as PluginVersionRecord[];
    return list.sort((a, b) => Number(a.version) - Number(b.version));
  }

  async put<S extends StoreName>(store: S, value: Stores[S]): Promise<void> {
    const tx = this.db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    await done(tx);
  }

  /** Merge edits with the current record in one transaction. */
  async updateRun(id: string, trace: Trace, edit: { note: string } | { report: ValidationReport }) {
    const tx = this.db.transaction('runs', 'readwrite');
    const store = tx.objectStore('runs');
    const current = await request(store.get(id)) as RunRecord | undefined;
    if (!current || JSON.stringify(current.trace) !== JSON.stringify(trace))
      throw new Error('実行記録が削除または置換されました。');
    if ('note' in edit) current.note = edit.note;
    else current.validation = { ...current.validation, [edit.report.revision]: edit.report };
    store.put(current);
    await done(tx);
  }

  async delete(store: StoreName, key: string): Promise<void> {
    const tx = this.db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    await done(tx);
  }

  /** Atomic multi-store write: either every put/delete lands or none does. */
  async batch(work: (put: <S extends StoreName>(store: S, value: Stores[S]) => void, remove: (store: StoreName, key: string) => void) => void): Promise<void> {
    const tx = this.db.transaction(Object.keys(keyPaths), 'readwrite');
    try {
      work((store, value) => tx.objectStore(store).put(value), (store, key) => tx.objectStore(store).delete(key));
    } catch (error) {
      tx.abort();
      throw error;
    }
    await done(tx);
  }

  async settings(): Promise<Settings> {
    const stored = await this.get('settings', 'settings');
    return { ...defaultSettings, ...stored, limits: { ...defaultSettings.limits, ...stored?.limits } };
  }

  async saveSettings(update: Partial<Settings>): Promise<Settings> {
    const next = { ...(await this.settings()), ...update, id: 'settings' as const };
    await this.put('settings', next);
    return next;
  }

  async deletePlugin(pluginId: string): Promise<void> {
    const versions = await this.versionsOf(pluginId);
    const settings = await this.settings();
    await this.batch((put, remove) => {
      remove('plugins', pluginId);
      for (const v of versions) remove('pluginVersions', v.key);
      put('settings', { ...settings, lineup: settings.lineup.filter(e => e.pluginId !== pluginId) });
    });
  }

  close() {
    this.db.close();
  }
}

// ---- Backup (JSON export / import) ----------------------------------------------------------

export const BACKUP_FORMAT = 'oekaki-logic-lab-backup';

export interface Backup {
  format: typeof BACKUP_FORMAT;
  schemaVersion: 1;
  exportedAt: string;
  puzzles: PuzzleRecord[];
  plugins: PluginRecord[];
  pluginVersions: PluginVersionRecord[];
  runs: RunRecord[];
  settings: Settings | null;
}

/** Sources, records and settings. Compiled artifacts are excluded: they are rebuilt and checked after import. */
export async function exportBackup(db: Database): Promise<Backup> {
  return {
    format: BACKUP_FORMAT,
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    puzzles: await db.all('puzzles'),
    plugins: await db.all('plugins'),
    pluginVersions: await db.all('pluginVersions'),
    runs: await db.all('runs'),
    settings: await db.settings(),
  };
}

export interface ImportPlan {
  backup: Backup;
  conflicts: { store: StoreName; key: string }[];
  counts: Record<'puzzles' | 'plugins' | 'pluginVersions' | 'runs', number>;
}

const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

export async function planImport(db: Database, text: string): Promise<ImportPlan> {
  if (text.length > MAX_IMPORT_BYTES) throw new Error('バックアップが大きすぎます（上限 50 MB）。');
  const data = JSON.parse(text) as Backup;
  if (data?.format !== BACKUP_FORMAT || data.schemaVersion !== 1) throw new Error('このアプリのバックアップ（schemaVersion 1）ではありません。');
  for (const name of ['puzzles', 'plugins', 'pluginVersions', 'runs'] as const) {
    if (!Array.isArray(data[name])) throw new Error(`${name} が配列ではありません。`);
  }
  const has = (v: unknown, key: string) => typeof (v as Record<string, unknown>)?.[key] === 'string';
  if (!data.puzzles.every(p => has(p, 'id') && Number.isInteger(p.width) && Array.isArray(p.rowClues))) throw new Error('問題の形式が不正です。');
  if (!data.plugins.every(p => has(p, 'id') && has(p, 'draft'))) throw new Error('プラグインの形式が不正です。');
  if (!data.pluginVersions.every(v => has(v, 'key') && has(v, 'source') && has(v, 'artifactHash'))) throw new Error('プラグインの版の形式が不正です。');
  if (!data.runs.every(r => has(r, 'id') && Array.isArray(r.trace?.steps))) throw new Error('実行記録の形式が不正です。');
  const conflicts: ImportPlan['conflicts'] = [];
  const check = async (store: StoreName, keys: string[]) => {
    for (const key of keys) if (await db.get(store, key)) conflicts.push({ store, key });
  };
  await check('puzzles', data.puzzles.map(p => p.id));
  await check('plugins', data.plugins.map(p => p.id));
  await check('pluginVersions', data.pluginVersions.map(v => v.key));
  await check('runs', data.runs.map(r => r.id));
  return {
    backup: data,
    conflicts,
    counts: { puzzles: data.puzzles.length, plugins: data.plugins.length, pluginVersions: data.pluginVersions.length, runs: data.runs.length },
  };
}

/** Imports atomically. Existing records are kept unless `overwrite`. Imported code is never compiled or run here. */
export async function applyImport(db: Database, plan: ImportPlan, overwrite: boolean): Promise<number> {
  const skip = new Set(overwrite ? [] : plan.conflicts.map(c => `${c.store}:${c.key}`));
  let written = 0;
  await db.batch(put => {
    const each = <S extends 'puzzles' | 'plugins' | 'pluginVersions' | 'runs'>(store: S, items: Stores[S][], key: (v: Stores[S]) => string) => {
      for (const item of items) {
        if (skip.has(`${store}:${key(item)}`)) continue;
        put(store, item);
        written++;
      }
    };
    each('puzzles', plan.backup.puzzles, p => p.id);
    each('plugins', plan.backup.plugins, p => p.id);
    each('pluginVersions', plan.backup.pluginVersions, v => v.key);
    each('runs', plan.backup.runs, r => r.id);
  });
  return written;
}
