// Building a plugin: the one way its code is made, from the studio (ビルド, 実行) and from 実験広場 (before a run).
// The previous build and its compiled code are deleted first, so a failed build leaves the plugin unbuilt: it cannot
// run until a build succeeds. Whatever runs is therefore each plugin's latest build, and runs need not name the code.
import { assemblyName } from './builds';
import type { Database } from './db';
import { decodeBase64, type CompilerClient, type ExecutionClient, type Marker } from './dotnet';
import { fileName, simpleName } from './files';
import { now, sha256 } from './model';
import { COMPILER, PLUGIN_API_VERSION, roleLabels, type PluginBuild, type PluginRecord } from './types';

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

/** The plugins whose source differs from their last build (or that have none): they are built before they run. */
export const needsBuild = (plugin: PluginRecord, source = plugin.draft) => !plugin.build || plugin.build.source !== source;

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
 * deleted first, then the source is compiled, checked (role, class name) and asked for its Describe() in the execution
 * Worker. On success the source becomes the plugin's draft and build, and the compiled code is stored.
 */
export async function buildPlugin({ db, compiler, exec, watchdogMs }: BuildServices, id: string, source: string): Promise<BuildOutcome> {
  await dropBuild(db, id);
  const plugin = await db.get('plugins', id);
  if (!plugin) return { ok: false, message: `${id} が見つかりません。`, markers: null };
  const sourceHash = await sha256(source);
  const result = await compiler.build(source, assemblyName(id, sourceHash));
  if (result.status === 'compile') return { ok: false, message: 'コンパイルエラーがあります。', markers: result.markers, compileErrors: true };
  if (result.status === 'contract') return { ok: false, message: result.message, markers: result.markers };
  if (result.role !== (plugin.role ?? 'deduction'))
    return { ok: false, message: `このプラグインの種類は ${roleLabels[plugin.role ?? 'deduction']} です。ソースの役割を確認してください。`, markers: result.markers };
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
  };
  const stored: PluginRecord = { ...plugin, ...(result.unit ? { unit: result.unit } : {}), draft: source, draftUpdatedAt: now(), build };
  await db.batch(put => {
    put('artifacts', { hash: artifactHash, image, entryType: result.entryType });
    put('plugins', stored);
  });
  return { ok: true, build, plugin: stored, markers: result.markers, describeError };
}
