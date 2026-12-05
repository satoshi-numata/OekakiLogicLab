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
    await tab.waitForFunction(() => document.querySelectorAll('.badge.ready').length === 2, null, { timeout: 90000 });
    const button = name => tab.getByRole('button', { name, exact: true });
    await tab.getByLabel('新しいプラグインの ID').fill('test.reference');
    await button('新規作成').click();
    await tab.getByRole('heading', { name: 'test.reference.cs' }).waitFor({ timeout: 10000 });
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
    const token = word => ({
      click: async () => { const p = await at(word); await tab.mouse.click(p.x, p.y); },
      hover: async () => { const p = await at(word); await tab.mouse.move(p.x, p.y); },
    });
    const box = async selector => tab.locator(selector).first().boundingBox();

    // ---- Reference content ----------------------------------------------------------------------
    const guide = await tab.locator('.ref-guide').innerText();
    check('role guide explains the base class of a Deduction plugin', guide.includes('DeductionPlugin') && guide.includes('Infer') && guide.includes('STALLED'), guide.slice(0, 200));
    check('the base class entry is open', await tab.locator('#api-DeductionPlugin').evaluate(d => d.open), null);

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
    const referenceDivider = '[role=separator][aria-label="API リファレンスの幅"]';
    const listDivider = '[role=separator][aria-label="プラグイン一覧の幅"]';
    const bottomDivider = '[role=separator][aria-label^="下の欄"]';
    const width = async selector => (await box(selector))?.width ?? 0;

    const referenceBefore = await width('#studio-reference');
    const editorBefore = await width('.monaco-editor');
    await drag(referenceDivider, -120, 0);
    const referenceAfter = await width('#studio-reference');
    const editorAfter = await width('.monaco-editor');
    check('dragging the reference divider widens the reference', Math.abs(referenceAfter - referenceBefore - 120) <= 4, { referenceBefore, referenceAfter });
    check('the editor relayouts to the new width', Math.abs(editorBefore - editorAfter - 120) <= 6, { editorBefore, editorAfter });

    const listBox = await box('#studio-list');
    await drag(listDivider, -(listBox.width + 20), 0);
    check('dragging the list divider to the edge collapses the list', await tab.locator('#studio-list').isHidden(), null);
    await tab.locator(listDivider).focus();
    await tab.keyboard.press('ArrowRight');
    check('ArrowRight on the divider reopens the list', await tab.locator('#studio-list').isVisible(), null);
    const listNow = await width('#studio-list');
    await tab.keyboard.press('Shift+ArrowRight');
    check('Shift+ArrowRight widens the list by 40px', Math.abs(await width('#studio-list') - listNow - 40) <= 2, { listNow });

    const bottomBefore = await (await tab.locator('#studio-bottom')).boundingBox();
    await drag(bottomDivider, 0, -80);
    const bottomAfter = await box('#studio-bottom');
    check('dragging the bottom divider up makes the bottom panel taller', Math.abs(bottomAfter.height - bottomBefore.height - 80) <= 4, { before: bottomBefore.height, after: bottomAfter.height });
    await drag(bottomDivider, 0, bottomAfter.height + 40);
    check('dragging the bottom divider down collapses the panel to its tabs', await tab.locator('#studio-bottom-panel').count() === 0 && await tab.getByRole('tab', { name: /^版/ }).isVisible(), null);
    await tab.getByRole('tab', { name: /^版/ }).click();
    check('choosing a tab reopens the panel on that tab', (await tab.locator('#studio-bottom-panel').innerText()).includes('まだ版がありません'), null);

    const saved = await tab.evaluate(() => JSON.parse(localStorage.getItem('oekaki-logic-lab.studio-layout')));
    await tab.reload();
    await tab.getByRole('heading', { name: 'test.reference.cs' }).waitFor({ timeout: 20000 });
    const reloaded = await width('#studio-reference');
    check('pane sizes survive a reload', Math.abs(reloaded - referenceAfter) <= 2 && saved.tab === 'versions', { saved, reloaded });

    await tab.locator(referenceDivider).dblclick();
    check('double-clicking a divider restores the default size', Math.abs(await width('#studio-reference') - 420) <= 2, await width('#studio-reference'));

    await tab.locator(referenceDivider).focus();
    await tab.keyboard.press('Enter');
    check('Enter on the divider folds the reference', await tab.locator('#studio-reference').isHidden(), null);
    await button('API リファレンス').click();
    check('the toolbar toggle brings the reference back', await tab.locator('#studio-reference').isVisible(), null);

    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks: checks.map(c => c.name) };
  } catch (error) {
    throw new Error(`${error.message}\n(after ${checks.length} checks; last: ${checks.at(-1)?.name ?? 'none'})`);
  } finally {
    await context.close();
  }
}
