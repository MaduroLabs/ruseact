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
const sourceRevision = '760da0a9ab79dc55297cbcda378fbe1cbe8cfb6c';
const environment = 'Ubuntu Linux x86_64 / Google Chrome 150.0.7871.186';
const toolchain = { node: '24.22.3', pnpm: '12.16.1', rust: '1.99.0', wasmBindgen: '0.2.130' };

function sha256(contents) {
  return createHash('sha256').update(contents).digest('hex');
}

function frozen(shortId) {
  return matrix.rows.find((row) => row.shortId === shortId);
}

function pairIdFor(row) {
  if (row.shortId === 'W14' || row.shortId === 'W15' || row.shortId === 'W16') return 'W14/W15/W16';
  if (row.pairedRowIds?.length !== 1) return undefined;
  return [row.shortId, frozen(row.pairedRowIds[0].slice(-3)).shortId].sort((left, right) => Number(left.slice(1)) - Number(right.slice(1))).join('/');
}

function controlVariants(row) {
  let variants = [{}];
  for (const [field, frozenValue] of Object.entries(row.controlValues ?? {})) {
    const values = Array.isArray(frozenValue) ? frozenValue : [undefined];
    variants = variants.flatMap((variant) => values.map((value) => ({ ...variant, [field]: value ?? (typeof frozenValue === 'boolean' ? frozenValue : /(?:count|work|writes|operation)/i.test(field) ? 2 : frozenValue === 'declared' ? 'declared' : frozenValue) })));
  }
  return variants;
}

function pairExecutionFor(row, pairId, size, metric, control, phase, index, tupleKey) {
  if (!pairId || phase !== 'measured') return undefined;
  const members = pairId === 'W14/W15/W16' ? ['W14', 'W15', 'W16'] : pairId.split('/');
  const order = pairId === 'W14/W15/W16'
    ? (index % 2 === 1 ? ['reset', 'W14', 'reset', 'W15', 'reset', 'W16'] : ['reset', 'W14', 'reset', 'W16', 'reset', 'W15'])
    : (index % 2 === 1 ? ['reset', ...members.flatMap((member, memberIndex) => memberIndex === 0 ? [member, 'reset'] : [member])] : ['reset', members[1], 'reset', members[0]]);
  const declaredWork = Object.entries(control).find(([field]) => /(?:operationCount|generatedWrites|batchWidth|observerCount)/i.test(field))?.[1] ?? 1;
  const resetMetric = pairId === 'W14/W15/W16' ? 'M56-PAUSED-TRIAD' : metric;
  return {
    trialIndex: index,
    executionOrder: order,
    resetBoundaries: ['before-first-member', 'between-members', 'after-second-member'],
    resetStateId: `baseline-${pairId}-${size}-${resetMetric}-${index}`,
    resetEvidence: { beforeFirstMember: true, betweenMembers: true, afterSecondMember: true, baselineId: `baseline-${pairId}-${size}-${resetMetric}-${index}` },
    declaredWork,
    memberWork: declaredWork,
    ...(pairId === 'W14/W15/W16' ? { checkpointEvidence: { establishedBy: 'W14', checkpointId: `paused-checkpoint-${size}`, cloneId: `paused-clone-${size}-${index}`, trigger: frozen('W14').controlValues.pauseTrigger } } : {}),
  };
}

