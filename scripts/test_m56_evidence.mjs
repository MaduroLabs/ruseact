#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runValidator } from './validate_m56_evidence.mjs';

const root = path.resolve(import.meta.dirname, '..');
const manifestPath = path.join(root, 'docs/m5.6-evidence-manifest.json');
const evidenceDir = path.join(root, 'docs/m5.6-fixtures');
const catalog = JSON.parse(fs.readFileSync(path.join(evidenceDir, 'expected-outcomes.json'), 'utf8'));

function run(selector) {
  return runValidator(manifestPath, evidenceDir, selector);
}

for (const descriptor of catalog.cases) {
  const { exitCode, output } = run(descriptor.file);
  assert.equal(exitCode, descriptor.expectedExit, `${descriptor.id}: unexpected validator exit`);
  assert.equal(output.fixtureId, descriptor.id, `${descriptor.id}: fixture identity mismatch`);
  assert.equal(output.outcome, descriptor.expectedOutcome, `${descriptor.id}: outcome mismatch`);
  assert.equal(output.exit, descriptor.expectedExit, `${descriptor.id}: result exit mismatch`);
  assert.equal(output.code, descriptor.expectedCode, `${descriptor.id}: rejection/escalation code mismatch`);
  assert.equal(output.resultClass, descriptor.resultClass, `${descriptor.id}: result class mismatch`);
  assert.equal(output.runtimeSummaryEligible, descriptor.runtimeSummaryEligible, `${descriptor.id}: summary eligibility mismatch`);
}

const batch = run();
assert.equal(batch.exitCode, 0, 'batch validation must complete even when cases reject or block');
assert.equal(batch.output.contractVersion, catalog.contract, 'batch contract version mismatch');
assert.equal(batch.output.cases.length, catalog.cases.length, 'batch case count mismatch');
assert.equal(batch.output.summary.validator_error, 0, 'batch contains an unexpected validator error');
assert.deepEqual(new Set(batch.output.cases.map((entry) => entry.fixtureId)), new Set(catalog.cases.map((entry) => entry.id)), 'batch case identities mismatch');

console.log(`M56 synthetic evidence validator passed ${catalog.cases.length} fixture cases with independent outcome/exit assertions.`);
