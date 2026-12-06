// The result of running a line-unit Deduction on a line puzzle in the studio: the line after each step, the writes of
// each step with their reasons, and how the run ended. It only replays what the execution Worker returned.
import { useEffect, useState } from 'react';
import { describeLineOperation, operationsOf, snapshotAt, statusLabels } from '../model';
import type { LineRunResult } from '../dotnet';
import { puzzleKindLabels, type PuzzleRecord, type Trace } from '../types';
import { BoardView } from './BoardView';
import { LogList, stepHighlights, tagHighlights } from './TraceView';

export interface LineRun {
  puzzle: PuzzleRecord;
  pluginId: string;
  /** The start of the artifact hash: the compiled code that ran. */
  code: string;
  /** The editor's source differed from the compiled one when the run started. */
  sourceChanged: boolean;
  result: LineRunResult;
}

/** The run as a trace of a one-row board, so the replay helpers of the history can draw it. */
function traceOf(run: LineRun): Trace {
  const { puzzle, result } = run;
  return {
    schemaVersion: 1, strategy: '', engineVersion: '', apiVersion: 0,
    puzzle: { width: puzzle.width, height: 1, rowClues: puzzle.rowClues, columnClues: [], initialCells: puzzle.initialCells },
    plugins: [], limits: { maxSteps: null, perCallMs: null, runMs: null },
    initialBoard: [result.initialLine], status: result.status, termination: result.termination, steps: result.steps, logs: result.logs,
  };
}

export function LineRunView({ run, cellSize }: { run: LineRun; cellSize: number }) {
  const { puzzle, result } = run;
  const last = result.steps.length;
  const [at, setAt] = useState(last);
  useEffect(() => setAt(last), [run, last]);
  const trace = traceOf(run);
  const snapshot = snapshotAt(trace, at);
  const highlights = { ...stepHighlights(trace, at), tags: tagHighlights(snapshot.tags, 'all') };
  const termination = result.termination;
  const selectedStep = at > 0 ? result.steps[at - 1] : null;
  return (
    <div className="line-run-result" aria-label="ラインの実行の結果" data-testid="line-run-result">
      <p className="line-run-head">
        <span className="kind-badge line">{puzzleKindLabels.line}</span>
        <strong>{puzzle.title}</strong>
        <span className={`run-status status-${result.status}`}>{statusLabels[result.status]} <code>{result.status}</code></span>
        <span className="muted">{last} 手 · {result.computeMs.toFixed(1)} ms · コード {run.code}</span>
      </p>
      {run.sourceChanged && <p className="muted">エディタのソースはコンパイル後に変わっています。実行したのは前回コンパイルしたコードです。</p>}
      {termination && <p className="line-run-message">{termination.message}{termination.exceptionType && <> <code>{termination.exceptionType}</code></>}</p>}
      <div className="board-scroll">
        <BoardView
          width={puzzle.width} height={1} rowClues={puzzle.rowClues} columnClues={[]} line rows={snapshot.rows} cellSize={cellSize}
          label={at === 0 ? 'ライン（開始）' : `ライン（${at} 手目の後）`} highlights={highlights}
        />
      </div>
      <ol className="line-steps" aria-label="ラインの実行の手">
        <li aria-current={at === 0 ? 'step' : undefined}>
          <button onClick={() => setAt(0)}><span className="num">0</span><span>開始</span></button>
        </li>
        {result.steps.map(step => (
          <li key={step.stepIndex} aria-current={at === step.stepIndex ? 'step' : undefined}>
            <button onClick={() => setAt(step.stepIndex)}>
              <span className="num">{step.stepIndex}</span>
              <span className="ops">{operationsOf(step).map(describeLineOperation).join('、')}</span>
              {step.logs?.length ? <span className="log-count">ログ {step.logs.length}</span> : null}
            </button>
          </li>
        ))}
      </ol>
      <LogList logs={selectedStep?.logs} title={`${at} 手目までのログ`} />
      {at === last && <LogList logs={result.logs} title={last > 0 ? '最後の手のあとのログ' : 'ログ'} />}
    </div>
  );
}
