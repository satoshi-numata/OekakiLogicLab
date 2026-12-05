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
      await button('コンパイルして版を保存').click();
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

    // ---- Versions are immutable across import and numbering --------------------------------------
    await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
    await tab.getByLabel('新しいプラグインの ID').fill('test.audit');
    await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
    await tab.locator('[data-plugin-id="test.audit"][aria-current=true]').waitFor({ timeout: 10000 });
    await compile('v1 を保存');
    const backup = await tab.evaluate(async () => {
      const db = window.__lab.db;
      const v1 = await db.get('pluginVersions', 'test.audit@1');
      const plugin = await db.get('plugins', 'test.audit');
      // Another machine's history: a different v1 under the same key, and a v2 this machine has never seen.
      const other = { ...v1, source: v1.source + '\n// other machine', sourceHash: 'sha256:other', artifactHash: 'sha256:other' };
      const v2 = { ...v1, key: 'test.audit@2', version: '2', source: v1.source + '\n// v2', sourceHash: 'sha256:v2', artifactHash: 'sha256:v2' };
      return JSON.stringify({
        format: 'oekaki-logic-lab-backup', schemaVersion: 1, exportedAt: 'audit',
        puzzles: [], plugins: [{ ...plugin, latestVersion: 1 }], pluginVersions: [other, v2], runs: [], experiments: [], settings: null,
      });
    });
    await go('data');
    const [chooser] = await Promise.all([tab.waitForEvent('filechooser'), button('バックアップを読み込む').click()]);
    await chooser.setFiles({ name: 'audit-backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    const dialog = tab.getByRole('dialog', { name: '取り込みの確認' });
    await dialog.waitFor();
    const warning = await tab.locator('[data-testid=divergent-versions]').innerText();
    check('the import plan names the version that differs from the stored one', warning.includes('test.audit@1'), warning);
    await dialog.getByRole('button', { name: '重複を上書きして取り込む' }).click();
    await tab.waitForFunction(() => !document.querySelector('[role=dialog]'), null, { timeout: 10000 });
    const afterImport = await tab.evaluate(async () => ({
      v1: (await window.__lab.db.get('pluginVersions', 'test.audit@1')).source,
      v2: (await window.__lab.db.get('pluginVersions', 'test.audit@2'))?.source ?? null,
      latest: (await window.__lab.db.get('plugins', 'test.audit')).latestVersion,
    }));
    check('overwriting keeps the stored v1 and adds the new v2', !afterImport.v1.includes('other machine') && afterImport.v2?.includes('// v2'), afterImport);

    await go('studio?id=test.audit');
    await tab.locator('[data-plugin-id="test.audit"][aria-current=true]').waitFor({ timeout: 10000 });
    const editor = tab.getByRole('textbox', { name: 'C# プラグインエディタ' });
    await editor.focus();
    await tab.keyboard.press('Escape');
    await tab.keyboard.press(mod + '+End');
    await tab.keyboard.insertText('\n// local edit\n');
    await compile('v3 を保存');
    const afterCompile = await tab.evaluate(async () => ({
      v2: (await window.__lab.db.get('pluginVersions', 'test.audit@2')).source,
      v3: (await window.__lab.db.get('pluginVersions', 'test.audit@3'))?.source ?? null,
      latest: (await window.__lab.db.get('plugins', 'test.audit')).latestVersion,
    }));
    check('the next compile is v3: the imported v2 is not overwritten', afterCompile.v2.includes('// v2') && afterCompile.v3?.includes('// local edit') && afterCompile.latest === 3,
      { ...afterCompile, state: await compileState() });
    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks: checks.map(c => c.name) };
  } catch (error) {
    throw new Error(`${error.message}\n(after ${checks.length} checks; last: ${checks.at(-1)?.name ?? 'none'})`);
  } finally {
    await context.close();
  }
}
