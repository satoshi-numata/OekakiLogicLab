// This worker owns only the verification runtime. There is no plugin loader.
// The runtime boots once per Worker, so a batch of checks (experiments) reuses it. `id` is echoed back.
import { dotnet } from './_framework/dotnet.js';

let api;
const boot = async () => (await (await dotnet.create()).getAssemblyExports('ValidatorBrowser.dll')).OekakiLogic.ValidationHost.Program;

self.onmessage = async ({ data }) => {
  try {
    api ??= boot();
    const program = await api;
    const result = data.puzzleJson !== undefined
      ? program.CheckPuzzle(data.puzzleJson, data.timeMs, data.maxNodes)
      : program.Check(JSON.stringify(data.trace), data.revision, data.timeMs, data.maxNodes);
    self.postMessage({ id: data.id, report: JSON.parse(result) });
  } catch (error) {
    self.postMessage({ id: data.id, error: String(error) });
  }
};
