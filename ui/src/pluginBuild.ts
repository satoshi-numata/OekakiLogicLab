// Building a plugin: the one way its code is made, from the studio (ビルド, 実行) and from 実験広場 (before a run).
// The previous build and its compiled code are deleted first, so a failed build leaves the plugin unbuilt: it cannot
// run until a build succeeds. Whatever runs is therefore each plugin's latest build, and runs need not name the code.
// A plugin is compiled with every general class (a file with no parent class), so a build records the general classes
// it was compiled with; when one of them changes, the build is out of date as when the plugin's own source changes.
import { assemblyName } from './builds';
import type { Database } from './db';
import { decodeBase64, type CompilerClient, type ExecutionClient, type Marker } from './dotnet';
import { fileName, simpleName } from './files';
import { now, sha256 } from './model';
import { COMPILER, isClassFile, kindLabels, kindOf, PLUGIN_API_VERSION, type ClassSource, type PluginBuild, type PluginRecord, type PluginRole } from './types';

export interface BuildServices {
  db: Database;
  compiler: CompilerClient;
  exec: ExecutionClient;
  watchdogMs: number;
}

export type BuildOutcome =
  /** The new build, the plugin as stored with it, and a note when Describe() could not be read. */
  | { ok: true; build: PluginBuild; plugin: PluginRecord; markers: Marker[]; describeError: string }
  /** Why the build failed; `markers` are the compiler's (null when it did not get that far), errors among them if `compileErrors`. */
  | { ok: false; message: string; markers: Marker[] | null; compileErrors?: true };

/** The general classes among the files, as they are compiled with a plugin: by ID, in ordinal order. */
export const classSources = (files: Pick<PluginRecord, 'id' | 'role' | 'draft'>[], exclude?: string): ClassSource[] =>
  files.filter(f => isClassFile(f) && f.id !== exclude).map(f => ({ id: f.id, source: f.draft }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

const sameClasses = (a: ClassSource[] = [], b: ClassSource[]) =>
  a.length === b.length && a.every((c, i) => c.id === b[i].id && c.source === b[i].source);

/**
 * The plugins whose source, or the general classes compiled with it, differ from their last build (or that have none):
 * they are built before they run.
 */
export const needsBuild = (plugin: PluginRecord, classes: ClassSource[], source = plugin.draft) =>
  !plugin.build || plugin.build.source !== source || !sameClasses(plugin.build.classes, classes);

/** Deletes a plugin's build and its compiled code (unless another plugin's build uses the same code). */
export async function dropBuild(db: Database, id: string) {
  const plugin = await db.get('plugins', id);
  if (!plugin?.build) return;
  const { build, ...unbuilt } = plugin;
  const shared = (await db.all('plugins')).some(p => p.id !== id && p.build?.artifactHash === build.artifactHash);
  await db.batch((put, remove) => {
    put('plugins', unbuilt);
    if (!shared) remove('artifacts', build.artifactHash);
  });
}

/**
 * Builds `source` as the plugin's code, even when it has not changed since the last build: the previous build is
 * deleted first, then the source is compiled with the general classes as stored, checked (role, class name) and asked
 * for its Describe() in the execution Worker. On success the source becomes the plugin's draft and build, and the
 * compiled code is stored.
 */
export async function buildPlugin({ db, compiler, exec, watchdogMs }: BuildServices, id: string, source: string): Promise<BuildOutcome> {
  await dropBuild(db, id);
  const plugin = await db.get('plugins', id);
  if (!plugin) return { ok: false, message: `${id} が見つかりません。`, markers: null };
  if (isClassFile(plugin))
    return { ok: false, message: `${fileName(id)} は一般クラスです。一般クラスは実行用のコードを作らず、プラグインをビルドするときに一緒にコンパイルされます。`, markers: null };
  const classes = classSources(await db.all('plugins'));
  const sourceHash = await sha256(source);
  const result = await compiler.build(source, assemblyName(id, sourceHash), classes);
  if (result.status === 'compile') {
    const inClasses = result.classErrors?.length ? `一般クラス ${result.classErrors.join('・')} にコンパイルエラーがあります。` : '';
    const own = result.markers.some(m => m.severity === 'Error') || !inClasses ? 'コンパイルエラーがあります。' : '';
    return { ok: false, message: own + inClasses, markers: result.markers, compileErrors: true };
  }
  if (result.status === 'contract') return { ok: false, message: result.message, markers: result.markers };
  const role = (plugin.role ?? 'deduction') as PluginRole;
  if (result.role !== role)
    return {
      ok: false, markers: result.markers,
      message: `このファイルの種類は ${kindLabels[kindOf(plugin)]} ですが、ソースは ${kindLabels[kindOf({ role: result.role, unit: result.unit ?? undefined })]} です。`
        + 'ソースのほうが正しければ、エディタの上の「親クラス」で種類を変えてください。',
    };
  // As in C#, the class is named after its file.
  if (simpleName(result.entryType) !== id)
    return { ok: false, message: `クラス名 ${simpleName(result.entryType)} を、ファイル名 ${fileName(id)} と同じ ${id} にしてください。`, markers: result.markers };
  const image = decodeBase64(result.image);
  const artifactHash = await sha256(image);
  // The plugin describes itself: Describe() runs in the execution Worker, under the watchdog.
  let description: string | null = null;
  let describeError = '';
  try {
    await exec.ensureLoaded([{ hash: artifactHash, image, entryType: result.entryType }], watchdogMs);
    description = await exec.describe(artifactHash, watchdogMs);
  } catch (error) {
    describeError = `Describe() の結果を取得できませんでした（${error instanceof Error ? error.message : String(error)}）。`;
  }
  const build: PluginBuild = {
    role: result.role, ...(result.unit ? { unit: result.unit } : {}), source, sourceHash, artifactHash,
    entryType: result.entryType, apiVersion: PLUGIN_API_VERSION, compiler: COMPILER, compiledAt: now(), description,
    ...(classes.length ? { classes } : {}),
  };
  const stored: PluginRecord = { ...plugin, ...(result.unit ? { unit: result.unit } : {}), draft: source, draftUpdatedAt: now(), build };
  await db.batch(put => {
    put('artifacts', { hash: artifactHash, image, entryType: result.entryType });
    put('plugins', stored);
  });
  return { ok: true, build, plugin: stored, markers: result.markers, describeError };
}

export type ClassCheck =
  | { ok: true; message: string; markers: Marker[] }
  | { ok: false; message: string; markers: Marker[] | null; compileErrors?: true };

/**
 * Compiles a general class with the other general classes as stored, to show it has no errors. Nothing is kept: a
 * general class is compiled again with each plugin that is built. As in C#, the file declares the class it is named after.
 */
export async function checkClass({ db, compiler }: Pick<BuildServices, 'db' | 'compiler'>, id: string, source: string): Promise<ClassCheck> {
  const result = await compiler.checkClass(source, classSources(await db.all('plugins'), id));
  const others = result.classErrors.length ? `一般クラス ${result.classErrors.join('・')} にコンパイルエラーがあります。` : '';
  if (!result.ok) {
    const own = result.markers.some(m => m.severity === 'Error') || !others ? 'コンパイルエラーがあります。' : '';
    return { ok: false, message: own + others, markers: result.markers, compileErrors: true };
  }
  if (!result.types.includes(id))
    return { ok: false, message: `ファイル名 ${fileName(id)} と同じ名前のクラス ${id} を宣言してください。`, markers: result.markers };
  return { ok: true, message: 'コンパイルしました。エラーはありません。', markers: result.markers };
}
