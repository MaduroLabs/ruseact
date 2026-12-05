#!/usr/bin/env node

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SYNTHETIC_SCHEMA = 'M56-SYNTHETIC-HARNESS/v1';
export const SYNTHETIC_SOURCE = 'synthetic-m56-runtime-harness';
export const SYNTHETIC_ENVIRONMENT = 'synthetic-fake-driver';
export const SYNTHETIC_EXIT = Object.freeze({ accepted: 0, validation_rejection: 2, blocked: 3, validator_error: 4 });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKLOAD_IDS = Object.freeze(Array.from({ length: 16 }, (_, index) => `W${String(index + 1).padStart(2, '0')}`));
const TRIAD_ID = 'W14/W15/W16';
const METRIC_BY_SHORT_ID = Object.freeze({
  W10: 'M56-NOOP-SCHED',
  W11: 'M56-NOOP-SCHED',
  W12: 'M56-FAILSTOP-COST',
  W13: 'M56-FAILSTOP-COST',
  W14: 'M56-PAUSED-ESTABLISH',
  W15: 'M56-PAUSED-RECOVERY',
  W16: 'M56-PAUSED-RECOVERY',
});

function clone(value) {
  return structuredClone(value);
}

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(message) {
  throw new Error(`M56 synthetic harness: ${message}`);
}

function pairIdFor(shortId, row) {
  if (['W14', 'W15', 'W16'].includes(shortId)) return TRIAD_ID;
  if (!Array.isArray(row.pairedRowIds) || row.pairedRowIds.length !== 1) return undefined;
  const other = row.pairedRowIds[0].slice(-3);
  return [shortId, other].sort((left, right) => Number(left.slice(1)) - Number(right.slice(1))).join('/');
}

function metricIdsFor(shortId, row) {
  if (Array.isArray(row.metricIds)) return row.metricIds;
  if (typeof row.metricId === 'string') return [row.metricId];
  if (METRIC_BY_SHORT_ID[shortId] !== undefined) return [METRIC_BY_SHORT_ID[shortId]];
  fail(`${shortId} has no metric identity`);
}

function controlVariants(controlValues) {
  let variants = [{}];
  for (const [field, value] of Object.entries(controlValues ?? {})) {
    const values = Array.isArray(value) ? value : [value];
    variants = variants.flatMap((variant) => values.map((next) => ({ ...variant, [field]: next })));
  }
  return variants.length === 0 ? [{}] : variants;
}

function resultClassFor(shortId) {
  if (['W12', 'W13', 'W14'].includes(shortId)) return 'expected_failure';
  return 'timed_success';
}

function allowedResultClasses(shortId) {
  return ['W15', 'W16'].includes(shortId) ? ['timed_success', 'expected_failure'] : [resultClassFor(shortId)];
}

function pairExecutionOrder(pairId, trialIndex) {
  if (pairId === TRIAD_ID) {
    return trialIndex % 2 === 1
      ? ['reset', 'W14', 'reset', 'W15', 'reset', 'W16']
      : ['reset', 'W14', 'reset', 'W16', 'reset', 'W15'];
  }
  const members = pairId.split('/');
  return trialIndex % 2 === 1
    ? ['reset', members[0], 'reset', members[1]]
    : ['reset', members[1], 'reset', members[0]];
}

function pairMembers(pairId) {
  return pairId === TRIAD_ID ? ['W14', 'W15', 'W16'] : pairId.split('/');
}

function validateManifest(manifest) {
  const matrix = manifest?.m56F07WorkloadMatrix;
  if (!isRecord(matrix) || !Array.isArray(matrix.rows)) fail('manifest has no frozen workload matrix');
  const rows = new Map(matrix.rows.map((row) => [row.shortId, row]));
  for (const shortId of WORKLOAD_IDS) if (!rows.has(shortId)) fail(`manifest is missing ${shortId}`);
  if (rows.has('W17')) assert.equal(rows.get('W17').shortId, 'W17');
  const observations = matrix.authoritativeObservation?.tuples;
  if (!Array.isArray(observations) || observations.length !== 12) fail('manifest does not expose exactly twelve S04 tuples');
  return { matrix, rows, observations };
}

