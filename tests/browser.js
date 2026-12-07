// End-to-end checks of the stage 2 app. Run with `playwright-cli -s=<session> run-code --filename=tests/browser.js`
// on a page that has the locally served app (npm start) open. Every check uses fresh browser contexts, so stored
// data of the session is not touched. Test plugins below are test-only rules (fixed answers, faults), not reasoning.
async page => {
  const url = page.url().split('#')[0];
  const browser = page.context().browser();
  const checks = [];
  const timings = {};
  const check = (name, passed, detail) => {
    if (!passed) throw new Error(name + ': ' + JSON.stringify(detail));
    checks.push({ name, detail });
  };
  const mod = (await page.evaluate(() => navigator.platform.includes('Mac'))) ? 'Meta' : 'Control';

  const using = 'using System.Collections.Generic;\nusing OekakiLogic.Api;\n';
  const plugin = (name, body, members = '') =>
    `${using}public sealed class ${name} : BoardDeductionPlugin\n{\n${members}    public override void Deduce(IBoard board)\n    {\n        ${body}\n    }\n}\n`;
  // Test-only rule: the known answer of the 5x5 cross sample, written one row per call (line unit, rows only).
  const fixedCross = `${using}public sealed class FixedCross : LineDeductionPlugin
{
    private static readonly string[] Answer = ["..#..", ".###.", "#####", ".###.", "..#.."];
    public override void DeduceLine(ILine line)
    {
        if (line.Axis != Axis.Row) return;
        for (var x = 0; x < line.Length; x++)
            line.SetAnswer(x, Answer[line.Index][x] == '#' ? CellState.Black : CellState.White, reason: "test fixture row " + line.Index);
    }
}
`;
  const throws = plugin('Throws', 'throw new System.InvalidOperationException("test failure");');
  const loops = plugin('Loops', 'while (true) { }');
  // Test-only fault: a tag that never settles (a counter), so every call is a new tag state.
  const endless = plugin('Endless', 'board.SetTag(0, 0, 0, (count++).ToString());', '    private int count;\n');

  async function openApp(context) {
    const tab = await context.newPage();
    const errors = [];
    tab.on('pageerror', e => errors.push(String(e)));
    const start = Date.now();
    await tab.goto(url + '#/lab');
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready', null, { timeout: 90000 });
    return { tab, errors, readyMs: Date.now() - start };
  }

  const contexts = [];
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    contexts.push(context);
    const requests = [];
    context.on('request', r => requests.push({ url: r.url(), method: r.method() }));
    const { tab, errors, readyMs } = await openApp(context);
    timings.firstReadyMs = readyMs;
    const status = () => tab.locator('[data-testid=run-status]').innerText();
    const meta = () => tab.locator('[data-testid=run-meta]').innerText();
    const waitStatus = (text, timeout = 30000) => tab.waitForFunction(t =>
      document.querySelector('[data-testid=run-status]')?.textContent.includes(t), text, { timeout });
    const button = name => tab.getByRole('button', { name, exact: true });
    const go = async route => {
      await tab.evaluate(r => { location.hash = '#/' + r; }, route);
      await tab.waitForTimeout(150);
    };

    // ---- A01: no plugin, nothing is decided --------------------------------------------------
    await button('実行').click();
    await waitStatus('STALLED');
    check('A01 no plugins: STALLED with 0 steps and 0 known cells', (await meta()).startsWith('0 手 · 確定 0 / 25'), await meta());

    const pages = await tab.locator('nav[aria-label=ページ] a').allTextContents();
    check('the page tabs are 問題の作成, プラグインの開発, 実験広場 and 設定 (推論 and 記録 are one tab)',
      JSON.stringify(pages) === JSON.stringify(['問題の作成', 'プラグインの開発', '実験広場', '設定']), pages);
    // The top page is not a tab: the app's name links to it, and it is what an address without a page shows.
    const brand = tab.locator('header a.brand');
    await brand.click();
    await tab.locator('.home-hero').waitFor({ timeout: 5000 });
    const home = { hash: await tab.evaluate(() => location.hash), current: await brand.getAttribute('aria-current'),
      tabs: await tab.locator('nav[aria-label=ページ] a[aria-current=page]').count(), samples: await tab.locator('pre.home-code').count(),
      studio: await tab.locator('.home-hero a[href="#/studio"]').count(),
      source: await tab.locator('.home-hero .home-note + .home-source a').getAttribute('href') };
    await go('nowhere');
    const unknown = await tab.locator('.home-hero').count();
    await go('lab');
    check('the app name links to the top page, which links to the source on GitHub under its notes on running in the browser, and explains how to write a plugin; an unknown page shows it too',
      home.hash === '#/' && home.current === 'page' && home.tabs === 0 && home.samples === 3 && home.studio === 1 && home.source === 'https://github.com/satoshi-numata/OekakiLogicLab' && unknown === 1, { home, unknown });
    // The version (package.json's) at the right of the app's name, and the link to the release notes in another tab,
    // whose newest entry is that version.
    const version = (await tab.locator('header .app-version').innerText()).trim();
    const historyLink = tab.getByRole('link', { name: '改訂履歴' });
    check('the header shows the version and a link to the release notes that opens in another tab',
      /^\d+\.\d+\.\d+$/.test(version) && await historyLink.getAttribute('target') === 'oekaki-logic-lab-history',
      { version, target: await historyLink.getAttribute('target') });
    const [history] = await Promise.all([context.waitForEvent('page'), historyLink.click()]);
    const historyErrors = [];
    history.on('pageerror', e => historyErrors.push(String(e)));
    await history.waitForLoadState();
    await history.locator('.history-status').filter({ hasText: '件の更新履歴' }).waitFor();
    const latest = await history.evaluate(() => ({
      title: document.title,
      version: document.querySelector('.release:has(.latest-badge) .release-version')?.textContent,
      firstRelease: document.querySelector('.release .release-version')?.textContent,
      open: document.querySelector('.release details')?.open,
      toc: document.querySelectorAll('nav.toc a').length,
    }));
    check('the release notes open with the header\'s version marked as the newest, open, and listed in the contents',
      latest.title === '改訂履歴 - Oekaki Logic Lab' && latest.version === version && latest.firstRelease === version && latest.open && latest.toc >= 3 && historyErrors.length === 0,
      { latest, historyErrors });
    await history.close();
    // 実験広場 is one screen: the list starts with 推論 (the live run, shown beside it), then the saved runs.
    const lab = await tab.evaluate(() => ({
      tab: document.querySelector('nav[aria-label=ページ] a[aria-current=page]')?.textContent, hash: location.hash,
      live: document.querySelector('.lab-list .lab-live')?.getAttribute('aria-current'),
      runsList: !!document.querySelector('nav[aria-label=実行記録の一覧]'), toolbar: !!document.querySelector('[role=toolbar][aria-label=推論の操作]'),
    }));
    check('実験広場 shows the live run and the list of saved runs on one screen',
      lab.tab === '実験広場' && lab.hash === '#/lab' && lab.live === 'true' && lab.runsList && lab.toolbar, lab);

    // ---- Studio: plugins, completion, diagnostics, formatting, compiling --------------------------
    const editor = () => tab.getByRole('textbox', { name: 'C# プラグインエディタ' });
    const diagnostics = () => tab.locator('[data-testid=diagnostics]');
    const compileState = () => tab.locator('[data-testid=compile-state]').innerText();
    // Monaco reuses line nodes, so order them by position rather than by DOM order.
    const editorLines = () => tab.locator('.view-line').evaluateAll(lines =>
      lines.sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top)).map(l => l.innerText));
    const setSource = async text => {
      await editor().focus();
      await tab.keyboard.press('Escape');
      await tab.keyboard.press(mod + '+a');
      await tab.keyboard.insertText(text);
    };
    // The studio shows diagnostics (and, for a line Deduction, its line run) as tabs under the editor.
    const showTab = async (page, name) => {
      const handle = page.getByRole('tab', { name: new RegExp('^' + name) });
      if ((await handle.getAttribute('aria-selected')) !== 'true') await handle.click();
    };
    /** The plugin's compiled code (its last successful compile), or undefined. */
    const buildOf = id => tab.evaluate(async id => (await window.__lab.db.get('plugins', id)).build, id);
    const waitClean = async () => {
      await showTab(tab, 'ビルド結果');
      await tab.waitForFunction(() =>
        document.querySelector('[data-testid=diagnostics]')?.textContent.includes('エラー・警告なし'), null, { timeout: 30000 });
    };
    const create = async id => {
      await go('studio');
      await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
      await tab.getByLabel('新しいプラグインのクラス名').fill(id);
      await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
      await tab.locator(`[data-plugin-id="${id}"][aria-current=true]`).waitFor({ timeout: 10000 });
    };
    const compile = async (source, expected) => {
      if (source) await setSource(source);
      await waitClean();
      const start = Date.now();
      await button('ビルド').click();
      await tab.waitForFunction(t => document.querySelector('[data-testid=compile-state]')?.textContent.includes(t), expected, { timeout: 60000 });
      return Date.now() - start;
    };

    await create('Scratch');
    await waitClean();
    check('template compiles cleanly in the editor', true, await diagnostics().innerText());
    const completion = async (prefix, expected, excluded) => {
      await setSource('using OekakiLogic.Api;\nclass T { string Read(IReadOnlyBoard board) { var item = ' + prefix + '; return item');
      const start = Date.now();
      await tab.keyboard.type('.');
      const popup = tab.locator('.suggest-widget.visible');
      await popup.getByRole('option', { name: new RegExp(expected) }).first().waitFor({ timeout: 20000 });
      const names = await popup.locator('.label-name').allTextContents();
      check(`A06 completion after ${prefix}.`, names.includes(expected) && !names.includes(excluded), { names: names.slice(0, 12), ms: Date.now() - start });
      await tab.keyboard.press('Escape');
    };
    await completion('board', 'GetRow', 'Length');
    await completion('board.GetRow(0)', 'Clues', 'GetRow');

    // A07: a type error is located, blocks the compile, and formatting keeps the meaning.
    await setSource(plugin('Broken', 'int count = "text";'));
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('CS0029'), null, { timeout: 30000 });
    const diagText = await diagnostics().innerText();
    // Show the top of the source so the rendered lines start at line 1.
    await tab.keyboard.press(mod === 'Meta' ? 'Meta+ArrowUp' : 'Control+Home');
    await tab.waitForTimeout(100);
    const lines = (await editorLines()).map(l => l.replace(/ /g, ' '));
    const brokenLine = lines.findIndex(l => l.includes('"text"')) + 1;
    const brokenColumn = lines[brokenLine - 1].indexOf('"text"') + 1;
    check('A07 diagnostic position of the type error', diagText.includes(`${brokenLine} 行 ${brokenColumn} 列 · CS0029`), { diagText, brokenLine, brokenColumn });
    // The results can be selected and copied: a triple click selects one line, then Cmd/Ctrl+A selects all of them.
    const result = tab.locator('[data-testid=diagnostics] .diagnostic', { hasText: 'CS0029' });
    await result.click();
    const shown = await tab.evaluate(() => (document.activeElement?.closest('[data-testid=diagnostics]') ? 'results' : document.activeElement?.tagName));
    await result.click({ clickCount: 3 });
    const tripled = await tab.evaluate(() => window.getSelection().toString());
    await tab.keyboard.press(mod + '+a');
    const all = await tab.evaluate(() => window.getSelection().toString());
    check('a click on a result keeps the focus in the results; a triple click selects that line; Cmd/Ctrl+A then selects all the results only',
      shown === 'results' && tripled.trim() === (await result.innerText()).trim()
        && all.includes('CS0029') && /エラー \d+ · 警告 \d+/.test(all) && !all.includes('Oekaki Logic Lab') && !all.includes('"text"'),
      { shown, tripled, all });
    await button('ビルド').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('コンパイルエラー'), null, { timeout: 60000 });
    check('A07 a failed compile leaves the plugin uncompiled', (await buildOf('Scratch')) === undefined && (await compileState()).includes('コンパイルエラーがあります') && !(await compileState()).includes('実行'), await compileState());
    const messy = plugin('Scratch', 'for(var i=0;i<board.Width;i++){var c=board[i,0];}');
    await setSource(messy);
    await waitClean();
    check('there is no format button (Monaco formats with Shift+Alt+F)', await button('整形').count() === 0, null);
    await editor().focus();
    await tab.keyboard.press('Shift+Alt+KeyF');
    await tab.waitForFunction(() => [...document.querySelectorAll('.view-line')].some(l => l.textContent.replace(/ /g, ' ').includes('for (var i = 0; i < board.Width; i++)')), null, { timeout: 30000 });
    const squash = s => s.replace(/\s+/g, '');
    // Read the whole source from the autosaved draft: the editor only renders the lines in view.
    let formatted = '';
    for (let i = 0; i < 50 && !formatted.includes('for (var i = 0; i < board.Width; i++)'); i++) {
      await tab.waitForTimeout(100);
      formatted = await tab.evaluate(async () => (await window.__lab.db.get('plugins', 'Scratch')).draft);
    }
    check('A07 formatting changes layout only', squash(formatted) === squash(messy), { formatted });
    timings.compileMs = await compile(null, 'コンパイルしました');
    const firstBuild = await buildOf('Scratch');
    check('formatted source compiles; the plugin keeps that compile as its code', firstBuild?.source === formatted && firstBuild.artifactHash.startsWith('sha256:'), await compileState());
    check('the compile result is shown in the ビルド結果 tab, not under the editor',
      await tab.locator('#studio-bottom-panel [data-testid=diagnostics] [data-testid=compile-state]').count() === 1
        && await tab.locator('.code [data-testid=compile-state]').count() === 0, await compileState());
    // The button is ビルド, with Cmd/Ctrl+B. Building unchanged source compiles again, and opens the folded panel on
    // the ビルド結果 tab to show the result.
    const buildButton = button('ビルド');
    check('the build button is labelled ビルド and shows its shortcut', (await buildButton.innerText()).replace(/\s+/g, ' ').trim() === `ビルド ${mod === 'Meta' ? '⌘B' : 'Ctrl+B'}`
      && await button('コンパイル').count() === 0, await buildButton.innerText());
    await tab.getByRole('button', { name: '下の欄を折りたたむ' }).click();
    await editor().focus();
    const againStart = Date.now();
    await tab.keyboard.press(mod + '+b');
    await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('コンパイルしました'), null, { timeout: 60000 });
    timings.compileAgainMs = Date.now() - againStart;
    const again = await buildOf('Scratch');
    check('Cmd/Ctrl+B in the editor builds unchanged source again: a new compile of the same artifact, shown in the reopened ビルド結果 tab',
      again.compiledAt !== firstBuild.compiledAt && again.artifactHash === firstBuild.artifactHash
        && await tab.getByRole('tab', { name: /^ビルド結果/ }).getAttribute('aria-selected') === 'true' && !(await compileState()).includes('変わっていません'),
      { again: again.compiledAt, first: firstBuild.compiledAt, state: await compileState() });
    // A compile first deletes the previous one: when it fails, the plugin has no compiled code and cannot run.
    await setSource(plugin('Scratch', 'int count = "text";'));
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('CS0029'), null, { timeout: 30000 });
    await button('ビルド').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('コンパイルエラー'), null, { timeout: 60000 });
    const dropped = { build: await buildOf('Scratch'), artifact: await tab.evaluate(h => window.__lab.db.get('artifacts', h).then(a => !!a), again.artifactHash) };
    check('a failed compile deletes the previous compile and its code, and says nothing about running', dropped.build === undefined && dropped.artifact === false
      && !(await compileState()).includes('実行'), { dropped, state: await compileState() });
    await compile(formatted, 'コンパイルしました');
    check('there are no versions: no version tab under the editor', await tab.getByRole('tab', { name: /^版/ }).count() === 0
      && (await tab.getByRole('tablist', { name: 'エディタの下の欄' }).innerText()).replace(/\s+/g, ' ').includes('ビルド結果'), null);

    // Plugins used in the runs below.
    for (const [id, source] of [['FixedCross', fixedCross], ['Throws', throws], ['Loops', loops], ['Endless', endless]]) {
      await create(id);
      await compile(source, 'コンパイルしました');
    }
    const fixedHash = (await buildOf('FixedCross')).artifactHash;
    check('test plugins compiled', true, null);

    // ---- Solve: lineup, steps, history, A08 a build resets the live run that uses the plugin ----------------
    await go('lab');
    const only = async (...ids) => {
      for (const box of await tab.locator('.lineup input[type=checkbox]').all()) {
        const name = await box.evaluate(el => el.closest('li').querySelector('.link').textContent);
        if ((await box.isChecked()) !== ids.includes(name)) await box.click();
      }
    };
    const reset = async () => { if (await button('リセット').isEnabled()) await button('リセット').click(); };
    await reset();
    await only('FixedCross');
    await button('1 手進める').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=run-meta]')?.textContent.startsWith('1 手'), null, { timeout: 30000 });
    const changed = await tab.locator('.cell.changed').count();
    check('one step sets row 1 and highlights the line it was called on', changed === 5 && (await tab.locator('.clue.row.active').count()) === 1, { changed });
    check('history lists the accepted step', (await tab.locator('.steps li').count()) === 2, await tab.locator('.steps').innerText());

    check('A08 the run names the plugins it uses', (await tab.locator('.note.pinned').innerText()).includes('FixedCross'), await tab.locator('.note.pinned').innerText());

    // Build code that throws while the run is paused at step 1: the run would go on with code that is no longer the
    // latest, so it is reset (not recorded).
    const runsBeforeReset = await tab.evaluate(async () => (await window.__lab.db.all('runs')).length);
    await go('studio');
    await tab.locator('nav[aria-label=プラグインの一覧] [data-plugin-id="FixedCross"]').click();
    await tab.locator('[data-plugin-id="FixedCross"][aria-current=true]').waitFor();
    await compile(throws.replace('Throws', 'FixedCross'), 'コンパイルしました');
    check('A08 building a plugin the paused run uses says that run was reset', (await compileState()).includes('実験広場の推論はリセットしました'), await compileState());
    await go('lab');
    const notice = await tab.locator('.run-notice').innerText();
    check('A08 the reset run starts over, says why, and is not recorded', (await meta()).startsWith('0 手') && notice.includes('FixedCross をビルドし直したため')
      && await tab.evaluate(async () => (await window.__lab.db.all('runs')).length) === runsBeforeReset, { meta: await meta(), notice });
    await button('実行').click();
    await waitStatus('PLUGIN_ERROR');
    check('A05 exception is classified as PLUGIN_ERROR (the new build)', (await tab.locator('.termination').innerText()).includes('InvalidOperationException'), await tab.locator('.termination').innerText());

    // A05: infinite loop -> watchdog terminates the Worker (TIMEOUT), and the UI recovers.
    await go('settings');
    await tab.getByLabel('Worker の監視時間 (ms)').fill('4000');
    await button('設定を保存').click();
    await go('lab');
    await reset();
    await only('Loops');
    const start = Date.now();
    await button('実行').click();
    await waitStatus('TIMEOUT', 30000);
    timings.watchdogMs = Date.now() - start;
    check('A05 infinite loop ends as TIMEOUT by the watchdog', (await tab.locator('.termination').innerText()).includes('timeout.watchdog'), { ms: timings.watchdogMs });
    const restart = Date.now();
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready', null, { timeout: 60000 });
    timings.executionRestartMs = Date.now() - restart;
    // Put the working code back: the same source compiles to the same artifact.
    await go('studio');
    await tab.locator('nav[aria-label=プラグインの一覧] [data-plugin-id="FixedCross"]').click();
    await tab.locator('[data-plugin-id="FixedCross"][aria-current=true]').waitFor();
    await compile(fixedCross, 'コンパイルしました');
    check('compiling the earlier source again gives the earlier artifact hash', (await buildOf('FixedCross')).artifactHash === fixedHash, null);
    // Change the source without building: 実験広場 builds it (deleting the previous build first) before the run.
    const edited = fixedCross.replace('test fixture row', 'edited fixture row');
    await setSource(edited);
    await go('lab');
    await tab.waitForTimeout(300);
    await reset();
    await only('FixedCross');
    await button('実行').click();
    await waitStatus('SOLVED');
    check('A05 UI recovers after the Worker restart', true, await meta());
    const labBuilt = await buildOf('FixedCross');
    // The editor indents typed text, so compare with the stored draft.
    const draft = await tab.evaluate(async () => (await window.__lab.db.get('plugins', 'FixedCross')).draft);
    const latestRun = await tab.evaluate(async () => (await window.__lab.db.all('runs')).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1).trace);
    check('実験広場 builds a plugin whose source changed before running it, and says so', labBuilt.source === draft && draft.includes('edited fixture row') && labBuilt.artifactHash !== fixedHash
      && (await tab.locator('.run-notice').innerText()).includes('FixedCross をビルドしてから開始しました')
      && JSON.stringify(latestRun.steps[0].operations).includes('edited fixture row'), { source: labBuilt.source, draft, notice: await tab.locator('.run-notice').innerText() });
    check('the run record names its plugins by ID only (no code version or hash)',
      latestRun.plugins.every(p => !('version' in p) && !('artifactHash' in p)) && latestRun.steps.every(s => !('pluginVersion' in s)), latestRun.plugins);

    // Stop while a plugin does not return.
    await reset();
    await only('Loops');
    await button('実行').click();
    await tab.waitForTimeout(500);
    await button('停止').click();
    await waitStatus('CANCELLED', 15000);
    check('Stop terminates a stuck plugin and records CANCELLED', (await tab.locator('.termination').innerText()).includes('cancelled.terminated'), null);
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready', null, { timeout: 60000 });

    // Tags that never settle: each call is a new step, until the step limit.
    await go('settings');
    await tab.getByLabel('最大手数').fill('300');
    await button('設定を保存').click();
    await go('lab');
    await reset();
    await only('Endless');
    // 300 steps at the paced speed of 実行 (0.7 s a step) would take minutes: run without the waits.
    await tab.evaluate(() => { window.__lab.run.pacing = { stepMs: 0, operationMs: 0 }; });
    await button('実行').click();
    await tab.waitForFunction(() => /LIMIT_REACHED|TIMEOUT/.test(document.querySelector('[data-testid=run-status]')?.textContent), null, { timeout: 30000 });
    await tab.evaluate(() => { window.__lab.run.pacing = { stepMs: 700, operationMs: 200 }; });
    check('A05 tags that never settle end by the step limit', (await status()).includes('LIMIT_REACHED') && (await meta()).startsWith('300 手'), { status: await status(), meta: await meta() });
    await go('settings');
    await tab.getByLabel('最大手数').fill('');
    await button('設定を保存').click();
    await go('lab');

    // Try: preview without changing the board.
    await reset();
    await only('FixedCross');
    await tab.locator('.lineup li', { hasText: 'FixedCross' }).getByRole('button', { name: '試す' }).click();
    await tab.locator('[aria-label=試行の結果]').waitFor({ timeout: 20000 });
    check('Try previews 5 cells and does not advance the run', (await tab.locator('.cell.preview').count()) === 5 && (await meta()).startsWith('0 手'), await meta());

    // Manual start board and branch.
    await reset();
    await button('開始盤面を編集').click();
    await tab.locator('.cell[data-x="0"][data-y="0"]').click({ button: 'right' });
    await button('編集を終える').click();
    await button('実行').click();
    await waitStatus('SOLVED');
    check('manual start board is used', (await meta()).includes('開始盤面を編集済み'), await meta());
    await tab.locator('.steps li').nth(2).getByRole('button').click();
    await button('この盤面から分岐').click();
    check('branch makes the selected board the new start', (await meta()).startsWith('0 手 · 確定 10 / 25'), await meta());

    // ---- A12: saved runs survive a reload and replay without plugins --------------------------
    const runsBefore = await tab.evaluate(() => window.__lab.db.all('runs').then(r => r.length));
    await tab.reload();
    await tab.waitForFunction(() => window.__lab && document.querySelector('nav'), null, { timeout: 60000 });
    await tab.evaluate(() => {
      window.__execCalls = 0;
      const worker = window.__lab.executionWorker;
      const call = worker.call.bind(worker);
      worker.call = (...args) => { window.__execCalls++; return call(...args); };
    });
    await go('lab');
    await tab.locator('nav[aria-label=実行記録の一覧] button', { hasText: '解答完了' }).last().click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=replay-meta]')?.textContent.startsWith('5 / 5 手'), null, { timeout: 10000 });
    const replay = {
      filled: await tab.locator('.cell.black:not(.insight .cell)').count(),
      steps: await tab.locator('.steps li').count(),
      calls: await tab.evaluate(() => window.__execCalls),
    };
    await tab.getByRole('button', { name: '最初へ' }).click();
    replay.startFilled = await tab.locator('.cell.black:not(.insight .cell)').count();
    check('A12 saved run restored after reload; replay runs no plugin', runsBefore >= 7 && replay.filled === 13 && replay.steps === 6 && replay.calls === 0 && replay.startFilled === 0, { runsBefore, ...replay });
    // The 推論 item at the top of the list goes back to the live run on the same screen.
    await tab.locator('.lab-list .lab-live').click();
    await tab.getByRole('toolbar', { name: '推論の操作' }).waitFor();
    check('the 推論 item at the top of the list goes back to the live run', (await tab.evaluate(() => location.hash)) === '#/lab'
      && await tab.locator('[data-testid=replay-meta]').count() === 0, null);

    // ---- Puzzle editor ----------------------------------------------------------------------
    await go('puzzles');
    await button('ボードの問題を作成').click();
    await tab.getByLabel('幅（列数）').fill('5');
    await tab.getByLabel('高さ（行数）').fill('5');
    // Drawing a picture is folded below the initial cells; its board is drawn only while it is open.
    check('the picture board is not drawn while its section is folded', await tab.locator('details.picture .cell').count() === 0, null);
    await tab.locator('details.picture > summary').click();
    for (const [x, y] of [[0, 0], [1, 0], [2, 1], [4, 4]]) await tab.locator(`details.picture .cell[data-x="${x}"][data-y="${y}"]`).click();
    await button('絵からヒントを作る').click();
    check('clues generated from a drawing', (await tab.getByLabel('行ヒント').inputValue()) === '2\n1\n\n\n1', await tab.getByLabel('行ヒント').inputValue());
    await tab.waitForFunction(() => document.querySelector('.validation')?.textContent.includes('構造上の問題はありません'), null, { timeout: 20000 });
    await tab.getByLabel('行ヒント').fill('6\n1\n\n\n1');
    await tab.waitForFunction(() => document.querySelector('.validation .errors'), null, { timeout: 20000 });
    check('Contracts validation reports a clue longer than its line', true, await tab.locator('.validation').innerText());
    await tab.getByLabel('行ヒント').fill('2\n1\n\n\n1');
    await tab.getByLabel('題名').fill('E2E 問題');
    await button('保存').click();
    await tab.locator('nav[aria-label=問題の一覧] button', { hasText: 'E2E 問題' }).waitFor();
    check('puzzle saved', true, null);

    // ---- A15: backup to a new environment ------------------------------------------------------
    await go('settings');
    const [download] = await Promise.all([tab.waitForEvent('download'), button('バックアップを書き出す').click()]);
    const backupPath = await download.path();
    const fresh = await browser.newContext();
    contexts.push(fresh);
    const other = await openApp(fresh);
    timings.secondReadyMs = other.readyMs;
    const o = other.tab;
    await o.evaluate(() => { location.hash = '#/settings'; });
    const [chooser] = await Promise.all([o.waitForEvent('filechooser'), o.getByRole('button', { name: 'バックアップを読み込む', exact: true }).click()]);
    await chooser.setFiles(backupPath);
    await o.getByRole('dialog', { name: '取り込みの確認' }).waitFor();
    const generation = await o.evaluate(() => window.__lab.executionWorker.generation);
    await o.getByRole('dialog').getByRole('button').first().click();
    await o.waitForFunction(() => !document.querySelector('[role=dialog]'), null, { timeout: 10000 });
    const imported = await o.evaluate(async () => ({
      compiled: (await window.__lab.db.all('plugins')).filter(p => p.build).length,
      artifacts: (await window.__lab.db.all('artifacts')).length,
      runs: (await window.__lab.db.all('runs')).length,
      lineup: (await window.__lab.db.settings()).lineup,
      watchdogMs: (await window.__lab.db.settings()).watchdogMs,
      puzzle: (await window.__lab.db.all('puzzles')).find(p => p.title === 'E2E 問題')?.title,
      generation: window.__lab.executionWorker.generation,
    }));
    check('A15 import keeps sources and their compile records, runs, settings; nothing compiled, loaded or enabled',
      imported.compiled === 5 && imported.artifacts === 0 && imported.runs === runsBefore && imported.watchdogMs === 4000
        && imported.lineup.length === 5 && imported.lineup.every(e => !e.enabled) && imported.puzzle === 'E2E 問題'
        && imported.generation === generation, imported);
    await o.evaluate(() => { location.hash = '#/studio?id=FixedCross'; });
    await o.locator('[data-plugin-id="FixedCross"][aria-current=true]').waitFor({ timeout: 10000 });
    await o.waitForFunction(() => document.documentElement.dataset.compiler === 'ready', null, { timeout: 90000 });
    await o.getByRole('button', { name: 'ビルド', exact: true }).click();
    await o.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('コンパイルしました'), null, { timeout: 60000 });
    const rebuilt = await o.evaluate(async () => ({ build: (await window.__lab.db.get('plugins', 'FixedCross')).build, artifacts: (await window.__lab.db.all('artifacts')).length }));
    check('A15 compiling an imported plugin rebuilds its recorded artifact hash', rebuilt.build.artifactHash === labBuilt.artifactHash && rebuilt.artifacts === 1, rebuilt);
    const origin = new URL(url).origin;
    const foreign = requests.filter(r => !(r.url.startsWith(origin + '/') || r.url.startsWith('blob:') || r.url.startsWith('data:')) || r.method !== 'GET');
    check('only same-origin GET requests', foreign.length === 0, { total: requests.length, foreign: foreign.slice(0, 5) });
    check('no page errors', errors.length === 0 && other.errors.length === 0, [...errors, ...other.errors]);
    return { passed: checks.length, timings, checks: checks.map(c => c.name) };
  } catch (error) {
    throw new Error(`${error.message}\n(after ${checks.length} checks; last: ${checks.at(-1)?.name ?? 'none'})`);
  } finally {
    for (const c of contexts) await c.close();
  }
}
