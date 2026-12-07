// The studio keeps the open plugin across reloads (per viewer, in localStorage); a link that names a plugin (?id=)
// opens that one, and choosing another afterwards is what a reload keeps.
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

    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks };
  } finally {
    await context.close();
  }
}
