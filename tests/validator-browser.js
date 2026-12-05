// Run in a dedicated playwright-cli session. The exported parity inputs contain
// only the test fixture constructed here, in a fresh browser database.
async page => {
  const ctx = await page.context().browser().newContext({ acceptDownloads: true });
  try {
    const tab = await ctx.newPage();
    const errors = [], validatorRequests = [];
    tab.on('pageerror', error => errors.push(String(error)));
    tab.on('request', req => { if (req.url().includes('/validator/')) validatorRequests.push(req.url()); });
    const go = route => tab.goto(page.url().split('#')[0] + '#/' + route);
    const button = name => tab.getByRole('button', { name, exact: true });
    const assert = (value, message) => { if (!value) throw new Error(message); };
    const save = async (name, file) => {
      const [download] = await Promise.all([tab.waitForEvent('download'), button(name).click()]);
      await download.saveAs('.playwright-cli/' + file);
    };
    await go('studio');
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready');
    await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
    await tab.getByLabel('新しいプラグインの ID').fill('test.phase3');
    await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
    const editor = tab.getByRole('textbox', { name: 'C# プラグインエディタ' });
    await editor.focus();
    await tab.keyboard.press('ControlOrMeta+a');
    await tab.keyboard.insertText(`using System.Collections.Generic;
using System.Threading;
using OekakiLogic.Api;
public class Fixture : BoardDeductionPlugin
{
    public override IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken ct)
    {
        yield return new Deduction([new CellAssignment(0, 0, CellState.Filled)], Evidence.FromLine(LineRef.Row(0), "fixed claim"));
    }
}`);
    await button('コンパイルして版を保存').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('v1 を保存'));
    await go('solve');
    await tab.getByLabel('問題を選択').selectOption('sample-ambiguous');
    await button('実行').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=run-status]')?.textContent.includes('STALLED'));
    await go('runs');
    const panel = tab.getByRole('region', { name: '正当性の検証' });
    await panel.getByText('未検証（NOT_CHECKED）').waitFor();
    assert(validatorRequests.length === 0, 'validator was loaded during inference');
    await save('実行記録 JSON を書き出す', 'phase3-trace.json');
    const verify = () => panel.getByRole('button', { name: '第 1 手を検証' }).click();
    await panel.getByLabel('探索時間').selectOption('0');
    await verify();
    await panel.getByText('判定不能（UNKNOWN）', { exact: true }).waitFor({ timeout: 60000 });
    await panel.getByLabel('探索時間').selectOption('2000');
    await verify();
    await panel.getByRole('status').getByText('反例あり（REFUTED）').waitFor();
    assert((await panel.innerText()).includes('複数解'), 'wrong multiplicity');
    assert(await panel.locator('[aria-label=反例の盤面]').count() === 0, 'witness visible before reveal');
    await button('反例を見る').click();
    const witness = panel.locator('[aria-label=反例の盤面]');
    assert(await witness.locator('.cell.filled').count() === 2 &&
      await witness.locator('.cell.empty[data-x="0"][data-y="0"]').count() === 1, 'invalid counterexample');
    await tab.reload();
    await panel.getByText('反例あり（REFUTED）', { exact: true }).first().waitFor();
    assert(await witness.count() === 0, 'witness disclosure persisted');
    await save('検証レポートを書き出す', 'phase3-report.json');
    await button('最初へ').click();
    await panel.getByText('未検証（NOT_CHECKED）').waitFor();
    await button('開始盤面を検証').click();
    await panel.getByText('適合解あり（SAT）', { exact: true }).waitFor();
    await go('solve');
    await tab.getByLabel('問題を選択').selectOption('sample-ambiguous');
    if (await button('リセット').isEnabled()) await button('リセット').click();
    await button('実行').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=run-status]')?.textContent.includes('STALLED'));
    const traces = await tab.evaluate(async () => (await window.__lab.db.all('runs')).map(r => JSON.stringify(r.trace)));
    assert(traces.length === 2 && traces[0] === traces[1], 'verification changed a repeated run');
    await go('data');
    await save('バックアップを書き出す', 'phase3-backup.json');
    await go('puzzles');
    await tab.locator('nav[aria-label=問題の一覧] button', { hasText: '複数解の例' }).click();
    await button('問題を検証').click();
    await panel.getByText(/開始盤面の解数判定.*複数解/).waitFor();
    await tab.getByLabel('行ヒント').fill('2\n0');
    await tab.getByLabel('列ヒント').fill('2\n0');
    await button('問題を検証').click();
    await panel.getByText('前提盤面が矛盾（UNSAT_PRESTATE）', { exact: true }).waitFor();
    // Upgrade a genuine v1 store in a different isolated browser context.
    const old = await page.context().browser().newContext();
    try {
      const previous = await old.newPage();
      await previous.goto(new URL('validator/check-worker.js', page.url()).href);
      const record = await tab.evaluate(async () => (await window.__lab.db.all('runs'))[0]);
      delete record.validation;
      record.note = 'v1 migration fixture';
      await previous.evaluate(record => new Promise((resolve, reject) => {
        const open = indexedDB.open('oekaki-logic-lab', 1);
        open.onupgradeneeded = () => {
          const db = open.result;
          for (const [name, keyPath] of Object.entries({
            puzzles: 'id', plugins: 'id', pluginVersions: 'key', artifacts: 'hash', runs: 'id', settings: 'id',
          })) {
            const store = db.createObjectStore(name, { keyPath });
            if (name === 'pluginVersions') store.createIndex('pluginId', 'pluginId');
            if (name === 'runs') { store.createIndex('puzzleId', 'puzzleId'); store.put(record); }
          }
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => { open.result.close(); resolve(); };
      }), record);
      await previous.goto(page.url().split('#')[0] + '#/runs');
      await previous.getByText('未検証（NOT_CHECKED）').waitFor();
      assert(await previous.getByLabel('記録のメモ').inputValue() === record.note, 'lost old note');
      await previous.getByRole('button', { name: '第 1 手を検証' }).click();
      await previous.getByRole('status').getByText('反例あり（REFUTED）').waitFor();
      const migrated = await previous.evaluate(id => window.__lab.db.get('runs', id), record.id);
      assert(JSON.stringify(migrated.trace) === JSON.stringify(record.trace) && migrated.note === record.note, 'changed v1 trace');
    } finally { await old.close(); }
    assert(errors.length === 0, errors.join('\n'));
    return 'A09, A10, A11: lazy verification, limit, witness, persistence, identical repeated trace. v1 migration, puzzle multiplicity and unsatisfiable clues. A13 inputs exported.';
  } finally { await ctx.close(); }
}
