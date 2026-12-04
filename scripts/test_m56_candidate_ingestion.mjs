#!/usr/bin/env node

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCandidateBundle } from './validate_m56_evidence.mjs';

const root = path.resolve(import.meta.dirname, '..');
const manifestPath = path.join(root, 'docs/m5.6-evidence-manifest.json');
const validatorPath = path.join(root, 'scripts/validate_m56_evidence.mjs');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const matrix = manifest.m56F07WorkloadMatrix;
const sourceRevision = 'candidate-source-revision-3ada5d9';
const environment = 'Ubuntu Linux x86_64 / Google Chrome 150.0.7871.186';
const toolchain = { node: '24.22.3', pnpm: '12.16.1', rust: '1.99.0', wasmBindgen: '0.2.130' };

function sha256(contents) {
  return createHash('sha256').update(contents).digest('hex');
}

function frozen(shortId) {
  return matrix.rows.find((row) => row.shortId === shortId);
}

function makeRawRow(shortId, phase, index, artifactId, tupleId, control) {
  const row = frozen(shortId);
  const rawRowId = `${shortId}-S16-NOTIFY-FLUSH-${phase === 'warmup' ? `W${index}` : `T${index}`}`;
  const valueNs = shortId === 'W08' ? 1000 + (phase === 'warmup' ? index : index + 2) : 2000 + (phase === 'warmup' ? index : index + 2);
  return {
    rawRowId,
    tupleId,
    rowId: `${shortId}-S16-NOTIFY-FLUSH`,
    workloadId: row.id,
    metric: 'M56-NOTIFY-FLUSH',
    scenario: row.domain,
    layer: row.layer,
    executionMode: row.executionMode,
    fixture: row.fixture,
    size: 16,
    control,
    tupleKey: ['metric', 'scenario', 'workload', 'layer', 'executionMode', 'fixture', 'size', 'control', 'sourceRevision', 'environment'],
    sourceRevision,
    environment,
    resultClass: 'timed_success',
    artifactId,
    rawRowLink: `raw-rows.json#${rawRowId}`,
    phase,
    ...(phase === 'warmup' ? { warmupIndex: index } : { trialIndex: index }),
    observation: { state: 'available', valueNs },
    pendingState: { state: 'available', hasPendingWork: false, batchDepth: 0, beforeAfterStatePreserved: true },
    pairId: 'W08/W09',
    comparisonGroup: row.comparison_group,
  };
}