export function buildSyntheticPlan(manifest) {
  const { matrix, rows, observations } = validateManifest(manifest);
  const workloadTuples = [];
  for (const shortId of WORKLOAD_IDS) {
    const row = rows.get(shortId);
    const sizes = Array.isArray(row.sizes) && row.sizes.length > 0 ? row.sizes : [null];
    const controls = controlVariants(row.controlValues);
    const pairId = pairIdFor(shortId, row);
    const metrics = metricIdsFor(shortId, row);
    for (const size of sizes) {
      for (const [controlIndex, control] of controls.entries()) {
        for (const metric of metrics) {
          workloadTuples.push({
            kind: 'workload',
            tupleId: `synthetic-${shortId}-S${size ?? 'NA'}-${metric}-C${controlIndex}`,
            shortId,
            workloadId: row.id,
            metric,
            scenario: row.domain,
            layer: row.layer,
            executionMode: row.executionMode,
            fixture: row.fixture,
            size,
            control: clone(control),
            controlIndex,
            pairId,
            resultClass: resultClassFor(shortId),
            allowedResultClasses: allowedResultClasses(shortId),
            comparisonGroup: row.comparison_group ?? null,
            fixtureTuple: row.fixture_tuple ?? null,
            frozenReset: row.reset ?? null,
            frozenTriad: row.triad ?? null,
            assertions: clone(row.assertions ?? []),
          });
        }
      }
    }
  }
  const s04Tuples = observations.map((observation) => ({
    kind: 'observation',
    tupleId: observation.id,
    shortId: 'S04',
    workloadId: matrix.authoritativeObservation.scenarioId,
    metric: matrix.authoritativeObservation.metricId,
    scenario: matrix.authoritativeObservation.domain,
    layer: matrix.authoritativeObservation.layer,
    executionMode: matrix.authoritativeObservation.executionMode,
    fixture: 'authoritative work-state observation',
    size: observation.fixtureSize,
    control: {
      hasPendingWork: observation.expectedObservation.before.hasPendingWork,
      batchDepth: observation.expectedObservation.before.batchDepth,
    },
    controlIndex: 0,
    pairId: undefined,
    resultClass: 'timed_success',
    allowedResultClasses: ['timed_success'],
    expectedObservation: clone(observation.expectedObservation),
    assertions: clone(matrix.authoritativeObservation.assertions),
  }));
  return {
    workloadTuples,
    s04Tuples,
    workloadIds: WORKLOAD_IDS.slice(),
    observationTupleIds: s04Tuples.map((tuple) => tuple.tupleId),
    variantControls: Object.fromEntries(WORKLOAD_IDS.map((shortId) => {
      const row = rows.get(shortId);
      return [shortId, controlVariants(row.controlValues)];
    })),
    frozenPolicy: clone(matrix.sharedPolicy),
  };
}

export function createSyntheticClock() {
  let tick = 0;
  return { now: () => { tick += 1000; return tick; } };
}

export function createSyntheticDriver() {
  return {
    reset(context) {
      return { baselineId: `synthetic-baseline-${context.pairId ?? context.tupleId}`, acknowledged: true };
    },
    execute(tuple) {
      const resultClassInstanceId = ['W15', 'W16'].includes(tuple.shortId)
        ? `${tuple.workloadId}-S${tuple.size}-ACCEPT`
        : undefined;
      const result = {
        resultClass: tuple.resultClass,
        ...(resultClassInstanceId === undefined ? {} : { resultClassInstanceId }),
        assertions: { synthetic: true, declaredAssertions: tuple.assertions },
        completedOperationCount: 1,
      };
      if (tuple.kind === 'observation') {
        result.observation = {
          state: 'available',
          hasPendingWork: tuple.expectedObservation.before.hasPendingWork,
          batchDepth: tuple.expectedObservation.before.batchDepth,
          before: {
            hasPendingWork: tuple.expectedObservation.before.hasPendingWork,
            batchDepth: tuple.expectedObservation.before.batchDepth,
          },
          after: {
            hasPendingWork: tuple.expectedObservation.after.hasPendingWork,
            batchDepth: tuple.expectedObservation.after.batchDepth,
          },
          beforeAfterStatePreserved: true,
          pending_queue_depth: 'unavailable',
        };
      } else if (tuple.shortId === 'W10') {
        result.noOp = { flush_count: 0 };
      } else if (tuple.shortId === 'W11') {
        result.noOp = { flush_count: 1, drained_count: 0, executed_count: 0, skipped_count: 0 };
      } else if (tuple.shortId === 'W12') {
        result.status = 'FAULTED';
      } else if (tuple.shortId === 'W14') {
        result.status = 'PAUSED';
      }
      return result;
    },
    cleanup() {
      return { completed: true };
    },
  };
}

