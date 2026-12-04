// Run with playwright-cli run-code --filename=tests/browser.js on the locally served app.
async page => {
  const context = page.context();
  const checks = [];
  const requests = [];
  const errors = [];
  const onRequest = req => requests.push({ url: req.url(), method: req.method() });
  const onError = e => errors.push(String(e));
  context.on('request', onRequest);
  page.on('pageerror', onError);
  const check = (name, passed, detail) => {
    if (!passed) throw new Error(name + ': ' + JSON.stringify(detail));
    checks.push({ name, detail });
  };
  const has = (selector, text) => page.waitForFunction(([selector, text]) =>
    document.querySelector(selector)?.textContent.includes(text), [selector, text], { timeout: 25000 });
  const read = selector => page.locator(selector).innerText();
  const input = page.getByRole('textbox');
  const isMac = await page.evaluate(() => navigator.platform.includes('Mac'));
  const replace = async value => {
    await input.focus();
    await page.keyboard.press('Escape');
    await page.keyboard.press(isMac ? 'Meta+a' : 'Control+a');
    await page.keyboard.insertText(value);
  };
  const wrap = body => 'using System.Collections.Generic;\nusing System.Threading;\nusing OekakiLogic.Api;\npublic sealed class Test : IAlgorithm\n{\n    public IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken ct)\n    {\n        ' + body + '\n    }\n}';
  const bodyLine = 8;
  const execute = async (state, output) => {
    await page.locator('#run').click();
    await has('#run-meta', state);
    const result = await read('#result');
    if (!result.includes(output)) throw new Error('Unexpected output: ' + result);
    return { result, meta: await read('#run-meta') };
  };
  const completion = async (prefix, expected, excluded) => {
    // Paste a partially written method, then type the dot to exercise the editor provider.
    await replace('using OekakiLogic.Api;\nclass T { string Read(IReadOnlyBoard board) { var item = ' + prefix + '; return item');
    const start = Date.now();
    await page.keyboard.type('.');
    const popup = page.locator('.suggest-widget.visible');
    await popup.getByRole('option', { name: new RegExp(expected) }).first().waitFor({ timeout: 15000 });
    const names = await popup.locator('.label-name').allTextContents();
    check('dot completion ' + prefix, names.includes(expected) && !names.includes(excluded), { names, ms: Date.now() - start });
    await page.keyboard.press('Escape');
  };
  try {
    // Reload inside the instrumented session so requests also include Worker boot and metadata.
    const start = Date.now();
    await page.reload();
    await has('#diagnostics', 'エラー・警告なし');
    const readyMs = Date.now() - start;
    const colors = await page.locator('.view-lines span[class^=mtk]').evaluateAll(nodes =>
      [...new Set(nodes.map(n => getComputedStyle(n).color))]);
    check('syntax highlighting', colors.length >= 3, colors);
    const sample = await execute('STALLED', '0 手');
    check('template plugin runs on the engine and stalls (A01)', true, sample);
    await completion('board', 'GetRow', 'Length');
    await completion('board.GetRow(0)', 'Clues', 'GetRow');
    await replace('using OekakiLogic.Api;\nclass T { Boa');
    await page.locator('#complete').click();
    await page.locator('.suggest-widget.visible').getByRole('option', {name:/Board/}).first().waitFor();
    await page.keyboard.press('Enter');
    await has('.view-lines', 'Board');
    check('API class completion and insertion', true, 'Boa → Board');
    const baseline = requests.length;
    await context.setOffline(true);
    const compact = 'using System.Collections.Generic;using System.Threading;using OekakiLogic.Api;\npublic class Test:IAlgorithm{public IEnumerable<Deduction> Infer(IReadOnlyBoard board,CancellationToken ct){var row=board.GetRow(0);yield return new Deduction([row.Assign(row.Length/2,CellState.Filled)],Evidence.FromLine(row.Id,"v2="+(row.Length+board.Height)));}}';
    await replace(compact);
    const before = await execute('STALLED', 'v2=10');
    if (!before.result.includes('(列3,行1)=黒')) throw new Error('Unexpected step: ' + before.result);
    await page.locator('#format').click();
    await page.waitForFunction(() => document.querySelector('.view-lines').textContent.replaceAll('\u00a0', ' ').includes('row = board.GetRow(0)'));
    const after = await execute('STALLED', 'v2=10');
    check('new version / offline format and execution', before.result === after.result, { before, after });
    await replace(wrap('return board.Width;'));
    await has('#diagnostics', 'CS0029');
    const diagnostic = await read('#diagnostics');
    await page.locator('.squiggly-error').first().waitFor();
    // Read the rendered line: the editor re-indents pasted text.
    const column = (await page.locator('.view-line', { hasText: 'board.Width' }).first().textContent()).replaceAll('\u00a0', ' ').indexOf('board.Width') + 1;
    check('semantic error location and marker', column > 0 && diagnostic.includes(bodyLine + ' 行 ' + column + ' 列'), diagnostic);
    const failed = await execute('コンパイルエラー', 'CS0029');
    check('invalid edit never runs old DLL', !failed.result.includes('v2=10'), failed);
    await replace(wrap('return "ok"'));
    await has('#diagnostics', 'CS1002');
    check('syntax error', true, await read('#diagnostics'));
    await replace('public class Empty {}');
    check('contract validation', true, await execute('実行エラー', 'IAlgorithm'));
    await replace(wrap('throw new System.InvalidOperationException("fixture-exception");'));
    check('plugin exception is PLUGIN_ERROR', true, await execute('PLUGIN_ERROR', 'fixture-exception'));
    await replace(wrap('yield return new Deduction([new CellAssignment(9, 9, CellState.Filled)], new Evidence([], [], "oob"));'));
    const invalid = await execute('INVALID_DEDUCTION', '盤面（5 × 5）の外');
    check('engine structural check rejects out-of-bounds (A04)', invalid.result.includes('0 手'), invalid);
    await replace(wrap('var a = new[] { "xx#xx", "x###x", "#####", "x###x", "xx#xx" }; for (var y = 0; y < board.Height; y++) for (var x = 0; x < board.Width; x++) if (board[x, y] == CellState.Unknown) yield return new Deduction([new CellAssignment(x, y, a[y][x] == \'#\' ? CellState.Filled : CellState.Empty)], new Evidence([], [], "answer key fixture"));'));
    const solved = await execute('SOLVED', '25 手');
    check('answer-key fixture reaches SOLVED in WebAssembly', solved.result.includes('#####'), solved);
    await completion('board.GetRow(1)', 'Length', 'Height');
    check('no requests during offline editing and execution', requests.length === baseline, requests.slice(baseline));
    await context.setOffline(false);
    await replace(wrap('while (true) { }'));
    await page.locator('#run').click();
    await page.waitForTimeout(350);
    await page.locator('#stop').click();
    await has('#result', '操作により');
    await has('#diagnostics', 'エラー・警告なし');
    check('manual termination preserves source', (await read('.view-lines')).includes('while'), await read('#result'));
    await page.locator('#run').click();
    await has('#result', '時間制限');
    await has('#diagnostics', 'エラー・警告なし');
    check('watchdog recovery', true, await read('#result'));
    await replace(wrap('yield return new Deduction([board.GetRow(0).Assign(0, CellState.Empty)], new Evidence([], [], "recovered"));'));
    check('execution after termination', true, await execute('STALLED', 'recovered'));
    const http = requests.filter(r => /^https?:/.test(r.url));
    const origin = new URL(page.url()).origin;
    check('static same-origin GET only', http.every(r => new URL(r.url).origin === origin && r.method === 'GET'), http.length);
    check('no page exceptions', errors.length === 0, errors);
    return { browser: await page.evaluate(() => navigator.userAgent), readyMs, checks };
  } catch (error) {
    throw new Error(String(error) + ' after ' + checks.map(c => c.name).join(', ') +
      '\n' + await page.locator('main').innerText());
  } finally {
    await context.setOffline(false);
    context.off('request', onRequest);
    page.off('pageerror', onError);
  }
}
