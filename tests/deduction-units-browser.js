// Phase 6 (API v3) checks in Chrome: a line-unit Deduction runs in the execution Worker, called line by line, and a
// deduction outside its line ends the run as INVALID_DEDUCTION. The fixtures return fixed assignments for the 2 × 2
// sample only; they contain no reasoning. Run with `playwright-cli -s=<session> run-code --filename=tests/deduction-units-browser.js`.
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
      await tab.getByLabel('新しいプラグインの種類').selectOption('line');
      await tab.getByLabel('新しいプラグインの ID').fill(id);
      await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
      await tab.locator(`[data-plugin-id="${id}"][aria-current=true]`).waitFor({ timeout: 10000 });
      await tab.getByRole('textbox', { name: 'C# プラグインエディタ' }).focus();
      await tab.keyboard.press('ControlOrMeta+a');
      await tab.keyboard.insertText(`using System.Collections.Generic;
using System.Threading;
using OekakiLogic.Api;
public sealed class Fixture : LineDeductionPlugin
{
    public override IEnumerable<Deduction> InferLine(IReadOnlyLine line, CancellationToken ct)
    {
        ${body}
    }
}
`);
      await button('コンパイルして版を保存').click();
      await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('v1 を保存'), null, { timeout: 60000 });
    };
    // Fixed answers for the 2 × 2 sample: (1, 0) is black, offered from column 2; the other one names a cell of row 2
    // while being shown row 1.
    await create('test.line-fixed', 'if (line.Id == LineRef.Column(1)) yield return new Deduction([line.Assign(0, CellState.Filled)], Evidence.FromLine(line.Id, "fixed"));');
    await create('test.line-outside', 'if (line.Id == LineRef.Row(0)) yield return new Deduction([new CellAssignment(1, 1, CellState.Filled)], Evidence.FromLine(line.Id, "fixed"));');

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

    await only('test.line-fixed');
    await button('実行').click();
    await waitStatus('STALLED');
    const fixed = await lastTrace();
    const step = fixed.steps[0];
    check('a line-unit Deduction runs in the Worker: its answer from column 2 is accepted, then it stalls',
      fixed.steps.length === 1 && step.pluginId === 'test.line-fixed' && step.assignments.length === 1
        && step.assignments[0].x === 1 && step.assignments[0].y === 0 && step.evidence.lines[0].axis === 'column' && fixed.apiVersion === 3
        && (fixed.plugins.find(p => p.pluginId === 'test.line-fixed')?.role ?? 'deduction') === 'deduction',
      { steps: fixed.steps, plugins: fixed.plugins, apiVersion: fixed.apiVersion });

    if (await button('リセット').isEnabled()) await button('リセット').click();
    await only('test.line-outside');
    await button('実行').click();
    await waitStatus('INVALID_DEDUCTION');
    const outside = await lastTrace();
    const shown = await tab.locator('.termination').innerText();
    check('a deduction outside the line it was shown ends the run as INVALID_DEDUCTION (deduction.outside-line)',
      outside.termination.code === 'deduction.outside-line' && outside.steps.length === 0 && shown.includes('deduction.outside-line'),
      { termination: outside.termination, shown });
    check('no page errors', errors.length === 0, errors);
    return { passed: checks.length, checks };
  } finally {
    await context.close();
  }
}