class SyntheticOutcome extends Error {
  constructor(outcome, code, message, details = {}) {
    super(message);
    this.outcome = outcome;
    this.code = code;
    this.details = details;
  }
}

function outcomeReport(error, sourceRevision, environment, cleanup) {
  return {
    synthetic: true,
    syntheticSchema: SYNTHETIC_SCHEMA,
    sourceRevision,
    environment,
    outcome: error.outcome,
    exitCode: SYNTHETIC_EXIT[error.outcome],
    code: error.code,
    runtimeSummaryEligible: false,
    reason: error.message,
    details: error.details,
    cleanup: cleanup ?? { attempted: false, completed: false, reason: 'aborted before synthetic output was written' },
  };
}

function validateDriverResult(tuple, response) {
  if (!isRecord(response)) throw new SyntheticOutcome('validation_rejection', 'M56-SYNTH-E-OBSERVATION', `${tuple.tupleId}: driver record is not an object`);
  if (response.availability === 'unavailable' || response.outcome === 'blocked' || response.observation?.state === 'unavailable') {
    if (typeof response.reason !== 'string' || response.reason.length === 0 || typeof response.escalationId !== 'string' || response.escalationId.length === 0) {
      throw new SyntheticOutcome('validation_rejection', 'M56-SYNTH-E-OBSERVATION', `${tuple.tupleId}: unavailable record needs reason and escalation`);
    }
    throw new SyntheticOutcome('blocked', 'M56-SYNTH-B-OBSERVATION', `${tuple.tupleId}: required observation is unavailable`, { escalationId: response.escalationId });
  }
  if (typeof response.resultClass !== 'string' || !tuple.allowedResultClasses.includes(response.resultClass)) {
    throw new SyntheticOutcome('validation_rejection', 'M56-SYNTH-E-CLASS', `${tuple.tupleId}: result class is malformed or outside the frozen class`, { resultClass: response.resultClass });
  }
  if (!isRecord(response.assertions)) throw new SyntheticOutcome('validation_rejection', 'M56-SYNTH-E-OBSERVATION', `${tuple.tupleId}: supplied assertions are missing`);
  if (tuple.kind === 'observation') {
    const observation = response.observation;
    const before = observation?.before;
    const after = observation?.after;
    if (!isRecord(observation) || observation.state !== 'available' || typeof observation.hasPendingWork !== 'boolean' || !Number.isInteger(observation.batchDepth) || !isRecord(before) || !isRecord(after) || typeof before.hasPendingWork !== 'boolean' || !Number.isInteger(before.batchDepth) || typeof after.hasPendingWork !== 'boolean' || !Number.isInteger(after.batchDepth) || observation.hasPendingWork !== before.hasPendingWork || observation.batchDepth !== before.batchDepth || before.hasPendingWork !== tuple.expectedObservation.before.hasPendingWork || before.batchDepth !== tuple.expectedObservation.before.batchDepth || after.hasPendingWork !== tuple.expectedObservation.after.hasPendingWork || after.batchDepth !== tuple.expectedObservation.after.batchDepth || observation.beforeAfterStatePreserved !== true || observation.pending_queue_depth !== 'unavailable') {
      throw new SyntheticOutcome('validation_rejection', 'M56-SYNTH-E-PENDING', `${tuple.tupleId}: S04 observation contradicts the frozen tuple`);
    }
  }
  return response;
}

async function invoke(driver, method, context) {
  if (typeof driver[method] !== 'function') fail(`driver is missing ${method}()`);
  if (method === 'execute') return await driver[method](context.tuple, context);
  return await driver[method](context);
}

async function requireScopedCleanup(driver, context) {
  let result;
  try {
    result = await invoke(driver, 'cleanup', context);
  } catch (error) {
    throw new SyntheticOutcome('validation_rejection', 'M56-SYNTH-E-CLEANUP', 'scoped cleanup did not complete', { scope: context.pairId !== undefined ? 'group' : 'standalone', cause: String(error) });
  }
  if (!isRecord(result) || result.completed !== true) {
    throw new SyntheticOutcome('validation_rejection', 'M56-SYNTH-E-CLEANUP', 'scoped cleanup did not complete', { scope: context.pairId !== undefined ? 'group' : 'standalone' });
  }
  return result;
}

