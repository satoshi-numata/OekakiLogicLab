// Compare the actual outputs exported by validator-browser.js with the native CLI.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const roles = process.argv.includes('--roles');
const path = name => '.playwright-cli/' + (roles ? 'roles-' : 'phase3-') + name + '.json';
const read = name => JSON.parse(readFileSync(path(name), 'utf8'));
const cli = (...args) => JSON.parse(execFileSync('dotnet', ['run', '--no-build', '--project', 'src/Cli', '--', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
const trace = read('trace');
assert.equal(trace.steps.length, 1);
assert.equal(trace.plugins.length, roles ? 4 : 1);
assert.deepEqual(cli('rerun', path('trace'), '--trusted-backup', path('backup')), trace);
if (!roles) {
  const report = read('report').report;
  assert.deepEqual(cli('verify', path('trace'), '1'), report);
  const full = cli('verify', path('trace'));
  assert.equal(full.length, 2);
  assert.equal(full[0].multiplicity, 'MULTIPLE');
  assert.deepEqual(full[1], report);
} else {
  assert.equal(trace.steps[0].pluginId, 'test.second');
  assert.equal(trace.termination.pluginId, 'test.judge');
}
assert.throws(() => cli('rerun', path('trace')), /--trusted-backup/);
const temp = mkdtempSync(join(tmpdir(), 'phase3-parity-'));
try {
  const backup = read('backup');
  const version = backup.pluginVersions.find(v => v.pluginId === trace.plugins[0].pluginId);
  version.source += ' // edited';
  const altered = join(temp, 'edited.json');
  writeFileSync(altered, JSON.stringify(backup));
  assert.throws(() => cli('rerun', path('trace'), '--trusted-backup', altered), /一致しません/);
} finally { rmSync(temp, { recursive: true, force: true }); }
console.log(roles ? 'All three plugin roles reproduce the browser trace in the native CLI.' : 'A13: native and browser traces, verdicts and counterexamples match.');
