#!/usr/bin/env node

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCandidateBundle } from './validate_m56_evidence.mjs';
import {
  SYNTHETIC_SCHEMA,
  buildSyntheticPlan,
  createSyntheticDriver,
  runSyntheticHarness,
} from './m56_runtime_harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(root, 'docs/m5.6-evidence-manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const harnessPath = path.join(root, 'scripts/m56_runtime_harness.mjs');
const manifestParent = mkdtempSync(path.join(os.tmpdir(), 'ruseact-m56-harness-'));
const manifestRoot = path.join(manifestParent, 'output');
const secondParent = mkdtempSync(path.join(os.tmpdir(), 'ruseact-m56-harness-second-'));
const secondRoot = path.join(secondParent, 'output');
const cliParent = mkdtempSync(path.join(os.tmpdir(), 'ruseact-m56-harness-cli-'));
const cliRoot = path.join(cliParent, 'output');

function digest(contents) {
  return createHash('sha256').update(contents).digest('hex');
}

function rowsFor(report, tupleId) {
  return report.rawRows.filter((row) => row.tupleId === tupleId);
}

function assertPairExecution(report, pairId, members, size, metric) {
  const rows = report.rawRows.filter((row) => row.phase === 'measured' && row.pairExecution?.executionOrder !== undefined && members.includes(row.shortId) && row.size === size && (metric === undefined || row.metric === metric));
  assert.equal(rows.length, members.length * 10, `${pairId}: measured pair/triad coverage`);
  for (let trial = 1; trial <= 10; trial += 1) {
    const trialRows = rows.filter((row) => row.trialIndex === trial);
    assert.equal(trialRows.length, members.length, `${pairId}: trial ${trial} member count`);
    const expected = members.length === 3
      ? (trial % 2 === 1 ? ['reset', 'W14', 'reset', 'W15', 'reset', 'W16'] : ['reset', 'W14', 'reset', 'W16', 'reset', 'W15'])
      : (trial % 2 === 1 ? ['reset', members[0], 'reset', members[1]] : ['reset', members[1], 'reset', members[0]]);
    for (const row of trialRows) {
      assert.deepEqual(row.pairExecution.executionOrder, expected, `${pairId}: trial ${trial} order`);
      assert.deepEqual(row.pairExecution.resetBoundaries, ['before-first-member', 'between-members', 'after-second-member']);
      assert.deepEqual(row.pairExecution.resetEvidence, {
        beforeFirstMember: true,
        betweenMembers: true,
        afterSecondMember: true,
        baselineId: row.pairExecution.resetEvidence.baselineId,
      });
      assert.equal(typeof row.pairExecution.resetStateId, 'string');
      if (members.length === 3) {
        assert.equal(row.pairExecution.checkpointEvidence.establishedBy, 'W14');
        assert.equal(typeof row.pairExecution.checkpointEvidence.checkpointId, 'string');
        assert.equal(typeof row.pairExecution.checkpointEvidence.cloneId, 'string');
      }
    }
    assert.equal(new Set(trialRows.map((row) => row.pairExecution.resetStateId)).size, 1, `${pairId}: shared reset identity`);
  }
}

const plan = buildSyntheticPlan(manifest);
assert.deepEqual(plan.workloadIds, Array.from({ length: 16 }, (_, index) => `W${String(index + 1).padStart(2, '0')}`));
assert.equal(plan.observationTupleIds.length, 12);
assert.equal(plan.workloadTuples.some((tuple) => tuple.shortId === 'W17'), false, 'W17 must stay out of the synthetic runtime plan');
assert.deepEqual(plan.variantControls.W05.map((control) => control.batchWidth), [1, 16, 64]);
assert.deepEqual(plan.variantControls.W06.map((control) => control.batchWidth), [1, 16, 64]);
assert.deepEqual(plan.variantControls.W07.map((control) => control.observerCount), [0, 1, 2]);

