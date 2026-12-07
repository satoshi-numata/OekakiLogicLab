// General classes (no parent class): created from the new-file dialog, never built on their own, and compiled together
// with every plugin. The helper and the plugin only return fixed strings. Run on the local app with a named
// playwright-cli session.
async page => {
  const ctx = await page.context().browser().newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const tab = await ctx.newPage();
    const errors = [];
    tab.on('pageerror', e => errors.push(e.message));
    const url = page.url().split('#')[0];
    let checks = 0;
    const assert = (ok, message) => { if (!ok) throw new Error(message); checks++; };
    await tab.goto(url + '#/studio');
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready', null, { timeout: 90000 });
    const explorer = tab.locator('nav[aria-label=プラグインの一覧]');
    const dialog = tab.getByRole('dialog');
    const create = async (kind, name) => {
      await explorer.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
      await dialog.getByLabel('新しいプラグインの親クラス').selectOption(kind);
      await dialog.getByLabel('新しいプラグインのクラス名').fill(name);
      await dialog.getByRole('button', { name: '作成', exact: true }).click();
      await tab.locator(`[data-plugin-id="${name}"][aria-current=true]`).waitFor({ timeout: 10000 });
    };
    const open = async name => {
      await explorer.locator(`[data-plugin-id="${name}"]`).click();
      await tab.locator(`[data-plugin-id="${name}"][aria-current=true]`).waitFor();
    };
    const editor = tab.getByRole('textbox', { name: /C# プラグインエディタ/ });
    const setSource = async text => {
      await editor.focus();
      await tab.keyboard.press('ControlOrMeta+a');
      await tab.keyboard.insertText(text);
      await tab.waitForTimeout(900);
    };
    const read = id => tab.evaluate(id => window.__lab.db.get('plugins', id), id);
    const diagnostics = async () => { await tab.waitForTimeout(1500); return tab.locator('[data-testid=diagnostics]').innerText(); };
    const buildButton = tab.getByRole('button', { name: 'ビルド', exact: true });
    const build = async () => {
      await buildButton.click();
      await tab.waitForFunction(() => /コンパイルしました|エラー|できません|ください/.test(document.querySelector('[data-testid=compile-state]')?.textContent ?? ''), null, { timeout: 60000 });
      return tab.locator('[data-testid=compile-state]').innerText();
    };
    const helper = name => `public static class Helpers\n{\n    public static string Name() => ${name};\n}\n`;

    // The dialog offers 「なし（一般クラス）」, and the new file has its own template, icon and guide.
    await create('class', 'Helpers');
    const created = await read('Helpers');
    assert(created.role === 'class' && created.draft.includes('public static class Helpers') && !created.build, 'general class not saved as one: ' + JSON.stringify(created));
    assert(await explorer.locator('[data-plugin-id="Helpers"] .tree-file-icon.is-class').count() === 1, 'no general-class icon');
    assert((await tab.locator('.ref-guide summary').innerText()).includes('一般クラス'), 'no general-class guide in the reference');
    assert(!/CS\d{4}/.test(await diagnostics()), 'the template has diagnostics');

    // ビルド on a general class only compiles it: it shows there are no errors and keeps no code.
    assert(await buildButton.isEnabled(), 'ビルド is disabled on a general class');
    assert((await build()).includes('コンパイルしました。エラーはありません'), 'the template of a general class does not compile');
    assert(!(await read('Helpers')).build && (await tab.evaluate(() => window.__lab.db.all('artifacts'))).length === 0, 'checking a general class kept code');
    await setSource('public static class Helper2\n{\n}\n');
    assert((await build()).includes('ファイル名 Helpers.cs と同じ名前のクラス Helpers を宣言してください'), 'a general class not named after its file is not refused');
    await setSource(helper('"from helper"'));
    assert((await build()).includes('コンパイルしました。エラーはありません'), 'the helper does not compile');

    // A plugin calls the helper: no diagnostics in its editor, and its build records the classes it was compiled with.
    await create('board', 'UsesHelper');
    await setSource((await read('UsesHelper')).draft.replace('return "このプラグインの特徴";', 'return Helpers.Name();'));
    assert(!/CS\d{4}/.test(await diagnostics()), 'the plugin does not see the general class');
    assert((await build()).includes('コンパイルしました'), 'the plugin using the helper does not build');
    let built = await read('UsesHelper');
    assert(built.build?.description === 'from helper' && JSON.stringify(built.build?.classes?.map(c => c.id)) === '["Helpers"]',
      'the build did not use or record the helper: ' + JSON.stringify(built.build && { description: built.build.description, classes: built.build.classes }));

    // Changing the class makes the plugin build again with the new code.
    await open('Helpers');
    await setSource(helper('"changed"'));
    await open('UsesHelper');
    assert((await build()).includes('コンパイルしました'), 'the plugin does not build after the helper changed');
    built = await read('UsesHelper');
    assert(built.build?.description === 'changed', 'the plugin build kept the old helper: ' + built.build?.description);

    // A helper made as a plugin by mistake is not compiled with the others; its build says to choose 「なし（一般クラス）」.
    const kindSelect = tab.getByLabel('このファイルの親クラス（種類）');
    await create('board', 'MadeAsPlugin');
    assert(await kindSelect.inputValue() === 'board', 'the toolbar does not show the kind');
    await setSource('public static class MadeAsPlugin\n{\n    public static string Name() => "made";\n}\n');
    assert((await build()).includes('「親クラス」で「なし（一般クラス）」を選んでください'), 'the build of a helper made as a plugin does not point to the kind');
    await open('UsesHelper');
    const usesHelper = (await read('UsesHelper')).draft;
    await setSource(usesHelper.replace('return Helpers.Name();', 'return MadeAsPlugin.Name();'));
    assert(/CS0103/.test(await diagnostics()), 'a plugin sees a helper made as a plugin');

    // Changing its kind to a general class: the source stays, the build goes, and other plugins can use it at once.
    await open('MadeAsPlugin');
    await kindSelect.selectOption('class');
    await tab.waitForFunction(() => window.__lab.db.get('plugins', 'MadeAsPlugin').then(p => p.role === 'class'));
    const changed = await read('MadeAsPlugin');
    assert(changed.role === 'class' && !('unit' in changed) && !changed.build && changed.draft.includes('"made"'), 'the kind change is not saved as a general class: ' + JSON.stringify(changed));
    assert(await explorer.locator('[data-plugin-id="MadeAsPlugin"] .tree-file-icon.is-class').waitFor({ timeout: 5000 }).then(() => true, () => false), 'no general-class icon after the change');
    assert((await tab.locator('.ref-guide summary').innerText()).includes('一般クラス'), 'the reference does not follow the kind');
    assert((await build()).includes('コンパイルしました。エラーはありません'), 'the changed file is not checked as a general class');
    await open('UsesHelper');
    assert(!/CS\d{4}/.test(await diagnostics()), 'the plugin does not see the class made general');
    assert((await build()).includes('コンパイルしました') && (await read('UsesHelper')).build?.description === 'made', 'the plugin does not build with the class made general');

    // A kind that differs from the source: the build says so and where to change it; a role that no longer fits leaves the lineup.
    assert((await tab.evaluate(() => window.__lab.db.settings())).lineup.some(e => e.pluginId === 'UsesHelper'), 'the built Deduction is not in the lineup');
    await kindSelect.selectOption('completion');
    await tab.waitForFunction(() => window.__lab.db.get('plugins', 'UsesHelper').then(p => p.role === 'completion' && !p.build));
    assert(!(await tab.evaluate(() => window.__lab.db.settings())).lineup.some(e => e.pluginId === 'UsesHelper'), 'a plugin that is no longer a Deduction stays in the lineup');
    const mismatch = await build();
    assert(mismatch.includes('Completion（完成判定） ですが、ソースは Deduction（ボード単位） です') && mismatch.includes('「親クラス」で種類を変えてください'), 'the role mismatch does not point to the kind: ' + mismatch);
    await kindSelect.selectOption('board');
    await tab.waitForFunction(() => window.__lab.db.get('plugins', 'UsesHelper').then(p => p.role === 'deduction' && p.unit === 'board'));
    assert((await build()).includes('コンパイルしました'), 'the plugin does not build after its kind is changed back');
    await setSource(usesHelper);

    // A broken class shows its error in its own editor; the plugin's editor stays clean and its build names the class.
    await open('Helpers');
    await setSource(helper('oops'));
    assert(/CS0103/.test(await diagnostics()), 'the error in the general class is not shown in its editor');
    assert(/^コンパイルエラーがあります。$/.test(await build()) && /CS0103/.test(await tab.locator('[data-testid=diagnostics]').innerText()),
      'ビルド on a broken general class does not report its error');
    await open('UsesHelper');
    assert(!/CS\d{4}/.test(await diagnostics()), 'the error in the general class is shown in the plugin editor');
    assert((await build()).includes('一般クラス Helpers.cs にコンパイルエラーがあります'), 'the build does not name the broken general class');

    assert(errors.length === 0, errors.join('\n'));
    return `${checks} checks: general classes (dialog, template, icon, guide, checked by ビルド without keeping code), compiled with every plugin, rebuilt when they change, kind changed after creation, errors kept in their own file.`;
  } finally { await ctx.close(); }
}
