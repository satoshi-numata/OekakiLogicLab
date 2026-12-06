import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyFile, cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';

// The version shown at the right of the app's name (package.json's version).
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const directory = 'dist/wwwroot/assets';
await rm(directory, { recursive: true, force: true });
await mkdir(directory, { recursive: true });
await build({
  entryPoints: { app: 'ui/src/main.tsx', 'editor-worker': 'monaco-editor/esm/vs/editor/editor.worker.js' },
  bundle: true, outdir: directory, format: 'esm', minify: true, target: 'es2022',
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', __APP_VERSION__: JSON.stringify(version) },
  loader: { '.ttf': 'file' }, legalComments: 'eof', logLevel: 'warning',
});
await copyFile('node_modules/monaco-editor/LICENSE', directory + '/Monaco-LICENSE.txt');
await copyFile('node_modules/monaco-editor/ThirdPartyNotices.txt', directory + '/Monaco-ThirdPartyNotices.txt');
await cp('src/Runtime/wwwroot', 'dist/wwwroot', { recursive: true });
// The release notes (改訂履歴), opened in another tab from the link next to the version.
await rm('dist/wwwroot/history', { recursive: true, force: true });
await cp('ui/history', 'dist/wwwroot/history', { recursive: true });
// Publish into a fresh directory. .NET uses fingerprinted asset names, so a
// recursive copy over a previous build would keep obsolete assemblies.
const staging = await mkdtemp(join(tmpdir(), 'oekaki-validator-'));
try {
  execFileSync('dotnet', ['publish', 'src/ValidatorBrowser', '-c', 'Release', '-p:RestoreLockedMode=true', '-o', staging], { stdio: 'inherit' });
  const destination = 'dist/wwwroot/validator';
  await rm(destination, { recursive: true, force: true });
  await cp(join(staging, 'wwwroot'), destination, { recursive: true });
} finally {
  await rm(staging, { recursive: true, force: true });
}