function makeBundle(candidateRoot) {
  const rawRows = [];
  const summaries = [];
  for (const row of matrix.rows.filter((candidate) => candidate.shortId !== 'W17')) {
    const pairId = pairIdFor(row);
    for (const size of row.sizes) {
      for (const metric of row.metricIds ?? [row.metricId]) {
        for (const control of controlVariants(row)) {
          const controlToken = JSON.stringify(control).replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'default';
          const tupleId = `${row.shortId}-S${size}-${metric}-${controlToken}`;
          const resultClassInstanceId = row.resultClassInstanceIds ? `${row.id}-S${size}-${row.shortId === 'W15' ? 'ACCEPT' : 'REJECT'}` : undefined;
          const resultClass = row.boundaries?.resultClass ?? row.boundary?.resultClass ?? (resultClassInstanceId?.endsWith('-ACCEPT') ? 'timed_success' : 'expected_failure');
          const tupleKey = ['metric', 'scenario', 'workload', 'layer', 'executionMode', 'fixture', 'size', 'control', 'sourceRevision', 'environment'];
          const declaredWork = Object.entries(control).find(([field]) => /(?:operationCount|generatedWrites|batchWidth|observerCount)/i.test(field))?.[1] ?? 1;
          const comparableControl = pairId === 'W03/W04' || pairId === 'W08/W09'
            ? { declaredWork }
            : pairId === 'W05/W06'
              ? { batchWidth: control.batchWidth }
              : pairId === 'W10/W11'
                ? { pendingWork: control.pendingWork }
                : pairId === 'W12/W13'
                  ? { failingBindingPosition: 'declared' }
                  : pairId === 'W14/W15/W16'
                    ? { pauseTrigger: frozen('W14').controlValues.pauseTrigger }
                    : {};
          const pairingTuple = pairId ? { size, metric: pairId === 'W14/W15/W16' ? 'M56-PAUSED-TRIAD' : metric, sharedFixture: pairId, sourceRevision, environment, calibrationPolicy: 'bounded-adaptive', correctnessAssertions: [pairId], comparableControl } : undefined;
          const makeRow = (phase, index) => {
            const rawRowId = `${tupleId}-${phase === 'warmup' ? `W${index}` : `T${index}`}`;
            const valueNs = 1000 + Number(row.shortId.slice(1)) * 100 + size + index + (phase === 'measured' ? 10 : 0);
            return {
              rawRowId, tupleId, rowId: `${row.shortId}-S${size}-${metric}-${controlToken}`, workloadId: row.id, metric,
              scenario: row.domain, layer: row.layer, executionMode: row.executionMode, fixture: row.fixture, size, control, tupleKey,
              sourceRevision, environment, resultClass, ...(resultClassInstanceId ? { resultClassInstanceId } : {}), artifactId: 'raw', rawRowLink: `raw-rows.json#${rawRowId}`,
              phase, ...(phase === 'warmup' ? { warmupIndex: index } : { trialIndex: index }), observation: { state: 'available', valueNs },
              calibration: { state: 'calibrated', timerReliable: true, durationNs: valueNs, attempts: 1, policy: 'bounded-adaptive' },
              pendingState: { state: 'available', hasPendingWork: false, batchDepth: 0, beforeAfterStatePreserved: true, pending_queue_depth: 'unavailable' },
              ...(pairId ? { pairId, ...(row.comparison_group ? { comparisonGroup: row.comparison_group } : {}), pairingTuple } : {}),
              ...(pairExecutionFor(row, pairId, size, metric, control, phase, index, tupleKey) ? { pairExecution: pairExecutionFor(row, pairId, size, metric, control, phase, index, tupleKey) } : {}),
            };
          };
          rawRows.push(makeRow('warmup', 1), makeRow('warmup', 2));
          for (let trialIndex = 1; trialIndex <= 10; trialIndex += 1) rawRows.push(makeRow('measured', trialIndex));
          const measured = rawRows.filter((candidate) => candidate.tupleId === tupleId && candidate.phase === 'measured');
          summaries.push({
            summaryId: `${tupleId}-summary`, tupleId, workloadId: row.id, metric, resultClass, ...(resultClassInstanceId ? { resultClassInstanceId } : {}), sourceRevision, environment,
            rowId: `${row.shortId}-S${size}-${metric}-${controlToken}`, scenario: row.domain, layer: row.layer, executionMode: row.executionMode, fixture: row.fixture, size, control, tupleKey,
            artifactId: 'summaries', summaryLink: `summaries.json#${tupleId}-summary`, rawRowIds: measured.map((candidate) => candidate.rawRowId), p95InputRawRowIds: measured.map((candidate) => candidate.rawRowId),
            p95: { valueNs: Math.max(...measured.map((candidate) => candidate.observation.valueNs)) }, thresholdClaim: false,
            ...(row.boundaries?.throughputDenominators?.length ? { throughput: { completedOperationCount: 2, formula: 'completedOperationCount / sameTrialDuration', denominatorMetric: row.boundaries.throughputDenominators[0] } } : {}),
          });
        }
      }
    }
  }
  const pendingObservations = matrix.authoritativeObservation.tuples.map((tuple) => {
    const [, size, state, depth] = /^M56-S04-S(16|64|256)-(IDLE|PENDING)-BD(0|1|2)$/.exec(tuple.id);
    return { tupleId: tuple.id, state: 'available', hasPendingWork: state === 'PENDING', batchDepth: Number(depth), beforeAfterStatePreserved: true, pending_queue_depth: 'unavailable', sourceRevision, environment, artifactId: 'pending', observationLink: `pending-observations.json#${tuple.id}` };
  });
  const pairings = [];
  const pairIds = new Set();
  for (const row of matrix.rows.filter((candidate) => candidate.pairedRowIds?.length === 1)) {
    const pairId = pairIdFor(row);
    if (pairIds.has(pairId)) continue;
    pairIds.add(pairId);
    const [firstShortId, secondShortId] = pairId.split('/');
    const first = frozen(firstShortId);
    const second = frozen(secondShortId);
    pairings.push(pairId === 'W08/W09'
      ? { pairId, workloadIds: [first.id, second.id], comparison_group: first.comparison_group, exactOrder: `oddMeasuredTrial: ${first.reset.oddMeasuredTrial.join(' → ')}; evenMeasuredTrial: ${first.reset.evenMeasuredTrial.join(' → ')}`, members: { W08: { comparison_group: first.comparison_group, fixture_tuple: first.fixture_tuple, reset: first.reset }, W09: { comparison_group: second.comparison_group, fixture_tuple: second.fixture_tuple, reset: second.reset } } }
      : { pairId, workloadIds: [first.id, second.id], order: { oddMeasuredTrial: [firstShortId, secondShortId], evenMeasuredTrial: [secondShortId, firstShortId] } });
  }
  pairings.push({ pairId: 'W14/W15/W16', workloadIds: ['M56-F07-W14', 'M56-F07-W15', 'M56-F07-W16'], triad: frozen('W14').triad, members: Object.fromEntries(['W14', 'W15', 'W16'].map((shortId) => { const row = frozen(shortId); return [shortId, { comparison_group: row.comparison_group, fixture_tuple: row.fixture_tuple, reset: row.reset, triad: row.triad }]; })) });
  const gateBench = { gateId: 'V-BENCH', command: 'node scripts/validate_benchmark_results.mjs candidate.json', resultPath: 'candidate.json', exitStatus: 0, observed: true, sourceRevision, artifactId: 'gate-bench', observedOutput: { status: 'pass', gateId: 'V-BENCH', command: 'node scripts/validate_benchmark_results.mjs candidate.json', resultPath: 'candidate.json', sourceRevision, exitStatus: 0 } };
  const gateDom = { gateId: 'V-DOM-BENCH', command: 'node scripts/validate_dom_benchmark_results.mjs candidate.json', resultPath: 'candidate.json', exitStatus: 0, observed: true, sourceRevision, artifactId: 'gate-dom', observedOutput: { status: 'pass', gateId: 'V-DOM-BENCH', command: 'node scripts/validate_dom_benchmark_results.mjs candidate.json', resultPath: 'candidate.json', sourceRevision, exitStatus: 0 } };
  const rawArtifactContents = JSON.stringify({ schemaVersion: 1, artifactType: 'runtime-raw-rows', sourceRevision, rawRows });
  const summaryArtifactContents = JSON.stringify({ schemaVersion: 1, artifactType: 'runtime-summaries', sourceRevision, summaries });
  const pendingArtifactContents = JSON.stringify({ schemaVersion: 1, artifactType: 'authoritative-observations', sourceRevision, observations: pendingObservations });
  const gateBenchContents = JSON.stringify({ schemaVersion: 1, artifactType: 'regression-gate', gate: gateBench, observedOutput: gateBench.observedOutput });
  const gateDomContents = JSON.stringify({ schemaVersion: 1, artifactType: 'regression-gate', gate: gateDom, observedOutput: gateDom.observedOutput });
  writeFileSync(path.join(candidateRoot, 'raw-rows.json'), rawArtifactContents); writeFileSync(path.join(candidateRoot, 'summaries.json'), summaryArtifactContents); writeFileSync(path.join(candidateRoot, 'pending-observations.json'), pendingArtifactContents); writeFileSync(path.join(candidateRoot, 'gate-bench.json'), gateBenchContents); writeFileSync(path.join(candidateRoot, 'gate-dom.json'), gateDomContents);
  const artifacts = [
    { artifactId: 'raw', path: 'raw-rows.json', sha256: sha256(rawArtifactContents), role: 'runtime-raw-rows' }, { artifactId: 'summaries', path: 'summaries.json', sha256: sha256(summaryArtifactContents), role: 'runtime-summaries' },
    { artifactId: 'pending', path: 'pending-observations.json', sha256: sha256(pendingArtifactContents), role: 'authoritative-observations' }, { artifactId: 'gate-bench', path: 'gate-bench.json', sha256: sha256(gateBenchContents), role: 'regression-gate' }, { artifactId: 'gate-dom', path: 'gate-dom.json', sha256: sha256(gateDomContents), role: 'regression-gate' },
  ];
  const w08 = frozen('W08'); const w09 = frozen('W09');
  return {
    schemaVersion: 1,
    schema: 'M56-CANDIDATE-BUNDLE/v1',
    candidateId: 'candidate-shape-test',
    candidateIdentity: {
      sourceRevision,
      environment,
      toolchain,
      command: 'node candidate-harness --m56-05',
      externalCandidateIdentity: 'https://github.com/MaduroLabs/ruseact/pull/84#candidate-shape-test',
    },
    artifacts,
    rawRows,
    summaries,
    pairings,
    val08: {
      pairId: 'W08/W09',
      workloadIds: [w08.id, w09.id],
      tupleIds: rawRows.filter((row) => row.phase === 'measured' && ['M56-F07-W08', 'M56-F07-W09'].includes(row.workloadId)).map((row) => row.tupleId).filter((tupleId, index, list) => list.indexOf(tupleId) === index).sort(),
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
    pendingObservations,
    regressionGateOutputs: [gateBench, gateDom],
  };
}

function clone(value) {
  return structuredClone(value);
}

function refreshArtifact(candidateRoot, bundle, artifactId) {
  const artifact = bundle.artifacts.find((entry) => entry.artifactId === artifactId);
  let payload;
  if (artifactId === 'raw') payload = { schemaVersion: 1, artifactType: 'runtime-raw-rows', sourceRevision, rawRows: bundle.rawRows };
  else if (artifactId === 'summaries') payload = { schemaVersion: 1, artifactType: 'runtime-summaries', sourceRevision, summaries: bundle.summaries };
  else if (artifactId === 'pending') payload = { schemaVersion: 1, artifactType: 'authoritative-observations', sourceRevision, observations: bundle.pendingObservations };
  else throw new Error(`unsupported test artifact ${artifactId}`);
  const contents = JSON.stringify(payload);
  writeFileSync(path.join(candidateRoot, artifact.path), contents);
  artifact.sha256 = sha256(contents);
}

function refreshGateArtifacts(candidateRoot, bundle) {
  for (const gate of bundle.regressionGateOutputs) {
    const artifact = bundle.artifacts.find((entry) => entry.artifactId === gate.artifactId);
    const contents = JSON.stringify({ schemaVersion: 1, artifactType: 'regression-gate', gate, observedOutput: gate.observedOutput });
    writeFileSync(path.join(candidateRoot, artifact.path), contents);
    artifact.sha256 = sha256(contents);
  }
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
  const w08NotifyTuple = baseline.rawRows.find((row) => row.workloadId === 'M56-F07-W08' && row.size === 16 && row.metric === 'M56-NOTIFY-FLUSH').tupleId;
  const w09NotifyTuple = baseline.rawRows.find((row) => row.workloadId === 'M56-F07-W09' && row.size === 16 && row.metric === 'M56-NOTIFY-FLUSH').tupleId;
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

  const payloadMismatch = clone(baseline);
  const payloadBytes = JSON.stringify({ schemaVersion: 1, artifactType: 'runtime-raw-rows', sourceRevision, rawRows: [] });
  writeFileSync(path.join(candidateRoot, 'raw-rows.json'), payloadBytes);
  payloadMismatch.artifacts.find((artifact) => artifact.artifactId === 'raw').sha256 = sha256(payloadBytes);
  assertOutcome('parsed raw artifact anchor mismatch', candidateRoot, payloadMismatch, 2, 'M56-E-PROVENANCE');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const orphanRawPayload = clone(baseline);
  const orphanRawBytes = JSON.parse(readFileSync(path.join(candidateRoot, 'raw-rows.json'), 'utf8'));
  orphanRawBytes.rawRows.push({ ...baseline.rawRows[0], rawRowId: 'orphan-hidden-raw-row' });
  const orphanRawContents = JSON.stringify(orphanRawBytes);
  writeFileSync(path.join(candidateRoot, 'raw-rows.json'), orphanRawContents);
  orphanRawPayload.artifacts.find((artifact) => artifact.artifactId === 'raw').sha256 = sha256(orphanRawContents);
  assertOutcome('orphan raw artifact payload', candidateRoot, orphanRawPayload, 2, 'M56-E-PROVENANCE');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const duplicateSummaryPayload = clone(baseline);
  const duplicateSummaryBytes = JSON.parse(readFileSync(path.join(candidateRoot, 'summaries.json'), 'utf8'));
  duplicateSummaryBytes.summaries.push({ ...duplicateSummaryBytes.summaries[0] });
  const duplicateSummaryContents = JSON.stringify(duplicateSummaryBytes);
  writeFileSync(path.join(candidateRoot, 'summaries.json'), duplicateSummaryContents);
  duplicateSummaryPayload.artifacts.find((artifact) => artifact.artifactId === 'summaries').sha256 = sha256(duplicateSummaryContents);
  assertOutcome('duplicate summary artifact payload', candidateRoot, duplicateSummaryPayload, 2, 'M56-E-PROVENANCE');
  refreshArtifact(candidateRoot, baseline, 'summaries');

  const contradictoryP95 = clone(baseline);
  contradictoryP95.summaries[0].p95.state = 'unavailable';
  refreshArtifact(candidateRoot, contradictoryP95, 'summaries');
  assertOutcome('contradictory p95 availability', candidateRoot, contradictoryP95, 2, 'M56-E-SUMMARY');
  refreshArtifact(candidateRoot, baseline, 'summaries');

  const unrelatedGateCommand = clone(baseline);
  for (const gate of unrelatedGateCommand.regressionGateOutputs) {
    gate.command = 'true';
    gate.observedOutput.command = 'true';
  }
  refreshGateArtifacts(candidateRoot, unrelatedGateCommand);
  assertOutcome('unrelated regression gate command', candidateRoot, unrelatedGateCommand, 2, 'M56-E-GATE');
  refreshGateArtifacts(candidateRoot, baseline);

  const samePrefixGateCommand = clone(baseline);
  samePrefixGateCommand.regressionGateOutputs[0].command = 'node scripts/validate_benchmark_results.mjs.fake candidate.json';
  samePrefixGateCommand.regressionGateOutputs[0].observedOutput.command = samePrefixGateCommand.regressionGateOutputs[0].command;
  refreshGateArtifacts(candidateRoot, samePrefixGateCommand);
  assertOutcome('same-prefix alternate gate executable', candidateRoot, samePrefixGateCommand, 2, 'M56-E-GATE');
  refreshGateArtifacts(candidateRoot, baseline);

  const missingGateResultArgument = clone(baseline);
  missingGateResultArgument.regressionGateOutputs[0].command = 'node scripts/validate_benchmark_results.mjs';
  missingGateResultArgument.regressionGateOutputs[0].observedOutput.command = missingGateResultArgument.regressionGateOutputs[0].command;
  refreshGateArtifacts(candidateRoot, missingGateResultArgument);
  assertOutcome('missing gate result-file argument', candidateRoot, missingGateResultArgument, 2, 'M56-E-GATE');
  refreshGateArtifacts(candidateRoot, baseline);

  const zeroDuration = clone(baseline);
  zeroDuration.rawRows[0].observation.valueNs = 0;
  zeroDuration.rawRows[0].calibration.durationNs = 0;
  assertOutcome('zero duration is rejected', candidateRoot, zeroDuration, 2, 'M56-E-TRIALS');

  const missingCalibration = clone(baseline);
  delete missingCalibration.rawRows[0].calibration;
  assertOutcome('missing calibration is rejected', candidateRoot, missingCalibration, 2, 'M56-E-TRIALS');

  const missingPending = clone(baseline);
  delete missingPending.rawRows[0].pendingState;
  assertOutcome('missing pending observation is rejected', candidateRoot, missingPending, 2, 'M56-E-PENDING');

  const fabricatedPendingQueueDepth = clone(baseline);
  fabricatedPendingQueueDepth.rawRows[0].pendingState.pending_queue_depth = 7;
  refreshArtifact(candidateRoot, fabricatedPendingQueueDepth, 'raw');
  assertOutcome('fabricated pending queue depth is rejected', candidateRoot, fabricatedPendingQueueDepth, 2, 'M56-E-PENDING');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const unavailablePending = clone(baseline);
  unavailablePending.rawRows[0].pendingState = { state: 'unavailable', reason: 'pending hook unavailable in test shape', escalationId: 'TEST-PENDING-01' };
  unavailablePending.summaries = [];
  refreshArtifact(candidateRoot, unavailablePending, 'raw');
  refreshArtifact(candidateRoot, unavailablePending, 'summaries');
  assertOutcome('unavailable required pending observation is blocked', candidateRoot, unavailablePending, 3, 'M56-B-OBSERVATION');
  refreshArtifact(candidateRoot, baseline, 'raw');
  refreshArtifact(candidateRoot, baseline, 'summaries');

  const missingAuthoritativeObservation = clone(baseline);
  missingAuthoritativeObservation.pendingObservations = missingAuthoritativeObservation.pendingObservations.slice(1);
  refreshArtifact(candidateRoot, missingAuthoritativeObservation, 'pending');
  assertOutcome('missing authoritative observation coverage', candidateRoot, missingAuthoritativeObservation, 2, 'M56-E-PENDING');
  refreshArtifact(candidateRoot, baseline, 'pending');

  const contradictoryAuthoritativeObservation = clone(baseline);
  const idleObservation = contradictoryAuthoritativeObservation.pendingObservations.find((observation) => observation.tupleId === 'M56-S04-S16-IDLE-BD0');
  idleObservation.hasPendingWork = true;
  refreshArtifact(candidateRoot, contradictoryAuthoritativeObservation, 'pending');
  assertOutcome('contradictory authoritative quiescence', candidateRoot, contradictoryAuthoritativeObservation, 2, 'M56-E-PENDING');
  refreshArtifact(candidateRoot, baseline, 'pending');

  const unavailableAuthoritativeObservation = clone(baseline);
  const unavailableAuthoritative = unavailableAuthoritativeObservation.pendingObservations.find((observation) => observation.tupleId === 'M56-S04-S16-IDLE-BD0');
  delete unavailableAuthoritative.hasPendingWork;
  delete unavailableAuthoritative.batchDepth;
  delete unavailableAuthoritative.beforeAfterStatePreserved;
  unavailableAuthoritative.state = 'unavailable';
  unavailableAuthoritative.reason = 'authoritative work-state hook unavailable in test shape';
  unavailableAuthoritative.escalationId = 'TEST-PENDING-OBS-01';
  unavailableAuthoritativeObservation.summaries = [];
  refreshArtifact(candidateRoot, unavailableAuthoritativeObservation, 'pending');
  refreshArtifact(candidateRoot, unavailableAuthoritativeObservation, 'summaries');
  assertOutcome('unavailable authoritative observation without summary', candidateRoot, unavailableAuthoritativeObservation, 3, 'M56-B-OBSERVATION');
  refreshArtifact(candidateRoot, baseline, 'pending');
  refreshArtifact(candidateRoot, baseline, 'summaries');

  const fixtureOracle = clone(baseline);
  fixtureOracle.expectedOutcome = 'accepted';
  assertOutcome('fixture expected-output oracle', candidateRoot, fixtureOracle, 2, 'M56-E-SCHEMA');

  const nestedFixtureOracle = clone(baseline);
  nestedFixtureOracle.rawRows[0].expectedCode = 'M56-E-SCHEMA';
  assertOutcome('nested fixture expected-output oracle', candidateRoot, nestedFixtureOracle, 2, 'M56-E-SCHEMA');

  const missingWarmup = clone(baseline);
  missingWarmup.rawRows = missingWarmup.rawRows.filter((row) => !(row.tupleId === w08NotifyTuple && row.phase === 'warmup' && row.warmupIndex === 2));
  assertOutcome('missing warmup', candidateRoot, missingWarmup, 2, 'M56-E-TRIALS');

  const missingRuntimeCoverage = clone(baseline);
  missingRuntimeCoverage.rawRows = missingRuntimeCoverage.rawRows.filter((row) => row.tupleId !== w08NotifyTuple);
  refreshArtifact(candidateRoot, missingRuntimeCoverage, 'raw');
  assertOutcome('missing required runtime coverage', candidateRoot, missingRuntimeCoverage, 2, 'M56-E-IDENTITY');
  refreshArtifact(candidateRoot, baseline, 'raw');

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

  const missingSummary = clone(baseline);
  missingSummary.summaries = missingSummary.summaries.filter((summary) => summary.tupleId !== w09NotifyTuple);
  refreshArtifact(candidateRoot, missingSummary, 'summaries');
  assertOutcome('missing summary uses declared rejection code', candidateRoot, missingSummary, 2, 'M56-E-SUMMARY');
  refreshArtifact(candidateRoot, baseline, 'summaries');

  const summaryTupleMismatch = clone(baseline);
  summaryTupleMismatch.summaries[0].size = 64;
  refreshArtifact(candidateRoot, summaryTupleMismatch, 'summaries');
  assertOutcome('summary full tuple identity', candidateRoot, summaryTupleMismatch, 2, 'M56-E-SUMMARY');
  refreshArtifact(candidateRoot, baseline, 'summaries');

  const wrongPairing = clone(baseline);
  wrongPairing.pairings.find((pairing) => pairing.pairId === 'W08/W09').exactOrder = 'oddMeasuredTrial: reset → W08 → reset → W08; evenMeasuredTrial: reset → W09 → reset → W08';
  assertOutcome('pairing order mismatch', candidateRoot, wrongPairing, 2, 'M56-E-PAIRING');

  const mismatchedComparableTuple = clone(baseline);
  for (const row of mismatchedComparableTuple.rawRows.filter((candidate) => candidate.workloadId === 'M56-F07-W09' && candidate.size === 16 && candidate.metric === 'M56-NOTIFY-FLUSH')) row.pairingTuple.size = 64;
  refreshArtifact(candidateRoot, mismatchedComparableTuple, 'raw');
  assertOutcome('paired comparable tuple size mismatch', candidateRoot, mismatchedComparableTuple, 2, 'M56-E-PAIRING');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const missingCheckpointEvidence = clone(baseline);
  for (const row of missingCheckpointEvidence.rawRows.filter((candidate) => candidate.workloadId === 'M56-F07-W16' && candidate.phase === 'measured')) delete row.pairExecution.checkpointEvidence;
  refreshArtifact(candidateRoot, missingCheckpointEvidence, 'raw');
  assertOutcome('missing triad checkpoint evidence', candidateRoot, missingCheckpointEvidence, 2, 'M56-E-PAIRING');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const wrongBatchWidthPairOrder = clone(baseline);
  for (const row of wrongBatchWidthPairOrder.rawRows.filter((candidate) => candidate.workloadId === 'M56-F07-W05' && candidate.size === 16 && candidate.control.batchWidth === 16 && candidate.phase === 'measured')) row.pairExecution.executionOrder = ['reset', 'W05', 'reset', 'W05'];
  refreshArtifact(candidateRoot, wrongBatchWidthPairOrder, 'raw');
  assertOutcome('paired batch-width group is individually checked', candidateRoot, wrongBatchWidthPairOrder, 2, 'M56-E-PAIRING');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const mismatchedFailurePosition = clone(baseline);
  for (const row of mismatchedFailurePosition.rawRows.filter((candidate) => candidate.workloadId === 'M56-F07-W13')) row.control.failingBindingPosition = 'different-position';
  refreshArtifact(candidateRoot, mismatchedFailurePosition, 'raw');
  assertOutcome('W12/W13 failing position is comparable', candidateRoot, mismatchedFailurePosition, 2, 'M56-E-PAIRING');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const wrongTrialTwoFailurePosition = clone(baseline);
  const wrongFailureRows = wrongTrialTwoFailurePosition.rawRows.filter((candidate) => ['M56-F07-W12', 'M56-F07-W13'].includes(candidate.workloadId) && candidate.phase === 'measured' && candidate.trialIndex === 2);
  for (const row of wrongFailureRows) {
    row.pairingTuple = { ...row.pairingTuple, comparableControl: { ...row.pairingTuple.comparableControl, failingBindingPosition: 999 } };
    const baselineRow = baseline.rawRows.find((candidate) => candidate.rawRowId === row.rawRowId);
    assert.deepEqual(row.control, baselineRow.control, 'W12/W13 trial-2 mutation changes row.control');
    assert.notStrictEqual(row.pairingTuple, baselineRow.pairingTuple, 'W12/W13 trial-2 pairingTuple is not independent');
    assert.notStrictEqual(row.pairingTuple.comparableControl, baselineRow.pairingTuple.comparableControl, 'W12/W13 trial-2 comparableControl is not independent');
  }
  for (const row of wrongTrialTwoFailurePosition.rawRows.filter((candidate) => !wrongFailureRows.includes(candidate))) {
    const baselineRow = baseline.rawRows.find((candidate) => candidate.rawRowId === row.rawRowId);
    assert.deepEqual(row.control, baselineRow.control, 'W12/W13 non-target control changed');
    assert.deepEqual(row.pairingTuple, baselineRow.pairingTuple, 'W12/W13 non-target pairing tuple changed');
  }
  refreshArtifact(candidateRoot, wrongTrialTwoFailurePosition, 'raw');
  assertOutcome('W12/W13 trial-2 comparable control binds to frozen rows', candidateRoot, wrongTrialTwoFailurePosition, 2, 'M56-E-PAIRING');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const wrongPendingControl = clone(baseline);
  const wrongPendingRows = wrongPendingControl.rawRows.filter((candidate) => ['M56-F07-W10', 'M56-F07-W11'].includes(candidate.workloadId) && candidate.phase === 'measured' && candidate.trialIndex === 2);
  for (const row of wrongPendingRows) {
    row.pairingTuple = { ...row.pairingTuple, comparableControl: { ...row.pairingTuple.comparableControl, pendingWork: true } };
    const baselineRow = baseline.rawRows.find((candidate) => candidate.rawRowId === row.rawRowId);
    assert.deepEqual(row.control, baselineRow.control, 'W10/W11 trial-2 mutation changes row.control');
    assert.notStrictEqual(row.pairingTuple, baselineRow.pairingTuple, 'W10/W11 trial-2 pairingTuple is not independent');
    assert.notStrictEqual(row.pairingTuple.comparableControl, baselineRow.pairingTuple.comparableControl, 'W10/W11 trial-2 comparableControl is not independent');
  }
  for (const row of wrongPendingControl.rawRows.filter((candidate) => !wrongPendingRows.includes(candidate))) {
    const baselineRow = baseline.rawRows.find((candidate) => candidate.rawRowId === row.rawRowId);
    assert.deepEqual(row.control, baselineRow.control, 'W10/W11 non-target control changed');
    assert.deepEqual(row.pairingTuple, baselineRow.pairingTuple, 'W10/W11 non-target pairing tuple changed');
  }
  refreshArtifact(candidateRoot, wrongPendingControl, 'raw');
  assertOutcome('W10/W11 pendingWork binds to frozen no-work rows', candidateRoot, wrongPendingControl, 2, 'M56-E-PAIRING');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const bareGateSeparator = clone(baseline);
  bareGateSeparator.regressionGateOutputs[0].command = 'node scripts/validate_benchmark_results.mjs --';
  bareGateSeparator.regressionGateOutputs[0].resultPath = '--';
  bareGateSeparator.regressionGateOutputs[0].observedOutput.command = bareGateSeparator.regressionGateOutputs[0].command;
  bareGateSeparator.regressionGateOutputs[0].observedOutput.resultPath = '--';
  refreshGateArtifacts(candidateRoot, bareGateSeparator);
  assertOutcome('bare gate separator is not an evidence result path', candidateRoot, bareGateSeparator, 2, 'M56-E-GATE');
  refreshGateArtifacts(candidateRoot, baseline);

  const mismatchedTriadTrigger = clone(baseline);
  for (const row of mismatchedTriadTrigger.rawRows.filter((candidate) => candidate.workloadId === 'M56-F07-W14' && candidate.size === 64)) row.control.pauseTrigger = 'different-trigger';
  refreshArtifact(candidateRoot, mismatchedTriadTrigger, 'raw');
  assertOutcome('W14 triad trigger is checkpoint-bound', candidateRoot, mismatchedTriadTrigger, 2, 'M56-E-PAIRING');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const contradictoryRawQuiescence = clone(baseline);
  for (const row of contradictoryRawQuiescence.rawRows.filter((candidate) => candidate.workloadId === 'M56-F07-W08' && candidate.size === 64)) row.pendingState.hasPendingWork = true;
  refreshArtifact(candidateRoot, contradictoryRawQuiescence, 'raw');
  assertOutcome('W08 raw pending state must be final quiescence', candidateRoot, contradictoryRawQuiescence, 2, 'M56-E-VAL08');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const missingPairBinding = clone(baseline);
  missingPairBinding.rawRows[0].pairId = 'W03/W04';
  refreshArtifact(candidateRoot, missingPairBinding, 'raw');
  assertOutcome('missing pair binding uses declared rejection code', candidateRoot, missingPairBinding, 2, 'M56-E-PAIRING');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const mismatchedConcreteWork = clone(baseline);
  for (const row of mismatchedConcreteWork.rawRows.filter((candidate) => candidate.workloadId === 'M56-F07-W09')) {
    row.control.generatedWrites = 999;
    if (row.phase === 'measured') {
      row.pairExecution.declaredWork = 999;
      row.pairExecution.memberWork = 999;
    }
  }
  refreshArtifact(candidateRoot, mismatchedConcreteWork, 'raw');
  assertOutcome('paired concrete work mismatch', candidateRoot, mismatchedConcreteWork, 2, 'M56-E-PAIRING');
  refreshArtifact(candidateRoot, baseline, 'raw');

  const missingVal08 = clone(baseline);
  delete missingVal08.val08;
  assertOutcome('VAL-08 omission', candidateRoot, missingVal08, 2, 'M56-E-VAL08');

  const nestedSelfSha = clone(baseline);
  nestedSelfSha.rawRows[0].containingDocumentationSha = 'self-reference';
  assertOutcome('nested self SHA is rejected', candidateRoot, nestedSelfSha, 2, 'M56-E-SCHEMA');

  const arbitraryProvenance = clone(baseline);
  arbitraryProvenance.candidateIdentity.sourceRevision = 'banana';
  arbitraryProvenance.candidateIdentity.toolchain.node = 'not-a-version';
  assertOutcome('arbitrary candidate provenance is rejected', candidateRoot, arbitraryProvenance, 2, 'M56-E-PROVENANCE');

  const wrongPinnedToolchain = clone(baseline);
  wrongPinnedToolchain.candidateIdentity.toolchain = { node: '1.2.3', pnpm: '1.2.3', rust: '1.2.3', wasmBindgen: '1.2.3' };
  assertOutcome('unbound pinned toolchain is rejected', candidateRoot, wrongPinnedToolchain, 2, 'M56-E-PROVENANCE');

  const unknownGate = clone(baseline);
  unknownGate.regressionGateOutputs[0].gateId = 'V-UNKNOWN';
  assertOutcome('unknown regression gate is rejected', candidateRoot, unknownGate, 2, 'M56-E-GATE');

  assertOutcome('W15/W16 per-instance result classes', candidateRoot, baseline, 0, null);
  const wrongInstanceSize = clone(baseline);
  for (const row of wrongInstanceSize.rawRows.filter((candidate) => candidate.workloadId === 'M56-F07-W15' && candidate.size === 16)) row.resultClassInstanceId = 'M56-F07-W15-S64-ACCEPT';
  assertOutcome('per-instance class is bound to size', candidateRoot, wrongInstanceSize, 2, 'M56-E-CLASS');

  const unavailableClock = clone(baseline);
  const unavailableRow = unavailableClock.rawRows.find((row) => row.tupleId === w08NotifyTuple && row.phase === 'measured' && row.trialIndex === 1);
  unavailableRow.observation = { state: 'unavailable', availabilityClass: 'clock', reason: 'clock unavailable in test shape', escalationId: 'TEST-CLOCK-01' };
  unavailableRow.calibration = { state: 'unavailable', reason: 'clock unavailable in test shape', escalationId: 'TEST-CLOCK-01' };
  unavailableClock.summaries = unavailableClock.summaries.filter((summary) => summary.tupleId !== w08NotifyTuple);
  refreshArtifact(candidateRoot, unavailableClock, 'raw');
  refreshArtifact(candidateRoot, unavailableClock, 'summaries');
  assertOutcome('honest unavailable clock', candidateRoot, unavailableClock, 3, 'M56-B-CLOCK');

  const malformedUnavailable = clone(baseline);
  const malformedUnavailableRow = malformedUnavailable.rawRows.find((row) => row.tupleId === w08NotifyTuple && row.phase === 'measured' && row.trialIndex === 1);
  malformedUnavailableRow.observation = { state: 'unavailable' };
  malformedUnavailable.summaries = malformedUnavailable.summaries.filter((summary) => summary.tupleId !== w08NotifyTuple);
  refreshArtifact(candidateRoot, malformedUnavailable, 'raw');
  refreshArtifact(candidateRoot, malformedUnavailable, 'summaries');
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