function makeBundle(candidateRoot) {
  const rawArtifactContents = JSON.stringify({ artifact: 'candidate-runtime-raw-rows', generatedFor: 'test-only-shape', sourceRevision });
  const summaryArtifactContents = JSON.stringify({ artifact: 'candidate-runtime-summaries', generatedFor: 'test-only-shape', sourceRevision });
  const gateBenchContents = JSON.stringify({ gateId: 'V-BENCH', status: 'pass', sourceRevision });
  const gateDomContents = JSON.stringify({ gateId: 'V-DOM-BENCH', status: 'pass', sourceRevision });
  writeFileSync(path.join(candidateRoot, 'raw-rows.json'), rawArtifactContents);
  writeFileSync(path.join(candidateRoot, 'summaries.json'), summaryArtifactContents);
  writeFileSync(path.join(candidateRoot, 'gate-bench.json'), gateBenchContents);
  writeFileSync(path.join(candidateRoot, 'gate-dom.json'), gateDomContents);

  const artifacts = [
    { artifactId: 'raw', path: 'raw-rows.json', sha256: sha256(rawArtifactContents), role: 'runtime-raw-rows' },
    { artifactId: 'summaries', path: 'summaries.json', sha256: sha256(summaryArtifactContents), role: 'runtime-summaries' },
    { artifactId: 'gate-bench', path: 'gate-bench.json', sha256: sha256(gateBenchContents), role: 'regression-gate' },
    { artifactId: 'gate-dom', path: 'gate-dom.json', sha256: sha256(gateDomContents), role: 'regression-gate' },
  ];
  const rawRows = [];
  const summaries = [];
  for (const shortId of ['W08', 'W09']) {
    const tupleId = `${shortId}-S16-NOTIFY-FLUSH`;
    const control = shortId === 'W08' ? { generatedWritesPerRoot: 2 } : { generatedWrites: 2 };
    rawRows.push(makeRawRow(shortId, 'warmup', 1, 'raw', tupleId, control));
    rawRows.push(makeRawRow(shortId, 'warmup', 2, 'raw', tupleId, control));
    for (let trialIndex = 1; trialIndex <= 10; trialIndex += 1) rawRows.push(makeRawRow(shortId, 'measured', trialIndex, 'raw', tupleId, control));
    const measuredIds = rawRows.filter((row) => row.tupleId === tupleId && row.phase === 'measured').sort((left, right) => left.trialIndex - right.trialIndex).map((row) => row.rawRowId);
    const maxValue = rawRows.filter((row) => row.tupleId === tupleId && row.phase === 'measured').reduce((max, row) => Math.max(max, row.observation.valueNs), 0);
    const summaryId = `${shortId}-S16-NOTIFY-FLUSH-summary`;
    summaries.push({
      summaryId,
      tupleId,
      workloadId: frozen(shortId).id,
      metric: 'M56-NOTIFY-FLUSH',
      resultClass: 'timed_success',
      sourceRevision,
      environment,
      artifactId: 'summaries',
      summaryLink: `summaries.json#${summaryId}`,
      rawRowIds: measuredIds,
      p95InputRawRowIds: measuredIds,
      p95: { valueNs: maxValue },
      thresholdClaim: false,
    });
  }
  const w08 = frozen('W08');
  const w09 = frozen('W09');
  const pairing = {
    pairId: 'W08/W09',
    workloadIds: [w08.id, w09.id],
    comparison_group: w08.comparison_group,
    exactOrder: `oddMeasuredTrial: ${w08.reset.oddMeasuredTrial.join(' → ')}; evenMeasuredTrial: ${w08.reset.evenMeasuredTrial.join(' → ')}`,
    members: {
      W08: { comparison_group: w08.comparison_group, fixture_tuple: w08.fixture_tuple, reset: w08.reset },
      W09: { comparison_group: w09.comparison_group, fixture_tuple: w09.fixture_tuple, reset: w09.reset },
    },
  };
  return {
    schemaVersion: 1,
    schema: 'M56-CANDIDATE-BUNDLE/v1',
    candidateId: 'candidate-shape-test',
    candidateIdentity: {
      sourceRevision,
      environment,
      toolchain,
      command: 'node candidate-harness --m56-05',
      externalCandidateIdentity: 'PR-TEST-CANDIDATE',
    },
    artifacts,
    rawRows,
    summaries,
    pairings: [pairing],
    val08: {
      pairId: 'W08/W09',
      workloadIds: [w08.id, w09.id],
      tupleIds: ['W08-S16-NOTIFY-FLUSH', 'W09-S16-NOTIFY-FLUSH'],
      order: ['Root A', 'Root B', 'Root A'],
      hostTaskYield: true,
      callbackIdentity: 'candidate-callback-W08',
      progress: 'candidate-progress-W08',
      noDuplicateExecution: true,
      finalQuiescence: true,
      w09Control: {
        callbackIdentity: 'candidate-callback-W09',
        progress: 'candidate-progress-W09',
        noDuplicateExecution: true,
        finalQuiescence: true,
        hostTaskYieldClaim: false,
      },
    },
    regressionGateOutputs: [
      { gateId: 'V-BENCH', command: 'node scripts/validate_benchmark_results.mjs candidate.json', exitStatus: 0, observed: true, sourceRevision, artifactId: 'gate-bench' },
      { gateId: 'V-DOM-BENCH', command: 'node scripts/validate_dom_benchmark_results.mjs candidate.json', exitStatus: 0, observed: true, sourceRevision, artifactId: 'gate-dom' },
    ],
  };
}

function clone(value) {
  return structuredClone(value);
}

function assertOutcome(label, candidateRoot, bundle, expectedExit, expectedCode) {
  const result = runCandidateBundle(manifestPath, candidateRoot, bundle);
  assert.equal(result.exitCode, expectedExit, `${label}: exit`);
  assert.equal(result.output.code, expectedCode, `${label}: code`);
  return result;
}

