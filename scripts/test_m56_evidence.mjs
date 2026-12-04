#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { runSyntheticInput, runValidator } from './validate_m56_evidence.mjs';

const root = path.resolve(import.meta.dirname, '..');
const manifestPath = path.join(root, 'docs/m5.6-evidence-manifest.json');
const evidenceDir = path.join(root, 'docs/m5.6-fixtures');
const validatorPath = path.join(root, 'scripts/validate_m56_evidence.mjs');
const catalog = JSON.parse(fs.readFileSync(path.join(evidenceDir, 'expected-outcomes.json'), 'utf8'));

function run(selector) {
  return runValidator(manifestPath, evidenceDir, selector);
}

function runCli(selector) {
  const completed = spawnSync(process.execPath, [validatorPath, manifestPath, evidenceDir, selector], { cwd: root, encoding: 'utf8' });
  if (completed.error?.code === 'EPERM') {
    const fallback = run(selector);
    return { status: fallback.exitCode, output: fallback.output, direct: false };
  }
  assert.equal(completed.error, undefined, completed.error?.message);
  assert.notEqual(completed.stdout.trim(), '', `CLI emitted no JSON for ${selector}`);
  return { status: completed.status, output: JSON.parse(completed.stdout), direct: true };
}

function fixtureInput(file) {
  return JSON.parse(fs.readFileSync(path.join(evidenceDir, file), 'utf8')).input;
}

function assertSynthetic(label, input, exit, outcome, code) {
  const actual = runSyntheticInput(manifestPath, evidenceDir, input);
  assert.equal(actual.exitCode, exit, `${label}: exit`);
  assert.equal(actual.output.outcome, outcome, `${label}: outcome`);
  assert.equal(actual.output.code, code, `${label}: code`);
}

for (const descriptor of catalog.cases) {
  const cli = runCli(descriptor.file);
  assert.equal(cli.status, descriptor.expectedExit, `${descriptor.id}: unexpected CLI exit`);
  assert.equal(cli.output.fixtureId, descriptor.id, `${descriptor.id}: fixture identity mismatch`);
  const output = cli.output;
  assert.equal(output.outcome, descriptor.expectedOutcome, `${descriptor.id}: outcome mismatch`);
  assert.equal(output.exit, descriptor.expectedExit, `${descriptor.id}: result exit mismatch`);
  assert.equal(output.code, descriptor.expectedCode, `${descriptor.id}: rejection/escalation code mismatch`);
  assert.equal(output.resultClass, descriptor.resultClass, `${descriptor.id}: result class mismatch`);
  assert.equal(output.runtimeSummaryEligible, descriptor.runtimeSummaryEligible, `${descriptor.id}: summary eligibility mismatch`);
}

const omittedTrials = fixtureInput('positive/M56-F09-P01.json');
for (const field of ['warmupCount', 'trialIndices', 'validTrialCount', 'p95Input']) delete omittedTrials[field];
assertSynthetic('whole trial group omission', omittedTrials, 2, 'validation_rejection', 'M56-E-TRIALS');

const omittedProvenance = fixtureInput('positive/M56-F09-P08.json');
for (const field of ['artifactSha256', 'sourceSha', 'environment', 'command', 'rawRowLinks', 'externalCandidateIdentity']) delete omittedProvenance[field];
assertSynthetic('whole provenance group omission', omittedProvenance, 2, 'validation_rejection', 'M56-E-PROVENANCE');

const wrongWarmup = fixtureInput('positive/M56-F09-P01.json');
wrongWarmup.warmupCount = 0;
assertSynthetic('wrong warmup count', wrongWarmup, 2, 'validation_rejection', 'M56-E-TRIALS');

const wrongWorkload = fixtureInput('positive/M56-F09-P01.json');
wrongWorkload.workloadId = 'UNKNOWN';
assertSynthetic('wrong workload identity', wrongWorkload, 2, 'validation_rejection', 'M56-E-IDENTITY');

const selfSha = fixtureInput('positive/M56-F09-P08.json');
selfSha.containingDocumentationSha = 'self';
assertSynthetic('self-referential documentation SHA', selfSha, 2, 'validation_rejection', 'M56-E-PROVENANCE');

const benignMutation = fixtureInput('positive/M56-F09-P01.json');
benignMutation.diagnosticNote = 'benign synthetic annotation';
assertSynthetic('benign unrelated annotation', benignMutation, 0, 'accepted', null);

assertSynthetic('repaired trial input', fixtureInput('positive/M56-F09-P01.json'), 0, 'accepted', null);

const usage = spawnSync(process.execPath, [validatorPath], { cwd: root, encoding: 'utf8' });
if (usage.error?.code === 'EPERM') assert.equal(runValidator(undefined, undefined).exitCode, 4, 'usage: validator error exit');
else {
  assert.equal(usage.error, undefined, usage.error?.message);
  assert.equal(usage.status, 4, 'usage: validator error exit');
}

const batch = run();
assert.equal(batch.exitCode, 0, 'batch validation must complete even when cases reject or block');
assert.equal(batch.output.contractVersion, catalog.contract, 'batch contract version mismatch');
assert.equal(batch.output.cases.length, catalog.cases.length, 'batch case count mismatch');
assert.equal(batch.output.summary.validator_error, 0, 'batch contains an unexpected validator error');
assert.deepEqual(new Set(batch.output.cases.map((entry) => entry.fixtureId)), new Set(catalog.cases.map((entry) => entry.id)), 'batch case identities mismatch');

console.log(`M56 synthetic evidence validator passed ${catalog.cases.length} fixture cases with independent outcome/exit assertions.`);
