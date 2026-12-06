// Phase 5 audit regressions in Chrome. Run with `playwright-cli -s=<session> run-code --filename=tests/audit-browser.js`
// on a page that has the locally served app (npm start) open. A fresh browser context (empty IndexedDB) is used.
// The only plugin is the studio's template, compiled unchanged or with a comment added; it deduces nothing.
async page => {
  const url = page.url().split('#')[0];
  const browser = page.context().browser();
  const checks = [];
  const check = (name, passed, detail) => {
    if (!passed) throw new Error(name + ': ' + JSON.stringify(detail));
    checks.push({ name, detail });
  };
  const mod = (await page.evaluate(() => navigator.platform.includes('Mac'))) ? 'Meta' : 'Control';
  const context = await browser.newContext();
  try {
    const tab = await context.newPage();
    const errors = [];
    tab.on('pageerror', e => errors.push(String(e)));
    await tab.goto(url + '#/studio');
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready', null, { timeout: 90000 });
    const button = name => tab.getByRole('button', { name, exact: true });
    const go = async route => {
      await tab.evaluate(r => { location.hash = '#/' + r; }, route);
      await tab.waitForTimeout(150);
    };
    const compileState = () => tab.locator('[data-testid=compile-state]').innerText();
    const compile = async expected => {
      await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('エラー・警告なし'), null, { timeout: 30000 });
      await button('ビルド').click();
      await tab.waitForFunction(t => document.querySelector('[data-testid=compile-state]')?.textContent.includes(t), expected, { timeout: 60000 });
    };

    // ---- The execution Worker recomputes the artifact hash -----------------------------------------
    const load = await tab.evaluate(async () => {
      const image = new Uint8Array([1, 2, 3, 4]);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', image));
      const hash = 'sha256:' + [...digest].map(b => b.toString(16).padStart(2, '0')).join('');
      const call = async h => JSON.parse(await window.__lab.executionWorker.call('Load', [image, h, 'X'], 20000));
      return { wrong: await call('sha256:' + '0'.repeat(64)), right: await call(hash) };
    });
    check('Load refuses an image whose hash differs from the given one', load.wrong.ok === false && load.wrong.code === 'artifact.hash', load.wrong);
    check('Load still checks the image itself when the hash matches', load.right.ok === false && load.right.code === 'artifact.load', load.right);

    // ---- One compile per plugin; backups from the numbered-version days still import ------------------
    await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
    await tab.getByLabel('新しいプラグインのクラス名').fill('Audit');
    await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
    await tab.locator('[data-plugin-id="Audit"][aria-current=true]').waitFor({ timeout: 10000 });
    await compile('コンパイルしました');
    const backup = await tab.evaluate(async () => {
      const plugin = await window.__lab.db.get('plugins', 'Audit');
      const { build, folder: _, ...rest } = plugin;
      // A backup written before builds: numbered versions, with v2 the latest. Its settings name v2. Plugins were
      // named by dotted IDs then; this one becomes the class Audit in the folder "test".
      const version = (n, note) => ({ ...build, key: `test.audit@${n}`, pluginId: 'test.audit', version: String(n),
        source: build.source + note, sourceHash: 'sha256:v' + n, artifactHash: 'sha256:v' + n });
      return JSON.stringify({
        format: 'oekaki-logic-lab-backup', schemaVersion: 1, exportedAt: 'audit',
        puzzles: [], plugins: [{ ...rest, id: 'test.audit', title: 'Audit', author: 'someone', draft: 'other machine', latestVersion: 2 }], pluginVersions: [version(1, '\n// v1'), version(2, '\n// v2')], runs: [], experiments: [],
        settings: { lineup: [{ pluginId: 'test.audit', version: '2', enabled: true }], completion: null, strategy: null },
      });
    });
    await go('settings');
    const [chooser] = await Promise.all([tab.waitForEvent('filechooser'), button('バックアップを読み込む').click()]);
    await chooser.setFiles({ name: 'audit-backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    const dialog = tab.getByRole('dialog', { name: '取り込みの確認' });
    await dialog.waitFor();
    const planText = await dialog.innerText();
    check('an old backup is read without versions: the dotted ID becomes the class name, which clashes', !planText.includes('版') && planText.includes('Audit') && !planText.includes('test.audit'), planText);
    await dialog.getByRole('button', { name: '重複は既存を残して取り込む' }).click();
    await tab.waitForFunction(() => !document.querySelector('[role=dialog]'), null, { timeout: 10000 });
    const kept = await tab.evaluate(async () => (await window.__lab.db.get('plugins', 'Audit')));
    check('importing without overwriting keeps the local plugin and its compile', kept.draft !== 'other machine' && !/\n\/\/ v[12]$/.test(kept.build.source), kept.build.source.slice(-40));

    // The same file again, this time overwriting.
    const [again] = await Promise.all([tab.waitForEvent('filechooser'), button('バックアップを読み込む').click()]);
    await again.setFiles({ name: 'audit-backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    await dialog.waitFor();
    await dialog.getByRole('button', { name: '重複を上書きして取り込む' }).click();
    await tab.waitForFunction(() => !document.querySelector('[role=dialog]'), null, { timeout: 10000 });
    const replaced = await tab.evaluate(async () => {
      const plugin = await window.__lab.db.get('plugins', 'Audit');
      const settings = await window.__lab.db.settings();
      return { draft: plugin.draft, build: plugin.build.source, latestVersion: plugin.latestVersion ?? null, folder: plugin.folder,
        dropped: ['title', 'author', 'description', 'methodCategory'].filter(k => k in plugin), lineup: settings.lineup, folders: settings.folders,
        stale: !!(await window.__lab.db.get('plugins', 'test.audit')) };
    });
    check('overwriting takes the plugin with its latest version as its compile; settings name plugins by class, not versions',
      replaced.draft === 'other machine' && replaced.build.endsWith('// v2') && replaced.latestVersion === null && replaced.folder === 'test'
        && replaced.dropped.length === 0 && !replaced.stale && replaced.folders.includes('test')
        && replaced.lineup.every(e => !('version' in e)) && replaced.lineup.filter(e => e.pluginId === 'Audit').length === 1
        && !replaced.lineup.some(e => e.pluginId === 'test.audit'), replaced);
    check('the explorer shows the plugin as Audit.cs in the folder test', await tab.evaluate(async () => { location.hash = '#/studio?id=Audit'; await new Promise(r => setTimeout(r, 300));
      return document.querySelector('[data-plugin-id="Audit"]')?.closest('.tree-folder')?.querySelector('[data-folder]')?.dataset.folder === 'test'
        && document.querySelector('[data-plugin-id="Audit"]')?.textContent.includes('Audit.cs'); }), null);

    await go('studio?id=Audit');
    await tab.locator('[data-plugin-id="Audit"][aria-current=true]').waitFor({ timeout: 10000 });
    const editor = tab.getByRole('textbox', { name: 'C# プラグインエディタ' });
    await editor.focus();
    await tab.keyboard.press('Escape');
    await tab.keyboard.press(mod + '+a');
    await tab.keyboard.insertText(kept.build.source + '\n// local edit\n');
    await compile('コンパイルしました');
    const afterCompile = await tab.evaluate(async () => (await window.__lab.db.get('plugins', 'Audit')).build);
    check('the next compile replaces the plugin\'s compile', afterCompile.source.includes('// local edit') && !afterCompile.source.includes('// v2'),
      { source: afterCompile.source.slice(-60), state: await compileState() });
    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks: checks.map(c => c.name) };
  } catch (error) {
    throw new Error(`${error.message}\n(after ${checks.length} checks; last: ${checks.at(-1)?.name ?? 'none'})`);
  } finally {
    await context.close();
  }
}