const first = await runSyntheticHarness({ manifest, outputRoot: manifestRoot });
assert.equal(first.exitCode, 0);
assert.equal(first.report.synthetic, true);
assert.equal(first.report.syntheticSchema, SYNTHETIC_SCHEMA);
assert.equal(first.report.runtimeSummaryEligible, false);
assert.equal(Object.hasOwn(first.report, 'candidateIdentity'), false);
assert.equal(first.report.coverage.workloadTupleCount, plan.workloadTuples.length);
assert.equal(first.report.coverage.observationTupleCount, 12);
assert.deepEqual(first.report.coverage.observationTupleIds, plan.observationTupleIds);
assert.equal(first.report.coverage.excludedWorkloadIds.includes('W17'), true);
assert.equal(first.report.cleanup.completed, true);
assert.equal(readdirSync(manifestRoot).includes('m56-candidate-bundle.json'), false, 'synthetic output must not create a candidate bundle');

for (const tuple of [...plan.workloadTuples, ...plan.s04Tuples]) {
  const rows = rowsFor(first.report, tuple.tupleId);
  assert.equal(rows.length, 12, `${tuple.tupleId}: two warmups plus ten measured rows`);
  assert.equal(rows.filter((row) => row.phase === 'warmup').length, 2);
  assert.equal(rows.filter((row) => row.phase === 'measured').length, 10);
  const summary = first.report.summaries.find((entry) => entry.tupleId === tuple.tupleId);
  assert.ok(summary, `${tuple.tupleId}: summary`);
  assert.deepEqual(summary.rawRowIds, rows.filter((row) => row.phase === 'measured').map((row) => row.rawRowId));
  assert.deepEqual(summary.p95InputRawRowIds, summary.rawRowIds);
  assert.equal(summary.p95.state, 'available');
  assert.equal(summary.thresholdClaim, false);
  assert.equal(summary.resultClass, rows[0].resultClass);
}

