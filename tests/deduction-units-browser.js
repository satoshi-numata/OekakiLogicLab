// Phase 6 checks in Chrome: a line-unit Deduction runs in the execution Worker, called line by line, and a write
// outside its line ends the run as INVALID_DEDUCTION. The fixtures write fixed cells for the 2 × 2 sample only;
// they contain no reasoning. Run with `playwright-cli -s=<session> run-code --filename=tests/deduction-units-browser.js`.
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
    await tab.goto(url + '#/studio');
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready', null, { timeout: 90000 });
    const button = name => tab.getByRole('button', { name, exact: true });
    const create = async (id, body) => {
      await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
      await tab.getByLabel('新しいプラグインの親クラス').selectOption('line');
      await tab.getByLabel('新しいプラグインのクラス名').fill(id);
      await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
      await tab.locator(`[data-plugin-id="${id}"][aria-current=true]`).waitFor({ timeout: 10000 });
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
      await button('ビルド').click();
      await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('コンパイルしました'), null, { timeout: 60000 });
    };
    // Fixed answers for the 2 × 2 sample: (1, 0) is black, written from column 2; the other one writes past the end of
    // row 1 (a line of two cells has no position 2).
    await create('LineFixed', 'if (line.Id == LineRef.Column(1)) { line.SetAnswer(0, CellState.Black, reason: "fixed"); }');
    await create('LineOutside', 'if (line.Id == LineRef.Row(0)) line.SetAnswer(2, CellState.Black);');
    // The same fixed answer, logging the line it was shown each call.
    await create('LineLogged', 'Log("seen " + line.Id); if (line.Id == LineRef.Column(1) && line.GetAnswer(0) == CellState.Unknown) line.SetAnswer(0, CellState.Black);');

    await tab.evaluate(() => { location.hash = '#/solve'; });
    await tab.getByLabel('問題を選択').selectOption('sample-ambiguous');
    const only = async id => {
      for (const box of await tab.locator('.lineup input[type=checkbox]').all()) {
        const name = await box.evaluate(el => el.closest('li').querySelector('.link').textContent);
        if ((await box.isChecked()) !== (name === id)) await box.click();
      }
    };
    const waitStatus = text => tab.waitForFunction(t => document.querySelector('[data-testid=run-status]')?.textContent.includes(t), text, { timeout: 30000 });
    const lastTrace = () => tab.evaluate(async () => (await window.__lab.db.all('runs')).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1).trace);

    await only('LineFixed');
    await button('実行').click();
    await waitStatus('STALLED');
    const fixed = await lastTrace();
    const step = fixed.steps[0];
    check('a line-unit Deduction runs in the Worker: its answer from column 2 is accepted, then it stalls',
      fixed.steps.length === 1 && step.pluginId === 'LineFixed' && step.assignments.length === 1
        && step.assignments[0].x === 1 && step.assignments[0].y === 0 && step.line.axis === 'column' && step.line.index === 1
        && step.operations.length === 1 && step.operations[0].reason === 'fixed' && step.explanation === 'fixed' && fixed.apiVersion === 10
        && (fixed.plugins.find(p => p.pluginId === 'LineFixed')?.role ?? 'deduction') === 'deduction',
      { steps: fixed.steps, plugins: fixed.plugins, apiVersion: fixed.apiVersion });

    if (await button('リセット').isEnabled()) await button('リセット').click();
    await only('LineOutside');
    await button('実行').click();
    await waitStatus('INVALID_DEDUCTION');
    const outside = await lastTrace();
    const shown = await tab.locator('.termination').innerText();
    check('a write outside the line it was shown ends the run as INVALID_DEDUCTION (write.bounds) and names the line',
      outside.termination.code === 'write.bounds' && outside.steps.length === 0 && shown.includes('write.bounds') && shown.includes('1 行目'),
      { termination: outside.termination, shown });
    if (await button('リセット').isEnabled()) await button('リセット').click();
    await only('LineLogged');
    await button('実行').click();
    await waitStatus('STALLED');
    const logged = await lastTrace();
    const history = await tab.getByRole('list', { name: '推論の履歴' }).getByRole('listitem').allInnerTexts();
    const trailing = await tab.getByRole('region', { name: '最後の手のあとのログ' }).innerText();
    check('Log output is kept with the step it led to and after the last step, saved with the run and shown in the history',
      logged.steps.length === 1 && logged.steps[0].logs.map(l => l.message).join('|') === 'seen row 0|seen row 1|seen column 0|seen column 1'
        && logged.steps[0].logs.every(l => l.pluginId === 'LineLogged') && logged.steps[0].logs[3].line.axis === 'column'
        && logged.logs.length === 4 && history[1].includes('ログ 4') && trailing.includes('LineLogged · 2 列目') && trailing.includes('seen column 1'),
      { steps: logged.steps, logs: logged.logs, history, trailing });
    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks };
  } finally {
    await context.close();
  }
}
