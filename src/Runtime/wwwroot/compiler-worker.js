import { dotnet } from './_framework/dotnet.js';

async function loadCompiler() {
  const runtime = await dotnet.create();
  const exports = await runtime.getAssemblyExports('Runtime.dll');
  const compiler = exports.OekakiLogic.Runtime.Compiler;
  const get = async path => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(path + ' (' + response.status + ')');
    return response;
  };
  const manifest = await (await get('./refs/list.txt')).text();
  const references = await Promise.all(manifest.trim().split(/\s+/).map(async file =>
    new Uint8Array(await (await get('./refs/' + file)).arrayBuffer())));
  for (const reference of references) compiler.AddReference(reference);
  return compiler;
}

try {
  const compiler = await loadCompiler();
  self.onmessage = async ({ data: { id, action, source, offset } }) => {
    try {
      const result = await (action === 'Complete' ? compiler.Complete(source, offset) : compiler[action](source));
      self.postMessage({ id, result: action === 'Format' ? result : JSON.parse(result) });
    } catch (error) {
      self.postMessage({ id, error: String(error) });
    }
  };
  self.postMessage({ ready: true });
} catch (error) {
  self.postMessage({ bootError: String(error) });
}
