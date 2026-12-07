// Inference tags in Chrome (plugin API v7): a Deduction writes cells and tags into the board it is given, each call is
// one step, tags stay on the board, the Solve page shows them by layer, a step can be played back one operation at a
// time, the saved runs can be cleared, and a plugin that toggles a tag stalls instead of looping. The fixtures write fixed
// marks (bookkeeping, no reasoning). Run with `playwright-cli -s=<session> run-code --filename=tests/tags-browser.js`
// on a page that has the locally served app (npm start) open. A fresh browser context (empty IndexedDB) is used.
async page => {
  const context = await page.context().browser().newContext();
  const checks = [];
  try {
    const tab = await context.newPage();
    const errors = [];
    tab.on('pageerror', e => errors.push(String(e)));
    const check = (name, passed, detail) => {
      if (!passed) throw new Error(name + ': ' + JSON.stringify(detail));
      checks.push(name);
    };
    const url = page.url().split('#')[0];
    await tab.goto(url + '#/studio');
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready', null, { timeout: 90000 });
    const button = name => tab.getByRole('button', { name, exact: true });
    const create = async (id, kind, source) => {
      await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
      await tab.getByLabel('新しいプラグインの親クラス').selectOption(kind);
      await tab.getByLabel('新しいプラグインのクラス名').fill(id);
      await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
      await tab.locator(`[data-plugin-id="${id}"][aria-current=true]`).waitFor({ timeout: 10000 });
      await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
      await tab.keyboard.press('ControlOrMeta+a');
      await tab.keyboard.insertText('using OekakiLogic.Api;\n' + source);
      await button('ビルド').click();
      await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('コンパイルしました'), null, { timeout: 60000 });
    };
    // Marks the two ends of each row once: "L" on layer 0 at the left end, "R" on layer 1 at the right end. Row 3 also
    // sets its first cell black, naming the row's first clue (a fixed write for the 5 × 5 cross, whose middle row is all black).
    await create('TagLine', 'line', `public sealed class TagLine : LineDeductionPlugin
{
    public override void DeduceLine(ILine line)
    {
        if (line.Axis != Axis.Row || line.GetTag(0, 0) != null) return;
        line.SetTag(0, 0, "L", "left end");
        line.SetTag(line.Length - 1, 1, "R");
        if (line.Index == 2) line.SetAnswer(0, CellState.Black, 0, "mark row 2");
    }
}`);
    // Turns a tag on and off: the second call returns to the tags seen before, which is no progress.
    await create('Toggle', 'board', `public sealed class Toggle : BoardDeductionPlugin
{
    public override void Deduce(IBoard board) => board.SetTag(0, 0, 2, board.GetTag(0, 0, 2) == null ? "on" : null);
}`);
    await create('LongTag', 'board', `public sealed class LongTag : BoardDeductionPlugin
{
    public override void Deduce(IBoard board) => board.SetTag(0, 0, 0, new string('a', Board.MaxTagLength + 1));
}`);

    await tab.evaluate(() => { location.hash = '#/lab'; });
    await tab.getByLabel('問題を選択').selectOption('sample-cross');
    const only = async id => {
      for (const box of await tab.locator('.lineup input[type=checkbox]').all()) {
        const name = await box.evaluate(el => el.closest('li').querySelector('.link').textContent);
        if ((await box.isChecked()) !== (name === id)) await box.click();
      }
    };
    const reset = async () => { if (await button('リセット').isEnabled()) await button('リセット').click(); };
    const waitStatus = text => tab.waitForFunction(t => document.querySelector('[data-testid=run-status]')?.textContent.includes(t), text, { timeout: 30000 });
    const lastTrace = () => tab.evaluate(async () => (await window.__lab.db.all('runs')).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1).trace);
    const tags = () => tab.locator('.cell .tag').allTextContents();
    const layers = tab.getByRole('group', { name: '表示するタグのレイヤー' });
    const meta = () => tab.locator('[data-testid=run-meta]').innerText();

    // ---- Tags stay on the board; each changing DeduceLine is one step ----------------------------
    await only('TagLine');
    await button('実行').click();
    await waitStatus('STALLED');
    const trace = await lastTrace();
    check('each row that changed is one step: five tag steps, one of them also sets a cell; then it stalls',
      trace.steps.length === 5 && trace.apiVersion === 10 && trace.steps.every((s, i) => s.line.axis === 'row' && s.line.index === i)
        && trace.steps[2].operations.map(o => o.op).join() === 'tag,tag,cell' && trace.steps[0].assignments.length === 0
        && JSON.stringify(trace.steps[2].operations[2].clue) === '{"line":{"axis":"row","index":2},"index":0}'
        && trace.steps[0].operations.every(o => o.clue === undefined), trace.steps.map(s => s.operations));
    check('each write records its own reason, and the explanation of a step is its distinct reasons',
      trace.steps[2].operations.map(o => o.reason ?? '-').join() === 'left end,-,mark row 2'
        && trace.steps[2].explanation === 'left end\nmark row 2' && trace.steps[0].explanation === 'left end', trace.steps.map(s => s.explanation));
    const all = await tags();
    check('the board shows every layer by default (10 tags)', all.length === 10 && all.filter(t => t === 'L').length === 5, all);
    await layers.getByRole('button', { name: 'レイヤー 0（タグあり）' }).click();
    const layer0 = await tags();
    await layers.getByRole('button', { name: 'レイヤー 1（タグあり）' }).click();
    const layer1 = await tags();
    await layers.getByRole('button', { name: 'なし', exact: true }).click();
    const none = await tags();
    check('the layer picker shows one layer at a time, marks the layers in use, or hides the tags',
      layer0.join('') === 'LLLLL' && layer1.join('') === 'RRRRR' && none.length === 0
        && await layers.getByRole('button', { name: 'レイヤー 2', exact: true }).count() === 1, { layer0, layer1, none });
    await layers.getByRole('button', { name: 'すべて', exact: true }).click();

    // ---- Per-operation playback --------------------------------------------------------------
    await tab.locator('.steps li').nth(3).getByRole('button').click();
    const history = await tab.locator('.steps li').nth(3).innerText();
    const operations = tab.getByRole('list', { name: 'この一手の操作' });
    const used = () => tab.locator('.clue span.used').allTextContents();
    const stepClues = await used();
    const usedRow = await tab.locator('.clue.row', { has: tab.locator('span.used') }).getAttribute('aria-label');
    check('the history describes a step by its cells and tags, and lists its operations',
      history.includes('黒 1 マス') && history.includes('タグ 2') && history.includes('3 行目')
        && history.includes('mark row 2') && await operations.getByRole('listitem').count() === 3, history);
    const reasonTitle = await tab.locator('.cell[data-x="0"][data-y="2"]').getAttribute('title');
    check('the operations and the hovered cell show the reasons the plugin gave',
      (await operations.getByRole('listitem').nth(0).innerText()).includes('— left end')
        && (await operations.getByRole('listitem').nth(2).innerText()).includes('— mark row 2')
        && reasonTitle.includes('理由: left end\nmark row 2'), reasonTitle);
    check('the clue a cell was set from is named in the operation and marked in the clue area',
      (await operations.getByRole('listitem').nth(2).innerText()).includes('3 行目の 1 つ目のヒントから')
        && stepClues.join() === '5' && usedRow === '3 行目のヒント 5（元にしたヒント: 1 つ目）', { stepClues, usedRow });
    await operations.getByRole('button').first().click();
    const afterOne = { tags: (await tags()).length, current: await tab.locator('.cell.current').count(), filled: await tab.locator('.cell.black').count(),
      label: await tab.getByRole('grid').getAttribute('aria-label'), clues: (await used()).length };
    await button('1 操作進む').click();
    const afterTwo = { tags: (await tags()).length, filled: await tab.locator('.cell.black').count(), current: await tab.locator('.cell.current[data-x="4"][data-y="2"]').count(),
      clues: (await used()).length };
    await button('1 操作進む').click();
    const afterThree = { tags: (await tags()).length, filled: await tab.locator('.cell.black').count(), clues: (await used()).length };
    await button('1 操作戻る').click();
    await button('1 操作戻る').click();
    await button('1 操作戻る').click();
    const before = { tags: (await tags()).length, revision: await tab.locator('.revision').innerText() };
    check('a step plays back one operation at a time, forward and back',
      afterOne.tags === 5 && afterOne.current === 1 && afterOne.filled === 0 && afterOne.label.includes('操作 1') && afterOne.clues === 0
        && afterTwo.tags === 6 && afterTwo.filled === 0 && afterTwo.current === 1 && afterTwo.clues === 0
        && afterThree.tags === 6 && afterThree.filled === 1 && afterThree.clues === 1
        && before.tags === 4 && before.revision.includes('操作 0'), { afterOne, afterTwo, afterThree, before });

    // ---- Try previews tags; toggling stalls; an invalid tag is INVALID_DEDUCTION -----------------
    await reset();
    await tab.locator('.lineup li', { hasText: 'TagLine' }).getByRole('button', { name: '試す' }).click();
    await tab.locator('[aria-label=試行の結果]').waitFor({ timeout: 20000 });
    check('Try shows the tags a call would write without advancing the run',
      await tab.locator('.cell.tag-changed').count() === 2 && (await tags()).length === 2 && (await meta()).startsWith('0 手'), await meta());
    await button('閉じる').click();
    await reset(); // Try started a session; the lineup is fixed until it is reset

    await only('Toggle');
    await button('実行').click();
    await waitStatus('STALLED');
    const toggled = await lastTrace();
    check('a plugin that turns a tag on and off stalls after one step instead of looping',
      toggled.steps.length === 1 && toggled.steps[0].operations[0].tag === 'on', toggled.steps);

    await reset();
    await only('LongTag');
    await button('実行').click();
    await waitStatus('INVALID_DEDUCTION');
    const invalid = await tab.locator('.termination').innerText();
    check('a tag longer than Board.MaxTagLength ends the run as INVALID_DEDUCTION (tag.invalid)', invalid.includes('tag.invalid'), invalid);

    // ---- 実行記録（クリア）: asks first; Cancel keeps the runs, クリア deletes them all -------------------
    const savedRuns = () => tab.evaluate(() => window.__lab.db.all('runs').then(r => r.length));
    const clear = tab.locator('.lab-list-title').getByRole('button', { name: 'クリア', exact: true });
    const heading = await tab.locator('.lab-list-title').innerText();
    const runCount = await savedRuns();
    await clear.click();
    const dialog = tab.getByRole('dialog', { name: '実行記録をクリア' });
    await dialog.waitFor();
    const asked = await dialog.innerText();
    await dialog.getByRole('button', { name: 'キャンセル' }).click();
    const kept = { runs: await savedRuns(), listed: await tab.locator('.lab-runs button').count() };
    await clear.click();
    await dialog.getByRole('button', { name: 'クリア', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await tab.waitForFunction(() => document.querySelectorAll('.lab-runs button').length === 0, null, { timeout: 5000 });
    const cleared = { runs: await savedRuns(), disabled: await clear.isDisabled(), saved: await tab.locator('.status-panel .saved').count() };
    check('実行記録（クリア）: the link sits in parentheses after the heading, asks first, and Cancel keeps every run',
      heading.replace(/\s/g, '') === '実行記録（クリア）' && runCount > 0 && asked.includes(`${runCount} 件`) && kept.runs === runCount && kept.listed === runCount,
      { heading, runCount, kept });
    check('confirming deletes every saved run, and the link is disabled while there are none',
      cleared.runs === 0 && cleared.disabled && cleared.saved === 0, cleared);
    check('the solve page has no buttons to edit the start board or to branch',
      await button('開始盤面を編集').count() === 0 && await button('この盤面から分岐').count() === 0, null);
    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks };
  } catch (error) {
    throw new Error(`${error.message}\n(after ${checks.length} checks; last: ${checks.at(-1) ?? 'none'})`);
  } finally {
    await context.close();
  }
}