async function collectOne(tuple, phase, trialIndex, driver, clock, context) {
  const started = clock.now();
  let response;
  try {
    response = await invoke(driver, 'execute', { ...context, tuple, phase, trialIndex });
  } catch (error) {
    throw new SyntheticOutcome('blocked', 'M56-SYNTH-B-DRIVER', `${tuple.tupleId}: driver could not produce a required record`, { cause: String(error) });
  }
  const ended = clock.now();
  const validated = validateDriverResult(tuple, response);
  const valueNs = ended - started;
  if (!Number.isFinite(valueNs) || valueNs <= 0) throw new SyntheticOutcome('validation_rejection', 'M56-SYNTH-E-TIMING', `${tuple.tupleId}: synthetic clock did not produce a positive duration`);
  return { response: validated, valueNs };
}

function rawRow(tuple, phase, index, sample, identity, artifactId, pairExecution) {
  const response = sample.response;
  const rowKey = `${tuple.tupleId}-${phase === 'warmup' ? `warmup-${index}` : `trial-${index}`}`;
  const artifactFilename = artifactId === 'synthetic-authoritative-observations'
    ? 'synthetic-authoritative-observations.json'
    : 'synthetic-raw-rows.json';
  const row = {
    synthetic: true,
    rawRowId: rowKey,
    tupleId: tuple.tupleId,
    workloadId: tuple.kind === 'observation' ? tuple.workloadId : tuple.workloadId,
    rowId: tuple.workloadId,
    shortId: tuple.shortId,
    scenario: tuple.scenario,
    metric: tuple.metric,
    layer: tuple.layer,
    executionMode: tuple.executionMode,
    fixture: tuple.fixture,
    size: tuple.size,
    control: clone(tuple.control),
    phase,
    ...(phase === 'warmup' ? { warmupIndex: index } : { trialIndex: index }),
    observation: { state: 'available', valueNs: sample.valueNs },
    resultClass: response.resultClass,
    ...(response.resultClassInstanceId === undefined ? {} : { resultClassInstanceId: response.resultClassInstanceId }),
    assertions: clone(response.assertions),
    sourceRevision: identity.sourceRevision,
    environment: identity.environment,
    artifactId,
    rawRowLink: `artifacts/${artifactFilename}#${encodeURIComponent(rowKey)}`,
    syntheticSchema: SYNTHETIC_SCHEMA,
  };
  if (tuple.kind === 'observation') row.pendingState = clone(response.observation);
  if (response.noOp !== undefined) row.noOp = clone(response.noOp);
  if (response.status !== undefined) row.status = response.status;
  if (pairExecution !== undefined) row.pairExecution = clone(pairExecution);
  return row;
}

function nearestRank(values, fraction) {
  const ordered = values.slice().sort((left, right) => left - right);
  return ordered[Math.ceil(ordered.length * fraction) - 1];
}

function summaryFor(tuple, rows, identity, artifactId) {
  const measured = rows.filter((row) => row.phase === 'measured').sort((left, right) => left.trialIndex - right.trialIndex);
  assert.equal(measured.length, 10, `${tuple.tupleId}: summary requires ten measured rows`);
  const rawRowIds = measured.map((row) => row.rawRowId);
  const values = measured.map((row) => row.observation.valueNs);
  const summaryId = `${tuple.tupleId}-summary`;
  const summary = {
    synthetic: true,
    summaryId,
    tupleId: tuple.tupleId,
    workloadId: tuple.workloadId,
    metric: tuple.metric,
    scenario: tuple.scenario,
    layer: tuple.layer,
    executionMode: tuple.executionMode,
    fixture: tuple.fixture,
    size: tuple.size,
    control: clone(tuple.control),
    resultClass: measured[0].resultClass,
    ...(measured[0].resultClassInstanceId === undefined ? {} : { resultClassInstanceId: measured[0].resultClassInstanceId }),
    rawRowIds,
    p95InputRawRowIds: rawRowIds,
    p95: { state: 'available', valueNs: nearestRank(values, 0.95) },
    sourceRevision: identity.sourceRevision,
    environment: identity.environment,
    artifactId,
    summaryLink: `artifacts/synthetic-summaries.json#${encodeURIComponent(summaryId)}`,
    thresholdClaim: false,
    syntheticSchema: SYNTHETIC_SCHEMA,
  };
  if (['M56-BINDING-EXEC', 'M56-WRITE-DOM-E2E'].includes(tuple.metric) && ['W03', 'W04'].includes(tuple.shortId)) {
    summary.throughput = {
      completedOperationCount: 1,
      denominatorMetric: tuple.metric,
      formula: 'completedOperationCount / sameTrialDurationNs',
    };
  }
  return summary;
}

