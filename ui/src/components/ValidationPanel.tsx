import { useEffect, useRef, useState } from 'react';
import { useApp } from '../app';
import { boardAt, cellLabel, download, initialRows, puzzleBody } from '../model';
import { puzzleKindOf, type PuzzleRecord, type RunRecord, type ValidationReport } from '../types';
import { BoardView } from './BoardView';
import { Icon } from './Icon';

const multiplicityLabel = { NONE: '解なし', UNIQUE: '一意解', MULTIPLE: '複数解', UNKNOWN: '未判定', NOT_CHECKED: '未検証' };
const verdictLabel = { SAT: '適合解あり', PROVEN: 'すべての解で成立', REFUTED: '反例あり', UNSAT_PRESTATE: '前提盤面が矛盾', UNKNOWN: '判定不能', NOT_CHECKED: '未検証' };
const reasonLabel: Record<string, string> = {
  TIMEOUT: '探索時間の上限', NODE_LIMIT: '探索回数の上限', WITNESS_LIMIT: '反例保存量の上限', NO_BOARD: '開始盤面なし',
};

type Target = { run: RunRecord; revision: number; reload: () => void } | { puzzle: PuzzleRecord; json: string };

/** The search time for checking a puzzle on the puzzle page (no choice there). */
const PUZZLE_TIME_MS = 10_000;

