// Startup and request timings in a fresh browser context: `playwright-cli -s=<session> run-code --filename=tests/measure.js`
// on a page with the locally served app open. Uses the page's Worker clients (window.__lab) directly.
async page => {
  const browser = page.context().browser();
  const context = await browser.newContext();
  const responses = [];
  context.on('response', response => responses.push(response));
  try {
    const tab = await context.newPage();
    const start = Date.now();
    await tab.goto(page.url().split('#')[0] + '#/solve');
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready', null, { timeout: 90000 });
    const readyMs = Date.now() - start;
    const lengths = await Promise.all(responses.map(async r => Number(await r.headerValue('content-length') || 0)));
    const timings = await tab.evaluate(async () => {
      const { compiler, exec } = window.__lab;
      const plugin = 'using System.Collections.Generic; using System.Threading; using OekakiLogic.Api; public class P : BoardDeductionPlugin { public override IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken ct) { foreach (var line in board.Lines) { ct.ThrowIfCancellationRequested(); } yield break; } }';
      const scope = 'using OekakiLogic.Api; class Scope { public int N(IReadOnlyBoard board) => board.Width; }';
      const puzzle = { schemaVersion: 1, width: 20, height: 20, rowClues: Array(20).fill([10]), columnClues: Array(20).fill([10]), initialCells: [] };
      const limits = { maxSteps: null, maxDeductionsPerCall: 100000, perCallMs: 2000, runMs: 30000 };
      const sha = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
      const once = async i => {
        const t0 = performance.now();
        const source = scope + ' // ' + i;
        const completion = await compiler.complete(source, source.indexOf('board.Width') + 6);
        if (!completion.items.some(item => item.label === 'Width')) throw Error('Missing Width');
        const t1 = performance.now();
        const built = await compiler.build(plugin + ' // ' + i, 'Measure_v' + i);
        if (built.status !== 'ok') throw Error(JSON.stringify(built));
        const t2 = performance.now();
        const image = Uint8Array.from(atob(built.image), c => c.charCodeAt(0));
        const hash = 'sha256:' + await sha(image);
        await exec.ensureLoaded([{ hash, image, entryType: built.entryType }], 10000);
        await exec.start({ puzzle, startBoard: null, plugins: [{ pluginId: 'measure.p', version: String(i), artifactHash: hash }], limits }, 10000);
        const snapshot = await exec.step(100, 1000, 10000);
        if (snapshot.status !== 'STALLED') throw Error(JSON.stringify(snapshot));
        return [t1 - t0, t2 - t1, performance.now() - t2];
      };
      await once(-1);
      const samples = [];
      for (let i = 0; i < 20; i++) samples.push(await once(i));
      const summarize = values => {
        values.sort((a, b) => a - b);
        const r = n => Math.round(n * 10) / 10;
        return { medianMs: r((values[9] + values[10]) / 2), p95Ms: r(values[18]), maxMs: r(values[19]) };
      };
      return {
        n: samples.length,
        completion: summarize(samples.map(s => s[0])),
        build: summarize(samples.map(s => s[1])),
        loadStartRun20x20: summarize(samples.map(s => s[2])),
      };
    });
    return {
      browser: browser.version(), readyMs, bootResponses: lengths.length,
      bootContentLengthBytes: lengths.reduce((a, b) => a + b, 0), timings,
    };
  } finally {
    await context.close();
  }
}