function makePairExecution(tuple, trialIndex, resetStateId, baselineId, checkpointId, finalBaselineId) {
  return {
    trialIndex,
    executionOrder: pairExecutionOrder(tuple.pairId, trialIndex),
    resetBoundaries: ['before-first-member', 'between-members', 'after-second-member'],
    resetStateId,
    resetEvidence: { beforeFirstMember: true, betweenMembers: true, afterSecondMember: true, baselineId },
    finalResetEvidence: { acknowledged: true, baselineId: finalBaselineId },
    ...(tuple.pairId === TRIAD_ID ? {
      checkpointEvidence: { establishedBy: 'W14', checkpointId, cloneId: `${checkpointId}-${tuple.shortId}`, trigger: tuple.fixtureTuple?.pauseTrigger ?? 'synthetic-trigger' },
    } : {}),
  };
}

async function reset(driver, context, trace) {
  const result = await invoke(driver, 'reset', context);
  if (!isRecord(result) || typeof result.baselineId !== 'string' || result.baselineId.length === 0 || result.acknowledged !== true) throw new SyntheticOutcome('validation_rejection', 'M56-SYNTH-E-RESET', 'driver reset did not return an acknowledged baselineId');
  trace.push({ type: 'reset', ...context, baselineId: result.baselineId });
  return result;
}

function concreteGroupContext(members) {
  const first = members[0];
  return {
    pairId: first.pairId ?? null,
    size: first.size ?? null,
    metric: [...new Set(members.map((tuple) => tuple.metric))].join('+'),
    controlIndex: first.controlIndex,
    control: clone(first.control),
    comparisonGroup: first.comparisonGroup,
    fixtureTuple: clone(first.fixtureTuple),
  };
}

async function collectGroup(group, driver, clock, identity, rawRows, trace) {
  const members = group.slice().sort((left, right) => pairMembers(left.pairId).indexOf(left.shortId) - pairMembers(right.pairId).indexOf(right.shortId));
  const groupContext = concreteGroupContext(members);
  const rowsByTuple = new Map(members.map((tuple) => [tuple.tupleId, []]));
  const runMember = async (tuple, phase, index, pairExecution) => {
    const sample = await collectOne(tuple, phase, index, driver, clock, { pairId: tuple.pairId, tupleId: tuple.tupleId, groupContext });
    const row = rawRow(tuple, phase, index, sample, identity, 'synthetic-runtime-rows', pairExecution);
    rowsByTuple.get(tuple.tupleId).push(row);
    return row;
  };
  for (let warmup = 1; warmup <= 2; warmup += 1) {
    for (const tuple of members) {
      await reset(driver, { pairId: tuple.pairId, tupleId: tuple.tupleId, phase: 'warmup', trialIndex: warmup, boundary: 'before-first-member', groupContext }, trace);
      await runMember(tuple, 'warmup', warmup);
      await reset(driver, { pairId: tuple.pairId, tupleId: tuple.tupleId, phase: 'warmup', trialIndex: warmup, boundary: 'after-second-member', groupContext }, trace);
    }
  }
  for (let trialIndex = 1; trialIndex <= 10; trialIndex += 1) {
    const order = pairExecutionOrder(members[0].pairId, trialIndex).filter((entry) => entry !== 'reset');
    const orderedMembers = order.map((shortId) => members.find((tuple) => tuple.shortId === shortId));
    const resetStateId = `synthetic-reset-${members[0].pairId}-${members[0].size}-${members[0].metric}-${trialIndex}`;
    const checkpointId = `synthetic-checkpoint-${members[0].size}-${trialIndex}`;
    const before = await reset(driver, { pairId: members[0].pairId, phase: 'measured', trialIndex, boundary: 'before-first-member', groupContext }, trace);
    const measuredRows = [];
    const betweenResets = [];
    for (let memberIndex = 0; memberIndex < orderedMembers.length; memberIndex += 1) {
      const tuple = orderedMembers[memberIndex];
      measuredRows.push(await runMember(tuple, 'measured', trialIndex));
      if (memberIndex < orderedMembers.length - 1) betweenResets.push(await reset(driver, { pairId: tuple.pairId, phase: 'measured', trialIndex, boundary: 'between-members', groupContext }, trace));
    }
    const finalReset = await reset(driver, { pairId: members[0].pairId, phase: 'measured', trialIndex, boundary: 'after-second-member', groupContext }, trace);
    const baselines = [before, ...betweenResets, finalReset].map((entry) => entry.baselineId);
    if (baselines.some((baselineId) => baselineId !== before.baselineId)) throw new SyntheticOutcome('validation_rejection', 'M56-SYNTH-E-RESET', `${members[0].pairId}: reset baselines were not shared for trial ${trialIndex}`);
    for (const row of measuredRows) row.pairExecution = makePairExecution(members.find((tuple) => tuple.tupleId === row.tupleId), trialIndex, resetStateId, before.baselineId, checkpointId, finalReset.baselineId);
  }
  for (const rows of rowsByTuple.values()) rawRows.push(...rows);
  await requireScopedCleanup(driver, { pairId: members[0].pairId, size: members[0].size, metric: members[0].metric });
  return rowsByTuple;
}

