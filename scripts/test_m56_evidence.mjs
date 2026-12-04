#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runSyntheticFixture, runSyntheticInput, runValidator } from './validate_m56_evidence.mjs';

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
  assert.equal(output.syntheticSchema, 'M56-SYNTHETIC-SYMBOLIC/v1', `${descriptor.id}: synthetic schema marker mismatch`);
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

const omittedWorkload = fixtureInput('positive/M56-F09-P01.json');
delete omittedWorkload.workloadId;
assertSynthetic('whole workload identity omission', omittedWorkload, 2, 'validation_rejection', 'M56-E-IDENTITY');

const malformedProvenance = fixtureInput('positive/M56-F09-P08.json');
malformedProvenance.artifactSha256 = false;
malformedProvenance.rawRowLinks = [];
assertSynthetic('typed provenance and empty links', malformedProvenance, 2, 'validation_rejection', 'M56-E-PROVENANCE');

const nullVal08 = fixtureInput('positive/M56-F09-P02.json');
nullVal08.val08 = null;
assertSynthetic('null VAL-08 object', nullVal08, 2, 'validation_rejection', 'M56-E-VAL08');

const nullThroughput = fixtureInput('positive/M56-F09-P06.json');
nullThroughput.throughput = null;
assertSynthetic('null throughput object', nullThroughput, 2, 'validation_rejection', 'M56-E-THROUGHPUT');

const emptyThroughput = fixtureInput('positive/M56-F09-P01.json');
emptyThroughput.throughput = {};
assertSynthetic('empty throughput object', emptyThroughput, 2, 'validation_rejection', 'M56-E-THROUGHPUT');

const n08Fixture = JSON.parse(fs.readFileSync(path.join(evidenceDir, 'negative/M56-F09-N08.json'), 'utf8'));
const n08Baseline = n08Fixture.input.derivedBase.syntheticStartingInput;
assertSynthetic('W08/W09 frozen pairing baseline without triad metadata', n08Baseline, 0, 'accepted', null);

const repeatedW08 = structuredClone(n08Baseline);
repeatedW08.pairMetadata['W08/W09'].exactOrder = 'oddMeasuredTrial: reset → W08 → reset → W08; evenMeasuredTrial: reset → W09 → reset → W08';
assertSynthetic('W08/W09 repeated member in exact order', repeatedW08, 2, 'validation_rejection', 'M56-E-PAIRING');

const mismatchedComparisonGroup = structuredClone(n08Baseline);
mismatchedComparisonGroup.pairMetadata['W08/W09'].members.W09.comparison_group = 'M56-VAL08-S<size>-G<count>-R<different-source>';
assertSynthetic('W08/W09 mismatched comparison group', mismatchedComparisonGroup, 2, 'validation_rejection', 'M56-E-PAIRING');

const mismatchedReset = structuredClone(n08Baseline);
mismatchedReset.pairMetadata['W08/W09'].members.W09.reset.evenMeasuredTrial = ['reset', 'W08', 'reset', 'W09'];
assertSynthetic('W08/W09 mismatched reset metadata', mismatchedReset, 2, 'validation_rejection', 'M56-E-PAIRING');

const optionalGroupCannotBypassTrials = fixtureInput('positive/M56-F09-P01.json');
for (const field of ['warmupCount', 'trialIndices', 'validTrialCount', 'p95Input']) delete optionalGroupCannotBypassTrials[field];
optionalGroupCannotBypassTrials.throughput = {};
assertSynthetic('optional group cannot bypass trials', optionalGroupCannotBypassTrials, 2, 'validation_rejection', 'M56-E-TRIALS');

const wrongLinkType = fixtureInput('positive/M56-F09-P08.json');
wrongLinkType.rawRowLinks = [42];
assertSynthetic('wrong raw row link type', wrongLinkType, 2, 'validation_rejection', 'M56-E-PROVENANCE');

const failedGate = { artifact: 'regression-gates.json', existingGates: ['V-BENCH', 'V-DOM-BENCH'], m56ValidationResult: 'rejected' };
assertSynthetic('failed M56 validation gate', failedGate, 2, 'validation_rejection', 'M56-E-GATE');

const localArtifactPath = 'positive/M56-F09-P01.json';
const localArtifactHash = createHash('sha256').update(fs.readFileSync(path.join(evidenceDir, localArtifactPath))).digest('hex');
const localProvenance = fixtureInput('positive/M56-F09-P08.json');
localProvenance.artifactPath = localArtifactPath;
localProvenance.artifactSha256 = localArtifactHash;
assertSynthetic('in-repository artifact hash', localProvenance, 0, 'accepted', null);

const wrongLocalHash = { ...localProvenance, artifactSha256: '0'.repeat(64) };
assertSynthetic('wrong in-repository artifact hash', wrongLocalHash, 2, 'validation_rejection', 'M56-E-PROVENANCE');

const outsideArtifact = { ...localProvenance, artifactPath: '../README.md' };
assertSynthetic('outside artifact path', outsideArtifact, 2, 'validation_rejection', 'M56-E-PROVENANCE');

const benignMutation = fixtureInput('positive/M56-F09-P01.json');
benignMutation.diagnosticNote = 'benign synthetic annotation';
assertSynthetic('benign unrelated annotation', benignMutation, 0, 'accepted', null);

assertSynthetic('repaired trial input', fixtureInput('positive/M56-F09-P01.json'), 0, 'accepted', null);

const repairedNegative = JSON.parse(fs.readFileSync(path.join(evidenceDir, 'negative/M56-F09-N07.json'), 'utf8'));
repairedNegative.input.mutation = { path: 'diagnosticNote', set: 'benign repaired mutation', isolateThisMutation: true };
const repairedNegativeResult = runSyntheticFixture(manifestPath, evidenceDir, repairedNegative);
assert.equal(repairedNegativeResult.exitCode, 0, 'repaired negative mutation must use the candidate outcome');
assert.equal(repairedNegativeResult.output.outcome, 'accepted', 'repaired negative mutation must be accepted');
assert.equal(repairedNegativeResult.output.code, null, 'repaired negative mutation must not inherit a rejection code');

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
