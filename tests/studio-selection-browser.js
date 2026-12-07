// Choices kept across reloads: the plugin open in the studio (per viewer, in localStorage), the line puzzle chosen for
// 実行 in the studio and the puzzle chosen in 実験広場 (both in the settings). A link that names a plugin (?id=) or a
// puzzle (?puzzle=) opens that one, and choosing another afterwards is what a reload keeps.
// Run with `playwright-cli -s=<session> run-code --filename=tests/studio-selection-browser.js`. The plugins are the
// line template (no reasoning is written); a fresh browser context is used.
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
    const base = page.url().split('#')[0];
    const ready = () => tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready', null, { timeout: 90000 });
    const create = async name => {
      await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
      await tab.getByLabel('新しいプラグインの親クラス').selectOption('line');
      await tab.getByLabel('新しいプラグインのクラス名').fill(name);
      await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
      await tab.locator(`[data-plugin-id="${name}"][aria-current=true]`).waitFor({ timeout: 10000 });
    };
    /** The plugin marked open in the list, once the list is shown. */
    const current = async () => {
      await tab.locator('[data-plugin-id][aria-current=true]').waitFor({ timeout: 10000 });
      return tab.locator('[data-plugin-id][aria-current=true]').getAttribute('data-plugin-id');
    };
    const reload = async () => {
      await tab.reload();
      await ready();
    };

    await tab.goto(base + '#/studio');
    await ready();
    await create('Alpha');
    await create('Beta');
    await create('Gamma');

    // Choose Beta (neither the first nor the last created), then reload.
    await tab.locator('[data-plugin-id="Beta"]').click();
    await tab.locator('[data-plugin-id="Beta"][aria-current=true]').waitFor();
    await reload();
    check('a reload opens the plugin chosen before', (await current()) === 'Beta', await current());
    check('the editor shows that plugin', (await tab.getByRole('textbox', { name: /C# プラグインエディタ/ }).getAttribute('aria-label')).includes('Beta.cs'),
      await tab.getByRole('textbox', { name: /C# プラグインエディタ/ }).getAttribute('aria-label'));

    // A link naming a plugin opens it; choosing another afterwards is what a reload keeps.
    await tab.goto(base + '#/studio?id=Gamma');
    await reload();
    check('a link with ?id= opens the named plugin', (await current()) === 'Gamma', await current());
    await tab.locator('[data-plugin-id="Alpha"]').click();
    await tab.locator('[data-plugin-id="Alpha"][aria-current=true]').waitFor();
    check('choosing another plugin drops the link\'s ?id=', !(await tab.evaluate(() => location.hash)).includes('id='), await tab.evaluate(() => location.hash));
    await reload();
    check('after choosing another plugin, a reload keeps that one rather than the link\'s', (await current()) === 'Alpha', await current());

    // A remembered plugin that no longer exists falls back to the first one.
    await tab.evaluate(() => localStorage.setItem('oekaki-logic-lab.studio-selected', 'Missing'));
    await reload();
    check('a remembered plugin that is gone falls back to the first in the list', (await current()) === 'Alpha', await current());

    // ---- The line puzzle chosen for 実行 in the studio ------------------------------------------------------------------
    for (const title of ['L1', 'L2', 'L3']) {
      await tab.goto(base + '#/puzzles');
      await tab.getByRole('button', { name: 'ラインの問題を作成', exact: true }).click();
      await tab.getByLabel('題名').fill(title);
      await tab.getByLabel('長さ（マス数）').fill('3');
      await tab.getByLabel('ラインのヒント', { exact: true }).fill('1');
      await tab.waitForFunction(() => document.querySelector('.validation')?.textContent.includes('構造上の問題はありません'), null, { timeout: 20000 });
      await tab.getByRole('button', { name: '保存', exact: true }).click();
      await tab.getByRole('navigation', { name: '問題の一覧' }).getByRole('button', { name: new RegExp(title) }).waitFor();
    }
    await tab.goto(base + '#/studio');
    const linePicker = tab.getByLabel('ラインの問題', { exact: true });
    const lineChoice = () => linePicker.evaluate(select => select.selectedOptions[0]?.textContent ?? '');
    await linePicker.waitFor();
    check('the first line puzzle is chosen at first', (await lineChoice()).startsWith('L1'), await lineChoice());
    const l2 = await linePicker.evaluate(select => [...select.options].find(o => o.textContent.startsWith('L2')).value);
    await linePicker.selectOption(l2);
    await tab.waitForTimeout(300);
    await reload();
    await linePicker.waitFor();
    await tab.waitForFunction(() => document.querySelector('[aria-label="ラインの問題"]')?.options.length >= 3);
    check('a reload keeps the line puzzle chosen for 実行', (await lineChoice()).startsWith('L2'), await lineChoice());

    // ---- The puzzle chosen in 実験広場, also after arriving by a link -----------------------------------------------------
    await tab.goto(base + '#/lab');
    const labPicker = tab.getByLabel('問題を選択', { exact: true });
    await labPicker.waitFor();
    const ids = await labPicker.evaluate(select => [...select.options].map(o => o.value));
    check('実験広場 offers at least two puzzles', ids.length >= 2, ids);
    await tab.goto(base + `#/lab?puzzle=${encodeURIComponent(ids[0])}`);
    await reload();
    await labPicker.waitFor();
    check('a link with ?puzzle= opens the named puzzle', (await labPicker.inputValue()) === ids[0], await labPicker.inputValue());
    await labPicker.selectOption(ids[1]);
    await tab.waitForTimeout(300);
    check('choosing another puzzle drops the link\'s ?puzzle=', !(await tab.evaluate(() => location.hash)).includes('puzzle='), await tab.evaluate(() => location.hash));
    await reload();
    await labPicker.waitFor();
    check('a reload keeps the puzzle chosen in 実験広場', (await labPicker.inputValue()) === ids[1], await labPicker.inputValue());

    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks };
  } finally {
    await context.close();
  }
}
