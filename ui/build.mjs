import { build } from 'esbuild';
import { copyFile, cp, mkdir } from 'node:fs/promises';

const directory = 'dist/wwwroot/assets';
await mkdir(directory, { recursive: true });
await build({
  entryPoints: { editor: 'ui/editor.js', 'editor-worker': 'monaco-editor/esm/vs/editor/editor.worker.js' },
  bundle: true, outdir: directory, format: 'esm', minify: true, target: 'es2022',
  loader: { '.ttf': 'file', '.cs': 'text' }, legalComments: 'eof',
});
await copyFile('node_modules/monaco-editor/LICENSE', directory + '/Monaco-LICENSE.txt');
await copyFile('node_modules/monaco-editor/ThirdPartyNotices.txt', directory + '/Monaco-ThirdPartyNotices.txt');
await cp('src/Runtime/wwwroot', 'dist/wwwroot', { recursive: true });
