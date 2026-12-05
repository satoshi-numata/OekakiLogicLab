// Post-run verification of experiment traces with the independent validator (design 11, 12.3 検証済み完答率).
// Every accepted step is checked on the board right before it. Identical checks (same puzzle, same prestate,
// same assignments) are run once and shared. The verdicts are written to the experiment only; they never feed
// back into a run or a plugin.
import type { Database } from '../db';
import { applyAssignments, now } from '../model';
import type { ExperimentRun, StepEvent, Trace, ValidationReport, VerificationStatus } from '../types';

export interface VerifyProgress { checked: number; total: number; runsDone: number; runsTotal: number }

interface Check { trace: Trace; key: string }

/** A one-step trace whose start is the prestate of `step`, so the validator checks exactly that step. */
function stepTrace(trace: Trace, prestate: string[], step: StepEvent): Trace {
  return {
    ...trace,
    initialBoard: prestate,
    plugins: trace.plugins.filter(p => p.pluginId === step.pluginId),
    status: 'STALLED',
    termination: null,
    steps: [{ ...step, stepIndex: 1, beforeRevision: 0, afterRevision: 1 }],
  };
}

const combine = (verdicts: string[]): VerificationStatus =>
  verdicts.includes('REFUTED') ? 'REFUTED'
    : verdicts.includes('UNSAT_PRESTATE') ? 'UNSAT_PRESTATE'
      : verdicts.some(v => v !== 'PROVEN') ? 'UNKNOWN' : 'PROVEN';

class ValidatorClient {
  private worker = new Worker('./validator/check-worker.js', { type: 'module' });
  private next = 1;

  check(trace: Trace, timeMs: number): Promise<ValidationReport> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('検証 Worker が応答しません。')), 90_000 + timeMs);
      const onMessage = ({ data }: MessageEvent<{ id: number; report?: ValidationReport; error?: string }>) => {
        if (data.id !== id) return;
        this.worker.removeEventListener('message', onMessage);
        clearTimeout(timer);
        if (data.report) resolve(data.report);
        else reject(new Error(data.error ?? '検証結果を読み取れません。'));
      };
      this.worker.addEventListener('message', onMessage);
      this.worker.onerror = e => { clearTimeout(timer); reject(new Error(e.message || '検証 Worker を起動できませんでした。')); };
      this.worker.postMessage({ id, trace, revision: 1, timeMs, maxNodes: 1_000_000 });
    });
  }

  terminate() { this.worker.terminate(); }
}

/**
 * Verifies the stored traces of an experiment. Runs without a trace stay NOT_CHECKED.
 * `shouldStop` is polled between checks; verdicts found so far are saved.
 */
export async function verifyExperiment(
  db: Database, experimentId: string, timeMs: number,
  onProgress: (p: VerifyProgress) => void, shouldStop: () => boolean,
): Promise<{ runs: number; checks: number }> {
  const record = await db.get('experiments', experimentId);
  if (!record) throw new Error('実験が見つかりません。');
  const targets = record.runs.filter(r => r.trace?.initialBoard && !r.verification);
  const perRun: { run: ExperimentRun; keys: string[] }[] = [];
  const unique = new Map<string, Check>();
  for (const run of targets) {
    const trace = run.trace!;
    let board = trace.initialBoard!;
    const keys: string[] = [];
    for (const step of trace.steps) {
      const key = JSON.stringify([trace.puzzle, board, step.assignments, step.alreadyKnown]);
      keys.push(key);
      if (!unique.has(key)) unique.set(key, { trace: stepTrace(trace, board, step), key });
      board = applyAssignments(board, step.assignments);
    }
    perRun.push({ run, keys });
  }
  const verdicts = new Map<string, string>();
  const client = new ValidatorClient();
  let oracle = '';
  let runsDone = 0;
  try {
    const report = () => onProgress({ checked: verdicts.size, total: unique.size, runsDone, runsTotal: perRun.length });
    report();
    for (const { run, keys } of perRun) {
      for (const key of keys) {
        if (verdicts.has(key)) continue;
        if (shouldStop()) break;
        const result = await client.check(unique.get(key)!.trace, timeMs);
        oracle = result.oracleVersion;
        verdicts.set(key, result.status);
        report();
      }
      if (keys.every(k => verdicts.has(k))) {
        const statuses = keys.map(k => verdicts.get(k)!);
        run.verification = {
          status: combine(statuses), oracle, timeMs,
          proven: statuses.filter(s => s === 'PROVEN').length,
          refuted: statuses.filter(s => s === 'REFUTED').length,
          unknown: statuses.filter(s => s === 'UNKNOWN').length,
          unsat: statuses.filter(s => s === 'UNSAT_PRESTATE').length,
        };
        runsDone++;
        report();
      }
      if (shouldStop()) break;
    }
  } finally {
    client.terminate();
    const stored = await db.get('experiments', experimentId);
    if (stored) {
      const verified = new Map(perRun.filter(p => p.run.verification).map(p => [p.run.conditionId + '\u0000' + p.run.puzzleId, p.run.verification!]));
      await db.put('experiments', {
        ...stored, updatedAt: now(),
        runs: stored.runs.map(r => verified.get(r.conditionId + '\u0000' + r.puzzleId) && !r.verification ? { ...r, verification: verified.get(r.conditionId + '\u0000' + r.puzzleId) } : r),
      });
    }
  }
  return { runs: runsDone, checks: verdicts.size };
}