export function ValidationPanel(props: Target) {
  const run = 'run' in props ? props.run : null;
  const revision = 'run' in props ? props.revision : 0;
  const { db, settings } = useApp();
  // A run's steps can be checked with a chosen search time; a puzzle being edited is checked with a fixed 10 seconds
  // (the 中止 button stops a check sooner).
  const [chosenTimeMs, setTimeMs] = useState(2000);
  const timeMs = 'run' in props ? chosenTimeMs : PUZZLE_TIME_MS;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [openWitness, setOpenWitness] = useState<number | null>(null);
  const active = useRef<Worker | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [draftReport, setDraftReport] = useState<ValidationReport>();
  const report = run ? run.validation?.[revision] : draftReport;
  const puzzle = 'puzzle' in props ? props.puzzle : props.run.trace.puzzle;
  const puzzleId = 'puzzle' in props ? props.puzzle.id : props.run.puzzleId;
  const target = revision ? '第 ' + revision + ' 手' : run ? '開始盤面' : '問題';
  const line = 'puzzle' in props && puzzleKindOf(props.puzzle) === 'line';
  const solutions = report?.solutions ?? [];
  const solutionTitle = (i: number) => report?.multiplicity === 'UNIQUE' ? '解（終了盤面）'
    : report?.multiplicity === 'MULTIPLE' ? `解の例 ${i + 1}（終了盤面）` : '見つかった解（終了盤面）';

  function stopWorker() {
    clearTimeout(timer.current);
    active.current?.terminate();
    active.current = null;
  }
  useEffect(() => stopWorker, []);

  function check() {
    stopWorker();
    setOpenWitness(null);
    setError('');
    setBusy(true);
    try {
      const worker = new Worker('./validator/check-worker.js', { type: 'module' });
      active.current = worker;
      const fail = (message: string) => {
        if (active.current !== worker) return;
        stopWorker();
        setBusy(false);
        setError(message);
      };
      worker.onerror = e => fail(e.message || '検証 Worker を起動できませんでした。');
      timer.current = window.setTimeout(() => fail('検証 Worker が応答しないため終了しました。'), 90_000 + timeMs);
      worker.onmessage = async ({ data }: MessageEvent<{ report?: ValidationReport; error?: string }>) => {
        if (active.current !== worker) return;
        if (!data.report) { fail(data.error ?? '検証結果を読み取れません。'); return; }
        try {
          if ('run' in props) {
            await db.updateRun(props.run.id, props.run.trace, { report: data.report });
            if (active.current !== worker) return;
            props.reload();
          } else setDraftReport(data.report);
          stopWorker();
          setBusy(false);
        } catch (e) { fail(String(e)); }
      };
      const target = 'run' in props ? { trace: props.run.trace, revision } : { puzzleJson: props.json };
      worker.postMessage({ ...target, timeMs, maxNodes: 1_000_000 });
    } catch (e) { stopWorker(); setBusy(false); setError(String(e)); }
  }

  return <section className="panel" aria-label="正当性の検証">
    <h2>{target}の検証</h2>
    <p>{revision ? 'この手の各割当を、適用直前の同じ盤面で調べます。'
      : line ? 'ラインのヒントと初期マスだけを満たす解の数を調べ、見つけた解（終了盤面）を表示します。'
      : '開始盤面のヒントと既知マスを満たす解の数を調べ、見つけた解（終了盤面）を表示します。'}</p>
    <div className="toolbar">
      {run && <label>探索時間 <select value={timeMs} disabled={busy} onChange={e => setTimeMs(Number(e.target.value))}>
        <option value={0}>0 秒（打ち切り）</option><option value={500}>0.5 秒</option><option value={2000}>2 秒</option><option value={10000}>10 秒</option>
      </select></label>}
      <button onClick={check} disabled={busy || (!!run && !run.trace.initialBoard)}><Icon name="fact_check" />{target}を検証</button>
      {busy && <button onClick={() => { stopWorker(); setBusy(false); setError('検証を中止しました。'); }}><Icon name="cancel" />中止</button>}
    </div>
    <p role="status">{busy ? '検証中…' : (report ? verdictLabel[report.status] + '（' + report.status + '）' : '未検証（NOT_CHECKED）')}</p>
    {error && <p role="alert">{error}</p>}
    {run && !run.trace.initialBoard && <p>この記録には開始盤面がありません。</p>}
    {report && <>
      <p>{revision ? '適用直前の盤面' : line ? 'ライン' : '開始盤面'}の解数判定　{multiplicityLabel[report.multiplicity]}
        {report.multiplicity === 'UNKNOWN' && report.solutionsFound > 0 && '（少なくとも 1 解）'}</p>
      {!revision && report.multiplicity !== 'NOT_CHECKED' && (solutions.length > 0 ? (
        <div data-testid="validation-solutions">
          {report.multiplicity === 'MULTIPLE' && <p className="muted">解が 2 つ以上あります。見つけた 2 つを示します。</p>}
          <div className="solutions">{solutions.map((rows, i) => (
            <figure key={i} className="solution">
              <figcaption>{solutionTitle(i)}</figcaption>
              <div className="board-scroll">
                <BoardView {...puzzle} columnClues={line ? [] : puzzle.columnClues} line={line} rows={rows} cellSize={settings.cellSize} label={solutionTitle(i)} />
              </div>
            </figure>
          ))}</div>
        </div>
      ) : (
        <p className="muted" data-testid="validation-solutions">{report.multiplicity === 'NONE'
          ? '解がないため、終了盤面はありません。'
          : report.solutions === undefined ? 'この検証結果には終了盤面が記録されていません。もう一度検証すると表示されます。'
          : '探索の上限までに解が見つからなかったため、終了盤面はありません。'}</p>
      ))}
      <p className="meta">{report.oracleVersion} · 探索 {report.nodes} 回 · 上限 {report.limits.timeMs} ms / {report.limits.maxNodes} 回
        {report.reason && ' · ' + (reasonLabel[report.reason] ?? report.reason)}</p>
      {report.cells.length > 0 && <ul>{report.cells.map((c, i) => <li key={i}>
        {cellLabel(c)}を{c.state === 'black' ? '黒' : '白'}　{verdictLabel[c.status]}（{c.status}）
        {c.witness !== null && <button onClick={() => setOpenWitness(openWitness === c.witness ? null : c.witness)}>
          <Icon name={openWitness === c.witness ? 'visibility_off' : 'visibility'} />{openWitness === c.witness ? '反例を閉じる' : '反例を見る'}</button>}
      </li>)}</ul>}
      {openWitness !== null && report.witnesses[openWitness] && <div className="board-scroll">
        <BoardView {...puzzle} rows={report.witnesses[openWitness]} cellSize={settings.cellSize} label="反例の盤面" />
      </div>}
      <button onClick={() => download('validation-' + (run?.id ?? puzzleId) + '-' + revision + '.json', JSON.stringify({
        runId: run?.id ?? null, puzzleId, puzzle: puzzleBody(puzzle),
        prestate: run ? boardAt(run.trace, Math.max(0, revision - 1)) : initialRows(puzzle),
        step: run && revision ? run.trace.steps[revision - 1] : null, report,
      }, null, 2))}><Icon name="download" />検証レポートを書き出す</button>
    </>}
  </section>;
}
