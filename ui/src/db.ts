// IndexedDB storage (design document 13.1). Sources and compiled artifacts are kept apart; artifacts are a cache
// that can always be rebuilt from a stored version's source and checked against its recorded hash.
import {
  defaultSettings, type ArtifactRecord, type ExperimentRecord, type PluginRecord, type PluginVersionRecord, type PuzzleRecord,
  type RunRecord, type Settings, type Trace, type ValidationReport,
} from './types';
import { BACKUP_FORMAT, importWrites, planBackupImport, type Backup, type ImportPlan } from './versions';

export const DB_NAME = 'oekaki-logic-lab';
export const DB_VERSION = 4;

export interface Stores {
  puzzles: PuzzleRecord;
  plugins: PluginRecord;
  pluginVersions: PluginVersionRecord;
  artifacts: ArtifactRecord;
  runs: RunRecord;
  settings: Settings;
  experiments: ExperimentRecord;
}
export type StoreName = keyof Stores;

const keyPaths: Record<StoreName, string> = {
  puzzles: 'id', plugins: 'id', pluginVersions: 'key', artifacts: 'hash', runs: 'id', settings: 'id', experiments: 'id',
};
/** Stores of schema v1. Later versions add stores in their own migration step. */
const v1Stores: StoreName[] = ['puzzles', 'plugins', 'pluginVersions', 'artifacts', 'runs', 'settings'];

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
        // v4 adds the experiments store (batch runs, design 12/13.1).
        // v3: records with no role are deductions; missing policy selections use system defaults.
        // v2 adds optional run.validation. An absent map means no checks yet.
        if (event.oldVersion < 1) {
          for (const store of v1Stores) {
            const created = db.createObjectStore(store, { keyPath: keyPaths[store] });
            if (store === 'pluginVersions') created.createIndex('pluginId', 'pluginId');
            if (store === 'runs') created.createIndex('puzzleId', 'puzzleId');
          }
        }
        if (event.oldVersion < 4 && !db.objectStoreNames.contains('experiments')) db.createObjectStore('experiments', { keyPath: 'id' });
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

  /**
   * Atomic multi-store write: either every put/delete/add lands or none does. `add` fails the whole batch when the
   * key exists; it is used for plugin versions, which are immutable once stored.
   */
  async batch(work: (
    put: <S extends StoreName>(store: S, value: Stores[S]) => void,
    remove: (store: StoreName, key: string) => void,
    add: <S extends StoreName>(store: S, value: Stores[S]) => void,
  ) => void): Promise<void> {
    const tx = this.db.transaction(Object.keys(keyPaths), 'readwrite');
    let addFailure: Error | undefined;
    try {
      work(
        (store, value) => tx.objectStore(store).put(value),
        (store, key) => tx.objectStore(store).delete(key),
        (store, value) => {
          // An add on an existing key aborts the transaction; report it as such rather than as a generic abort.
          const request = tx.objectStore(store).add(value);
          request.onerror = () => { addFailure ??= new Error(`${store} に同じ鍵の記録が既にあります（版は上書きできません）。`); };
        },
      );
    } catch (error) {
      tx.abort();
      throw error;
    }
    try {
      await done(tx);
    } catch (error) {
      throw addFailure ?? error;
    }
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
      put('settings', { ...settings,
        completion: settings.completion?.startsWith(pluginId + '@') ? null : settings.completion,
        strategy: settings.strategy?.startsWith(pluginId + '@') ? null : settings.strategy,
        lineup: settings.lineup.filter(e => e.pluginId !== pluginId) });
    });
  }

  close() {
    this.db.close();
  }
}

// ---- Backup (JSON export / import) ----------------------------------------------------------

export { BACKUP_FORMAT, type Backup, type ImportPlan } from './versions';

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
    experiments: await db.all('experiments'),
    settings: await db.settings(),
  };
}

export function planImport(db: Database, text: string): Promise<ImportPlan> {
  return planBackupImport(text, (store, key) => db.get(store, key));
}

/**
 * Imports atomically. Existing records are kept unless `overwrite`; a stored plugin version is never replaced.
 * Imported code is never compiled or run here.
 */
export async function applyImport(db: Database, plan: ImportPlan, overwrite: boolean): Promise<number> {
  const writes = importWrites(plan, overwrite);
  await db.batch((put, _remove, add) => {
    // `add` fails (and aborts the whole import) if a version appeared since the plan was made.
    for (const { store, value } of writes) (store === 'pluginVersions' ? add : put)(store, value as never);
  });
  return writes.length;
}
