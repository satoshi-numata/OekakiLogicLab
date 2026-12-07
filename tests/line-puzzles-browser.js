// Line puzzles in Chrome: a puzzle of one line is made on the puzzle page (marked ライン; board puzzles are marked ボード),
// stays out of the solve page, and is run from the studio by a line-unit Deduction, with the result in its
// own tab. The fixtures copy an answer written here, write past the end, or write nothing; they contain no reasoning.
// Run with `playwright-cli -s=<session> run-code --filename=tests/line-puzzles-browser.js`.
async page => {
  const context = await page.context().browser().newContext();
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

    // ---- Making a line puzzle -------------------------------------------------------------------
    const list = tab.getByRole('navigation', { name: '問題の一覧' });
    const boardBadges = await list.locator('.kind-badge.board').count();
    check('every saved puzzle is marked ボード, and there are two ways to create one',
      boardBadges > 0 && boardBadges === await list.getByRole('button').count() && (await list.locator('.kind-badge.board').first().innerText()) === 'ボード'
        && await button('ボードの問題を作成').count() === 1 && await button('ラインの問題を作成').count() === 1, boardBadges);
    await button('ラインの問題を作成').click();
    const editor = {
      badge: await tab.locator('.puzzle-kind .kind-badge').innerText(),
      length: await tab.getByLabel('長さ（マス数）').count(), height: await tab.getByLabel('高さ（行数）').count(),
      columns: await tab.getByLabel('列ヒント').count(), clue: await tab.getByLabel('ラインのヒント', { exact: true }).count(),
      solve: await button('推論で開く').count(),
    };
    check('a line puzzle is edited by its length and one clue field, with no columns',
      editor.badge === 'ライン' && editor.length === 1 && editor.height === 0 && editor.columns === 0 && editor.clue === 1 && editor.solve === 0, editor);
    await tab.getByLabel('題名').fill('L5');
    await tab.getByLabel('長さ（マス数）').fill('5');
    await tab.getByLabel('ラインのヒント', { exact: true }).fill('3 2');
    await tab.waitForFunction(() => document.querySelector('.validation .errors'), null, { timeout: 20000 });
    const tooLong = await tab.locator('.validation').innerText();
    check('the structure of a line is checked in the compiler Worker with line messages',
      tooLong.includes('clue.length') && tooLong.includes('ラインの長さは 5'), tooLong);
    await tab.getByLabel('ラインのヒント', { exact: true }).fill('3');
    await tab.waitForFunction(() => document.querySelector('.validation')?.textContent.includes('構造上の問題はありません'), null, { timeout: 20000 });
    // Right below the clues: the folded 絵を描いてヒントを作る, then the initial cells, shown at once. No tabs, no source
    // or license fields, and no JSON export button.
    const layout = await tab.evaluate(() => {
      const clue = document.querySelector('[aria-label="ラインのヒント"]').closest('label, .field');
      const picture = document.querySelector('details.picture');
      return {
        tabs: document.querySelectorAll('.editor-pane [role=tab]').length, picture: clue?.nextElementSibling === picture,
        initial: picture?.nextElementSibling === document.querySelector('section.initial-cells'),
        source: document.querySelector('.editor-pane').textContent.includes('出典'),
      };
    });
    check('below the clues come 絵を描いてヒントを作る and then the initial cells; no tabs, source or license fields',
      layout.tabs === 0 && layout.picture && layout.initial && !layout.source, layout);
    check('there are no JSON export or import buttons for a puzzle', await button('JSON を書き出す').count() === 0 && await button('JSON を読み込む').count() === 0, null);
    await tab.locator('section.initial-cells .cell[data-x="2"][data-y="0"]').click();
    const lineBoard = {
      cells: await tab.locator('.board .cell').count(), columnClues: await tab.locator('.board .clue.column').count(),
      clue: await tab.locator('.board .clue.row').getAttribute('aria-label'), black: await tab.locator('.board .cell.black').count(),
    };
    check('the line is drawn as one row of cells with its clue and no column clues',
      lineBoard.cells === 5 && lineBoard.columnClues === 0 && lineBoard.clue === 'ラインのヒント 3' && lineBoard.black === 1, lineBoard);
    await button('保存').click();
    const item = list.getByRole('button', { name: /L5/ });
    await item.waitFor();
    const stored = await tab.evaluate(async () => (await window.__lab.db.all('puzzles')).find(p => p.title === 'L5'));
    check('a saved line puzzle is marked ライン in the list and kept in the board shape with kind line',
      (await item.locator('.kind-badge').innerText()) === 'ライン' && (await item.innerText()).includes('長さ 5 · ヒント 3')
        && stored.kind === 'line' && stored.width === 5 && stored.height === 1 && JSON.stringify(stored.rowClues) === '[[3]]'
        && stored.columnClues.length === 0 && JSON.stringify(stored.initialCells) === '[{"x":2,"y":0,"state":"black"}]' && !('source' in stored), stored);
    // Checking the puzzle: the line's own clues and initial cells, with the end boards found.
    const panel = tab.getByRole('region', { name: '正当性の検証' });
    const endLines = () => panel.getByTestId('validation-solutions').getByRole('grid').evaluateAll(grids =>
      grids.map(g => [...g.querySelectorAll('.cell')].map(c => (c.classList.contains('black') ? '#' : c.classList.contains('white') ? 'x' : '.')).join('')));
    await tab.waitForFunction(() => document.querySelector('.validation')?.textContent.includes('構造上の問題はありません'), null, { timeout: 20000 });
    await button('問題を検証').click();
    await panel.getByText(/解数判定.*複数解/).waitFor({ timeout: 60000 });
    const several = { lines: (await endLines()).sort(), columns: await panel.locator('.clue.column').count() };
    check('the puzzle page has no search time choice: a puzzle is checked for up to 10 seconds',
      await panel.getByLabel('探索時間').count() === 0 && (await panel.innerText()).includes('上限 10000 ms'), await panel.innerText());
    check('a line puzzle is checked too: with several solutions, two end lines are shown, without columns',
      several.lines.join() === 'x###x,xx###' && several.columns === 0, several);
    await tab.getByLabel('ラインのヒント', { exact: true }).fill('3 1');
    await tab.waitForFunction(() => document.querySelector('.validation')?.textContent.includes('構造上の問題はありません'), null, { timeout: 20000 });
    await button('問題を検証').click();
    await panel.getByText(/解数判定.*一意解/).waitFor({ timeout: 60000 });
    const unique = { lines: await endLines(), title: await panel.getByRole('grid').first().getAttribute('aria-label') };
    check('a line with one solution shows it as its end line', unique.lines.join() === '###x#' && unique.title === '解（終了盤面）', unique);
    await tab.getByLabel('ラインのヒント', { exact: true }).fill('3');
    await button('保存').click();

    await button('ボードの問題を作成').click();
    check('a board puzzle is still made with rows and columns', await tab.getByLabel('列ヒント').count() === 1
      && (await tab.locator('.puzzle-kind .kind-badge').innerText()) === 'ボード', null);

    // ---- Line puzzles stay out of the solve page ------------------------------------------------------
    await go('lab');
    await tab.getByLabel('問題を選択').waitFor();
    const solveOptions = await tab.getByLabel('問題を選択').locator('option').allTextContents();
    check('the solve page lists board puzzles only',
      solveOptions.length > 0 && !solveOptions.some(o => o.startsWith('L5')) && solveOptions.some(o => o.includes('十字')), { solveOptions });

    // ---- Running a line-unit Deduction on it in the studio ---------------------------------------------
    await go('studio');
    const create = async (id, kind, body) => {
      await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
      await tab.getByLabel('新しいプラグインの親クラス').selectOption(kind);
      await tab.getByLabel('新しいプラグインのクラス名').fill(id);
      await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
      await tab.locator(`[data-plugin-id="${id}"][aria-current=true]`).waitFor({ timeout: 10000 });
      if (body === null) return;
      await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
      await tab.keyboard.press('ControlOrMeta+a');
      await tab.keyboard.insertText(`using OekakiLogic.Api;
public sealed class ${id} : LineDeductionPlugin
{
    public override void DeduceLine(ILine line)
    {
        ${body}
    }
}
`);
    };
    const compile = async () => {
      await button('ビルド').click();
      await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('コンパイルしました'), null, { timeout: 60000 });
    };
    const runGroup = tab.getByRole('group', { name: 'ラインの問題で実行' });
    // 実行 may build first; wait until the run (and any compile before it) has finished and its result is shown.
    const runLine = async () => {
      // The shown result is replaced when the run starts: remember it, and wait for a new one.
      await tab.evaluate(() => { window.__previousRun = document.querySelector('[data-testid=line-run-result], [data-testid=line-run-error]'); });
      await runGroup.getByRole('button', { name: '実行', exact: true }).click();
      await tab.waitForFunction(() => !window.__previousRun?.isConnected && document.querySelector('#tab-line .count')?.textContent !== '…'
        && document.querySelector('[data-testid=compile-state]')?.textContent !== 'コンパイル中…'
        && document.querySelector('[data-testid=line-run-result], [data-testid=line-run-error]'), null, { timeout: 90000 });
    };
    const result = () => tab.getByTestId('line-run-result');

    await create('BoardOnly', 'board', null);
    check('a board-unit Deduction has no line run', await runGroup.count() === 0 && await tab.getByRole('tab', { name: /^実行結果/ }).count() === 0, null);

    // Test fixture: copies the answer written here, one unknown cell per call, left to right.
    await create('LineCopy', 'line', `const string Answer = "x###x";
        for (var i = 0; i < line.Length; i++)
        {
            if (line.GetAnswer(i) != CellState.Unknown) continue;
            if (Answer[i] == '#') line.SetAnswer(i, CellState.Black, 0, "fixture " + (i + 1));
            else line.SetAnswer(i, CellState.White, reason: "fixture " + (i + 1));
            return;
        }`);
    const before = {
      options: await runGroup.getByLabel('ラインの問題').locator('option').allTextContents(),
      disabled: await runGroup.getByRole('button', { name: '実行', exact: true }).isDisabled(),
      title: await runGroup.getByRole('button', { name: '実行', exact: true }).getAttribute('title'),
    };
    check('the result tab offers the line puzzles and a Run button that builds first when the source changed',
      before.options.some(o => o.startsWith('L5（長さ 5 · ヒント 3）')) && !before.disabled && before.title.includes('ビルドしてから'), before);
    const runBox = await runGroup.getByRole('button', { name: '実行', exact: true }).boundingBox();
    const resultPanel = await tab.locator('.bottom-heading').boundingBox();
    check('the icon-only 実行 and line picker sit beside the result tabs, leaving the editor toolbar clear',
      runBox.y >= resultPanel.y && runBox.y + runBox.height <= resultPanel.y + resultPanel.height
        && await tab.locator('.code .actions select').count() === 0
        && await tab.locator('.code .actions').getByRole('button', { name: '実行', exact: true }).count() === 0
        && (await button('実行').innerText()).trim() === '', { runBox, resultPanel });
    await compile();
    check('after building, the picker and 実行 are available without switching away from ビルド結果',
      await tab.getByRole('tab', { name: /^ビルド結果/ }).getAttribute('aria-selected') === 'true'
        && await runGroup.getByLabel('ラインの問題').isVisible() && await button('実行').isEnabled(), null);
    await runGroup.getByLabel('ラインの問題').selectOption({ label: 'L5（長さ 5 · ヒント 3）' });
    await runLine();
    const solved = {
      tab: await tab.getByRole('tab', { name: /^実行結果/ }).getAttribute('aria-selected'),
      head: await result().locator('.line-run-head').innerText(),
      steps: await result().getByRole('list', { name: 'ラインの実行の手' }).getByRole('listitem').allInnerTexts(),
      black: await result().locator('.cell.black').count(), columns: await result().locator('.clue.column').count(),
      reason: await result().locator('.cell[data-x="4"]').getAttribute('title'),
    };
    check('Run solves the line with the compiled code and shows each step, its writes and their reasons in its own tab',
      solved.tab === 'true' && solved.head.includes('L5') && solved.head.includes('SOLVED') && solved.head.includes('4 手')
        && solved.steps.length === 5 && solved.steps[1].includes('1 マス目を白に確定 — fixture 1')
        && solved.steps[2].includes('2 マス目を黒に確定（1 つ目のヒントから） — fixture 2')
        && solved.black === 3 && solved.columns === 0 && solved.reason.includes('理由: fixture 5'), solved);
    await result().getByRole('list', { name: 'ラインの実行の手' }).getByRole('button').first().click();
    check('choosing a step shows the line at that point (the start has its one initial black cell)',
      await result().locator('.cell.black').count() === 1 && await result().locator('.cell.unknown').count() === 4, null);

    // Edited but not compiled: 実行 compiles the new source first, then runs it.
    const storedBuild = id => tab.evaluate(async id => {
      const plugin = await window.__lab.db.get('plugins', id);
      const artifact = plugin?.build ? await window.__lab.db.get('artifacts', plugin.build.artifactHash) : null;
      return { source: plugin?.build?.source ?? null, hash: plugin?.build?.artifactHash ?? null, artifact: !!artifact };
    }, id);
    const oldBuild = await storedBuild('LineCopy');
    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press('ControlOrMeta+End');
    await tab.keyboard.insertText('\n// edited');
    await runLine();
    const rebuilt = await storedBuild('LineCopy');
    check('after editing, 実行 builds the new source before running it',
      rebuilt.source.includes('// edited') && rebuilt.artifact && rebuilt.hash !== oldBuild.hash
        && (await result().locator('.line-run-head').innerText()).includes('SOLVED') && !(await result().innerText()).includes('前回コンパイルしたコード'), { oldBuild, rebuilt });
    // Running again without an edit uses that build as it is.
    await runLine();
    check('without an edit, 実行 runs the last build without compiling again', (await storedBuild('LineCopy')).hash === rebuilt.hash, null);

    // A compile error: the previous build and its code are deleted first, and nothing runs.
    await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
    await tab.keyboard.press('ControlOrMeta+End');
    await tab.keyboard.insertText('\nnot C#');
    await runGroup.getByRole('button', { name: '実行', exact: true }).click();
    await tab.getByTestId('compile-state').filter({ hasText: 'コンパイルエラー' }).waitFor({ timeout: 60000 });
    await tab.locator('#tab-line .count.error').waitFor({ timeout: 10000 });
    const failed = await tab.evaluate(async hash => ({
      build: !!(await window.__lab.db.get('plugins', 'LineCopy'))?.build, artifact: !!(await window.__lab.db.get('artifacts', hash)),
    }), rebuilt.hash);
    check('with a compile error, 実行 deletes the previous build and its code, shows the errors and does not run',
      !failed.build && !failed.artifact && await tab.getByRole('tab', { name: /^ビルド結果/ }).getAttribute('aria-selected') === 'true', failed);
    await tab.getByRole('tab', { name: /^実行結果/ }).click();
    check('the 実行結果 tab says the run did not happen because of the compile', (await tab.getByTestId('line-run-error').innerText()).includes('コンパイルできなかったため、実行していません'), null);

    await create('LinePast', 'line', 'line.SetAnswer(line.Length, CellState.Black);');
    await compile();
    await runLine();
    const past = await result().innerText();
    check('a write past the end of the line ends as INVALID_DEDUCTION and names the line',
      past.includes('INVALID_DEDUCTION') && past.includes('ラインの DeduceLine: ラインの位置 5 はありません'), past);

    await create('LineQuiet', 'line', '');
    await runLine(); // never compiled: 実行 compiles it first
    const quiet = await result().locator('.line-run-head').innerText();
    check('a line plugin that writes nothing stalls with no step', quiet.includes('STALLED') && quiet.includes('0 手')
      && await result().locator('.cell.unknown').count() === 4, quiet);

    // Test fixture: logs what it was shown, writes the fixed answer one cell per call, and logs once more when nothing is left.
    await create('LineLog', 'line', `const string Answer = "x###x";
        Log("clues " + string.Join(",", line.Clues));
        for (var i = 0; i < line.Length; i++)
        {
            if (line.GetAnswer(i) != CellState.Unknown) continue;
            line.SetAnswer(i, Answer[i] == '#' ? CellState.Black : CellState.White);
            return;
        }`);
    await compile();
    await runLine();
    const logSteps = await result().getByRole('list', { name: 'ラインの実行の手' }).getByRole('listitem').allInnerTexts();
    const lastLogs = await result().getByTestId('logs').allInnerTexts();
    check('Log output goes with each step of the line run: a count in the step list, the messages for the chosen step',
      logSteps.length === 5 && logSteps.slice(1).every(t => t.includes('ログ 1')) && logSteps[0].indexOf('ログ') < 0
        && lastLogs.length === 1 && lastLogs[0].includes('LineLog · 1 行目') && lastLogs[0].includes('clues 3')
        && (await result().getByRole('region', { name: '4 手目までのログ' }).count()) === 1, { logSteps, lastLogs });
    // Without the last write the run stalls: what the final call logged stays after the last step.
    await create('LineLogQuiet', 'line', 'Log("nothing to do");');
    await compile();
    await runLine();
    const trailing = await result().getByRole('region', { name: 'ログ', exact: true }).innerText();
    check('what a call that changed nothing logged is shown after the last step', trailing.includes('nothing to do'), trailing);

    // Console is not available to plugins: the build result points to Log.
    await create('LineConsole', 'line', 'System.Console.WriteLine("hi");');
    await button('ビルド').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=diagnostics]')?.textContent.includes('Log('), null, { timeout: 60000 });
    check('using Console shows a hint to use Log instead', (await tab.getByTestId('diagnostics').innerText()).includes('Console はプラグインからは使えません'), null);

    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks };
  } finally {
    await context.close();
  }
}
