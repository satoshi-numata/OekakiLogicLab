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
    await tab.getByLabel('新しいプラグインの ID').fill('test.reference');
    await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
    await tab.locator('[data-plugin-id="test.reference"][aria-current=true]').waitFor({ timeout: 10000 });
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
    check('role guide explains the base class of a Deduction plugin', guide.includes('DeductionPlugin') && guide.includes('Infer') && guide.includes('STALLED'), guide.slice(0, 200));
    check('the base class entry is open', await tab.locator('#api-BoardDeductionPlugin').evaluate(d => d.open), null);

    // ---- Caret following, hover and F1 (Roslyn names the symbol) -----------------------------------
    const cursorTitle = expected => tab.waitForFunction(t =>
      document.querySelector('[data-testid=cursor-reference] .ref-entry-title')?.textContent.replace(/\s+/g, '') === t, expected, { timeout: 20000 });
    await token('board').click();
    await cursorTitle('interfaceIReadOnlyBoard');
    const onVariable = await cursorCard.innerText();
    check('caret on a parameter shows its API type', onVariable.includes('board') && onVariable.includes('IReadOnlyBoard'), onVariable.slice(0, 160));

    await token('Lines').click();
    await cursorTitle('IReadOnlyBoard.Lines');
    const onMember = await cursorCard.innerText();
    check('caret on a member shows the member entry', onMember.includes('IReadOnlyBoard') && onMember.includes('全行のあとに全列'), onMember.slice(0, 200));

    await token('Infer').click();
    await cursorTitle('DeductionPlugin.Infer');
    check('caret on the override resolves to the base member', (await cursorCard.innerText()).includes('DeductionPlugin'), await cursorCard.innerText());

    await token('Lines').hover();
    const hover = tab.locator('.monaco-hover:not(.hidden)', { hasText: 'IReadOnlyBoard.Lines' });
    await hover.waitFor({ timeout: 20000 });
    check('hovering an API name shows its reference text', (await hover.innerText()).includes('全行のあとに全列'), await hover.innerText());
    await tab.mouse.move(5, 5);

    await token('Lines').click();
    await tab.keyboard.press('F1');
    await tab.waitForFunction(() => document.querySelector('#api-IReadOnlyBoard-Lines.flash'), null, { timeout: 20000 });
    await tab.waitForTimeout(700);
    const target = await box('#api-IReadOnlyBoard-Lines');
    const panel = await box('[data-testid=api-reference]');
    check('F1 scrolls the reference to the member', target.y >= panel.y - 1 && target.y < panel.y + panel.height, { target, panel });

    // ---- Links, search, insert ----------------------------------------------------------------------
    await tab.locator('#api-IReadOnlyBoard-GetRow .ref-link[data-type=IReadOnlyLine]').first().click();
    await tab.waitForFunction(() => document.querySelector('#api-IReadOnlyLine')?.open, null, { timeout: 5000 });
    check('type names in signatures link to their entry', true, null);

    await tab.getByLabel('API リファレンスを検索').fill('ヒント');
    const results = await reference.innerText();
    check('search finds members by their Japanese description', results.includes('Clues') && /\d+ 件/.test(results), results.slice(0, 120));
    await tab.getByLabel('API リファレンスを検索').fill('');

    await token('Lines').click();
    await cursorTitle('IReadOnlyBoard.Lines');
    const draft = () => tab.evaluate(async () => (await window.__lab.db.get('plugins', 'test.reference')).draft);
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
    check('dragging the bottom divider down collapses the panel to its tabs', await tab.locator('#studio-bottom-panel').count() === 0 && await tab.getByRole('tab', { name: /^プラグイン情報/ }).isVisible(), null);
    await tab.getByRole('tab', { name: /^プラグイン情報/ }).click();
    check('choosing a tab reopens the panel on that tab', (await tab.locator('#studio-bottom-panel').innerText()).includes('情報を保存'), null);

    const saved = await tab.evaluate(() => JSON.parse(localStorage.getItem('oekaki-logic-lab.studio-layout.v2')));
    await tab.reload();
    await tab.locator('[data-plugin-id="test.reference"][aria-current=true]').waitFor({ timeout: 20000 });
    const reloaded = await width('#studio-side');
    check('pane sizes survive a reload', Math.abs(reloaded - sideAfter) <= 2 && saved.tab === 'info', { saved, reloaded });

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
    const testFolder = explorer.locator('.tree-row.is-folder', { hasText: 'test' }).first();
    const referenceRow = explorer.locator('[data-plugin-id="test.reference"]');
    check('the list is a file tree: the test folder holds reference.cs, marked as current',
      await testFolder.getAttribute('aria-expanded') === 'true' && (await referenceRow.innerText()).includes('reference.cs') && await referenceRow.getAttribute('aria-current') === 'true',
      await explorer.innerText());

    const dialog = tab.getByRole('dialog');
    await explorer.getByRole('button', { name: '新しいプラグイン', exact: true }).click();
    await dialog.waitFor({ state: 'visible' });
    const prefilled = await dialog.getByLabel('新しいプラグインの ID').inputValue();
    check('the new-plugin icon opens the settings dialog with the current folder filled in', prefilled === 'test.', prefilled);
    await dialog.getByLabel('新しいプラグインの ID').fill('test.reference');
    await dialog.getByLabel('新しいプラグインの ID').blur();
    const duplicate = await dialog.locator('#new-plugin-id-help').innerText();
    check('a duplicate ID is reported and cannot be created', duplicate.includes('既にあります') && await dialog.getByRole('button', { name: '作成', exact: true }).isDisabled(), duplicate);
    await tab.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    check('Escape closes the dialog without creating anything', await explorer.locator('.tree-row.is-file').count() === 1, await explorer.innerText());

    await explorer.getByRole('button', { name: '新しいプラグイン', exact: true }).click();
    await dialog.getByLabel('新しいプラグインの種類').selectOption('strategy');
    await dialog.getByLabel('新しいプラグインの ID').fill('test.tree.deep-one');
    const preview = await dialog.locator('#new-plugin-id-help').innerText();
    await dialog.getByLabel('名前').fill('深い例');
    await dialog.getByRole('button', { name: '作成', exact: true }).click();
    await tab.locator('[data-plugin-id="test.tree.deep-one"][aria-current=true]').waitFor({ timeout: 10000 });
    const created = await tab.evaluate(() => new Promise((ok, fail) => {
      const open = indexedDB.open('oekaki-logic-lab');
      open.onerror = () => fail(open.error);
      open.onsuccess = () => {
        const get = open.result.transaction('plugins').objectStore('plugins').get('test.tree.deep-one');
        get.onsuccess = () => { ok({ title: get.result.title, role: get.result.role, origin: get.result.origin, strategy: get.result.draft.includes('DeepOneStrategy') }); open.result.close(); };
      };
    }));
    check('the dialog previews the file and class, and creates the plugin with its settings',
      preview.includes('test/tree/deep-one.cs') && preview.includes('DeepOneStrategy') && created.title === '深い例' && created.role === 'strategy' && created.origin === 'fixture' && created.strategy && await dialog.isHidden(),
      { preview, created });
    const nested = explorer.locator('[data-plugin-id="test.tree.deep-one"]');
    const treeFolder = explorer.locator('.tree-row.is-folder', { hasText: /^tree/ });
    check('a nested ID becomes a nested folder in the tree',
      await treeFolder.count() === 1 && (await nested.innerText()).includes('deep-one.cs') && await nested.getAttribute('aria-current') === 'true', await explorer.innerText());
    await testFolder.click();
    const foldedRows = await explorer.locator('.tree-row.is-file').count();
    const storedFold = await tab.evaluate(() => localStorage.getItem('oekaki-logic-lab.studio-explorer-folded'));
    await testFolder.click();
    check('a folder folds and unfolds, and the folding is remembered',
      foldedRows === 0 && storedFold === '["test"]' && await explorer.locator('.tree-row.is-file').count() === 2, { foldedRows, storedFold });

    // ---- Cmd/Ctrl+S: no "saved" label; a short notice at the editor's bottom right, and the draft is written now ----
    const exportButtons = await button('.cs を書き出す').count();
    const badges = await tab.locator('header .badge').count();
    check('no .cs export button under the editor and no Worker badges in the header', exportButtons === 0 && badges === 0, { exportButtons, badges });
    const fileBars = await tab.locator('.code > .file').count();
    const editorLabel = await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).getAttribute('aria-label');
    check('there is no file bar above the editor; the editor itself names the open file',
      fileBars === 0 && (await tab.locator('.studio-center h2').count()) === 0 && editorLabel.includes('test.tree.deep-one.cs'), { fileBars, editorLabel });
    const idleState = await tab.locator('[data-testid=compile-state]');
    check('before compiling, the status line under the editor is empty and takes no room',
      (await idleState.innerText()) === '' && (await idleState.boundingBox()).height === 0, await idleState.innerText());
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
    for (let i = 0; i < 4 && !flushed; i++) { flushed = (await draftOf('test.tree.deep-one')).includes('// saved-now'); if (!flushed) await tab.waitForTimeout(50); }
    check("Cmd/Ctrl+S shows the autosave notice at the editor's bottom right and writes the draft at once",
      (await notice.innerText()).includes('自動保存されています') && flushed && tab.url().includes('#/studio')
        && noticeBox.x + noticeBox.width > areaBox.x + areaBox.width - 40 && noticeBox.y + noticeBox.height > areaBox.y + areaBox.height - 40,
      { flushed, noticeBox, areaBox });
    await notice.waitFor({ state: 'detached', timeout: 4000 });
    check('the notice disappears by itself', await notice.count() === 0, null);
    await tab.keyboard.press(`${mod}+z`);

    // ---- Deduction units: board and line (API v3) ------------------------------------------------
    await explorer.getByRole('button', { name: '新しいプラグイン', exact: true }).click();
    const kinds = await dialog.getByLabel('新しいプラグインの種類').locator('option').allInnerTexts();
    await dialog.getByLabel('新しいプラグインの種類').selectOption('line');
    await dialog.getByLabel('新しいプラグインの ID').fill('test.line-sample');
    const linePreview = await dialog.locator('#new-plugin-id-help').innerText();
    await dialog.getByRole('button', { name: '作成', exact: true }).click();
    const lineRow = explorer.locator('[data-plugin-id="test.line-sample"][aria-current=true]');
    await lineRow.waitFor({ timeout: 10000 });
    const lineDraft = await draftOf('test.line-sample');
    check('the dialog offers board and line Deductions, and a line one starts from the LineDeductionPlugin template',
      kinds.join('|') === 'Deduction（ボード単位）|Deduction（ライン単位）|Completion（完成判定）|Strategy（選択戦略）'
        && linePreview.includes('LineSampleLineDeduction') && lineDraft.includes(': LineDeductionPlugin') && lineDraft.includes('InferLine(IReadOnlyLine line')
        && (await lineRow.getAttribute('title')).includes('Deduction（ライン単位）'),
      { kinds, linePreview });
    const lineGuide = await tab.locator('.ref-guide').innerText();
    check('the reference explains how to write a line-unit Deduction', lineGuide.includes('ライン単位') && lineGuide.includes('InferLine') && lineGuide.includes('deduction.outside-line'), lineGuide.slice(0, 300));
    await token('InferLine').click();
    await cursorTitle('LineDeductionPlugin.InferLine');
    check('caret on InferLine resolves to LineDeductionPlugin.InferLine', (await cursorCard.innerText()).includes('IReadOnlyLine line'), await cursorCard.innerText());

    const diagnosticsTab = tab.getByRole('tab', { name: /^コード診断/ });
    if ((await diagnosticsTab.getAttribute('aria-selected')) !== 'true') await diagnosticsTab.click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('エラー・警告なし'), null, { timeout: 30000 });
    await button('コンパイル').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('コンパイルしました'), null, { timeout: 60000 });
    const lineBuild = await tab.evaluate(() => new Promise(ok => {
      const open = indexedDB.open('oekaki-logic-lab');
      open.onsuccess = () => {
        const get = open.result.transaction('plugins').objectStore('plugins').get('test.line-sample');
        get.onsuccess = () => { const b = get.result.build; ok({ unit: b.unit, role: b.role, apiVersion: b.apiVersion }); open.result.close(); };
      };
    }));
    check('a compiled line Deduction is recorded as role deduction, unit line, API v3',
      lineBuild.unit === 'line' && lineBuild.role === 'deduction' && lineBuild.apiVersion === 3, lineBuild);

    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press(`${mod}+a`);
    await tab.keyboard.insertText('using System.Collections.Generic;\nusing System.Threading;\nusing OekakiLogic.Api;\npublic sealed class Old : DeductionPlugin\n{\n    public override IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken ct) { yield break; }\n}\n');
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('直接継承できません'), null, { timeout: 30000 });
    const oldStyle = await tab.locator('[data-testid=diagnostics]').innerText();
    check('inheriting DeductionPlugin directly (API v2) is explained as a compile error naming both bases',
      oldStyle.includes('BoardDeductionPlugin') && oldStyle.includes('LineDeductionPlugin'), oldStyle);
    await tab.keyboard.press(`${mod}+z`);

    // ---- Explorer rows and deleting from the list ----------------------------------------------------
    const rowText = (await referenceRow.innerText()).trim();
    const explorerText = await explorer.innerText();
    const iconBox = await referenceRow.locator('.tree-file-icon svg').boundingBox();
    const nameBox = await referenceRow.locator('.tree-name').boundingBox();
    check('a row shows a source-file icon and the file name only: no kind badge, no version, no C# mark',
      rowText === 'reference.cs' && !/盤推論|行推論|C#|\bv\d/.test(explorerText) && await explorer.locator('.tree-role, .tree-version, .cs-icon').count() === 0
        && iconBox && iconBox.x + iconBox.width <= nameBox.x && (await referenceRow.getAttribute('title')).includes('コンパイル'),
      { rowText, explorerText });
    const trashOf = id => explorer.locator(`li:has(> [data-plugin-id="${id}"]) .tree-delete`);
    await tab.mouse.move(900, 300);
    const hiddenOpacity = await trashOf('test.reference').evaluate(b => getComputedStyle(b).opacity);
    await explorer.locator('[data-plugin-id="test.reference"]').hover();
    const shownOpacity = await trashOf('test.reference').evaluate(b => getComputedStyle(b).opacity);
    const trashBox = await trashOf('test.reference').boundingBox();
    const rowBox = await explorer.locator('[data-plugin-id="test.reference"]').boundingBox();
    check('the trash button appears at the right end of a row only while it is hovered',
      hiddenOpacity === '0' && shownOpacity === '1' && trashBox.x + trashBox.width > rowBox.x + rowBox.width - 12, { hiddenOpacity, shownOpacity, trashBox, rowBox });

    await trashOf('test.reference').click();
    const confirmBox = tab.getByRole('dialog', { name: 'プラグインを削除' });
    await confirmBox.waitFor();
    const confirmText = await confirmBox.innerText();
    const focused = await tab.evaluate(() => document.activeElement?.textContent);
    await confirmBox.getByRole('button', { name: 'キャンセル', exact: true }).click();
    await confirmBox.waitFor({ state: 'detached' });
    check('the trash button asks first (Cancel has the focus) and Cancel keeps the plugin',
      confirmText.includes('test.reference') && confirmText.includes('元に戻せません') && focused === 'キャンセル'
        && await explorer.locator('[data-plugin-id="test.reference"]').count() === 1, { confirmText, focused });

    await explorer.locator('[data-plugin-id="test.reference"]').hover();
    await trashOf('test.reference').click();
    await confirmBox.getByRole('button', { name: '削除', exact: true }).click();
    await explorer.locator('[data-plugin-id="test.reference"]').waitFor({ state: 'detached', timeout: 10000 });
    const stored = await tab.evaluate(() => new Promise(ok => {
      const open = indexedDB.open('oekaki-logic-lab');
      open.onsuccess = () => { const get = open.result.transaction('plugins').objectStore('plugins').get('test.reference'); get.onsuccess = () => { ok(get.result ?? null); open.result.close(); }; };
    }));
    check('confirming deletes that plugin and keeps the open one selected',
      stored === null && await explorer.locator('[data-plugin-id="test.line-sample"][aria-current=true]').count() === 1, { stored });

    await explorer.locator('[data-plugin-id="test.line-sample"]').hover();
    await trashOf('test.line-sample').click();
    await confirmBox.getByRole('button', { name: '削除', exact: true }).click();
    await explorer.locator('[data-plugin-id="test.line-sample"]').waitFor({ state: 'detached', timeout: 10000 });
    await explorer.locator('.tree-row.is-file[aria-current=true]').waitFor({ timeout: 10000 });
    const left = await tab.evaluate(() => new Promise(ok => {
      const open = indexedDB.open('oekaki-logic-lab');
      open.onsuccess = () => {
        const tx = open.result.transaction(['plugins', 'settings']);
        const plugin = tx.objectStore('plugins').get('test.line-sample');
        const settings = tx.objectStore('settings').get('settings');
        tx.oncomplete = () => { ok({ plugin: plugin.result ?? null, lineup: settings.result?.lineup.map(e => e.pluginId) ?? [] }); open.result.close(); };
      };
    }));
    check('deleting the open plugin removes it and its place in the lineup, and opens another plugin', left.plugin === null && !left.lineup.includes('test.line-sample'), left);

    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks: checks.map(c => c.name) };
  } catch (error) {
    throw new Error(`${error.message}\n(after ${checks.length} checks; last: ${checks.at(-1)?.name ?? 'none'})`);
  } finally {
    await context.close();
  }
}
