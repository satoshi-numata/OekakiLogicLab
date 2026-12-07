// IndexedDB storage (design document 13.1). Sources and compiled artifacts are kept apart; artifacts are a cache
// keyed by hash, rebuilt by compiling the plugin again.
import {
  defaultSettings, roleOfKind, type ArtifactRecord, type FileKind, type PluginRecord, type PuzzleRecord,
  type RunRecord, type Settings, type Trace, type ValidationReport,
} from './types';
import {
  BACKUP_FORMAT, buildsFromVersions, importWrites, planBackupImport, upgradeCellStates, upgradePlugin, upgradeSettings,
  type Backup, type ImportPlan, type LegacyVersion,
} from './builds';
import { movedPath, renameInSettings, upgradeIds } from './files';

export const DB_NAME = 'oekaki-logic-lab';
export const DB_VERSION = 9;

export interface Stores {
  puzzles: PuzzleRecord;
  plugins: PluginRecord;
  artifacts: ArtifactRecord;
  runs: RunRecord;
  settings: Settings;
}
export type StoreName = keyof Stores;

const keyPaths: Record<StoreName, string> = {
  puzzles: 'id', plugins: 'id', artifacts: 'hash', runs: 'id', settings: 'id',
};
/**
 * Stores of a new database. Schemas v1–v4 also had `pluginVersions` (numbered versions, keyed
 * `${pluginId}@${version}`); v5 no longer uses it and leaves it as it was in databases that have it. Schemas v4–v7 also
 * had `experiments` (batch runs); v8 deletes it with its records.
 */
