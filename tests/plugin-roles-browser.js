// Uses only fixed test assignments. Run on the local app with a named playwright-cli session.
async page => {
  const ctx = await page.context().browser().newContext({ acceptDownloads: true });
  try {
    const tab = await ctx.newPage();
    const errors = [];
    tab.on('pageerror', e => errors.push(e.message));
    const url = page.url().split('#')[0];
    const go = path => tab.goto(url + '#/' + path);
    const button = name => tab.getByRole('button', { name, exact: true });
    const assert = (ok, message) => { if (!ok) throw new Error(message); };
    await go('studio');
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready');
    const create = async (id, role, code) => {
      await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
      await tab.getByLabel('新しいプラグインの親クラス').selectOption(role);
      await tab.getByLabel('新しいプラグインのクラス名').fill(id);
      await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
      await tab.locator(`[data-plugin-id="${id}"][aria-current=true]`).waitFor();
      const editor = tab.getByRole('textbox', { name: 'C# プラグインエディタ' });
      await editor.focus();
      await tab.keyboard.press('ControlOrMeta+a');
      await tab.keyboard.insertText('using System.Collections.Generic;\nusing System.Threading;\nusing OekakiLogic.Api;\n' + code);
      await button('ビルド').click();
      await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('コンパイルしました'));
    };
    for (const [id, x] of [['First', 0], ['Second', 1]]) {
      await create(id, 'board', `public sealed class ${id} : BoardDeductionPlugin {
        public override void Deduce(IBoard board) {
          board.SetAnswer(${x}, ${x}, CellState.Black);
        }
      }`);
    }
    await create('Reverse', 'strategy', `public sealed class Reverse : StrategyPlugin {
      public override string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining)
        => remaining[remaining.Count - 1];
    }`);
    await create('Judge', 'completion', `public sealed class Judge : CompletionPlugin {
      public override CompletionStatus Check(IReadOnlyBoard board)
        => board[1,1] == CellState.Black ? CompletionStatus.Contradiction : CompletionStatus.Incomplete;
    }`);
    await go('lab');
    await tab.getByLabel('問題を選択').selectOption('sample-ambiguous');
    const judge = tab.getByRole('combobox', { name: '完成判定', exact: true });
    const strategy = tab.getByRole('combobox', { name: '選択戦略', exact: true });
    assert(await judge.inputValue() === '' && await strategy.inputValue() === '', 'defaults were replaced implicitly');
    assert(await tab.locator('.lineup li').count() === 2, 'unexpected policy in deduction list');
    await judge.selectOption('Judge');
    await strategy.selectOption('Reverse');
    await button('実行').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=run-status]')?.textContent.includes('CONTRADICTION'));
    await tab.getByRole('link', { name: '記録を開く' }).click();
    const saved = await tab.evaluate(async () => (await window.__lab.db.all('runs'))[0].trace);
    assert(saved.steps.length === 1 && saved.steps[0].pluginId === 'Second' && saved.termination.pluginId === 'Judge', 'wrong execution sequence');
    // The record names each plugin by ID and role only (runs always use the latest builds).
    assert(saved.plugins.some(p => p.role === 'strategy' && p.pluginId === 'Reverse')
      && saved.plugins.some(p => p.role === 'completion' && p.pluginId === 'Judge')
      && saved.plugins.every(p => !('version' in p) && !('artifactHash' in p)), 'missing policies, or a code version in the record: ' + JSON.stringify(saved.plugins));
    const download = async (label, file) => {
      const [d] = await Promise.all([tab.waitForEvent('download'), button(label).click()]);
      await d.saveAs('.playwright-cli/' + file);
    };
    await download('実行記録 JSON を書き出す', 'roles-trace.json');
    await go('settings');
    await download('バックアップを書き出す', 'roles-backup.json');
    assert(errors.length === 0, errors.join('\n'));
    return { status: saved.status, step: saved.steps[0].pluginId, decision: saved.termination.pluginId, plugins: saved.plugins.length };
  } finally { await ctx.close(); }
}
