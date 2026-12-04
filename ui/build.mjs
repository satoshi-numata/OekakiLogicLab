import { build } from 'esbuild';
import { copyFile, cp, mkdir, rm } from 'node:fs/promises';

const directory = 'dist/wwwroot/assets';
await rm(directory, { recursive: true, force: true });
await mkdir(directory, { recursive: true });
await build({
  entryPoints: { app: 'ui/src/main.tsx', 'editor-worker': 'monaco-editor/esm/vs/editor/editor.worker.js' },
  bundle: true, outdir: directory, format: 'esm', minify: true, target: 'es2022',
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.ttf': 'file' }, legalComments: 'eof', logLevel: 'warning',
});
await copyFile('node_modules/monaco-editor/LICENSE', directory + '/Monaco-LICENSE.txt');
await copyFile('node_modules/monaco-editor/ThirdPartyNotices.txt', directory + '/Monaco-ThirdPartyNotices.txt');
await cp('src/Runtime/wwwroot', 'dist/wwwroot', { recursive: true });
