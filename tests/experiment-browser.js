// Phase 4 checks: batch experiments, statistics, combination search, verification and export (A14).
// Run with `playwright-cli -s=<session> run-code --filename=tests/experiment-browser.js` on the locally served app.
// A fresh browser context is used, so stored data of the session is not touched. The plugins below are test-only:
// they copy rows of a fixed answer (the 5x5 cross) or throw. They contain no reasoning.
async page => {
  const ctx = await page.context().browser().newContext({ acceptDownloads: true });
  const checks = [];
  const check = (name, passed, detail) => {
    if (!passed) throw new Error(name + ': ' + JSON.stringify(detail));
    checks.push(name);
  };
  try {
    const tab = await ctx.newPage();
    const errors = [];
    tab.on('pageerror', e => errors.push(e.message));
    const url = page.url().split('#')[0];
    const go = path => tab.evaluate(p => { location.hash = '#/' + p; }, path);
    const button = name => tab.getByRole('button', { name, exact: true });
    await tab.goto(url + '#/studio');
    await tab.waitForFunction(() => document.documentElement.dataset.compiler === 'ready' && document.documentElement.dataset.execution === 'ready', null, { timeout: 90000 });

    const create = async (id, code) => {
      await tab.getByRole('button', { name: '新しいプラグイン', exact: true }).first().click();
      await tab.getByLabel('新しいプラグインの種類').selectOption('board');
      await tab.getByLabel('新しいプラグインの ID').fill(id);
      await tab.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click();
      await tab.locator(`[data-plugin-id="${id}"][aria-current=true]`).waitFor();
      const editor = tab.getByRole('textbox', { name: 'C# プラグインエディタ' });
      await editor.focus();
      await tab.keyboard.press('ControlOrMeta+a');
      await tab.keyboard.insertText('using System.Collections.Generic;\nusing System.Threading;\nusing OekakiLogic.Api;\n' + code);
      await button('コンパイルして版を保存').click();
      await tab.waitForFunction(() => document.querySelector('[data-testid=compile-state]')?.textContent.includes('v1 を保存'), null, { timeout: 60000 });
    };
    // Test fixtures: rows of the known answer of the 5x5 cross, one row per deduction. Other sizes: nothing.
    const rows = (name, from, to) => `public sealed class ${name} : BoardDeductionPlugin {
      static readonly string[] Answer = ["..#..", ".###.", "#####", ".###.", "..#.."];
      public override IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken ct) {
        if (board.Width != 5 || board.Height != 5) yield break;
        for (var y = ${from}; y <= ${to}; y++) {
          var cells = new List<CellAssignment>();
          for (var x = 0; x < 5; x++) cells.Add(new CellAssignment(x, y, Answer[y][x] == '#' ? CellState.Filled : CellState.Empty));
          yield return new Deduction(cells, Evidence.FromLine(LineRef.Row(y), "test fixture row " + y));
        }
      }
    }`;
    await create('test.top', rows('Top', 0, 2));
    await create('test.bottom', rows('Bottom', 2, 4));
    await create('test.throws', `public sealed class Throws : BoardDeductionPlugin {
      public override IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken ct) => throw new System.InvalidOperationException("test failure");
    }`);

    const lab = () => tab.evaluate(async () => {
      const list = await window.__lab.db.all('experiments');
      return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    });
    const newExperiment = async (title, design, plugins) => {
      await go('experiments?new');
      await tab.getByRole('heading', { name: '新しい実験' }).waitFor();
      await tab.getByLabel('実験名').fill(title);
      await button('解除').click();
      for (const name of [/^十字/, /^複数解の例/]) await tab.getByRole('checkbox', { name }).check();
      for (const id of ['test.top', 'test.bottom', 'test.throws']) {
        const box = tab.locator('.lineup li', { hasText: id }).getByRole('checkbox');
        if (plugins.includes(id)) await box.check(); else await box.uncheck();
      }
      await tab.getByRole('tab', { name: design }).click();
      await button('作成して実行').click();
      await tab.waitForFunction(t => document.querySelector('.experiment-view .panel-head h2')?.textContent.startsWith(t)
        && document.querySelector('.experiment-view .panel-head .meta')?.textContent === '完了', title, { timeout: 120000 });
      return lab();
    };

    // ---- Ablation (A14): baseline, removal differences, abnormal counts ---------------------------
    const ablation = await newExperiment('ablation', 'アブレーション', ['test.top', 'test.bottom', 'test.throws']);
    const run = (e, c, p) => e.runs.find(r => r.conditionId === c && r.puzzleId === p);
    check('ablation ran 4 conditions × 2 puzzles', ablation.runs.length === 8 && ablation.state === 'done', ablation.runs.length);
    check('full set: cross SOLVED, ambiguous PLUGIN_ERROR', run(ablation, 'full', 'sample-cross').status === 'SOLVED' && run(ablation, 'full', 'sample-ambiguous').status === 'PLUGIN_ERROR');
    check('without throws: ambiguous STALLED', run(ablation, 'drop:test.throws', 'sample-ambiguous').status === 'STALLED');
    check('without top: cross reaches the throwing plugin', run(ablation, 'drop:test.top', 'sample-cross').status === 'PLUGIN_ERROR' && run(ablation, 'drop:test.top', 'sample-cross').steps === 3);
    const table = await tab.locator('[data-testid=condition-table]').innerText();
    const line = label => table.split('\n').find(l => l.startsWith(label));
    check('table: delta for removing top', /全集合 − test\.top\t2\t0\t0\t2\t0\t0%\t−1\b/.test(line('全集合 − test.top')), line('全集合 − test.top'));
    check('table: lost puzzle listed', line('全集合 − test.top').includes('十字'), line('全集合 − test.top'));
    check('table: removing throws drops an abnormal end', /全集合 − test\.throws\t2\t1\t1\t0\t0\t50%\t±0/.test(line('全集合 − test.throws')), line('全集合 − test.throws'));
    check('every run has condition and trace hashes', ablation.runs.every(r => /^sha256:[0-9a-f]{64}$/.test(r.conditionHash) && /^sha256:[0-9a-f]{64}$/.test(r.traceHash)));

    const download = async (label, file) => {
      const [d] = await Promise.all([tab.waitForEvent('download'), button(label).click()]);
      const path = '.playwright-cli/' + file;
      await d.saveAs(path);
      return d;
    };
    const csvText = async label => {
      const [d] = await Promise.all([tab.waitForEvent('download'), button(label).click()]);
      const stream = await d.createReadStream();
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      return Buffer.concat(chunks).toString('utf8').replace(/^﻿/, '');
    };
    const conditionsCsv = await csvText('条件 CSV');
    const csvRows = conditionsCsv.trim().split('\n');
    check('conditions CSV: header and one row per condition', csvRows.length === 5 && csvRows[0].startsWith('condition_id,condition_label,baseline'), csvRows[0]);
    check('conditions CSV: delta_solved of drop:test.top', csvRows.find(r => r.startsWith('drop:test.top')).includes(',-1,'), csvRows);
    const runsCsv = await csvText('実行 CSV');
    check('runs CSV: one row per run with plugin columns', runsCsv.trim().split('\n').length === 9 && runsCsv.split('\n')[0].includes('test.top:cells'), runsCsv.split('\n')[0]);

    // ---- Verification of stored traces ------------------------------------------------------
    await button('未検証の履歴を検証').click();
    await tab.getByText(/実行の履歴を検証しました/).waitFor({ timeout: 120000 });
    const verified = await lab();
    check('fixed answer steps of the unique cross are PROVEN', run(verified, 'full', 'sample-cross').verification?.status === 'PROVEN'
      && run(verified, 'full', 'sample-cross').verification.proven === 5, run(verified, 'full', 'sample-cross').verification);
    check('verified solved in the table', (await tab.locator('[data-testid=condition-table]').innerText()).split('\n').find(l => l.startsWith('全集合基準\t')).includes('\t1 / 未検証 0'));
    await download('結果 JSON', 'phase4-results.json');

    // ---- Run detail: visualization and reproducibility --------------------------------------
    await tab.getByRole('tab', { name: '実行の詳細' }).click();
    await tab.getByLabel('条件を選ぶ').selectOption('full');
    await tab.getByLabel('問題を選ぶ').selectOption('sample-cross');
    await tab.getByRole('region', { name: '推論の可視化' }).waitFor();
    const overlays = await tab.locator('.insight .cell .overlay').count();
    check('visualization colors all 25 decided cells', overlays === 25, overlays);
    await button('再実行して再現性を確認').click();
    await tab.getByText('再実行の履歴は保存された結果と一致しました').waitFor({ timeout: 30000 });
    check('re-execution reproduces the stored trace hash', true);

    // ---- Subsets: empty set (A01), minimal sets ---------------------------------------------
    const subsets = await newExperiment('subsets', '部分集合の全探索', ['test.top', 'test.bottom']);
    check('subsets: 4 conditions × 2 puzzles', subsets.runs.length === 8);
    const empty = subsets.runs.filter(r => r.conditionId === 'set:∅');
    check('A01 in batch: empty set leaves every board unchanged', empty.length === 2 && empty.every(r => r.status === 'STALLED' && r.steps === 0 && r.known === 0), empty);
    await tab.getByRole('tab', { name: '組合せ・最小集合' }).click();
    const minimal = await tab.locator('[data-testid=minimal-sets]').innerText();
    check('cross needs both test plugins', /十字\t1 \/ 4\t2\t\s*\{test\.top, test\.bottom\}\s*\ttest\.top、test\.bottom/.test(minimal), minimal);

    // ---- Orders: both orders give the same final board --------------------------------------
    await newExperiment('orders', '順序実験', ['test.top', 'test.bottom']);
    await tab.getByRole('tab', { name: '順序の影響' }).click();
    const orders = await tab.locator('[data-testid=order-table]').innerText();
    check('cross: 2 orders, 1 kind of result', /十字\t2\t1\t2\t0\t0/.test(orders), orders);

    await go('data');
    await download('バックアップを書き出す', 'phase4-backup.json');
    check('no page errors', errors.length === 0, errors);
    return checks;
  } finally {
    await ctx.close();
  }
}