const newStores: StoreName[] = ['puzzles', 'plugins', 'artifacts', 'runs', 'settings'];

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
        // Migrations run by old version. Only v7, v8 and v9 drop data, each as asked.
        // v9: plugins lose 由来・習得度・根拠・メモ (rationale, origin, mastery, notes); their information is in the source.
        // v8: the experiments store (batch runs, removed from the app) is deleted with its records.
        // v7: cell states are "black" and "white" (were "filled" and "empty"). Puzzles' initial cells are renamed;
        // runs are deleted (their traces use the old states and an older plugin API).
        // v6: a plugin's ID is its class name (also its file name) and it has a folder of its own. Dotted IDs
        // ("human.edge-fill") become class names with the other parts as the folder; settings follow the new IDs.
        // v5: plugins keep one build (the last compile) instead of numbered versions. Each plugin gets its latest
        // version as its build; settings that named versions are read as plugin IDs (Database.settings).
        // v4 added the experiments store (batch runs); v8 deletes it.
        // v3: records with no role are deductions; missing policy selections use system defaults.
        // v2 adds optional run.validation. An absent map means no checks yet.
        if (event.oldVersion < 1) {
          for (const store of newStores) {
            const created = db.createObjectStore(store, { keyPath: keyPaths[store] });
            if (store === 'runs') created.createIndex('puzzleId', 'puzzleId');
          }
          return;
        }
        if (event.oldVersion < 6) {
          const tx = open.transaction!;
          const upgrade = (builds: ReturnType<typeof buildsFromVersions>) => {
            const plugins = tx.objectStore('plugins');
            const all = plugins.getAll();
            all.onsuccess = () => {
              const { plugins: upgraded, renamed, folders } = upgradeIds((all.result as PluginRecord[]).map(p => upgradePlugin(p, builds)));
              // Renamed plugins move to new keys: rewrite the store with the same records under their new IDs.
              plugins.clear();
              for (const plugin of upgraded) plugins.put(plugin);
              const settings = tx.objectStore('settings');
              const stored = settings.get('settings');
              stored.onsuccess = () => { if (stored.result) settings.put(renameInSettings(upgradeSettings(stored.result), renamed, folders)); };
            };
          };
          if (event.oldVersion >= 5 || !db.objectStoreNames.contains('pluginVersions')) upgrade(new Map());
          else {
            const versions = tx.objectStore('pluginVersions').getAll();
            versions.onsuccess = () => upgrade(buildsFromVersions(versions.result as LegacyVersion[]));
          }
        }
        if (event.oldVersion < 7) {
          const tx = open.transaction!;
          tx.objectStore('runs').clear();
          const puzzles = tx.objectStore('puzzles');
          const all = puzzles.getAll();
          all.onsuccess = () => { for (const puzzle of all.result as PuzzleRecord[]) puzzles.put(upgradeCellStates(puzzle)); };
        }
        if (event.oldVersion < 8 && db.objectStoreNames.contains('experiments')) db.deleteObjectStore('experiments');
        if (event.oldVersion >= 6 && event.oldVersion < 9) {
          // Before v6 the plugins were rewritten through upgradePlugin above, which drops these fields too.
          const plugins = open.transaction!.objectStore('plugins');
          const all = plugins.getAll();
          all.onsuccess = () => { for (const plugin of all.result as PluginRecord[]) plugins.put(upgradePlugin(plugin, new Map())); };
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

  /** Deletes every record of a store. */
  async clear(store: StoreName): Promise<void> {
    const tx = this.db.transaction(store, 'readwrite');
    tx.objectStore(store).clear();
    await done(tx);
  }

  /** Atomic multi-store write: either every put/delete lands or none does. */
  async batch(work: (
    put: <S extends StoreName>(store: S, value: Stores[S]) => void,
    remove: (store: StoreName, key: string) => void,
  ) => void): Promise<void> {
    const tx = this.db.transaction(Object.keys(keyPaths), 'readwrite');
    try {
      work(
        (store, value) => tx.objectStore(store).put(value),
        (store, key) => tx.objectStore(store).delete(key),
      );
    } catch (error) {
      tx.abort();
      throw error;
    }
    await done(tx);
  }

  async settings(): Promise<Settings> {
    const stored = await this.get('settings', 'settings');
    return upgradeSettings({ ...defaultSettings, ...stored, limits: { ...defaultSettings.limits, ...stored?.limits }, folders: stored?.folders ?? [] });
  }

  async saveSettings(update: Partial<Settings>): Promise<Settings> {
    const next = { ...(await this.settings()), ...update, id: 'settings' as const };
    await this.put('settings', next);
    return next;
  }

  /** Deletes a plugin and takes it out of the run settings. Its artifact stays in the cache (runs name it by hash). */
  async deletePlugin(pluginId: string): Promise<void> {
    const settings = await this.settings();
    await this.batch((put, remove) => {
      remove('plugins', pluginId);
      put('settings', { ...settings,
        completion: settings.completion === pluginId ? null : settings.completion,
        strategy: settings.strategy === pluginId ? null : settings.strategy,
        lineup: settings.lineup.filter(e => e.pluginId !== pluginId) });
    });
  }

  /**
   * Renames a plugin (its file and class) to `to`, with `draft` as its source (the class renamed in it). The run
   * settings follow the new ID. Its build is dropped, as before a compile: it was built from the class's old name, so
   * the next run or ビルド compiles it again. Its compiled code goes too, unless another plugin's build uses it. Run
   * records keep the name the plugin had when they ran.
   */
  async renamePlugin(from: string, to: string, draft: string): Promise<void> {
    const plugin = await this.get('plugins', from);
    if (!plugin) throw new Error(`${from} が見つかりません。`);
    const settings = await this.settings();
    const { build, ...unbuilt } = plugin;
    const shared = build && (await this.all('plugins')).some(p => p.id !== from && p.build?.artifactHash === build.artifactHash);
    await this.batch((put, remove) => {
      remove('plugins', from);
      put('plugins', { ...unbuilt, id: to, draft, draftUpdatedAt: new Date().toISOString() });
      if (build && !shared) remove('artifacts', build.artifactHash);
      put('settings', renameInSettings(settings, new Map([[from, to]])));
    });
  }

  /**
   * Gives a file the kind its source's parent class says (the studio follows the source): a plugin of another role,
   * a general class, or a Deduction of the other unit. The source is not touched. A file that changes role loses its
   * build, which was made as the old role, and its compiled code too, unless another plugin's build uses it; the run
   * settings drop it where its new role no longer fits (the lineup holds Deductions; the completion and strategy slots
   * their own roles). Run records keep the role it had when they ran.
   */
  async changeKind(id: string, kind: FileKind): Promise<void> {
    const plugin = await this.get('plugins', id);
    if (!plugin) throw new Error(`${id} が見つかりません。`);
    const role = roleOfKind(kind);
    const unit = kind === 'board' || kind === 'line' ? { unit: kind } : {};
    // A Deduction that only changes its unit keeps its role, its build and its place: the next run or ビルド sees
    // that its source changed and builds it again.
    if (role === (plugin.role ?? 'deduction')) {
      const { unit: _old, ...same } = plugin;
      await this.put('plugins', { ...same, role, ...unit });
      return;
    }
    const settings = await this.settings();
    const { build, unit: _unit, ...rest } = plugin;
    const shared = build && (await this.all('plugins')).some(p => p.id !== id && p.build?.artifactHash === build.artifactHash);
    await this.batch((put, remove) => {
      put('plugins', { ...rest, role, ...unit });
      if (build && !shared) remove('artifacts', build.artifactHash);
      put('settings', { ...settings,
        completion: settings.completion === id && role !== 'completion' ? null : settings.completion,
        strategy: settings.strategy === id && role !== 'strategy' ? null : settings.strategy,
        lineup: role === 'deduction' ? settings.lineup : settings.lineup.filter(e => e.pluginId !== id) });
    });
  }

  /** Renames the folder `from` to `to`: its subfolders and the plugins in them move with it (the plugins keep their IDs). */
  async renameFolder(from: string, to: string): Promise<void> {
    const settings = await this.settings();
    const plugins = await this.all('plugins');
    await this.batch(put => {
      for (const plugin of plugins) {
        const folder = movedPath(plugin.folder, from, to);
        if (folder !== plugin.folder) put('plugins', { ...plugin, folder });
      }
      put('settings', { ...settings, folders: [...new Set(settings.folders.map(f => movedPath(f, from, to)))] });
    });
  }

  close() {
    this.db.close();
  }
}

// ---- Backup (JSON export / import) ----------------------------------------------------------

export { BACKUP_FORMAT, type Backup, type ImportPlan } from './builds';

/** Sources, records and settings. Compiled artifacts are excluded: they are rebuilt and checked after import. */
export async function exportBackup(db: Database): Promise<Backup> {
  return {
    format: BACKUP_FORMAT,
    schemaVersion: 4,
    exportedAt: new Date().toISOString(),
    puzzles: await db.all('puzzles'),
    plugins: await db.all('plugins'),
    runs: await db.all('runs'),
    settings: await db.settings(),
  };
}

export function planImport(db: Database, text: string): Promise<ImportPlan> {
  return planBackupImport(text, (store, key) => db.get(store, key));
}

/** Imports atomically. Existing records are kept unless `overwrite`. Imported code is never compiled or run here. */
export async function applyImport(db: Database, plan: ImportPlan, overwrite: boolean): Promise<number> {
  const writes = importWrites(plan, overwrite);
  await db.batch(put => {
    for (const { store, value } of writes) put(store, value as never);
  });
  return writes.length;
}
