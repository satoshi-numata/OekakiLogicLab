import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';

// The version shown at the right of the app's name (package.json's version).
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const directory = 'dist/wwwroot/assets';
await rm(directory, { recursive: true, force: true });
await mkdir(directory, { recursive: true });
// Content-addressed URLs prevent a normal reload from reusing an earlier UI or editor Worker.
// Build the Worker first so its actual URL becomes part of the app bundle (and therefore its hash).
const options = {
  bundle: true, outdir: directory, format: 'esm', minify: true, target: 'es2022',
  entryNames: '[name]-[hash]', metafile: true,
  loader: { '.ttf': 'file', '.svg': 'text' }, legalComments: 'eof', logLevel: 'warning',
};
const worker = await build({ ...options, entryPoints: { 'editor-worker': 'monaco-editor/esm/vs/editor/editor.worker.js' } });
const entry = result => Object.entries(result.metafile.outputs).find(([path, output]) => output.entryPoint && path.endsWith('.js'));
const assetUrl = path => './' + relative('dist/wwwroot', path).split('\\').join('/');
const [workerPath] = entry(worker);
const app = await build({
  ...options, entryPoints: { app: 'ui/src/main.tsx' }, jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"', __APP_VERSION__: JSON.stringify(version), __EDITOR_WORKER_URL__: JSON.stringify(assetUrl(workerPath)) },
});
const [appPath, appOutput] = entry(app);
if (!appOutput.cssBundle) throw new Error('The app stylesheet was not emitted.');
// License texts for the published site (THIRD-PARTY-NOTICES.md lists every bundled component).
// The .NET runtime's and Roslyn's notices are already there (Runtime.csproj, PublishLicenseNotices).
// Every npm package that went into a bundle gets its LICENSE copied, e.g. the icons of
// ui/src/components/Icon.tsx (Google's Material Symbols, bundled as inline SVG).
const licenses = 'dist/wwwroot/licenses';
await mkdir(licenses, { recursive: true });
await copyFile('LICENSE', licenses + '/OekakiLogicLab-LICENSE.txt');
await copyFile('THIRD-PARTY-NOTICES.md', licenses + '/THIRD-PARTY-NOTICES.md');
const bundledPackages = new Set([worker, app].flatMap(result => Object.keys(result.metafile.inputs))
  .map(path => path.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean));
for (const name of bundledPackages) {
  const file = name.replace(/^@/, '').replace('/', '-');
  await copyFile(`node_modules/${name}/LICENSE`, `${licenses}/${file}-LICENSE.txt`);
}
await copyFile('node_modules/monaco-editor/ThirdPartyNotices.txt', licenses + '/monaco-editor-ThirdPartyNotices.txt');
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
// Publish the HTML links only after all of their targets have been built.
const html = (await readFile('src/Runtime/wwwroot/index.html', 'utf8'))
  .replace('./assets/app.js', assetUrl(appPath))
  .replace('./assets/app.css', assetUrl(appOutput.cssBundle));
await writeFile('dist/wwwroot/index.html', html);
