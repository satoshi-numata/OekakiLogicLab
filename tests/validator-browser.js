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
    await tab.getByLabel('新しいプラグインのクラス名').fill('Fixture');
    await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
    const editor = tab.getByRole('textbox', { name: 'C# プラグインエディタ' });
    await editor.focus();
    await tab.keyboard.press('ControlOrMeta+a');
    await tab.keyboard.insertText(`using OekakiLogic.Api;
public class Fixture : BoardDeductionPlugin
{
    public override void Deduce(IBoard board)
    {
        board.SetAnswer(0, 0, CellState.Black, "fixed claim");
    }
}`);
    await button('ビルド').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('コンパイルしました'));
    await go('lab');
    await tab.getByLabel('問題を選択').selectOption('sample-ambiguous');
    await button('実行').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=run-status]')?.textContent.includes('STALLED'));
    await tab.getByRole('link', { name: '記録を開く' }).click();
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
    assert(await witness.locator('.cell.black').count() === 2 &&
      await witness.locator('.cell.white[data-x="0"][data-y="0"]').count() === 1, 'invalid counterexample');
    await tab.reload();
    await panel.getByText('反例あり（REFUTED）', { exact: true }).first().waitFor();
    assert(await witness.count() === 0, 'witness disclosure persisted');
    await save('検証レポートを書き出す', 'phase3-report.json');
    await button('最初へ').click();
    await panel.getByText('未検証（NOT_CHECKED）').waitFor();
    await button('開始盤面を検証').click();
    await panel.getByText('適合解あり（SAT）', { exact: true }).waitFor();
    await go('lab');
    await tab.getByLabel('問題を選択').selectOption('sample-ambiguous');
    if (await button('リセット').isEnabled()) await button('リセット').click();
    await button('実行').click();
    await tab.waitForFunction(() => document.querySelector('[data-testid=run-status]')?.textContent.includes('STALLED'));
    const traces = await tab.evaluate(async () => (await window.__lab.db.all('runs')).map(r => JSON.stringify(r.trace)));
    assert(traces.length === 2 && traces[0] === traces[1], 'verification changed a repeated run');
    await go('settings');
    await save('バックアップを書き出す', 'phase3-backup.json');
    await go('puzzles');
    await tab.locator('nav[aria-label=問題の一覧] button', { hasText: '複数解の例' }).click();
    await button('問題を検証').click();
    await panel.getByText(/開始盤面の解数判定.*複数解/).waitFor();
    const examples = await panel.getByTestId('validation-solutions').getByRole('grid').evaluateAll(grids =>
      grids.map(g => [...g.querySelectorAll('.cell')].map(c => (c.classList.contains('black') ? '#' : c.classList.contains('white') ? 'x' : '.')).join('')));
    assert(examples.length === 2 && examples.sort().join() === '#xx#,x##x', 'the two example end boards of a puzzle with two solutions: ' + examples);
    await tab.locator('nav[aria-label=問題の一覧] button', { hasText: '十字' }).click();
    await button('問題を検証').click();
    await panel.getByText(/開始盤面の解数判定.*一意解/).waitFor();
    const end = panel.getByRole('grid', { name: '解（終了盤面）' });
    assert(await end.locator('.cell.black').count() === 13 && await end.locator('.cell.unknown').count() === 0, 'the end board of a unique puzzle');
    await tab.locator('nav[aria-label=問題の一覧] button', { hasText: '複数解の例' }).click();
    await tab.getByLabel('行ヒント').fill('2\n0');
    await tab.getByLabel('列ヒント').fill('2\n0');
    await button('問題を検証').click();
    await panel.getByText('前提盤面が矛盾（UNSAT_PRESTATE）', { exact: true }).waitFor();
    assert((await panel.getByTestId('validation-solutions').innerText()).includes('解がないため、終了盤面はありません'), 'no end board without a solution');
    // The version and store names of the database, read in the page.
    const storesOf = () => new Promise(resolve => {
      const open = indexedDB.open('oekaki-logic-lab');
      open.onsuccess = () => { const db = open.result; resolve({ version: db.version, stores: [...db.objectStoreNames] }); db.close(); };
    });
    // Upgrade a genuine v1 store in a different isolated browser context. Since v7 (cell states renamed to black and
    // white) stored runs are deleted and puzzles' initial cells are renamed.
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
            if (name === 'puzzles') store.put({ id: 'old-puzzle', title: 'old', width: 2, height: 1, rowClues: [[1]], columnClues: [[1], []],
              initialCells: [{ x: 0, y: 0, state: 'filled' }, { x: 1, y: 0, state: 'empty' }], source: { kind: 'original', license: null },
              tags: [], createdAt: 't', updatedAt: 't' });
          }
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => { open.result.close(); resolve(); };
      }), record);
      await previous.goto(page.url().split('#')[0] + '#/lab');
      await previous.waitForFunction(() => window.__lab?.db, null, { timeout: 30000 });
      const migrated = await previous.evaluate(async () => ({
        runs: (await window.__lab.db.all('runs')).length,
        states: (await window.__lab.db.get('puzzles', 'old-puzzle'))?.initialCells.map(c => c.state).join(),
      }));
      Object.assign(migrated, await previous.evaluate(storesOf));
      assert(migrated.runs === 0 && migrated.states === 'black,white', 'v1 store not upgraded to v7: ' + JSON.stringify(migrated));
      assert(migrated.version === 9 && !migrated.stores.includes('experiments'), 'v1 store not upgraded to v9: ' + JSON.stringify(migrated));
    } finally { await old.close(); }
    // A v7 store from a build that had experiments and plugin information: v8 deletes the experiments store, v9 drops
    // the plugins' 由来・習得度・根拠・メモ, and everything else is kept.
    const v7 = await page.context().browser().newContext();
    try {
      const previous = await v7.newPage();
      await previous.goto(new URL('validator/check-worker.js', page.url()).href);
      const record = await tab.evaluate(async () => (await window.__lab.db.all('runs'))[0]);
      await previous.evaluate(record => new Promise((resolve, reject) => {
        const open = indexedDB.open('oekaki-logic-lab', 7);
        open.onupgradeneeded = () => {
          const db = open.result;
          for (const [name, keyPath] of Object.entries({
            puzzles: 'id', plugins: 'id', artifacts: 'hash', runs: 'id', settings: 'id', experiments: 'id',
          })) {
            const store = db.createObjectStore(name, { keyPath });
            if (name === 'runs') { store.createIndex('puzzleId', 'puzzleId'); store.put(record); }
            if (name === 'experiments') store.put({ id: 'old-experiment', state: 'done', runs: [], definition: { conditions: [] } });
            if (name === 'plugins') store.put({ id: 'Old', folder: 'kept', draft: 'class Old {}', draftUpdatedAt: 't', createdAt: 't',
              rationale: 'why', origin: 'human', mastery: '理解', notes: 'memo' });
          }
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => { open.result.close(); resolve(); };
      }), record);
      await previous.goto(page.url().split('#')[0] + '#/lab');
      await previous.waitForFunction(() => window.__lab?.db, null, { timeout: 30000 });
      const migrated = {
        runs: await previous.evaluate(async () => (await window.__lab.db.all('runs')).length),
        plugin: await previous.evaluate(() => window.__lab.db.get('plugins', 'Old')),
        ...await previous.evaluate(storesOf),
      };
      assert(migrated.runs === 1 && migrated.version === 9 && !migrated.stores.includes('experiments')
        && JSON.stringify(Object.keys(migrated.plugin).sort()) === '["createdAt","draft","draftUpdatedAt","folder","id"]' && migrated.plugin.folder === 'kept',
        'v7 store not upgraded to v9 (experiments deleted, plugin information dropped, runs kept): ' + JSON.stringify(migrated));
    } finally { await v7.close(); }
    assert(errors.length === 0, errors.join('\n'));
    return 'A09, A10, A11: lazy verification, limit, witness, persistence, identical repeated trace. v1 → v9 migration (runs deleted, puzzles renamed, no experiments), v7 → v9 (experiments and plugin information deleted, runs kept), puzzle multiplicity, end boards and unsatisfiable clues. A13 inputs exported.';
  } finally { await ctx.close(); }
}