async function collectStandalone(tuple, driver, clock, identity, rawRows, trace) {
  const rows = [];
  const groupContext = concreteGroupContext([tuple]);
  for (let warmup = 1; warmup <= 2; warmup += 1) {
    await reset(driver, { tupleId: tuple.tupleId, phase: 'warmup', trialIndex: warmup, boundary: 'before-first-member', groupContext }, trace);
    const sample = await collectOne(tuple, 'warmup', warmup, driver, clock, { tupleId: tuple.tupleId, groupContext });
    rows.push(rawRow(tuple, 'warmup', warmup, sample, identity, tuple.kind === 'observation' ? 'synthetic-authoritative-observations' : 'synthetic-runtime-rows'));
    await reset(driver, { tupleId: tuple.tupleId, phase: 'warmup', trialIndex: warmup, boundary: 'after-second-member', groupContext }, trace);
  }
  for (let trialIndex = 1; trialIndex <= 10; trialIndex += 1) {
    await reset(driver, { tupleId: tuple.tupleId, phase: 'measured', trialIndex, boundary: 'before-first-member', groupContext }, trace);
    const sample = await collectOne(tuple, 'measured', trialIndex, driver, clock, { tupleId: tuple.tupleId, groupContext });
    rows.push(rawRow(tuple, 'measured', trialIndex, sample, identity, tuple.kind === 'observation' ? 'synthetic-authoritative-observations' : 'synthetic-runtime-rows'));
    await reset(driver, { tupleId: tuple.tupleId, phase: 'measured', trialIndex, boundary: 'after-second-member', groupContext }, trace);
  }
  rawRows.push(...rows);
  await requireScopedCleanup(driver, { tupleId: tuple.tupleId });
  return rows;
}

async function reserveOutputDirectory(outputRoot) {
  const parent = path.dirname(outputRoot);
  try {
    const parentStat = await fs.stat(parent);
    if (!parentStat.isDirectory()) throw new Error(`M56 synthetic harness: output parent is not a directory: ${parent}`);
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`M56 synthetic harness: output parent must already exist: ${parent}`);
    throw error;
  }
  try {
    await fs.mkdir(outputRoot);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`M56 synthetic harness: output directory must be new and unused: ${outputRoot}`);
    throw error;
  }
  return { root: outputRoot, artifactsCreated: false, createdFiles: [] };
}

async function removeOwnedOutput(reservation) {
  if (reservation === undefined) return;
  for (const createdPath of reservation.createdFiles.slice().reverse()) {
    try {
      await fs.unlink(createdPath);
    } catch (error) {
      if (error.code !== 'ENOENT') continue;
    }
  }
  if (reservation.artifactsCreated) {
    try {
      await fs.rmdir(path.join(reservation.root, 'artifacts'));
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
    }
  }
  try {
    await fs.rmdir(reservation.root);
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
  }
}

async function writeExclusiveFile(filePath, contents, reservation) {
  const handle = await fs.open(filePath, 'wx');
  reservation.createdFiles.push(filePath);
  try {
    await handle.writeFile(contents, 'utf8');
  } finally {
    await handle.close();
  }
}

async function writeArtifacts(outputRoot, report, payloads, reservation) {
  const artifacts = [];
  try {
    await fs.mkdir(path.join(outputRoot, 'artifacts'));
    reservation.artifactsCreated = true;
    for (const [filename, value] of Object.entries(payloads)) {
      const contents = stableJson(value);
      const artifactPath = path.join(outputRoot, 'artifacts', filename);
      await writeExclusiveFile(artifactPath, contents, reservation);
      artifacts.push({
        artifactId: value.artifactId,
        role: value.role,
        path: `artifacts/${filename}`,
        sha256: sha256(contents),
        synthetic: true,
      });
    }
    const completeReport = { ...report, artifacts };
    const reportPath = path.join(outputRoot, 'm56-synthetic-harness.json');
    await writeExclusiveFile(reportPath, stableJson(completeReport), reservation);
    return completeReport;
  } catch (error) {
    await removeOwnedOutput(reservation);
    throw error;
  }
}