const candidateRoot = mkdtempSync(path.join(os.tmpdir(), 'ruseact-m56-candidate-shape-'));
try {
  const baseline = makeBundle(candidateRoot);
  const bundlePath = path.join(candidateRoot, 'm56-candidate-bundle.json');
  writeFileSync(bundlePath, JSON.stringify(baseline));
  const cli = spawnSync(process.execPath, [validatorPath, '--candidate', manifestPath, candidateRoot], { cwd: root, encoding: 'utf8' });
  let cliOutput;
  if (cli.error?.code === 'EPERM') {
    const fallback = runCandidateBundle(manifestPath, candidateRoot);
    assert.equal(fallback.exitCode, 0, 'candidate entry-point fallback');
    cliOutput = fallback.output;
  } else {
    assert.equal(cli.status, 0, `candidate CLI: ${cli.stderr}`);
    cliOutput = JSON.parse(cli.stdout);
  }
  assert.equal(cliOutput.candidateSchema, 'M56-CANDIDATE-BUNDLE/v1');
  assert.equal(cliOutput.synthetic, false);
  assert.equal(cliOutput.outcome, 'accepted');
  assert.equal(cliOutput.runtimeSummaryEligible, true);

  assertOutcome('candidate baseline without fixture catalog', candidateRoot, baseline, 0, null);

  const fixtureOracle = clone(baseline);
  fixtureOracle.expectedOutcome = 'accepted';
  assertOutcome('fixture expected-output oracle', candidateRoot, fixtureOracle, 2, 'M56-E-SCHEMA');

  const nestedFixtureOracle = clone(baseline);
  nestedFixtureOracle.rawRows[0].expectedCode = 'M56-E-SCHEMA';
  assertOutcome('nested fixture expected-output oracle', candidateRoot, nestedFixtureOracle, 2, 'M56-E-SCHEMA');

  const missingWarmup = clone(baseline);
  missingWarmup.rawRows = missingWarmup.rawRows.filter((row) => row.rawRowId !== 'W08-S16-NOTIFY-FLUSH-W2');
  assertOutcome('missing warmup', candidateRoot, missingWarmup, 2, 'M56-E-TRIALS');

  const wrongHash = clone(baseline);
  wrongHash.artifacts[0].sha256 = '0'.repeat(64);
  assertOutcome('wrong artifact hash', candidateRoot, wrongHash, 2, 'M56-E-PROVENANCE');

  const outsidePath = clone(baseline);
  outsidePath.artifacts[0].path = '../README.md';
  assertOutcome('outside artifact path', candidateRoot, outsidePath, 2, 'M56-E-PROVENANCE');

  const wrongSourceBinding = clone(baseline);
  wrongSourceBinding.rawRows[0].sourceRevision = 'different-source';
  assertOutcome('source binding mismatch', candidateRoot, wrongSourceBinding, 2, 'M56-E-PROVENANCE');

  const wrongClass = clone(baseline);
  wrongClass.rawRows[0].resultClass = 'expected_failure';
  assertOutcome('frozen result class mismatch', candidateRoot, wrongClass, 2, 'M56-E-CLASS');

  const wrongSummaryLink = clone(baseline);
  wrongSummaryLink.summaries[0].rawRowIds = wrongSummaryLink.summaries[0].rawRowIds.slice(1);
  assertOutcome('summary raw-row linkage', candidateRoot, wrongSummaryLink, 2, 'M56-E-SUMMARY');

  const wrongPairing = clone(baseline);
  wrongPairing.pairings[0].exactOrder = 'oddMeasuredTrial: reset → W08 → reset → W08; evenMeasuredTrial: reset → W09 → reset → W08';
  assertOutcome('pairing order mismatch', candidateRoot, wrongPairing, 2, 'M56-E-PAIRING');

  const missingVal08 = clone(baseline);
  delete missingVal08.val08;
  assertOutcome('VAL-08 omission', candidateRoot, missingVal08, 2, 'M56-E-VAL08');

  const unavailableClock = clone(baseline);
  const unavailableRow = unavailableClock.rawRows.find((row) => row.rawRowId === 'W08-S16-NOTIFY-FLUSH-T1');
  unavailableRow.observation = { state: 'unavailable', availabilityClass: 'clock', reason: 'clock unavailable in test shape', escalationId: 'TEST-CLOCK-01' };
  unavailableClock.summaries = unavailableClock.summaries.filter((summary) => summary.tupleId !== 'W08-S16-NOTIFY-FLUSH');
  assertOutcome('honest unavailable clock', candidateRoot, unavailableClock, 3, 'M56-B-CLOCK');

  const malformedUnavailable = clone(baseline);
  const malformedUnavailableRow = malformedUnavailable.rawRows.find((row) => row.rawRowId === 'W08-S16-NOTIFY-FLUSH-T1');
  malformedUnavailableRow.observation = { state: 'unavailable' };
  malformedUnavailable.summaries = malformedUnavailable.summaries.filter((summary) => summary.tupleId !== 'W08-S16-NOTIFY-FLUSH');
  assertOutcome('malformed unavailable observation', candidateRoot, malformedUnavailable, 2, 'M56-E-TRIALS');

  const missingArtifact = clone(baseline);
  missingArtifact.artifacts[0].path = 'missing-raw-rows.json';
  assertOutcome('unavailable artifact', candidateRoot, missingArtifact, 3, 'M56-B-ARTIFACT');

  const malformedBundlePath = path.join(candidateRoot, 'm56-candidate-bundle.json');
  writeFileSync(malformedBundlePath, '{ malformed');
  const malformedCli = spawnSync(process.execPath, [validatorPath, '--candidate', manifestPath, candidateRoot], { cwd: root, encoding: 'utf8' });
  if (malformedCli.error?.code === 'EPERM') {
    const fallback = runCandidateBundle(manifestPath, candidateRoot);
    assert.equal(fallback.exitCode, 2, 'malformed candidate entry-point fallback');
    assert.equal(fallback.output.code, 'M56-E-SCHEMA');
  } else {
    assert.equal(malformedCli.status, 2, `malformed candidate CLI: ${malformedCli.stderr}`);
    assert.equal(JSON.parse(malformedCli.stdout).code, 'M56-E-SCHEMA');
  }

  console.log('M56 candidate ingestion passed baseline, catalog-independence, provenance, trial, class, summary, pairing, VAL-08, unavailable-observation, and CLI regressions.');
} finally {
  rmSync(candidateRoot, { recursive: true, force: true });
}
