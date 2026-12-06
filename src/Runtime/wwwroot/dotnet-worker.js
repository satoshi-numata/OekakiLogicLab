// One .NET runtime per Worker. role=compiler: Roslyn language services and Build (never runs plugin code).
// role=execution: loads artifacts and drives the reasoning session; the page terminates it on a watchdog timeout.
import { dotnet } from './_framework/dotnet.js';

const role = new URL(self.location.href).searchParams.get('role');

async function boot() {
  const runtime = await dotnet.create();
  const exports = (await runtime.getAssemblyExports('Runtime.dll')).OekakiLogic.Runtime;
  if (role === 'execution') return exports.ExecutionService;
  if (role !== 'compiler') throw new Error('unknown role: ' + role);
  const service = exports.CompilerService;
  // The reference DLLs keep their names across builds but must match this runtime's plugin API exactly, so the
  // browser always revalidates them instead of reusing a cached copy from an earlier build.
  const get = async path => {
    const response = await fetch(path, { cache: 'no-cache' });
    if (!response.ok) throw new Error(path + ' (' + response.status + ')');
    return response;
  };
  const manifest = await (await get('./refs/list.txt')).text();
  const references = await Promise.all(manifest.trim().split(/\s+/).map(async file =>
    new Uint8Array(await (await get('./refs/' + file)).arrayBuffer())));
  for (const reference of references) service.AddReference(reference);
  return service;
}

try {
  const service = await boot();
  self.onmessage = async ({ data: { id, method, args } }) => {
    try {
      if (typeof service[method] !== 'function') throw new Error('unknown method: ' + method);
      self.postMessage({ id, result: await service[method](...args) });
    } catch (error) {
      self.postMessage({ id, error: String(error) });
    }
  };
  self.postMessage({ ready: true });
} catch (error) {
  self.postMessage({ bootError: String(error) });
}