async function runFinalCleanup(driver, cleanupState) {
  if (cleanupState.attempted) return cleanupState;
  cleanupState.attempted = true;
  try {
    const result = await invoke(driver, 'cleanup', { scope: 'harness-final' });
    cleanupState.completed = isRecord(result) && result.completed === true;
    if (!cleanupState.completed) cleanupState.error = 'driver final cleanup did not complete';
  } catch (error) {
    cleanupState.completed = false;
    cleanupState.error = String(error);
  }
  if (cleanupState.completed) cleanupState.finalDriverCleanup = true;
  return cleanupState;
}

export async function runSyntheticHarness({
  manifest,
  outputRoot,
  driver = createSyntheticDriver(),
  clock = createSyntheticClock(),
  sourceRevision = SYNTHETIC_SOURCE,
  environment = SYNTHETIC_ENVIRONMENT,
  mode = 'synthetic',
} = {}) {
  if (mode === 'candidate' || arguments[0]?.candidate === true) throw new Error('M56 synthetic harness cannot emit real candidate evidence');
  const loadedManifest = manifest ?? JSON.parse(await fs.readFile(path.join(ROOT, 'docs/m5.6-evidence-manifest.json'), 'utf8'));
  const plan = buildSyntheticPlan(loadedManifest);
  const outputReservation = outputRoot === undefined ? undefined : await reserveOutputDirectory(outputRoot);
  const identity = { sourceRevision, environment, toolchain: { node: '24.22.3', pnpm: '12.16.1', rust: '1.99.0', wasmBindgen: '0.2.130' } };
  const rawRows = [];
  const trace = [];
  const rowsByTuple = new Map();
  const cleanupState = { attempted: false, completed: false };
  try {
    const grouped = new Map();
    for (const tuple of plan.workloadTuples) {
      if (tuple.pairId === undefined) {
        rowsByTuple.set(tuple.tupleId, await collectStandalone(tuple, driver, clock, identity, rawRows, trace));
      } else {
        const key = tuple.pairId === TRIAD_ID
          ? `${tuple.pairId}|${tuple.size}|${tuple.controlIndex}`
          : `${tuple.pairId}|${tuple.size}|${tuple.metric}|${tuple.controlIndex}`;
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(tuple);
      }
    }
    for (const group of grouped.values()) {
      const groupRows = await collectGroup(group, driver, clock, identity, rawRows, trace);
      for (const [tupleId, rows] of groupRows) rowsByTuple.set(tupleId, rows);
    }
    for (const tuple of plan.s04Tuples) rowsByTuple.set(tuple.tupleId, await collectStandalone(tuple, driver, clock, identity, rawRows, trace));
    const summaries = [];
    for (const tuple of [...plan.workloadTuples, ...plan.s04Tuples]) summaries.push(summaryFor(tuple, rowsByTuple.get(tuple.tupleId), identity, 'synthetic-runtime-summaries'));
    const pendingObservations = plan.s04Tuples.map((tuple) => {
      const measured = rowsByTuple.get(tuple.tupleId).filter((row) => row.phase === 'measured').sort((left, right) => left.trialIndex - right.trialIndex);
      const first = measured[0];
      const observations = measured.map((row) => ({
        observationId: `${row.tupleId}-trial-${row.trialIndex}`,
        trialIndex: row.trialIndex,
        rawRowId: row.rawRowId,
        observationLink: row.rawRowLink,
        state: row.pendingState.state,
        hasPendingWork: row.pendingState.hasPendingWork,
        batchDepth: row.pendingState.batchDepth,
        before: clone(row.pendingState.before),
        after: clone(row.pendingState.after),
        beforeAfterStatePreserved: row.pendingState.beforeAfterStatePreserved,
        pending_queue_depth: row.pendingState.pending_queue_depth,
      }));
      return {
        tupleId: tuple.tupleId,
        artifactId: 'synthetic-authoritative-observations',
        rawRowIds: measured.map((row) => row.rawRowId),
        observations,
        ...clone(first.pendingState),
        sourceRevision,
        environment,
        synthetic: true,
      };
    });
    await runFinalCleanup(driver, cleanupState);
    if (!cleanupState.completed) {
      const cleanupFailure = new SyntheticOutcome('validation_rejection', 'M56-SYNTH-E-CLEANUP', cleanupState.error ?? 'driver final cleanup did not complete', { primaryOutcome: 'accepted', primaryExitCode: SYNTHETIC_EXIT.accepted });
      await removeOwnedOutput(outputReservation);
      return { report: outcomeReport(cleanupFailure, sourceRevision, environment, cleanupState), exitCode: SYNTHETIC_EXIT.validation_rejection, plan };
    }
    const report = {
      synthetic: true,
      syntheticSchema: SYNTHETIC_SCHEMA,
      harness: 'manifest-driven injected-driver adapter',
      outcome: 'accepted',
      exitCode: 0,
      runtimeSummaryEligible: false,
      sourceRevision,
      environment,
      toolchain: identity.toolchain,
      coverage: {
        workloadIds: plan.workloadIds,
        workloadTupleCount: plan.workloadTuples.length,
        observationTupleIds: plan.observationTupleIds,
        observationTupleCount: plan.s04Tuples.length,
        excludedWorkloadIds: ['W17'],
        warmups: 2,
        measuredTrials: 10,
      },
      rawRows,
      summaries,
      pendingObservations,
      executionTrace: trace,
      cleanup: { ...cleanupState, temporaryRoots: [] },
    };
    const payloads = {
      'synthetic-raw-rows.json': { artifactId: 'synthetic-runtime-rows', role: 'synthetic-runtime-rows', syntheticSchema: SYNTHETIC_SCHEMA, sourceRevision, rows: rawRows },
      'synthetic-summaries.json': { artifactId: 'synthetic-runtime-summaries', role: 'synthetic-runtime-summaries', syntheticSchema: SYNTHETIC_SCHEMA, sourceRevision, summaries },
      'synthetic-authoritative-observations.json': { artifactId: 'synthetic-authoritative-observations', role: 'synthetic-authoritative-observations', syntheticSchema: SYNTHETIC_SCHEMA, sourceRevision, rows: rawRows.filter((row) => row.shortId === 'S04'), observations: pendingObservations },
      'synthetic-execution-trace.json': { artifactId: 'synthetic-execution-trace', role: 'synthetic-execution-trace', syntheticSchema: SYNTHETIC_SCHEMA, sourceRevision, events: trace },
    };
    const written = outputRoot === undefined ? report : await writeArtifacts(outputRoot, report, payloads, outputReservation);
    return { report: written, exitCode: 0, plan };
  } catch (error) {
    await runFinalCleanup(driver, cleanupState);
    await removeOwnedOutput(outputReservation);
    if (error instanceof SyntheticOutcome) return { report: outcomeReport(error, sourceRevision, environment, cleanupState), exitCode: SYNTHETIC_EXIT[error.outcome], plan };
    const unexpected = new SyntheticOutcome('validator_error', 'M56-SYNTH-E-UNEXPECTED', String(error));
    return { report: outcomeReport(unexpected, sourceRevision, environment, cleanupState), exitCode: SYNTHETIC_EXIT.validator_error, plan };
  }
}

