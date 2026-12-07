// The plugin editor's scrollbars and settings in Chrome, as in the C/C++ Playground: thin scrollbars shown only while
// the text does not fit, and the ⚙ button right of the jump menu with its panel (theme, font, size, line spacing, ↵
// marks, bottom room, case labels, brace style, formatting pasted code, closing brackets), kept across reloads.
// Run with `playwright-cli -s=<session> run-code --filename=tests/editor-settings-browser.js`. The plugin is the line
// template (no reasoning is written); a fresh browser context is used.
async page => {
  const context = await page.context().browser().newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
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
    const button = name => tab.getByRole('button', { name, exact: true });
    await tab.goto(url + '#/studio');
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready', null, { timeout: 90000 });
    await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
    await tab.getByLabel('新しいプラグインの親クラス').selectOption('line');
    await tab.getByLabel('新しいプラグインのクラス名').fill('SettingsFixture');
    await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
    await tab.locator('[data-plugin-id="SettingsFixture"][aria-current=true]').waitFor({ timeout: 10000 });

    const editor = tab.getByRole('textbox', { name: 'C# プラグインエディタ' });
    /** Replaces the whole source (typed as one insertion: no auto-indent, no closing brackets, not a paste). */
    const setSource = async text => {
      await editor.focus();
      await tab.keyboard.press('ControlOrMeta+a');
      await tab.keyboard.insertText(text);
      await tab.waitForTimeout(200);
    };
    /** The source as shown (the rendered lines in order; the text fits, so every line is rendered). */
    const shownSource = () => tab.evaluate(() => [...document.querySelectorAll('.monaco-editor .view-line')]
      .sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top))
      .map(line => line.textContent.replace(/ /g, ' ')).join('\n').trimEnd());
    const toTop = (await tab.evaluate(() => /Mac/.test(navigator.platform))) ? 'Meta+ArrowUp' : 'Control+Home';
    const formatDocument = async () => {
      await editor.focus();
      await tab.keyboard.press('Shift+Alt+F');
      await tab.waitForTimeout(800);
    };
    const gear = button('エディターの設定');
    const panel = tab.getByRole('group', { name: 'エディターの設定' });
    const openPanel = async () => { if (!(await panel.isVisible())) await gear.click(); await panel.waitFor(); };
    const field = name => panel.getByLabel(name, { exact: true });

    // ---- The ⚙ button sits just right of the jump menu --------------------------------------------------------------
    const menuBox = await tab.getByRole('button', { name: /^定義へ移動: / }).boundingBox();
    const gearBox = await gear.boundingBox();
    check('the settings button sits right of the jump menu on the same row',
      gearBox.x >= menuBox.x + menuBox.width && gearBox.x - (menuBox.x + menuBox.width) < 24 && Math.abs((gearBox.y + gearBox.height / 2) - (menuBox.y + menuBox.height / 2)) < 4,
      { menuBox, gearBox });

    // ---- Scrollbars: 8px, hidden while the text fits ------------------------------------------------------------------
    await setSource('class A\n{\n}\n');
    const scrollbar = () => tab.evaluate(() => {
      const bar = document.querySelector('.monaco-editor .scrollbar.vertical');
      return { className: bar.className, width: bar.getBoundingClientRect().width };
    });
    const short = await scrollbar();
    await setSource(Array.from({ length: 200 }, (_, i) => `// line ${i}`).join('\n'));
    await tab.waitForTimeout(300);
    const long = await scrollbar();
    check('the vertical scrollbar is hidden while the text fits and 8px wide while it does not',
      short.className.split(' ').includes('invisible') && long.className.split(' ').includes('visible') && long.width === 8, { short, long });
    const radius = await tab.evaluate(() => getComputedStyle(document.querySelector('.monaco-editor .scrollbar.vertical .slider')).borderRadius);
    check('the slider is rounded', radius === '4px', radius);

    // No sticky scroll: scrolled into a long method, the lines opening the class and method do not stay at the top.
    await setSource('class A\n{\nvoid M()\n{\n' + Array.from({ length: 150 }, (_, i) => `// line ${i}`).join('\n') + '\n}\n}');
    {
      const box = await tab.locator('.code .monaco').boundingBox();
      await tab.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let i = 0; i < 4; i++) {
        await tab.mouse.wheel(0, 600);
        await tab.waitForTimeout(50);
      }
      await tab.waitForTimeout(300);
    }
    const sticky = await tab.evaluate(() => document.querySelectorAll('.monaco-editor .sticky-widget .sticky-line-content').length);
    check('no enclosing lines stick to the top while scrolling', sticky === 0, sticky);

    // The bounce past the ends (as in the C/C++ Playground): at the top (and then at the bottom), scrolling further moves
    // the text and line numbers by up to three lines and shortens the slider from that end; let go, they come back
    // and the scroll stays at that end. It ends at the bottom, where the bottom room checks below expect the editor.
    {
      const bounce = () => tab.evaluate(() => {
        const editor = document.querySelector('.code .monaco-editor');
        const slider = getComputedStyle(editor.querySelector('.scrollbar.vertical > .slider'));
        const shift = element => Number(getComputedStyle(element).translate.split(' ')[1]?.replace('px', '') ?? 0);
        return {
          text: shift(editor.querySelector('.lines-content')), numbers: shift(editor.querySelector('.overflow-guard > .margin')),
          scale: Number(slider.scale.split(' ')[1] ?? 1), origin: slider.transformOrigin, top: editor.querySelector('.lines-content').style.top,
        };
      });
      const lineHeight = await tab.evaluate(() => parseFloat(document.querySelector('.monaco-editor .view-line').style.height));
      const pull = async dy => {
        for (let i = 0; i < 6; i++) await tab.mouse.wheel(0, dy);
        return bounce();
      };
      // The caret's move to the first line leaves the top padding scrolled away: the first events scroll to the very top.
      await editor.focus();
      await tab.keyboard.press(toTop);
      await tab.waitForTimeout(300);
      const pulledDown = await pull(-40);
      await tab.waitForTimeout(700);
      const backDown = await bounce();
      check('pulled past the top, the text and line numbers move down and the slider shortens from its top',
        pulledDown.text > lineHeight && pulledDown.text <= 3 * lineHeight && pulledDown.numbers === pulledDown.text
          && pulledDown.scale < 1 && pulledDown.origin.split(' ')[1] === '0px'
          && backDown.text === 0 && backDown.scale === 1 && backDown.top === '0px', { pulledDown, backDown, lineHeight });
      // To the very bottom (below the last line, the bottom room), and wait until hitting it has bounced back.
      // (Monaco scrolls a fixed step for each of these events, so scroll until the position stops changing.)
      for (let last = '', i = 0; i < 200; i++) {
        await tab.mouse.wheel(0, 2000);
        const now = (await bounce()).top;
        if (now === last) break;
        last = now;
      }
      await tab.waitForTimeout(700);
      const bottom = await bounce();
      const pulledUp = await pull(40);
      await tab.waitForTimeout(700);
      const backUp = await bounce();
      check('pulled past the bottom, the text and line numbers move up and the slider shortens from its bottom',
        pulledUp.text < -lineHeight && pulledUp.text >= -3 * lineHeight && pulledUp.numbers === pulledUp.text
          && pulledUp.scale < 1 && pulledUp.origin.split(' ')[1] !== '0px'
          && backUp.text === 0 && backUp.scale === 1 && backUp.top === bottom.top, { bottom, pulledUp, backUp, lineHeight });
    }

    // ---- The panel ------------------------------------------------------------------------------------------------------
    await openPanel();
    const labels = await panel.locator('.settings-field label').allInnerTexts();
    check('the panel lists the ten settings in order', JSON.stringify(labels.map(l => l.trim())) === JSON.stringify([
      'テーマ', 'フォント', '文字サイズ', '行間隔', '改行記号の表示', '末尾の余白', 'switch 文の case の位置', '整形での括弧の位置',
      '貼り付けたコードを整形する', '自動的に括弧を閉じる',
    ]), labels);
    check('the button shows the panel is open', (await gear.getAttribute('aria-expanded')) === 'true', null);

    // Bottom room: scrolled to the end, the last line ends at the bottom with なし and a quarter of the way down with 大.
    const lastLineBottom = async () => {
      const box = await tab.locator('.code .monaco').boundingBox();
      await tab.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let i = 0; i < 12; i++) {
        await tab.mouse.wheel(0, 2000);
        await tab.waitForTimeout(50);
      }
      await tab.waitForTimeout(700); // until the bounce past the bottom has come back
      return tab.evaluate(() => {
        const top = document.querySelector('.code .monaco').getBoundingClientRect().top;
        return Math.max(...[...document.querySelectorAll('.monaco-editor .view-line')].map(l => l.getBoundingClientRect().bottom)) - top;
      });
    };
    await field('末尾の余白').selectOption('none');
    const none = await lastLineBottom();
    await field('末尾の余白').selectOption('large');
    const large = await lastLineBottom();
    const editorHeight = (await tab.locator('.code .monaco').boundingBox()).height;
    check('末尾の余白 大 leaves three quarters of the editor height below the last line', Math.abs(none - editorHeight) < 3 && Math.abs(large - editorHeight * 0.25) < 3,
      { none, large, editorHeight });

    // Font, size and line spacing.
    await field('文字サイズ').fill('15');
    await field('行間隔').fill('1.8');
    await field('フォント').selectOption('Courier New');
    await tab.waitForTimeout(200);
    const font = await tab.evaluate(() => {
      const style = getComputedStyle(document.querySelector('.monaco-editor .view-lines'));
      return { size: style.fontSize, family: style.fontFamily, line: document.querySelector('.monaco-editor .view-line').style.height };
    });
    check('文字サイズ, 行間隔 and フォント apply to the editor', font.size === '20px' && font.line === '36px' && font.family.startsWith('"Courier New"'), font);

    // Theme.
    const background = () => tab.evaluate(() => getComputedStyle(document.querySelector('.monaco-editor .monaco-editor-background')).backgroundColor);
    const light = await background();
    await field('テーマ').selectOption('dark');
    const dark = await background();
    check('テーマ ダーク darkens the editor', light.startsWith('rgb(255, 255, 25') && dark === 'rgb(30, 30, 30)', { light, dark });

    // ↵ marks: after every line that ends with a line break.
    await setSource('class A\n{\n}');
    await field('改行記号の表示').selectOption('editor');
    await tab.waitForTimeout(200);
    const marks = await tab.evaluate(() => document.querySelectorAll('.monaco-editor .newline-mark').length);
    check('改行記号 shows ↵ after each of the two line breaks', marks === 2, marks);
    check('the ↵ marks are not part of the text', (await shownSource()).replace(/↵/g, '') === 'class A\n{\n}', await shownSource());

    // ---- Esc closes the panel; the settings stay after a reload ----------------------------------------------------------
    await tab.keyboard.press('Escape');
    check('Esc closes the panel and returns the focus to the button', !(await panel.isVisible()) && await gear.evaluate(e => e === document.activeElement), null);
    await tab.reload();
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready', null, { timeout: 90000 });
    await tab.locator('[data-plugin-id="SettingsFixture"]').click();
    await tab.locator('.monaco-editor .view-line').first().waitFor();
    await openPanel();
    const kept = { size: await field('文字サイズ').inputValue(), theme: await field('テーマ').inputValue(), marks: await tab.locator('.monaco-editor .newline-mark').count() };
    check('the settings are kept across a reload', kept.size === '15' && kept.theme === 'dark' && kept.marks > 0, kept);

    // Back to the defaults (the reset asks first).
    tab.once('dialog', dialog => dialog.accept());
    await panel.getByRole('button', { name: 'デフォルト状態に戻す' }).click();
    await tab.waitForTimeout(200);
    const reset = { size: await field('文字サイズ').inputValue(), theme: await field('テーマ').inputValue(), braces: await field('整形での括弧の位置').inputValue() };
    check('デフォルト状態に戻す restores the defaults', reset.size === '11' && reset.theme === 'light' && reset.braces === 'allman', reset);
    await tab.mouse.click(1300, 860);
    check('a press outside closes the panel', !(await panel.isVisible()), null);

    // ---- Formatting: brace style and case labels ----------------------------------------------------------------------
    // Lines as written (the formatter keeps a block that is on one line on one line).
    const messy = 'class A{\nvoid M(int x)\n{\nif(x>0){\nM(1);\n}\nelse\n{\nM(2);\n}\nswitch(x){\ncase 1:\nM(3);\nbreak;\ndefault:\nbreak;\n}\n}\n}';
    const formatWith = async (braces, cases) => {
      await openPanel();
      await field('整形での括弧の位置').selectOption(braces);
      await field('switch 文の case の位置').selectOption(cases);
      await tab.keyboard.press('Escape');
      await setSource(messy);
      await formatDocument();
      return shownSource();
    };
    const allman = await formatWith('allman', 'indented');
    check('Allman puts every { on its own line and indents case labels', allman.includes('class A\n{') && allman.includes('if (x > 0)\n        {')
      && allman.includes('}\n        else\n') && allman.includes('switch (x)\n        {\n            case 1:\n                M(3);'), allman);
    const kr = await formatWith('kr', 'indented');
    check('K&R puts the { of types and methods on its own line and keeps blocks on theirs', kr.includes('class A\n{') && kr.includes('void M(int x)\n    {')
      && kr.includes('if (x > 0) {') && kr.includes('} else {'), kr);
    const attach = await formatWith('attach', 'flush');
    check('1TBS keeps every { on its line, and flush lines case labels up with the switch', attach.includes('class A {') && attach.includes('void M(int x) {')
      && attach.includes('} else {') && attach.includes('        switch (x) {\n        case 1:\n            M(3);'), attach);

    // Typing a case label's ':' puts the label where the setting says; Enter after it indents the next line.
    await setSource('class A {\nvoid M(int x) {\nswitch (x) {\n}\n}\n}');
    await formatDocument();
    await editor.focus();
    await tab.keyboard.press(toTop);
    for (let i = 0; i < 2; i++) await tab.keyboard.press('ArrowDown');
    await tab.keyboard.press('End');
    await tab.keyboard.press('Enter');
    await tab.keyboard.type('case 1:');
    await tab.waitForTimeout(800);
    await tab.keyboard.press('Enter');
    await tab.keyboard.type('break;');
    await tab.waitForTimeout(300);
    const typed = await shownSource();
    check('a typed case label lines up with the switch (flush) and the next line is indented one level',
      typed.includes('        switch (x) {\n        case 1:\n            break;'), typed);

    // ---- Pasted code is formatted to fit (and left alone when the setting is off) --------------------------------------
    const paste = async text => {
      // Formatted in 1TBS (the brace style chosen above): the caret goes to the end of `void M() {`.
      await setSource('class A {\nvoid M() {\n}\n}');
      await formatDocument();
      await editor.focus();
      await tab.keyboard.press(toTop);
      await tab.keyboard.press('ArrowDown');
      await tab.keyboard.press('End');
      await tab.keyboard.press('Enter');
      await tab.evaluate(t => navigator.clipboard.writeText(t), text);
      await tab.keyboard.press('ControlOrMeta+v');
      await tab.waitForTimeout(1000);
      return shownSource();
    };
    const pasted = await paste('if(true){\nM();\n}');
    check('pasted code is formatted where it lands', pasted.includes('    void M() {\n        if (true) {\n            M();\n        }\n    }'), pasted);
    await openPanel();
    await field('貼り付けたコードを整形する').uncheck();
    await tab.keyboard.press('Escape');
    const raw = await paste('if(true){\nM();\n}');
    check('with 貼り付けたコードを整形する off, pasted code is left as it is', raw.includes('if(true){\nM();\n}'), raw);

    // ---- Closing brackets ---------------------------------------------------------------------------------------------
    const typeBracket = async () => {
      await editor.focus();
      await tab.keyboard.press('ControlOrMeta+a');
      await tab.keyboard.press('Delete');
      await tab.keyboard.type('M(');
      await tab.waitForTimeout(300);
      return shownSource();
    };
    const closed = await typeBracket();
    await openPanel();
    await field('自動的に括弧を閉じる').uncheck();
    await tab.keyboard.press('Escape');
    const open = await typeBracket();
    check('自動的に括弧を閉じる closes ( when on and not when off', closed === 'M()' && open === 'M(', { closed, open });

    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks };
  } finally {
    await context.close();
  }
}
