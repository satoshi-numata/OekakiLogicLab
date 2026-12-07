// The studio's toolbar in Chrome: the jump menu at its left (types, functions, variables and TODO / FIXME comments of the
// open source; choosing one moves the caret there), ビルド at its right, and Cmd/Ctrl+Return pressing 実行.
// Run with `playwright-cli -s=<session> run-code --filename=tests/jump-menu-browser.js`. The plugins are the line
// template and a fixture that writes a fixed answer (no reasoning); a fresh browser context is used.
async page => {
  const context = await page.context().browser().newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const tab = await context.newPage();
    const errors = [];
    tab.on('pageerror', e => errors.push(String(e)));
    const checks = [];
    const check = (name, passed, detail) => {
      if (!passed) throw new Error(name + ': ' + JSON.stringify(detail));
      checks.push(name);
    };
    const url = page.url().split('#')[0];
    const go = path => tab.evaluate(p => { location.hash = '#/' + p; }, path);
    const button = name => tab.getByRole('button', { name, exact: true });
    await tab.goto(url + '#/puzzles');
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready', null, { timeout: 90000 });

    // A line puzzle to run on.
    await button('ラインの問題を作成').click();
    await tab.getByLabel('題名').fill('J3');
    await tab.getByLabel('長さ（マス数）').fill('3');
    await tab.getByLabel('ラインのヒント', { exact: true }).fill('3');
    await tab.waitForFunction(() => document.querySelector('.validation')?.textContent.includes('構造上の問題はありません'), null, { timeout: 20000 });
    await button('保存').click();
    await tab.getByRole('navigation', { name: '問題の一覧' }).getByRole('button', { name: /J3/ }).waitFor();

    await go('studio');
    await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
    await tab.getByLabel('新しいプラグインの親クラス').selectOption('line');
    await tab.getByLabel('新しいプラグインのクラス名').fill('JumpFixture');
    await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
    await tab.locator('[data-plugin-id="JumpFixture"][aria-current=true]').waitFor({ timeout: 10000 });

    // ---- The toolbar: the jump menu at the left, ビルド at the right ------------------------------------------
    const menu = tab.getByRole('button', { name: /^定義へ移動: / });
    const bar = await tab.locator('.code .actions').boundingBox();
    const menuBox = await menu.boundingBox();
    const buildBox = await button('ビルド').boundingBox();
    check('the jump menu sits at the left of the bar and ビルド at its right, with line controls in the result tab',
      menuBox.x - bar.x < 20 && bar.x + bar.width - (buildBox.x + buildBox.width) < 20 && menuBox.x + menuBox.width < buildBox.x
        && await tab.locator('.code .actions').getByRole('button', { name: '実行', exact: true }).count() === 0,
      { bar, menuBox, buildBox });

    const editor = tab.getByRole('textbox', { name: 'C# プラグインエディタ' });
    await editor.focus();
    await tab.keyboard.press('ControlOrMeta+a');
    await tab.keyboard.insertText(`using OekakiLogic.Api;

// TODO: 列にも使う
public sealed class JumpFixture : LineDeductionPlugin
{
    private const string Reason = "fixture";
    private int calls;

    public override void DeduceLine(ILine line)
    {
        calls++;
        // FIXME: 答えを固定している
        for (var i = 0; i < line.Length; i++) line.SetAnswer(i, CellState.Black, 0, Reason);
    }

    private static int Unused() => 0;
}
`);
    await tab.waitForTimeout(500);
    await menu.click();
    const listbox = tab.getByRole('listbox', { name: '定義へ移動' });
    await listbox.waitFor();
    const rows = await listbox.getByRole('option').evaluateAll(options => options.map(o => [
      o.querySelector('.jump-menu-item-label').textContent, o.querySelector('.jump-menu-item-kind').textContent,
    ].join(' / ')));
    check('the list shows the class, its constant, variable and functions, and the TODO and FIXME comments in order', JSON.stringify(rows) === JSON.stringify([
      '列にも使う / TODO', 'JumpFixture / クラス', 'JumpFixture.Reason / 定数', 'JumpFixture.calls / 変数',
      'JumpFixture.DeduceLine() / 関数', '答えを固定している / FIXME', 'JumpFixture.Unused() / 関数',
    ]), rows);
    const filter = tab.getByRole('combobox', { name: '項目を絞り込み' });
    check('the filter field takes the focus when the list opens', await filter.evaluate(e => e === document.activeElement), null);
    await tab.keyboard.type('unused');
    check('typing filters the list', (await listbox.getByRole('option').count()) === 1, await listbox.innerText());
    await tab.keyboard.press('Enter');
    await listbox.waitFor({ state: 'detached' });
    const label = await menu.innerText();
    const focused = await editor.evaluate(e => e === document.activeElement);
    check('Enter jumps there: the menu names the caret\'s item and the editor has the focus', label.includes('JumpFixture.Unused()') && focused, { label, focused });

    // Choosing with the mouse, and the ✓ on the caret's item.
    await menu.click();
    const selected = await listbox.getByRole('option', { selected: true }).innerText();
    check('the caret\'s item is marked in the list', selected.includes('JumpFixture.Unused()'), selected);
    await listbox.getByRole('option', { name: /DeduceLine/ }).click();
    check('clicking an item jumps to it', (await menu.innerText()).includes('JumpFixture.DeduceLine()'), await menu.innerText());
    await menu.click();
    await tab.keyboard.press('Escape');
    check('Escape closes the list and gives the focus back to the menu button',
      (await listbox.count()) === 0 && await menu.evaluate(e => e === document.activeElement), null);

    // ---- Cmd/Ctrl+Return presses 実行 (after a compile), without inserting a line in the editor -----------------------
    await button('ビルド').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('コンパイルしました'), null, { timeout: 60000 });
    await editor.focus();
    const before = await tab.evaluate(() => document.querySelectorAll('.view-line').length);
    await tab.keyboard.press('ControlOrMeta+Enter');
    await tab.waitForFunction(() => document.querySelector('[data-testid=line-run-result], [data-testid=line-run-error]'), null, { timeout: 30000 });
    const head = await tab.getByTestId('line-run-result').locator('.line-run-head').innerText();
    const after = await tab.evaluate(() => document.querySelectorAll('.view-line').length);
    check('Cmd/Ctrl+Return runs the line and leaves the source as it was', head.includes('J3') && head.includes('SOLVED') && before === after, { head, before, after });
    check('the 実行 button shows its shortcut', (await button('実行').getAttribute('aria-keyshortcuts')) === 'Meta+Enter Control+Enter', null);

    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks };
  } finally {
    await context.close();
  }
}