for (const artifact of first.report.artifacts) {
  const contents = readFileSync(path.join(manifestRoot, artifact.path), 'utf8');
  assert.equal(digest(contents), artifact.sha256, `${artifact.artifactId}: deterministic artifact hash`);
}
assertPairExecution(first.report, 'W08/W09', ['W08', 'W09'], 16, 'M56-NOTIFY-FLUSH');
assertPairExecution(first.report, 'W14/W15/W16', ['W14', 'W15', 'W16'], 16);
for (const observation of first.report.pendingObservations) {
  assert.equal(observation.pending_queue_depth, 'unavailable');
  assert.equal(observation.state, 'available');
  assert.equal(observation.beforeAfterStatePreserved, true);
  assert.equal(observation.artifactId, 'synthetic-authoritative-observations');
  assert.equal(observation.rawRowIds.length, 10);
  assert.equal(observation.observations.length, 10);
  for (const trial of observation.observations) {
    assert.equal(trial.rawRowId !== undefined, true);
    assert.match(trial.observationLink, /^artifacts\/synthetic-authoritative-observations\.json#/);
    assert.equal(typeof trial.before, 'object');
    assert.equal(typeof trial.after, 'object');
  }
}
const observationRows = first.report.rawRows.filter((row) => row.shortId === 'S04');
assert.equal(observationRows.length, 144);
for (const row of observationRows) {
  assert.equal(row.artifactId, 'synthetic-authoritative-observations');
  assert.match(row.rawRowLink, /^artifacts\/synthetic-authoritative-observations\.json#/);
}
const observationArtifact = JSON.parse(readFileSync(path.join(manifestRoot, 'artifacts/synthetic-authoritative-observations.json'), 'utf8'));
assert.equal(observationArtifact.rows.length, observationRows.length);
assert.equal(observationArtifact.observations.length, 12);
const observationPayloadRows = new Map(observationArtifact.rows.map((row) => [row.rawRowId, row]));
for (const observation of observationArtifact.observations) {
  for (const trial of observation.observations) assert.equal(observationPayloadRows.has(trial.rawRowId), true);
}

const occupiedRoot = mkdtempSync(path.join(os.tmpdir(), 'ruseact-m56-harness-occupied-'));
writeFileSync(path.join(occupiedRoot, 'caller-owned.txt'), 'preserve me\n');
await assert.rejects(() => runSyntheticHarness({ manifest, outputRoot: occupiedRoot }), /output directory must (?:be empty|be new)/);
assert.equal(readFileSync(path.join(occupiedRoot, 'caller-owned.txt'), 'utf8'), 'preserve me\n');
rmSync(occupiedRoot, { recursive: true, force: true });

const concurrentParent = mkdtempSync(path.join(os.tmpdir(), 'ruseact-m56-harness-concurrent-'));
const concurrentRoot = path.join(concurrentParent, 'output');
const concurrentRuns = await Promise.allSettled([
  runSyntheticHarness({ manifest, outputRoot: concurrentRoot }),
  runSyntheticHarness({ manifest, outputRoot: concurrentRoot }),
]);
assert.equal(concurrentRuns.filter((entry) => entry.status === 'fulfilled').length, 1);
assert.equal(concurrentRuns.filter((entry) => entry.status === 'rejected').length, 1);
assert.match(concurrentRuns.find((entry) => entry.status === 'rejected').reason.message, /output directory must be new/);
rmSync(concurrentParent, { recursive: true, force: true });

const pairResetTrace = first.report.executionTrace.find((event) => event.type === 'reset' && event.pairId === 'W08/W09' && event.phase === 'measured');
assert.equal(pairResetTrace.groupContext.size, 16);
assert.equal(pairResetTrace.groupContext.metric, 'M56-NOTIFY-FLUSH');
const pairMeasuredRow = first.report.rawRows.find((row) => row.shortId === 'W08' && row.phase === 'measured' && row.size === 16 && row.metric === 'M56-NOTIFY-FLUSH');
assert.equal(pairMeasuredRow.pairExecution.finalResetEvidence.acknowledged, true);

const second = await runSyntheticHarness({ manifest, outputRoot: secondRoot });
assert.equal(readFileSync(path.join(manifestRoot, 'm56-synthetic-harness.json'), 'utf8'), readFileSync(path.join(secondRoot, 'm56-synthetic-harness.json'), 'utf8'), 'synthetic output must be deterministic');

const cli = spawnSync(process.execPath, [harnessPath, '--manifest', manifestPath, '--synthetic-dir', cliRoot], { cwd: root, encoding: 'utf8' });
assert.equal(cli.error, undefined, cli.error?.message);
assert.equal(cli.status, 0, cli.stderr);
assert.equal(JSON.parse(cli.stdout).syntheticSchema, SYNTHETIC_SCHEMA);
assert.equal(readdirSync(cliRoot).includes('m56-candidate-bundle.json'), false, 'CLI synthetic output must not create a candidate bundle');

const malformedDriver = createSyntheticDriver();
const originalMalformedExecute = malformedDriver.execute.bind(malformedDriver);
let malformedSeen = false;
malformedDriver.execute = (tuple) => {
  const result = originalMalformedExecute(tuple);
  if (!malformedSeen) {
    malformedSeen = true;
    delete result.assertions;
  }
  return result;
};
const malformed = await runSyntheticHarness({ manifest, driver: malformedDriver });
assert.equal(malformed.exitCode, 2);
assert.equal(malformed.report.outcome, 'validation_rejection');
assert.equal(malformed.report.code, 'M56-SYNTH-E-OBSERVATION');

const rejectedCleanupDriver = createSyntheticDriver();
let rejectedCleanupCalls = 0;
const originalRejectedCleanup = rejectedCleanupDriver.cleanup.bind(rejectedCleanupDriver);
rejectedCleanupDriver.execute = () => ({});
rejectedCleanupDriver.cleanup = (context) => {
  rejectedCleanupCalls += 1;
  if (context.scope === 'harness-final') throw new Error('synthetic cleanup failure');
  return originalRejectedCleanup(context);
};
const rejectedWithCleanupFailure = await runSyntheticHarness({ manifest, driver: rejectedCleanupDriver });
assert.equal(rejectedWithCleanupFailure.exitCode, 2);
assert.equal(rejectedWithCleanupFailure.report.outcome, 'validation_rejection');
assert.equal(rejectedWithCleanupFailure.report.cleanup.attempted, true);
assert.equal(rejectedWithCleanupFailure.report.cleanup.completed, false);
assert.match(rejectedWithCleanupFailure.report.cleanup.error, /synthetic cleanup failure/);
assert.equal(rejectedCleanupCalls, 1);

const acceptedCleanupFailureDriver = createSyntheticDriver();
acceptedCleanupFailureDriver.cleanup = (context) => {
  if (context.scope === 'harness-final') throw new Error('accepted cleanup failure');
  return { completed: true };
};
const acceptedCleanupParent = mkdtempSync(path.join(os.tmpdir(), 'ruseact-m56-harness-cleanup-'));
const acceptedCleanupRoot = path.join(acceptedCleanupParent, 'output');
const acceptedWithCleanupFailure = await runSyntheticHarness({ manifest, outputRoot: acceptedCleanupRoot, driver: acceptedCleanupFailureDriver });
assert.equal(acceptedWithCleanupFailure.exitCode, 2);
assert.equal(acceptedWithCleanupFailure.report.outcome, 'validation_rejection');
assert.equal(acceptedWithCleanupFailure.report.code, 'M56-SYNTH-E-CLEANUP');
assert.equal(acceptedWithCleanupFailure.report.cleanup.attempted, true);
assert.equal(acceptedWithCleanupFailure.report.cleanup.completed, false);
assert.match(acceptedWithCleanupFailure.report.cleanup.error, /accepted cleanup failure/);
assert.deepEqual(readdirSync(acceptedCleanupParent), []);
rmSync(acceptedCleanupParent, { recursive: true, force: true });

const groupedScopedCleanupDriver = createSyntheticDriver();
let groupedFinalCleanupCalls = 0;
groupedScopedCleanupDriver.cleanup = (context) => {
  if (context.scope === 'harness-final') {
    groupedFinalCleanupCalls += 1;
    return { completed: true };
  }
  if (context.pairId !== undefined) return { completed: false };
  return { completed: true };
};
const groupedScopedCleanup = await runSyntheticHarness({ manifest, driver: groupedScopedCleanupDriver });
assert.equal(groupedScopedCleanup.exitCode, 2);
assert.equal(groupedScopedCleanup.report.outcome, 'validation_rejection');
assert.equal(groupedScopedCleanup.report.code, 'M56-SYNTH-E-CLEANUP');
assert.match(groupedScopedCleanup.report.reason, /scoped cleanup did not complete/);
assert.equal(groupedScopedCleanup.report.cleanup.completed, true);
assert.equal(groupedFinalCleanupCalls, 1);

const standaloneScopedCleanupDriver = createSyntheticDriver();
let standaloneFinalCleanupCalls = 0;
standaloneScopedCleanupDriver.cleanup = (context) => {
  if (context.scope === 'harness-final') {
    standaloneFinalCleanupCalls += 1;
    return { completed: true };
  }
  if (context.tupleId !== undefined) return { completed: false };
  return { completed: true };
};
const standaloneScopedCleanup = await runSyntheticHarness({ manifest, driver: standaloneScopedCleanupDriver });
assert.equal(standaloneScopedCleanup.exitCode, 2);
assert.equal(standaloneScopedCleanup.report.outcome, 'validation_rejection');
assert.equal(standaloneScopedCleanup.report.code, 'M56-SYNTH-E-CLEANUP');
assert.match(standaloneScopedCleanup.report.reason, /scoped cleanup did not complete/);
assert.equal(standaloneScopedCleanup.report.cleanup.completed, true);
assert.equal(standaloneFinalCleanupCalls, 1);

const malformedScopedCleanupDriver = createSyntheticDriver();
malformedScopedCleanupDriver.cleanup = (context) => {
  if (context.scope === 'harness-final') return { completed: true };
  if (context.tupleId !== undefined) return {};
  return { completed: true };
};
const malformedScopedCleanup = await runSyntheticHarness({ manifest, driver: malformedScopedCleanupDriver });
assert.equal(malformedScopedCleanup.exitCode, 2);
assert.equal(malformedScopedCleanup.report.code, 'M56-SYNTH-E-CLEANUP');

const unavailableDriver = createSyntheticDriver();
const originalUnavailableExecute = unavailableDriver.execute.bind(unavailableDriver);
let unavailableSeen = false;
unavailableDriver.execute = (tuple) => {
  if (!unavailableSeen) {
    unavailableSeen = true;
    return { availability: 'unavailable', reason: 'synthetic clock unavailable', escalationId: 'M56-SYNTH-B-CLOCK' };
  }
  return originalUnavailableExecute(tuple);
};
const unavailable = await runSyntheticHarness({ manifest, driver: unavailableDriver });
assert.equal(unavailable.exitCode, 3);
assert.equal(unavailable.report.outcome, 'blocked');
assert.equal(unavailable.report.code, 'M56-SYNTH-B-OBSERVATION');
assert.equal(unavailable.report.cleanup.attempted, true);
assert.equal(unavailable.report.cleanup.completed, true);

const blockedCleanupFailureDriver = createSyntheticDriver();
blockedCleanupFailureDriver.execute = () => ({ availability: 'unavailable', reason: 'synthetic clock unavailable', escalationId: 'M56-SYNTH-B-CLOCK' });
blockedCleanupFailureDriver.cleanup = (context) => {
  if (context.scope === 'harness-final') throw new Error('blocked cleanup failure');
  return { completed: true };
};
const blockedWithCleanupFailure = await runSyntheticHarness({ manifest, driver: blockedCleanupFailureDriver });
assert.equal(blockedWithCleanupFailure.exitCode, 3);
assert.equal(blockedWithCleanupFailure.report.outcome, 'blocked');
assert.equal(blockedWithCleanupFailure.report.code, 'M56-SYNTH-B-OBSERVATION');
assert.equal(blockedWithCleanupFailure.report.cleanup.completed, false);
assert.match(blockedWithCleanupFailure.report.cleanup.error, /blocked cleanup failure/);

const contradictoryObservationDriver = createSyntheticDriver();
const originalContradictoryExecute = contradictoryObservationDriver.execute.bind(contradictoryObservationDriver);
let contradictoryObservationSeen = false;
contradictoryObservationDriver.execute = (tuple) => {
  const result = originalContradictoryExecute(tuple);
  if (tuple.kind === 'observation' && !contradictoryObservationSeen) {
    contradictoryObservationSeen = true;
    result.observation.hasPendingWork = !result.observation.before.hasPendingWork;
  }
  return result;
};
const contradictoryObservation = await runSyntheticHarness({ manifest, driver: contradictoryObservationDriver });
assert.equal(contradictoryObservation.exitCode, 2);
assert.equal(contradictoryObservation.report.code, 'M56-SYNTH-E-PENDING');

const unexpectedDriver = createSyntheticDriver();
let unexpectedCleanupCalls = 0;
unexpectedDriver.reset = () => { throw new Error('unexpected synthetic reset failure'); };
unexpectedDriver.cleanup = () => { unexpectedCleanupCalls += 1; return { completed: true }; };
const unexpected = await runSyntheticHarness({ manifest, driver: unexpectedDriver });
assert.equal(unexpected.exitCode, 4);
assert.equal(unexpected.report.outcome, 'validator_error');
assert.equal(unexpected.report.cleanup.attempted, true);
assert.equal(unexpected.report.cleanup.completed, true);
assert.equal(unexpectedCleanupCalls, 1);

const unexpectedCleanupFailureDriver = createSyntheticDriver();
unexpectedCleanupFailureDriver.reset = () => { throw new Error('unexpected synthetic reset failure'); };
unexpectedCleanupFailureDriver.cleanup = (context) => {
  if (context.scope === 'harness-final') throw new Error('unexpected cleanup failure');
  return { completed: true };
};
const unexpectedWithCleanupFailure = await runSyntheticHarness({ manifest, driver: unexpectedCleanupFailureDriver });
assert.equal(unexpectedWithCleanupFailure.exitCode, 4);
assert.equal(unexpectedWithCleanupFailure.report.outcome, 'validator_error');
assert.equal(unexpectedWithCleanupFailure.report.cleanup.completed, false);
assert.match(unexpectedWithCleanupFailure.report.cleanup.error, /unexpected cleanup failure/);

const mismatchedResetDriver = createSyntheticDriver();
const originalMismatchedReset = mismatchedResetDriver.reset.bind(mismatchedResetDriver);
mismatchedResetDriver.reset = (context) => {
  const result = originalMismatchedReset(context);
  if (context.pairId === 'W08/W09' && context.phase === 'measured' && context.boundary === 'between-members') return { ...result, baselineId: 'synthetic-mismatched-baseline' };
  return result;
};
const mismatchedReset = await runSyntheticHarness({ manifest, driver: mismatchedResetDriver });
assert.equal(mismatchedReset.exitCode, 2);
assert.equal(mismatchedReset.report.code, 'M56-SYNTH-E-RESET');

const unacknowledgedFinalResetDriver = createSyntheticDriver();
const originalUnacknowledgedReset = unacknowledgedFinalResetDriver.reset.bind(unacknowledgedFinalResetDriver);
unacknowledgedFinalResetDriver.reset = (context) => {
  const result = originalUnacknowledgedReset(context);
  if (context.pairId === 'W08/W09' && context.phase === 'measured' && context.boundary === 'after-second-member') return { ...result, acknowledged: false };
  return result;
};
const unacknowledgedFinalReset = await runSyntheticHarness({ manifest, driver: unacknowledgedFinalResetDriver });
assert.equal(unacknowledgedFinalReset.exitCode, 2);
assert.equal(unacknowledgedFinalReset.report.code, 'M56-SYNTH-E-RESET');

const recoveryDriver = createSyntheticDriver();
const originalRecoveryExecute = recoveryDriver.execute.bind(recoveryDriver);
recoveryDriver.execute = (tuple) => {
  const result = originalRecoveryExecute(tuple);
  if (tuple.shortId === 'W15') {
    result.resultClass = 'expected_failure';
    result.resultClassInstanceId = `${tuple.workloadId}-S${tuple.size}-REJECT`;
  }
  return result;
};
const recovery = await runSyntheticHarness({ manifest, driver: recoveryDriver });
assert.equal(recovery.exitCode, 0);
const w15Classes = new Set(recovery.report.rawRows.filter((row) => row.shortId === 'W15' && row.phase === 'measured').map((row) => row.resultClass));
const w16Classes = new Set(recovery.report.rawRows.filter((row) => row.shortId === 'W16' && row.phase === 'measured').map((row) => row.resultClass));
assert.deepEqual([...w15Classes], ['expected_failure']);
assert.deepEqual([...w16Classes], ['timed_success']);
assert.deepEqual(new Set(recovery.report.summaries.filter((summary) => summary.workloadId === 'M56-F07-W15').map((summary) => summary.resultClass)), new Set(['expected_failure']));
assert.deepEqual(new Set(recovery.report.summaries.filter((summary) => summary.workloadId === 'M56-F07-W16').map((summary) => summary.resultClass)), new Set(['timed_success']));

const candidateCheck = runCandidateBundle(manifestPath, manifestRoot, first.report);
assert.equal(candidateCheck.exitCode, 2, 'real candidate validator must reject synthetic harness output');
assert.equal(candidateCheck.output.synthetic, false);
assert.equal(candidateCheck.output.outcome, 'validation_rejection');
await assert.rejects(() => runSyntheticHarness({ manifest, mode: 'candidate' }), /cannot emit real candidate evidence/);

const forbiddenCandidate = spawnSync(process.execPath, [harnessPath, '--candidate'], { cwd: root, encoding: 'utf8' });
assert.equal(forbiddenCandidate.status, 2);
assert.match(forbiddenCandidate.stderr, /intentionally unsupported/);

rmSync(manifestParent, { recursive: true, force: true });
rmSync(secondParent, { recursive: true, force: true });
rmSync(cliParent, { recursive: true, force: true });
console.log(`M56 synthetic harness passed ${plan.workloadTuples.length} workload tuples and ${plan.s04Tuples.length} S04 tuples with deterministic positive, rejection, blocked, reset, summary, provenance, and candidate-separation assertions.`);
