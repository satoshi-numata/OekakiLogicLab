// A fresh Chrome context for startup, followed by 20 timed Worker requests.
async page => {
  const browser = page.context().browser();
  const context = await browser.newContext();
  const responses = [];
  context.on('response', response => responses.push(response));
  try {
    const tab = await context.newPage();
    const start = Date.now();
    await tab.goto(page.url());
    await tab.waitForFunction(() => document.querySelector('#diagnostics')?.textContent === 'エラー・警告なし', null, { timeout: 60000 });
    const readyMs = Date.now() - start;
    const bootResponses = responses.slice();
    const lengths = await Promise.all(bootResponses.map(async response =>
      Number(await response.headerValue('content-length') || 0)));
    const timings = await tab.evaluate(async () => {
      const worker = new Worker('./compiler-worker.js', { type: 'module' });
      try {
        await new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => data.ready ? resolve() : reject(Error(data.bootError));
          worker.onerror = reject;
        });
        const source = 'using OekakiLogic.Api; class Scope { public int N(IReadOnlyBoard board) => board.Width; }';
        const plugin = 'using System.Collections.Generic; using System.Threading; using OekakiLogic.Api; public class P : IAlgorithm { public IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken ct) { yield break; } }';
        let id = 0;
        const request = (action, code, offset) => new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data.result);
          worker.postMessage({ action, source: code, offset, id: ++id });
        });
        const once = async i => {
          // Change the source to exercise fresh compilations and equivalent edited documents.
          const updated = source + ' // ' + i;
          const start = performance.now();
          const completion = await request('Complete', updated, updated.indexOf('board.Width') + 6);
          if (!completion.items.some(item => item.label === 'Width')) throw Error('Missing Width');
          const midpoint = performance.now();
          const run = await request('Run', plugin + ' // ' + i);
          if (run.runStatus !== 'STALLED') throw Error(JSON.stringify(run));
          return [midpoint - start, performance.now() - midpoint];
        };
        await once(-1);
        const samples = [];
        for (let i = 0; i < 20; i++) samples.push(await once(i));
        const summarize = values => {
          values.sort((a, b) => a - b);
          return { medianMs: (values[9] + values[10]) / 2, p95Ms: values[18], maxMs: values[19] };
        };
        return { n: samples.length, completion: summarize(samples.map(s => s[0])), compileLoadRun: summarize(samples.map(s => s[1])) };
      } finally {
        worker.terminate();
      }
    });
    return { browser: browser.version(), readyMs, bootResponses: lengths.length,
      bootContentLengthBytes: lengths.reduce((a,b) => a+b, 0), timings };
  } finally {
    await context.close();
  }
}
