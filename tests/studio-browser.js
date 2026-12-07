// Phase 6 studio checks in Chrome: the API reference beside the editor and the draggable dividers.
// Run with `playwright-cli -s=<session> run-code --filename=tests/studio-browser.js` on a page that has the locally
// served app (npm start) open. A fresh browser context (empty IndexedDB and localStorage) is used.
// The only plugin is the studio's template, which deduces nothing; it is never compiled or run here.
async page => {
  const url = page.url().split('#')[0];
  const browser = page.context().browser();
  const checks = [];
  const check = (name, passed, detail) => {
    if (!passed) throw new Error(name + ': ' + JSON.stringify(detail));
    checks.push({ name, detail });
  };
  const mod = (await page.evaluate(() => navigator.platform.includes('Mac'))) ? 'Meta' : 'Control';
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const tab = await context.newPage();
    const errors = [];
    tab.on('pageerror', e => errors.push(String(e)));

    await tab.goto(url + '#/studio');
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready', null, { timeout: 90000 });
    const button = name => tab.getByRole('button', { name, exact: true });
    await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
    await tab.getByLabel('新しいプラグインのクラス名').fill('Reference');
    await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
    await tab.locator('[data-plugin-id="Reference"][aria-current=true]').waitFor({ timeout: 10000 });
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('エラー・警告なし'), null, { timeout: 30000 });

    const reference = tab.locator('[data-testid=api-reference]');
    const cursorCard = tab.locator('[data-testid=cursor-reference]');
    // Monaco merges tokens into spans, so locate a word through a text Range and use its centre.
    const at = async word => {
      const point = await tab.evaluate(word => {
        const re = new RegExp('(?<![A-Za-z0-9_])' + word + '(?![A-Za-z0-9_])');
        for (const line of document.querySelectorAll('.view-line')) {
          const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
          for (let node; (node = walker.nextNode());) {
            const m = re.exec(node.data);
            if (!m) continue;
            const range = document.createRange();
            range.setStart(node, m.index);
            range.setEnd(node, m.index + word.length);
            const r = range.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          }
        }
        return null;
      }, word);
      if (!point) throw new Error('word not shown in the editor: ' + word);
      return point;
    };
    // Monaco redraws its lines (tokenizing, switching models), so a word can briefly be missing: retry for a while.
    const find = async word => {
      for (let i = 0; ; i++) {
        try { return await at(word); } catch (error) { if (i >= 20) throw error; await tab.waitForTimeout(250); }
      }
    };
    const token = word => ({
      click: async () => { const p = await find(word); await tab.mouse.click(p.x, p.y); },
      hover: async () => { const p = await find(word); await tab.mouse.move(p.x, p.y); },
    });
    const box = async selector => tab.locator(selector).first().boundingBox();

    // ---- Reference content ----------------------------------------------------------------------
    const guide = await tab.locator('.ref-guide').innerText();
    check('role guide explains the base class of a Deduction plugin', guide.includes('DeductionPlugin') && guide.includes('Deduce') && guide.includes('STALLED'), guide.slice(0, 200));
    check('the base class entry is open', await tab.locator('#api-BoardDeductionPlugin').evaluate(d => d.open), null);

    // ---- Caret following, hover and F1 (Roslyn names the symbol) -----------------------------------
    const cursorTitle = expected => tab.waitForFunction(t =>
      document.querySelector('[data-testid=cursor-reference] .ref-entry-title')?.textContent.replace(/\s+/g, '') === t, expected, { timeout: 20000 });
    await token('board').click();
    await cursorTitle('interfaceIBoard');
    const onVariable = await cursorCard.innerText();
    check('caret on a parameter shows its API type', onVariable.includes('board') && onVariable.includes('IBoard'), onVariable.slice(0, 160));

    await token('Lines').click();
    await cursorTitle('IBoard.Lines');
    const onMember = await cursorCard.innerText();
    check('caret on a member shows the member entry', onMember.includes('IBoard') && onMember.includes('全行のあとに全列'), onMember.slice(0, 200));

    await token('Deduce').click();
    await cursorTitle('DeductionPlugin.Deduce');
    check('caret on the override resolves to the base member', (await cursorCard.innerText()).includes('DeductionPlugin'), await cursorCard.innerText());

    await token('Lines').hover();
    const hover = tab.locator('.monaco-hover:not(.hidden)', { hasText: 'IBoard.Lines' });
    await hover.waitFor({ timeout: 20000 });
    check('hovering an API name shows its reference text', (await hover.innerText()).includes('全行のあとに全列'), await hover.innerText());
    await tab.mouse.move(5, 5);

    await token('Lines').click();
    await tab.keyboard.press('F1');
    await tab.waitForFunction(() => document.querySelector('#api-IBoard-Lines.flash'), null, { timeout: 20000 });
    // The reference scrolls smoothly; how long that takes depends on the browser's frame rate, so wait for it to arrive.
    await tab.waitForFunction(() => {
      const target = document.querySelector('#api-IBoard-Lines')?.getBoundingClientRect();
      const panel = document.querySelector('[data-testid=api-reference]')?.getBoundingClientRect();
      return target && panel && target.y >= panel.y - 1 && target.y < panel.y + panel.height;
    }, null, { timeout: 5000 }).catch(() => undefined);
    const target = await box('#api-IBoard-Lines');
    const panel = await box('[data-testid=api-reference]');
    check('F1 scrolls the reference to the member', target.y >= panel.y - 1 && target.y < panel.y + panel.height, { target, panel });

    // ---- Links, search, insert ----------------------------------------------------------------------
    await tab.locator('#api-IBoard-GetRow .ref-link[data-type=ILine]').first().click();
    await tab.waitForFunction(() => document.querySelector('#api-ILine')?.open, null, { timeout: 5000 });
    check('type names in signatures link to their entry', true, null);

    await tab.getByLabel('API リファレンスを検索').fill('ヒント');
    const results = await reference.innerText();
    check('search finds members by their Japanese description', results.includes('Clues') && /\d+ 件/.test(results), results.slice(0, 120));
    await tab.getByLabel('API リファレンスを検索').fill('');

    await token('Lines').click();
    await cursorTitle('IBoard.Lines');
    const draft = () => tab.evaluate(async () => (await window.__lab.db.get('plugins', 'Reference')).draft);
    const draftWhere = async test => {
      for (let i = 0; i < 50; i++) {
        const text = await draft();
        if (test(text)) return text;
        await tab.waitForTimeout(100);
      }
      throw new Error('the draft was not saved as expected');
    };
    const original = await draft();
    await tab.keyboard.press('End');
    await tab.keyboard.press('Enter');
    await cursorCard.getByRole('button', { name: '挿入' }).click();
    const inserted = await draftWhere(t => t.includes('line.Axis で行か列か'));
    const line = inserted.split('\n').find(l => l.includes('// line.Axis で行か列か'));
    check('an example is inserted at the caret with the line\'s indentation', line?.startsWith(' '.repeat(12) + '// line.Axis'), line);
    await tab.keyboard.press(mod + '+z');
    await tab.keyboard.press(mod + '+z');
    await draftWhere(t => t === original);
    check('undo removes the inserted example', true, null);

    // ---- Dividers -------------------------------------------------------------------------------------
    const drag = async (selector, dx, dy) => {
      const b = await box(selector);
      await tab.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await tab.mouse.down();
      await tab.mouse.move(b.x + b.width / 2 + dx / 2, b.y + b.height / 2 + dy / 2, { steps: 4 });
      await tab.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 4 });
      await tab.mouse.up();
      await tab.waitForTimeout(150);
    };
    const sideDivider = '[role=separator][aria-label^="サイドバー"]';
    const splitDivider = '[role=separator][aria-label="プラグイン一覧と API リファレンスの境界"]';
    const bottomDivider = '[role=separator][aria-label^="下の欄"]';
    const width = async selector => (await box(selector))?.width ?? 0;
    const height = async selector => (await box(selector))?.height ?? 0;

    // The bars show no popup on hover (their names are for screen readers only).
    const titled = await tab.locator('[role=separator][title]').count();
    check('the pane dividers have no hover popup', titled === 0 && (await tab.locator('[role=separator]').count()) >= 3, titled);

    // The workspace touches the left, right and bottom edges of the window, and the page does not scroll.
    const edges = await tab.evaluate(() => {
      const r = document.querySelector('.studio-workspace').getBoundingClientRect();
      return { left: r.left, right: innerWidth - r.right, bottom: innerHeight - r.bottom, scroll: document.documentElement.scrollHeight - innerHeight };
    });
    check('the workspace has no left, right or bottom padding', edges.left === 0 && edges.right === 0 && Math.abs(edges.bottom) <= 1 && edges.scroll <= 0, edges);

    const list = await box('#studio-list');
    const ref = await box('#studio-reference');
    check('the API reference sits under the plugin list', Math.abs(ref.x - list.x) <= 1 && ref.y > list.y + list.height, { list, ref });

    const sideBefore = await width('#studio-side');
    const editorBefore = await width('.monaco-editor');
    await drag(sideDivider, 120, 0);
    const sideAfter = await width('#studio-side');
    const editorAfter = await width('.monaco-editor');
    check('dragging the sidebar divider widens the list and the reference', Math.abs(sideAfter - sideBefore - 120) <= 4 && Math.abs(await width('#studio-reference') - sideAfter) <= 1, { sideBefore, sideAfter });
    check('the editor relayouts to the new width', Math.abs(editorBefore - editorAfter - 120) <= 6, { editorBefore, editorAfter });

    const listBefore = await height('#studio-list');
    await drag(splitDivider, 0, 60);
    check('dragging the split down makes the list taller and the reference shorter', Math.abs(await height('#studio-list') - listBefore - 60) <= 4, { listBefore, now: await height('#studio-list') });
    await drag(splitDivider, 0, -2000);
    check('the list stays visible at its minimum height when the split is dragged to the top', await tab.locator('#studio-list').isVisible() && Math.abs(await height('#studio-list') - 70) <= 1, await height('#studio-list'));
    await tab.locator(splitDivider).focus();
    await tab.keyboard.press('ArrowDown');
    const listNow = await height('#studio-list');
    await tab.keyboard.press('Shift+ArrowDown');
    check('Shift+ArrowDown makes the list 40px taller', Math.abs(await height('#studio-list') - listNow - 40) <= 2, { listNow });
    await drag(splitDivider, 0, 2000);
    check('the reference stays visible at its minimum height when the split is dragged to the bottom', await tab.locator('#studio-reference').isVisible() && Math.abs(await height('#studio-reference') - 180) <= 1, await height('#studio-reference'));
    await tab.locator(splitDivider).dblclick();
    check('double-clicking the split restores the default list height', Math.abs(await height('#studio-list') - 200) <= 1, await height('#studio-list'));

    const bottomBefore = await box('#studio-bottom');
    await drag(bottomDivider, 0, -80);
    const bottomAfter = await box('#studio-bottom');
    check('dragging the bottom divider up makes the bottom panel taller', Math.abs(bottomAfter.height - bottomBefore.height - 80) <= 4, { before: bottomBefore.height, after: bottomAfter.height });
    await drag(bottomDivider, 0, bottomAfter.height + 40);
    check('dragging the bottom divider down collapses the panel to its tabs', await tab.locator('#studio-bottom-panel').count() === 0 && await tab.getByRole('tab', { name: /^ビルド結果/ }).isVisible(), null);
    await tab.getByRole('tab', { name: /^ビルド結果/ }).click();
    check('choosing a tab reopens the panel on that tab', await tab.locator('#studio-bottom-panel [data-testid=diagnostics]').count() === 1, null);
    const bottomTabs = await tab.getByRole('tab').allInnerTexts();
    const actions = await tab.locator('.code .actions button').allInnerTexts();
    check('the bottom panel has no プラグイン情報 tab, and ビルド has no 補完 or 調べる button beside it',
      !bottomTabs.some(t => t.includes('プラグイン情報')) && !actions.some(t => /補完|調べる/.test(t)) && await button('ビルド').count() === 1, { bottomTabs, actions });
    const buildBox = await button('ビルド').boundingBox();
    const editorBox = await tab.locator('.code .monaco').boundingBox();
    check('ビルド is in a bar above the editor', buildBox.y + buildBox.height <= editorBox.y && buildBox.x >= editorBox.x - 1, { buildBox, editorBox });

    const saved = await tab.evaluate(() => JSON.parse(localStorage.getItem('oekaki-logic-lab.studio-layout.v2')));
    await tab.reload();
    await tab.locator('[data-plugin-id="Reference"][aria-current=true]').waitFor({ timeout: 20000 });
    const reloaded = await width('#studio-side');
    check('pane sizes survive a reload', Math.abs(reloaded - sideAfter) <= 2 && saved.tab === 'diagnostics', { saved, reloaded });

    await tab.locator(sideDivider).dblclick();
    check('double-clicking a divider restores the default size', Math.abs(await width('#studio-side') - 400) <= 2, await width('#studio-side'));

    await drag(sideDivider, -2000, 0);
    check('the sidebar stays visible at its minimum width when dragged to the edge', await tab.locator('#studio-reference').isVisible() && Math.abs(await width('#studio-side') - 260) <= 1, await width('#studio-side'));
    await tab.locator(sideDivider).focus();
    await tab.keyboard.press('Enter');
    check('Enter does not fold the sidebar', await tab.locator('#studio-side').isVisible(), null);
    const toggles = await tab.getByRole('button', { name: /^(一覧|API リファレンス|下の欄)$/ }).count();
    check('there are no buttons to hide the list, the reference or the bottom panel', toggles === 0, toggles);

    // ---- Explorer tree and the new-plugin dialog ----------------------------------------------
    const headings = await tab.locator('.studio h1').count();
    const oldForm = await button('新規作成').count();
    check('the studio has no page heading and no inline create form', headings === 0 && oldForm === 0, { headings, oldForm });
    const explorer = tab.locator('nav[aria-label=プラグインの一覧]');
    const referenceRow = explorer.locator('[data-plugin-id="Reference"]');
    check('the list is a file tree: Reference.cs sits at the top level, marked as current; no folder is made from the name',
      await explorer.locator('.tree-row.is-folder').count() === 0 && (await referenceRow.innerText()).trim() === 'Reference.cs' && await referenceRow.getAttribute('aria-current') === 'true',
      await explorer.innerText());
    const pluginOf = id => tab.evaluate(id => new Promise((ok, fail) => {
      const open = indexedDB.open('oekaki-logic-lab');
      open.onerror = () => fail(open.error);
      open.onsuccess = () => {
        const get = open.result.transaction('plugins').objectStore('plugins').get(id);
        get.onsuccess = () => { ok(get.result ?? null); open.result.close(); };
      };
    }), id);
    const referenceRecord = await pluginOf('Reference');
    check('a new plugin keeps no name, author, method category or description; its template has Describe() with a return',
      ['title', 'author', 'methodCategory', 'description'].every(k => !(k in referenceRecord)) && referenceRecord.folder === ''
        && referenceRecord.draft.includes('public class Reference : BoardDeductionPlugin') && !referenceRecord.draft.includes('sealed')
        && referenceRecord.draft.includes('    public override string Describe()\n    {\n        return "このプラグインの特徴";\n    }\n')
        && !referenceRecord.draft.includes('Explain'), referenceRecord);

    // Folders are made and named by the person.
    const dialog = tab.getByRole('dialog');
    const folderRow = path => explorer.locator(`.tree-row.is-folder[data-folder="${path}"]`);
    const newFolder = async (name, { parent, expectError } = {}) => {
      await explorer.getByRole('button', { name: '新しいフォルダー', exact: true }).click();
      await dialog.waitFor({ state: 'visible' });
      if (parent !== undefined) await dialog.getByLabel('新しいフォルダーの親').selectOption(parent);
      await dialog.getByLabel('新しいフォルダーの名前').fill(name);
      if (expectError) {
        await dialog.getByLabel('新しいフォルダーの名前').blur();
        const help = await dialog.locator('#new-folder-help').innerText();
        await tab.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        return help;
      }
      await dialog.getByRole('button', { name: '作成', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      return null;
    };
    await newFolder('rules');
    await folderRow('rules').waitFor();
    await newFolder('deep');
    await folderRow('rules/deep').waitFor();
    const duplicateFolder = await newFolder('Deep', { parent: 'rules', expectError: true });
    const slashFolder = await newFolder('a/b', { expectError: true });
    check('a folder is made inside the folder chosen last; a name used there already is refused',
      await folderRow('rules').getAttribute('aria-expanded') === 'true' && (await folderRow('rules/deep').getAttribute('class')).includes('is-target')
        && duplicateFolder.includes('既にあります') && slashFolder.includes('/'), { duplicateFolder, slashFolder, tree: await explorer.innerText() });

    await explorer.getByRole('button', { name: '新しいプラグイン', exact: true }).click();
    await dialog.waitFor({ state: 'visible' });
    const folderChoice = await dialog.getByLabel('新しいプラグインのフォルダー').inputValue();
    const kinds = await dialog.getByLabel('新しいプラグインの親クラス').locator('option').allInnerTexts();
    const nameHelp = async name => {
      await dialog.getByLabel('新しいプラグインのクラス名').fill(name);
      await dialog.getByLabel('新しいプラグインのクラス名').blur();
      return dialog.locator('#new-plugin-name-help').innerText();
    };
    const errorsFor = { same: await nameHelp('Reference'), cased: await nameHelp('reference'), keyword: await nameHelp('class'), dotted: await nameHelp('human.edge'), api: await nameHelp('IBoard') };
    check('the dialog asks for the parent class, shown by class name with its kind in parentheses',
      kinds.join('|') === 'BoardDeductionPlugin（ボード単位の推論）|LineDeductionPlugin（ライン単位の推論）|CompletionPlugin（完成判定）|StrategyPlugin（選択戦略）|なし（一般クラス）'
        && await dialog.getByLabel('新しいプラグインの種類').count() === 0, kinds);
    check('the dialog has no name, author, method category or description fields, no placeholder in the class name, and starts in the chosen folder',
      folderChoice === 'rules/deep' && await dialog.locator('input, select, textarea').count() === 3
        && await dialog.getByLabel('新しいプラグインのクラス名').getAttribute('placeholder') === null, { folderChoice });
    check('the class name is checked: duplicates (also by case), C# keywords, non-identifiers and API type names are refused',
      errorsFor.same.includes('既にあります') && errorsFor.cased.includes('大文字と小文字') && errorsFor.keyword.includes('キーワード')
        && errorsFor.dotted.includes('英数字') && errorsFor.api.includes('API') && await dialog.getByRole('button', { name: '作成', exact: true }).isDisabled(), errorsFor);
    await tab.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    check('Escape closes the dialog without creating anything', await explorer.locator('.tree-row.is-file').count() === 1, await explorer.innerText());

    await explorer.getByRole('button', { name: '新しいプラグイン', exact: true }).click();
    await dialog.getByLabel('新しいプラグインの親クラス').selectOption('strategy');
    await dialog.getByLabel('新しいプラグインのクラス名').fill('DeepOne');
    const preview = await dialog.locator('#new-plugin-name-help').innerText();
    const dialogText = await dialog.innerText();
    await dialog.getByRole('button', { name: '作成', exact: true }).click();
    await tab.locator('[data-plugin-id="DeepOne"][aria-current=true]').waitFor({ timeout: 10000 });
    const created = await pluginOf('DeepOne');
    check('the dialog previews the file only (no class declaration and no notes), and the class name becomes the file name',
      preview.trim() === 'ファイル rules/deep/DeepOne.cs' && !dialogText.includes('作成後は変えられません') && !dialogText.includes('Describe()')
        && created.folder === 'rules/deep' && created.role === 'strategy' && created.draft.includes('public class DeepOne : StrategyPlugin') && !created.draft.includes('sealed') && await dialog.isHidden(),
      { preview, created });
    const nested = explorer.locator('[data-plugin-id="DeepOne"]');
    check('the file is shown as DeepOne.cs in its folder',
      (await nested.innerText()).trim() === 'DeepOne.cs' && await nested.getAttribute('aria-current') === 'true'
        && await explorer.locator('li:has(> [data-folder="rules/deep"]) [data-plugin-id="DeepOne"]').count() === 1, await explorer.innerText());
    await folderRow('rules').click();
    const foldedRows = await explorer.locator('.tree-row.is-file').count();
    const storedFold = await tab.evaluate(() => localStorage.getItem('oekaki-logic-lab.studio-explorer-folded'));
    await folderRow('rules').click();
    check('a folder folds and unfolds, and the folding is remembered',
      foldedRows === 1 && storedFold === '["rules"]' && await explorer.locator('.tree-row.is-file').count() === 2, { foldedRows, storedFold });

    // Moving: drag a file onto a folder, or onto the list's empty part for the top level.
    await referenceRow.dragTo(folderRow('rules'));
    await explorer.locator('li:has(> [data-folder="rules"]) [data-plugin-id="Reference"]').waitFor({ timeout: 5000 });
    const dragged = (await pluginOf('Reference')).folder;
    check('dragging a file onto a folder moves it there; its class name and ID stay', dragged === 'rules' && await referenceRow.count() === 1, dragged);
    const tree = await explorer.locator('ul.tree').boundingBox();
    await referenceRow.dragTo(explorer.locator('ul.tree'), { targetPosition: { x: tree.width / 2, y: tree.height - 4 } });
    await explorer.locator('.tree > li > [data-plugin-id="Reference"]').waitFor({ timeout: 5000 });
    check('dragging a file onto the empty part of the list moves it back to the top level', (await pluginOf('Reference')).folder === '', null);
    await referenceRow.click();

    // Only an empty folder has a trash button.
    await newFolder('scratch', { parent: 'rules/deep' });
    await folderRow('rules/deep/scratch').waitFor();
    const trashCount = path => explorer.locator(`li:has(> [data-folder="${path}"]) > .tree-delete`).count();
    const trashes = { rules: await trashCount('rules'), deep: await trashCount('rules/deep'), scratch: await trashCount('rules/deep/scratch') };
    await folderRow('rules/deep/scratch').hover();
    await explorer.getByRole('button', { name: 'フォルダー rules/deep/scratch を削除' }).click();
    await folderRow('rules/deep/scratch').waitFor({ state: 'detached', timeout: 5000 });
    check('an empty folder can be deleted from the list; folders with files cannot', trashes.rules === 0 && trashes.deep === 0 && trashes.scratch === 1
      && await folderRow('rules/deep').count() === 1, trashes);
    // Renaming in place, as in the C/C++ Playground: the pencil button, a double click or F2 turns the name into a field.
    // A file's name is its class: the class in the source is renamed with it.
    const fileField = name => explorer.getByRole('textbox', { name: `${name}.cs の新しいクラス名`, exact: true });
    await referenceRow.hover();
    await explorer.getByRole('button', { name: 'Reference.cs の名前を変更', exact: true }).click();
    const opened = { value: await fileField('Reference').inputValue(), selected: await fileField('Reference').evaluate(i => i.value.slice(i.selectionStart, i.selectionEnd)),
      suffix: await explorer.locator('.tree-rename-suffix').innerText() };
    await fileField('Reference').fill('deepone');
    const takenError = await explorer.locator('.tree-rename-error').innerText();
    await tab.keyboard.press('Enter');
    const stillEditing = await fileField('Reference').count();
    await tab.keyboard.press('Escape');
    await referenceRow.waitFor();
    check('the pencil button edits the class name (selected, .cs after it); a name in use is refused; Escape keeps the name',
      opened.value === 'Reference' && opened.selected === 'Reference' && opened.suffix === '.cs' && takenError.includes('DeepOne')
        && stillEditing === 1 && await referenceRow.count() === 1 && await pluginOf('Reference') !== null
        && await tab.evaluate(() => document.activeElement?.dataset.pluginId) === 'Reference', { opened, takenError, stillEditing });
    await referenceRow.dblclick();
    await fileField('Reference').fill('Renamed');
    await tab.keyboard.press('Enter');
    const renamedRow = explorer.locator('[data-plugin-id="Renamed"]');
    await renamedRow.waitFor({ timeout: 10000 });
    await tab.waitForFunction(() => [...document.querySelectorAll('.view-line')].some(l => l.textContent.replace(/\u00a0/g, ' ').includes('class Renamed')), null, { timeout: 5000 });
    const renamedRecord = await pluginOf('Renamed');
    check('a double click renames the file and its class; it stays open, and the old ID is gone',
      (await renamedRow.innerText()).trim() === 'Renamed.cs' && await renamedRow.getAttribute('aria-current') === 'true'
        && renamedRecord?.draft.includes('public class Renamed : BoardDeductionPlugin') && !renamedRecord.draft.includes('class Reference')
        && renamedRecord.folder === '' && await pluginOf('Reference') === null && await referenceRow.count() === 0
        && (await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).getAttribute('aria-label')).includes('Renamed.cs'), renamedRecord);
    // The class rename is one step in the editor's history: the editor stayed open through the rename.
    const classLine = async expected => {
      const read = () => tab.evaluate(() => [...document.querySelectorAll('.view-line')].map(l => l.textContent.replace(/\u00a0/g, ' ')).find(l => l.includes('public class ')));
      for (let i = 0; i < 20 && !(await read())?.includes(expected); i++) await tab.waitForTimeout(100);
      return read();
    };
    await tab.locator('.view-line').first().click();
    await tab.keyboard.press(mod + '+z');
    const undoneLine = await classLine('class Reference ');
    await tab.keyboard.press(mod + '+Shift+z');
    const redoneLine = await classLine('class Renamed ');
    check('undo in the editor takes back the class rename, and redo makes it again',
      undoneLine?.includes('class Reference ') && redoneLine?.includes('class Renamed '), { undoneLine, redoneLine });
    await renamedRow.focus();
    await tab.keyboard.press('F2');
    await fileField('Renamed').fill('Reference');
    await fileField('Renamed').blur();
    await referenceRow.waitFor({ timeout: 10000 });
    await tab.waitForFunction(() => [...document.querySelectorAll('.view-line')].some(l => l.textContent.replace(/\u00a0/g, ' ').includes('class Reference')), null, { timeout: 5000 });
    check('F2 renames too, and leaving the field renames (back to Reference here)',
      (await pluginOf('Reference'))?.draft.includes('public class Reference : BoardDeductionPlugin') && await pluginOf('Renamed') === null, null);

    // A folder's subfolders and files move with it; the files keep their names.
    await folderRow('rules/deep').hover();
    await explorer.getByRole('button', { name: 'フォルダー rules/deep の名前を変更', exact: true }).click();
    const folderField = explorer.getByRole('textbox', { name: 'フォルダー rules/deep の新しい名前', exact: true });
    await folderField.fill('Rules');
    const folderError = await explorer.locator('.tree-rename-error').count();
    await folderField.fill('inner');
    await tab.keyboard.press('Enter');
    await folderRow('rules/inner').waitFor({ timeout: 10000 });
    check('a folder is renamed in place; its files move with it and keep their IDs',
      folderError === 0 && await folderRow('rules/deep').count() === 0 && (await pluginOf('DeepOne')).folder === 'rules/inner'
        && await explorer.locator('li:has(> [data-folder="rules/inner"]) [data-plugin-id="DeepOne"]').count() === 1
        && await tab.evaluate(() => document.activeElement?.dataset.folder) === 'rules/inner', { folderError, tree: await explorer.innerText() });
    await folderRow('rules').dblclick();
    const siblingField = explorer.getByRole('textbox', { name: 'フォルダー rules の新しい名前', exact: true });
    await siblingField.fill('a/b');
    const slashError = await explorer.locator('.tree-rename-error').innerText();
    await tab.keyboard.press('Escape');
    check('a folder name with a slash is refused; Escape keeps the name, and the folder is still open',
      slashError.includes('/') && await folderRow('rules').getAttribute('aria-expanded') === 'true' && await folderRow('rules/inner').count() === 1, slashError);

    await nested.click();
    await tab.locator('[data-plugin-id="DeepOne"][aria-current=true]').waitFor({ timeout: 10000 });

    // ---- Cmd/Ctrl+S: no "saved" label; a short notice at the editor's bottom right, and the draft is written now ----
    const exportButtons = await button('.cs を書き出す').count();
    const badges = await tab.locator('header .badge').count();
    check('no .cs export button under the editor and no Worker badges in the header', exportButtons === 0 && badges === 0, { exportButtons, badges });
    const fileBars = await tab.locator('.code > .file').count();
    const editorLabel = await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).getAttribute('aria-label');
    check('there is no file bar above the editor; the editor itself names the open file',
      fileBars === 0 && (await tab.locator('.studio-center h2').count()) === 0 && editorLabel.includes('DeepOne.cs'), { fileBars, editorLabel });
    const idleState = await tab.locator('[data-testid=compile-state]');
    check('before compiling, the compile result line in the ビルド結果 tab is empty and takes no room',
      (await idleState.innerText()) === '' && (await idleState.boundingBox()).height === 0
        && await tab.locator('[data-testid=diagnostics] [data-testid=compile-state]').count() === 1, await idleState.innerText());
    const draftOf = id => tab.evaluate(id => new Promise((ok, fail) => {
      const open = indexedDB.open('oekaki-logic-lab');
      open.onerror = () => fail(open.error);
      open.onsuccess = () => {
        const get = open.result.transaction('plugins').objectStore('plugins').get(id);
        get.onsuccess = () => { ok(get.result.draft); open.result.close(); };
      };
    }), id);
    await tab.locator('.monaco-editor .view-lines').click();
    await tab.keyboard.press(mod === 'Meta' ? 'Meta+ArrowDown' : 'Control+End');
    await tab.keyboard.type('\n// saved-now');
    await tab.keyboard.press(`${mod}+s`);
    const notice = tab.locator('.editor-area .save-notice');
    await notice.waitFor({ state: 'visible', timeout: 2000 });
    const noticeBox = await notice.boundingBox();
    const areaBox = await tab.locator('.editor-area').boundingBox();
    let flushed = false;
    for (let i = 0; i < 4 && !flushed; i++) { flushed = (await draftOf('DeepOne')).includes('// saved-now'); if (!flushed) await tab.waitForTimeout(50); }
    check("Cmd/Ctrl+S shows the autosave notice at the editor's bottom right and writes the draft at once",
      (await notice.innerText()).includes('自動保存されています') && flushed && tab.url().includes('#/studio')
        && noticeBox.x + noticeBox.width > areaBox.x + areaBox.width - 40 && noticeBox.y + noticeBox.height > areaBox.y + areaBox.height - 40,
      { flushed, noticeBox, areaBox });
    await notice.waitFor({ state: 'detached', timeout: 4000 });
    check('the notice disappears by itself', await notice.count() === 0, null);
    await tab.keyboard.press(`${mod}+z`);

    // ---- Deduction units: board and line ------------------------------------------------
    await explorer.getByRole('button', { name: '新しいプラグイン', exact: true }).click();
    await dialog.getByLabel('新しいプラグインの親クラス').selectOption('line');
    const lineHint = await dialog.locator('.kind-hint').innerText();
    await dialog.getByLabel('新しいプラグインのクラス名').fill('LineSample');
    const linePreview = await dialog.locator('#new-plugin-name-help').innerText();
    await dialog.getByRole('button', { name: '作成', exact: true }).click();
    const lineRow = explorer.locator('[data-plugin-id="LineSample"][aria-current=true]');
    await lineRow.waitFor({ timeout: 10000 });
    const lineDraft = await draftOf('LineSample');
    check('choosing LineDeductionPlugin starts from the line template',
      lineHint.includes('1 本ずつ') && /^ファイル (.+\/)?LineSample\.cs$/.test(linePreview.trim())
        && lineDraft.includes('public class LineSample : LineDeductionPlugin') && !lineDraft.includes('sealed') && lineDraft.includes('DeduceLine(ILine line')
        && (await lineRow.getAttribute('title')).includes('Deduction（ライン単位）'),
      { lineHint, linePreview });
    const lineGuide = await tab.locator('.ref-guide').innerText();
    check('the reference explains how to write a line-unit Deduction', lineGuide.includes('ライン単位') && lineGuide.includes('DeduceLine') && lineGuide.includes('line.SetTag(i, layer') && lineGuide.includes('line.SetAnswer(i, CellState.White)'), lineGuide.slice(0, 300));
    await token('DeduceLine').click();
    await cursorTitle('LineDeductionPlugin.DeduceLine');
    check('caret on DeduceLine resolves to LineDeductionPlugin.DeduceLine', (await cursorCard.innerText()).includes('ILine line'), await cursorCard.innerText());

    const diagnosticsTab = tab.getByRole('tab', { name: /^ビルド結果/ });
    if ((await diagnosticsTab.getAttribute('aria-selected')) !== 'true') await diagnosticsTab.click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('エラー・警告なし'), null, { timeout: 30000 });
    await button('ビルド').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('コンパイルしました'), null, { timeout: 60000 });
    const lineBuild = await tab.evaluate(() => new Promise(ok => {
      const open = indexedDB.open('oekaki-logic-lab');
      open.onsuccess = () => {
        const get = open.result.transaction('plugins').objectStore('plugins').get('LineSample');
        get.onsuccess = () => { const b = get.result.build; ok({ unit: b.unit, role: b.role, apiVersion: b.apiVersion, description: b.description }); open.result.close(); };
      };
    }));
    check('a compiled line Deduction is recorded as role deduction, unit line, API v8, with what Describe() returned',
      lineBuild.unit === 'line' && lineBuild.role === 'deduction' && lineBuild.apiVersion === 10 && lineBuild.description === 'このプラグインの特徴', lineBuild);

    // Describe(): the compile asks the plugin for its description and shows it in the list's tooltip.
    const lineSource = await draftOf('LineSample');
    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press(`${mod}+a`);
    await tab.keyboard.insertText(lineSource.replace('"このプラグインの特徴"', '"テスト用の説明"'));
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('エラー・警告なし'), null, { timeout: 30000 });
    await button('ビルド').click();
    // Wait for the stored compile to change.
    for (let i = 0; i < 300 && (await pluginOf('LineSample')).build?.description !== 'テスト用の説明'; i++) await tab.waitForTimeout(200);
    const tooltip = await explorer.locator('[data-plugin-id="LineSample"]').getAttribute('title');
    check('the row tooltip shows what Describe() returns', tooltip.includes('テスト用の説明'), tooltip);

    // As in C#, the class must be named after the file.
    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press(`${mod}+a`);
    await tab.keyboard.insertText(lineSource.replace('class LineSample', 'class Renamed'));
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('エラー・警告なし'), null, { timeout: 30000 });
    await button('ビルド').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('クラス名'), null, { timeout: 60000 });
    const mismatch = await tab.locator('[data-testid=compile-state]').innerText();
    const droppedBuild = (await pluginOf('LineSample')).build;
    check('a class not named after its file is refused, and the plugin is left uncompiled (the last compile was deleted)',
      mismatch.includes('Renamed') && mismatch.includes('LineSample.cs') && droppedBuild === undefined, { mismatch, droppedBuild });
    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press(`${mod}+z`);

    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press(`${mod}+a`);
    await tab.keyboard.insertText('using OekakiLogic.Api;\npublic sealed class Old : DeductionPlugin\n{\n    public override void Deduce(IBoard board) { }\n}\n');
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('直接継承できません'), null, { timeout: 30000 });
    const oldStyle = await tab.locator('[data-testid=diagnostics]').innerText();
    check('inheriting DeductionPlugin directly is explained as a compile error naming both bases',
      oldStyle.includes('BoardDeductionPlugin') && oldStyle.includes('LineDeductionPlugin'), oldStyle);
    await tab.keyboard.press(`${mod}+z`);

    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press(`${mod}+a`);
    await tab.keyboard.insertText('using System.Threading;\nusing OekakiLogic.Api;\npublic sealed class Old : BoardDeductionPlugin\n{\n    public override void Infer(IBoard board, CancellationToken ct) { }\n}\n');
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('CancellationToken を受け取りません'), null, { timeout: 30000 });
    const withToken = await tab.locator('[data-testid=diagnostics]').innerText();
    check('an Infer that takes a CancellationToken is explained: drop the argument and throw on problems',
      withToken.includes('引数から除いて') && withToken.includes('例外'), withToken);
    await tab.keyboard.press(`${mod}+z`);

    // A Deduction written for API v4 (returning deductions from a read-only line) is explained in terms of the current API.
    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press(`${mod}+a`);
    await tab.keyboard.insertText('using System.Collections.Generic;\nusing OekakiLogic.Api;\npublic sealed class Old : LineDeductionPlugin\n{\n    public override IEnumerable<Deduction> InferLine(IReadOnlyLine line) { yield break; }\n}\n');
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('推論を返さず'), null, { timeout: 30000 });
    const returning = await tab.locator('[data-testid=diagnostics]').innerText();
    check('an InferLine that returns deductions is explained: write into ILine, and Deduction and Evidence are gone',
      returning.includes('void DeduceLine(ILine line)') && returning.includes('SetAnswer') && returning.includes('SetTag') && returning.includes('Deduction と Evidence はなくなりました'), returning);
    await tab.keyboard.press(`${mod}+z`);

    // Writing a cell through the indexer (API v5) is explained: the indexer only reads, SetAnswer writes.
    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press(`${mod}+a`);
    await tab.keyboard.insertText('using OekakiLogic.Api;\npublic sealed class Old : LineDeductionPlugin\n{\n    public override void DeduceLine(ILine line) { line[0] = CellState.Black; }\n}\n');
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('読むだけ'), null, { timeout: 30000 });
    const indexer = await tab.locator('[data-testid=diagnostics]').innerText();
    check('assigning through the indexer is explained: the indexer only reads, SetAnswer sets the cell (with the clue)',
      indexer.includes('line.SetAnswer(i, CellState.Black)') && indexer.includes('Axis.Row, 0'), indexer);
    await tab.keyboard.press(`${mod}+z`);

    // Explain (API v7) is gone: the reason goes with each write.
    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press(`${mod}+a`);
    await tab.keyboard.insertText('using OekakiLogic.Api;\npublic sealed class Old : LineDeductionPlugin\n{\n    public override void DeduceLine(ILine line) { line.Explain("x"); }\n}\n');
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('Explain はなくなりました'), null, { timeout: 30000 });
    const explain = await tab.locator('[data-testid=diagnostics]').innerText();
    check('calling Explain is explained: the reason is the last argument of SetAnswer and SetTag',
      explain.includes('reason') && explain.includes('line.SetAnswer(i, CellState.Black, 0, "両端からの重なり")'), explain);
    await tab.keyboard.press(`${mod}+z`);

    // Infer and InferLine (API v8) are named Deduce and DeduceLine.
    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press(`${mod}+a`);
    await tab.keyboard.insertText('using OekakiLogic.Api;\npublic sealed class Old : LineDeductionPlugin\n{\n    public override void InferLine(ILine line) { }\n}\n');
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('名前が変わりました'), null, { timeout: 30000 });
    const renamed = await tab.locator('[data-testid=diagnostics]').innerText();
    check('overriding InferLine is explained: Infer and InferLine are now Deduce and DeduceLine',
      renamed.includes('Deduce と DeduceLine') && renamed.includes('public override void DeduceLine(ILine line)'), renamed);
    await tab.keyboard.press(`${mod}+z`);

    // Reading the clues as IReadOnlyList<int> needs System.Collections.Generic, which the templates now bring in.
    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press(`${mod}+a`);
    await tab.keyboard.insertText('using OekakiLogic.Api;\npublic sealed class Old : LineDeductionPlugin\n{\n    public override void DeduceLine(ILine line) { IReadOnlyList<int> clues = line.Clues; }\n}\n');
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('System.Collections.Generic の型'), null, { timeout: 30000 });
    const collection = await tab.locator('[data-testid=diagnostics]').innerText();
    check('IReadOnlyList without its using is explained: add using System.Collections.Generic',
      collection.includes('IReadOnlyList<>') && collection.includes('using System.Collections.Generic;'), collection);
    await tab.keyboard.press(`${mod}+z`);
    check('the board and line templates bring in System.Collections.Generic (for IReadOnlyList<int> clues) and System.Linq',
      referenceRecord.draft.includes('using System.Collections.Generic;') && lineSource.includes('using System.Collections.Generic;')
        && referenceRecord.draft.includes('using System.Linq;') && lineSource.includes('using System.Linq;'), null);
    check('the templates explain in comments how to read the clues and their count',
      lineSource.includes('// IReadOnlyList<int> clues = line.Clues;') && lineSource.includes('line.Clues.Count')
        && referenceRecord.draft.includes('board.GetRow(y).Clues') && referenceRecord.draft.includes('board.GetColumn(x).Clues')
        && referenceRecord.draft.includes('board.GetRow(y).Clues.Count') && referenceRecord.draft.includes('line.Clues[0]'), null);

    // ---- Explorer rows and deleting from the list ----------------------------------------------------
    const rowText = (await referenceRow.innerText()).trim();
    const explorerText = await explorer.innerText();
    const iconBox = await referenceRow.locator('.tree-file-icon svg').boundingBox();
    const nameBox = await referenceRow.locator('.tree-name').boundingBox();
    check('a row shows a source-file icon and the file name only: no kind badge, no version, no C# mark',
      rowText === 'Reference.cs' && !/盤推論|行推論|C#|\bv\d/.test(explorerText) && await explorer.locator('.tree-role, .tree-version, .cs-icon').count() === 0
        && iconBox && iconBox.x + iconBox.width <= nameBox.x && (await referenceRow.getAttribute('title')).includes('コンパイル'),
      { rowText, explorerText });
    const trashOf = id => explorer.locator(`li:has(> [data-plugin-id="${id}"]) .tree-delete`);
    await tab.mouse.move(900, 300);
    const hiddenOpacity = await trashOf('Reference').evaluate(b => getComputedStyle(b).opacity);
    await explorer.locator('[data-plugin-id="Reference"]').hover();
    const shownOpacity = await trashOf('Reference').evaluate(b => getComputedStyle(b).opacity);
    const trashBox = await trashOf('Reference').boundingBox();
    const rowBox = await explorer.locator('[data-plugin-id="Reference"]').boundingBox();
    check('the trash button appears at the right end of a row only while it is hovered',
      hiddenOpacity === '0' && shownOpacity === '1' && trashBox.x + trashBox.width > rowBox.x + rowBox.width - 12, { hiddenOpacity, shownOpacity, trashBox, rowBox });

    await trashOf('Reference').click();
    const confirmBox = tab.getByRole('dialog', { name: 'プラグインを削除' });
    await confirmBox.waitFor();
    const confirmText = await confirmBox.innerText();
    const focused = await tab.evaluate(() => document.activeElement?.textContent);
    await confirmBox.getByRole('button', { name: 'キャンセル', exact: true }).click();
    await confirmBox.waitFor({ state: 'detached' });
    check('the trash button asks first (Cancel has the focus) and Cancel keeps the plugin',
      confirmText.includes('Reference.cs') && confirmText.includes('元に戻せません') && focused === 'キャンセル'
        && await explorer.locator('[data-plugin-id="Reference"]').count() === 1, { confirmText, focused });

    await explorer.locator('[data-plugin-id="Reference"]').hover();
    await trashOf('Reference').click();
    await confirmBox.getByRole('button', { name: '削除', exact: true }).click();
    await explorer.locator('[data-plugin-id="Reference"]').waitFor({ state: 'detached', timeout: 10000 });
    const stored = await tab.evaluate(() => new Promise(ok => {
      const open = indexedDB.open('oekaki-logic-lab');
      open.onsuccess = () => { const get = open.result.transaction('plugins').objectStore('plugins').get('Reference'); get.onsuccess = () => { ok(get.result ?? null); open.result.close(); }; };
    }));
    check('confirming deletes that plugin and keeps the open one selected',
      stored === null && await explorer.locator('[data-plugin-id="LineSample"][aria-current=true]').count() === 1, { stored });

    await explorer.locator('[data-plugin-id="LineSample"]').hover();
    await trashOf('LineSample').click();
    await confirmBox.getByRole('button', { name: '削除', exact: true }).click();
    await explorer.locator('[data-plugin-id="LineSample"]').waitFor({ state: 'detached', timeout: 10000 });
    await explorer.locator('.tree-row.is-file[aria-current=true]').waitFor({ timeout: 10000 });
    const left = await tab.evaluate(() => new Promise(ok => {
      const open = indexedDB.open('oekaki-logic-lab');
      open.onsuccess = () => {
        const tx = open.result.transaction(['plugins', 'settings']);
        const plugin = tx.objectStore('plugins').get('LineSample');
        const settings = tx.objectStore('settings').get('settings');
        tx.oncomplete = () => { ok({ plugin: plugin.result ?? null, lineup: settings.result?.lineup.map(e => e.pluginId) ?? [] }); open.result.close(); };
      };
    }));
    check('deleting the open plugin removes it and its place in the lineup, and opens another plugin', left.plugin === null && !left.lineup.includes('LineSample'), left);

    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks: checks.map(c => c.name) };
  } catch (error) {
    throw new Error(`${error.message}\n(after ${checks.length} checks; last: ${checks.at(-1)?.name ?? 'none'})`);
  } finally {
    await context.close();
  }
}