function parseArgs(argv) {
  const args = { outputRoot: undefined, manifestPath: path.join(ROOT, 'docs/m5.6-evidence-manifest.json') };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--candidate') throw new Error('--candidate is intentionally unsupported by the synthetic harness');
    if (argument === '--synthetic-dir') args.outputRoot = path.resolve(argv[++index] ?? '');
    else if (argument === '--manifest') args.manifestPath = path.resolve(argv[++index] ?? '');
    else throw new Error(`unknown option ${argument}`);
  }
  if (args.outputRoot === undefined) throw new Error('usage: node scripts/m56_runtime_harness.mjs --synthetic-dir <new-directory> (parent must already exist) [--manifest <manifest.json>]');
  return args;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const manifest = JSON.parse(await fs.readFile(args.manifestPath, 'utf8'));
    const result = await runSyntheticHarness({ manifest, outputRoot: args.outputRoot });
    process.stdout.write(`${JSON.stringify({
      synthetic: result.report.synthetic,
      syntheticSchema: result.report.syntheticSchema,
      outcome: result.report.outcome,
      exitCode: result.exitCode,
      coverage: result.report.coverage,
      artifacts: result.report.artifacts,
      cleanup: result.report.cleanup,
    }, null, 2)}\n`);
    process.exitCode = result.exitCode;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
