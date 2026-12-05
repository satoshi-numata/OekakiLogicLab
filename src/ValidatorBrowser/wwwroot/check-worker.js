// This worker owns only the verification runtime. There is no plugin loader.
import { dotnet } from './_framework/dotnet.js';

self.onmessage = async ({ data }) => {
  try {
    const runtime = await dotnet.create();
    const api = (await runtime.getAssemblyExports('ValidatorBrowser.dll')).OekakiLogic.ValidationHost.Program;
    const result = data.puzzleJson !== undefined
      ? api.CheckPuzzle(data.puzzleJson, data.timeMs, data.maxNodes)
      : api.Check(JSON.stringify(data.trace), data.revision, data.timeMs, data.maxNodes);
    self.postMessage({ report: JSON.parse(result) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
