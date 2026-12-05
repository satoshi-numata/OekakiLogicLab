// Compare an experiment exported by tests/experiment-browser.js with the native CLI (A13 for batches).
// Every browser run is re-executed natively from the same definition and trusted backup. The traces must be equal,
// and the summaries and trace hashes recomputed here with the page's own analysis module must match the stored ones.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { canonicalJson, summarize, summarizeTrace } from '../ui/src/experiment/analysis.ts';

const results = '.playwright-cli/phase4-results.json';
const backup = '.playwright-cli/phase4-backup.json';
const { experiment } = JSON.parse(readFileSync(results, 'utf8'));
const cli = JSON.parse(execFileSync('dotnet', ['run', '--no-build', '--project', 'src/Cli', '--', 'experiment', results, '--trusted-backup', backup],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }));
const sha = text => 'sha256:' + createHash('sha256').update(text).digest('hex');

const { definition } = experiment;
assert.equal(cli.runs.length, definition.conditions.length * definition.puzzles.length);
const browser = new Map(experiment.runs.map(r => [r.conditionId + '\u0000' + r.puzzleId, r]));
const native = [];
for (const { conditionId, puzzleId, trace } of cli.runs) {
  const stored = browser.get(conditionId + '\u0000' + puzzleId);
  assert.ok(stored, `missing browser run ${conditionId} / ${puzzleId}`);
  if (stored.trace) assert.deepEqual(trace, stored.trace, `trace of ${conditionId} / ${puzzleId}`);
  assert.equal(sha(canonicalJson(trace)), stored.traceHash, `trace hash of ${conditionId} / ${puzzleId}`);
  const summary = summarizeTrace(trace);
  for (const key of ['status', 'code', 'steps', 'initialKnown', 'known', 'total', 'contributions', 'finalRows'])
    assert.deepEqual(summary[key], stored[key], `${key} of ${conditionId} / ${puzzleId}`);
  native.push({ ...stored, ...summary });
}
// Aggregates over native runs equal the aggregates over browser runs (timings and verification aside).
const strip = s => s.conditions.map(c => ({ id: c.condition.id, outcomes: c.outcomes, knownRate: c.knownRate, steps: c.steps, solved: [...c.solvedPuzzles] }));
assert.deepEqual(strip(summarize(definition, native)), strip(summarize(definition, experiment.runs)));
assert.throws(() => execFileSync('dotnet', ['run', '--no-build', '--project', 'src/Cli', '--', 'experiment', results], { stdio: 'pipe' }), /--trusted-backup/);
console.log(`Experiment parity: ${cli.runs.length} native runs match the browser traces, hashes and summaries.`);
