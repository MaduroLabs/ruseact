#!/usr/bin/env node

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const EXIT = Object.freeze({ accepted: 0, validation_rejection: 2, blocked: 3, validator_error: 4 });
const SYNTHETIC_SCHEMA = 'M56-SYNTHETIC-SYMBOLIC/v1';
const CANDIDATE_SCHEMA = 'M56-CANDIDATE-BUNDLE/v1';
const CANDIDATE_REQUIRED_GATE_IDS = Object.freeze(['V-BENCH', 'V-DOM-BENCH']);
const SOURCE_REVISION_PATTERN = /^[a-f0-9]{40}$/i;
const TOOLCHAIN_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function fail(message) {
  const error = new Error(message);
  error.name = 'ContractError';
  throw error;
}

function assert(condition, message) {
  if (!condition) fail(message);
}

class EvidenceRejection extends Error {
  constructor(code, reason, details = {}) {
    super(reason);
    this.name = 'EvidenceRejection';
    this.code = code;
    this.details = details;
  }
}

class EvidenceBlocked extends Error {
  constructor(code, reason, details = {}) {
    super(reason);
    this.name = 'EvidenceBlocked';
    this.code = code;
    this.details = details;
  }
}

function stableCode(contract, suffix) {
  const code = `M56-E-${suffix}`;
  assert(contract.validator.stableRejectionCodes.includes(code), `manifest does not declare ${code}`);
  return code;
}

function rejectEvidence(contract, suffix, reason, details = {}) {
  throw new EvidenceRejection(stableCode(contract, suffix), reason, details);
}

function blockEvidence(contract, code, reason, details = {}) {
  assert(contract.validator.stableEscalationCodes.includes(code), `manifest does not declare ${code}`);
  throw new EvidenceBlocked(code, reason, details);
}

function requireEvidence(condition, contract, suffix, reason, details = {}) {
  if (!condition) rejectEvidence(contract, suffix, reason, details);
}

function equalArrays(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => value === right[index]);
}

function equalSets(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length && new Set(left).size === left.length && left.every((value) => right.includes(value));
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function equalJson(left, right) {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => equalJson(value, right[index]));
  }
  if (isRecord(left) || isRecord(right)) {
    if (!isRecord(left) || !isRecord(right)) return false;
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return equalArrays(leftKeys, rightKeys) && leftKeys.every((key) => equalJson(left[key], right[key]));
  }
  return false;
}

function normalizeOrder(order) {
  return typeof order === 'string' ? order.replace(/\s+/g, '') : order;
}

function relativeFixturePath(filePath) {
  const normalized = filePath.split(path.sep).join('/');
  const marker = 'm5.6-fixtures/';
  const markerIndex = normalized.lastIndexOf(marker);
  return markerIndex >= 0 ? normalized.slice(markerIndex + marker.length) : normalized;
}

function loadContract(manifestPath, evidenceDir, options = {}) {
  const loadFixtures = options.loadFixtures !== false;
  const manifest = readJson(manifestPath);
  assert(manifest.schemaVersion === 1, 'manifest schemaVersion must be 1');
  const mechanism = manifest.futureM56ValidationMechanism;
  assert(mechanism && mechanism.futureValidator, 'future validator contract is missing');
  assert(CANDIDATE_REQUIRED_GATE_IDS.every((gateId) => mechanism.existingValidatorBoundary?.regressionGateIds?.includes(gateId)), 'candidate runtime gate boundary is not declared by the manifest');
  const repositoryRoot = path.resolve(path.dirname(manifestPath), '..');
  const packageManifest = readJson(path.join(repositoryRoot, 'package.json'));
  const rustToolchain = fs.readFileSync(path.join(repositoryRoot, 'rust-toolchain.toml'), 'utf8').match(/channel\s*=\s*"([^"]+)"/)?.[1];
  const wasmBindgen = fs.readFileSync(path.join(repositoryRoot, 'Cargo.toml'), 'utf8').match(/wasm-bindgen\s*=\s*"([^"]+)"/)?.[1];
  const nodeVersion = packageManifest.engines?.node?.match(/(\d+\.\d+\.\d+)/)?.[1];
  const pnpmVersion = packageManifest.packageManager?.match(/@([0-9]+\.[0-9]+\.[0-9]+)/)?.[1];
  assert(nodeVersion && pnpmVersion && rustToolchain && wasmBindgen, 'repository toolchain pins are incomplete');
  const validator = mechanism.futureValidator;
  assert(validator.id === 'M56-V-EVIDENCE', 'unexpected validator id');
  assert(validator.contractVersion === 'M56-V-EVIDENCE/v1', 'unexpected validator contract version');
  assert(validator.outcomeContract && validator.stableRejectionCodes && validator.stableEscalationCodes, 'outcome or code contract is incomplete');
  for (const [outcome, exit] of Object.entries(EXIT)) {
    assert(validator.outcomeContract[outcome]?.exit === exit, `outcome exit mismatch for ${outcome}`);
  }

  const matrix = manifest.m56F07WorkloadMatrix;
  const freeze = manifest.m56F02ContractFreeze;
  assert(matrix?.sharedPolicy && Array.isArray(matrix.rows), 'frozen workload matrix is missing');
  assert(freeze?.frozenRows && Array.isArray(freeze.frozenRows.workloadIds), 'frozen row contract is missing');
  const rowsByShortId = new Map(matrix.rows.map((row) => [row.shortId, row]));
  const runtimeRows = matrix.rows.filter((row) => row.shortId !== 'W17');
  assert(matrix.rowCount === matrix.rows.length, 'workload matrix row count mismatch');
  assert(equalArrays(freeze.frozenRows.workloadIds, matrix.rows.map((row) => row.id)), 'frozen workload ordering mismatch');
  const observationTuples = matrix.authoritativeObservation?.tuples ?? [];
  const observationTupleIds = observationTuples.map((tuple) => tuple.id);
  assert(equalArrays(freeze.frozenRows.authoritativeObservationTupleIds, observationTupleIds), 'authoritative tuple ordering mismatch');

  let catalog = null;
  let caseDescriptors = [];
  if (loadFixtures) {
    const catalogPath = path.resolve(evidenceDir, 'expected-outcomes.json');
    catalog = readJson(catalogPath);
    assert(catalog.schemaVersion === 1 && catalog.contract === validator.contractVersion, 'fixture catalog contract mismatch');
    assert(Array.isArray(catalog.cases) && catalog.cases.length > 0, 'fixture catalog has no cases');
    const catalogIds = new Set();
    const kindCounts = { positive: 0, negative: 0, auxiliary: 0 };
    for (const descriptor of catalog.cases) {
      assert(descriptor && typeof descriptor.id === 'string' && typeof descriptor.file === 'string', 'fixture catalog entry is malformed');
      assert(!catalogIds.has(descriptor.id), `duplicate fixture catalog id ${descriptor.id}`);
      catalogIds.add(descriptor.id);
      const filePath = path.resolve(evidenceDir, descriptor.file);
      assert(filePath.startsWith(`${path.resolve(evidenceDir)}${path.sep}`), 'fixture path escapes evidence directory');
      const fixture = readJson(filePath);
      assert(fixture.fixtureId === descriptor.id, `fixture id mismatch for ${descriptor.file}`);
      const kind = fixture.kind === 'positive' ? 'positive' : fixture.kind === 'negative' ? 'negative' : 'auxiliary';
      kindCounts[kind] += 1;
      caseDescriptors.push({ ...descriptor, filePath, fixture });
    }
    const materialization = mechanism.fixtureMaterialization;
    assert(materialization?.positiveCount === kindCounts.positive, 'positive fixture count mismatch');
    assert(materialization?.negativeCount === kindCounts.negative, 'negative fixture count mismatch');
    assert(materialization?.auxiliaryCount === kindCounts.auxiliary, 'auxiliary fixture count mismatch');
  }

  const expectedTupleFields = ['metric', 'scenario', 'workload', 'layer', 'executionMode', 'fixture', 'size', 'control', 'sourceRevision', 'environment'];
  const tuplePolicy = matrix.sharedPolicy.tupleIsolation;
  const tuplePolicyTerms = ['metric', 'scenario', 'workload', 'layer', 'execution mode', 'fixture', 'control', 'source/candidate revision', 'environment'];
  assert(typeof tuplePolicy === 'string' && tuplePolicyTerms.every((term) => tuplePolicy.toLowerCase().includes(term)) && matrix.rows.some((row) => Array.isArray(row.sizes)), 'tuple isolation policy is incomplete');
  const timedDenominators = new Set();
  for (const row of matrix.rows) {
    for (const denominator of row.boundaries?.throughputDenominators ?? []) timedDenominators.add(denominator);
  }
  const rotatablePairs = [];
  for (const row of matrix.rows) {
    if (row.pairedRowIds?.length !== 1) continue;
    const paired = matrix.rows.find((candidate) => candidate.id === row.pairedRowIds[0]);
    if (!paired) continue;
    const pair = [row.shortId, paired.shortId].sort((left, right) => Number(left.slice(1)) - Number(right.slice(1))).join('/');
    if (!rotatablePairs.includes(pair)) rotatablePairs.push(pair);
  }
  const interleavingText = matrix.sharedPolicy.interleaving;
  const w14RecoveryOrders = [...interleavingText.matchAll(/W14\s*→\s*W15\s*→\s*W16|W14\s*→\s*W16\s*→\s*W15/g)].map((match) => normalizeOrder(match[0]));
  assert(w14RecoveryOrders.length === 2, 'W14 recovery orders are missing from the manifest');
  const distributionRow = matrix.rows.find((row) => row.boundaries?.resultClass === 'not_timed' || row.executionMode === 'not-applicable');
  assert(distributionRow, 'distribution row is missing from the matrix');
  assert(new Set(validator.stableRejectionCodes).size === validator.stableRejectionCodes.length, 'rejection codes are not unique');
  assert(new Set(validator.stableEscalationCodes).size === validator.stableEscalationCodes.length, 'escalation codes are not unique');

  return {
    manifest,
    validator,
    matrix,
    freeze,
    rowsByShortId,
    runtimeRows,
    observationTupleIds,
    expectedTupleFields,
    timedDenominators,
    rotatablePairs: rotatablePairs.sort(),
    w14RecoveryOrders,
    distributionRow,
    catalog,
    caseDescriptors,
    manifestPath,
    evidenceDir,
    candidateRequiredGateIds: CANDIDATE_REQUIRED_GATE_IDS,
    toolchainPins: { node: nodeVersion, pnpm: pnpmVersion, rust: rustToolchain, wasmBindgen },
  };
}

function syntheticProvenanceCheck(fixture, contract) {
  const provenance = fixture.syntheticProvenance;
  assert(provenance?.source === 'M56-04', 'synthetic provenance source must be M56-04');
  assert(provenance.candidateSourceSha === 'not-produced', 'synthetic candidate source must be not-produced');
  assert(provenance.validatorStatus === 'not-run', 'synthetic fixture validator status must remain not-run');
  assert(provenance.containingDocumentationSha === 'omitted', 'synthetic fixture must omit containing documentation SHA');
  const hashStatus = String(provenance.artifactHashStatus);
  assert(hashStatus.startsWith('symbolic-only') || hashStatus.startsWith('not-applicable'), 'synthetic artifact hash status is invalid');
  assert(contract.validator.contractVersion === 'M56-V-EVIDENCE/v1', 'synthetic fixture contract mismatch');
}

function result(contract, fixtureId, outcome, code, resultClass, details = {}) {
  const exit = EXIT[outcome];
  assert(Number.isInteger(exit), `unknown outcome ${outcome}`);
  if (code !== null) {
    const validCodes = outcome === 'blocked' ? contract.validator.stableEscalationCodes : contract.validator.stableRejectionCodes;
    assert(validCodes.includes(code), `unstable result code ${code}`);
  }
  const runtimeSummaryEligible = outcome === 'accepted' && (resultClass === 'timed_success' || resultClass === 'expected_failure');
  return {
    validator: contract.validator.id,
    contractVersion: contract.validator.contractVersion,
    fixtureId,
    synthetic: true,
    syntheticSchema: SYNTHETIC_SCHEMA,
    outcome,
    exit,
    code,
    resultClass,
    runtimeSummaryEligible,
    ...details,
  };
}

function rowClassOf(input, contract) {
  const rowClass = input.rowClass ?? (input.rowClassByWorkload ? 'timed_success' : undefined);
  const allowedClasses = new Set(['timed_success', 'expected_failure', 'legacy_regression', 'not_timed']);
  if (rowClass !== undefined && !allowedClasses.has(rowClass)) rejectEvidence(contract, 'CLASS', `unsupported row class ${rowClass}`);
  return rowClass;
}

function rowResultClass(row) {
  return row?.boundaries?.resultClass ?? row?.boundary?.resultClass ?? (row?.executionMode === 'not-applicable' ? 'not_timed' : undefined);
}

function resultClassFromInstance(instanceId) {
  if (typeof instanceId !== 'string') return undefined;
  if (instanceId.endsWith('-ACCEPT')) return 'timed_success';
  if (instanceId.endsWith('-REJECT')) return 'expected_failure';
  return undefined;
}

function validateWorkloadIdentity(input, rowClass, contract) {
  const rowsById = new Map(contract.matrix.rows.map((row) => [row.id, row]));
  if (Object.hasOwn(input, 'workloadId')) {
    requireEvidence(nonEmptyString(input.workloadId) && rowsById.has(input.workloadId), contract, 'IDENTITY', 'workloadId is not present in the frozen workload matrix', { field: 'workloadId' });
    if (rowClass !== undefined && input.rowClassByWorkload === undefined) requireEvidence(rowResultClass(rowsById.get(input.workloadId)) === rowClass, contract, 'CLASS', 'workload row class does not match the frozen matrix', { field: 'rowClass' });
  }
  if (Object.hasOwn(input, 'workloadIds')) {
    requireEvidence(Array.isArray(input.workloadIds) && input.workloadIds.length > 0 && new Set(input.workloadIds).size === input.workloadIds.length && input.workloadIds.every((id) => nonEmptyString(id) && rowsById.has(id)), contract, 'IDENTITY', 'workloadIds are not present in the frozen workload matrix', { field: 'workloadIds' });
    if (input.workloadIds.length === 2) {
      const [first, second] = input.workloadIds.map((id) => rowsById.get(id));
      requireEvidence(first.pairedRowIds.includes(second.id) && second.pairedRowIds.includes(first.id), contract, 'PAIRING', 'workload pair is not declared by the frozen matrix');
    }
    if (rowClass !== undefined && input.rowClassByWorkload === undefined) requireEvidence(input.workloadIds.every((id) => rowResultClass(rowsById.get(id)) === rowClass), contract, 'CLASS', 'workload row classes do not match the frozen matrix', { field: 'rowClass' });
  }
  if (Object.hasOwn(input, 'rowId')) {
    requireEvidence(nonEmptyString(input.rowId) && rowsById.has(input.rowId), contract, 'IDENTITY', 'rowId is not present in the frozen workload matrix', { field: 'rowId' });
    if (rowClass !== undefined) requireEvidence(rowResultClass(rowsById.get(input.rowId)) === rowClass, contract, 'CLASS', 'rowId class does not match the frozen matrix', { field: 'rowClass' });
  }
  if (Object.hasOwn(input, 'rowClassByWorkload')) {
    requireEvidence(input.rowClassByWorkload === 'declared per W01-W17', contract, 'CLASS', 'per-workload row classes are not declared against the frozen matrix', { field: 'rowClassByWorkload' });
  }
}

function validateRuntimeSummary(input, contract) {
  if (!Object.hasOwn(input, 'runtimeSummary')) return;
  requireEvidence(isRecord(input.runtimeSummary), contract, 'CLASS', 'runtimeSummary must be an object');
  const rows = input.runtimeSummary?.rows;
  requireEvidence(Array.isArray(rows), contract, 'CLASS', 'runtimeSummary.rows is missing or malformed');
  requireEvidence(rows.every((row) => isRecord(row)), contract, 'CLASS', 'runtimeSummary.rows contains a malformed row');
  requireEvidence(!rows.some((row) => row?.resultClass === 'validation_rejection'), contract, 'CLASS', 'validation_rejection cannot be serialized as a runtime result');
}

function validateGateBoundary(input, contract) {
  if (!Object.hasOwn(input, 'existingGates')) return;
  requireEvidence(Array.isArray(input.existingGates) && input.existingGates.length > 0 && input.existingGates.every(nonEmptyString), contract, 'GATE', 'existing gate output is malformed');
  requireEvidence(input.m56ValidationResult === 'accepted', contract, 'GATE', 'existing gate passes require a positive M56-V-EVIDENCE result');
  if (Object.hasOwn(input, 'm56ValidationResultControl')) requireEvidence(isRecord(input.m56ValidationResultControl) && input.m56ValidationResultControl.contract === contract.validator.contractVersion && input.m56ValidationResultControl.observed === true, contract, 'GATE', 'M56 validation result control is not observed and bound to the frozen contract');
}

function validateLegacy(input, rowClass, contract) {
  const hasLegacyFields = Object.hasOwn(input, 'legacyRowCount') || Object.hasOwn(input, 'positiveSamplesPerRow') || rowClass === 'legacy_regression';
  if (!hasLegacyFields) return false;
  requireEvidence(rowClass === 'legacy_regression', contract, 'LEGACY', 'legacy keyed-list evidence was relabeled as M5.6 runtime evidence');
  requireEvidence(input.legacyRowCount === 12 && input.positiveSamplesPerRow === 3, contract, 'LEGACY', 'legacy keyed-list shape is incomplete');
  requireEvidence(input.m56RuntimeSummary === false, contract, 'LEGACY', 'legacy evidence must remain outside the runtime summary');
  return true;
}

function validateTrials(input, contract) {
  const policy = contract.matrix.sharedPolicy;
  const hasWorkloadIdentity = nonEmptyString(input.workloadId) || (Array.isArray(input.workloadIds) && input.workloadIds.length > 0) || Array.isArray(input.pairs) || input.rowClassByWorkload === 'declared per W01-W17' || (Array.isArray(input.tupleIds) && input.tupleIds.length > 0);
  requireEvidence(hasWorkloadIdentity, contract, 'IDENTITY', 'timed evidence has no workload or observation identity');
  for (const field of ['warmupCount', 'trialIndices', 'validTrialCount', 'p95Input']) {
    requireEvidence(Object.hasOwn(input, field), contract, 'TRIALS', `required trial field ${field} is missing`, { field });
  }
  requireEvidence(input.warmupCount === policy.warmups, contract, 'TRIALS', 'warmup count does not match the frozen policy');
  requireEvidence(equalArrays(input.trialIndices, policy.trialIndices), contract, 'TRIALS', 'measured trial indices do not match the frozen policy');
  requireEvidence(input.validTrialCount === policy.measuredTrials, contract, 'TRIALS', 'valid trial count does not match the frozen policy');
  requireEvidence(typeof input.p95Input === 'string' && /same\s+ten\s+trial/i.test(input.p95Input), contract, 'TRIALS', 'p95 input is not restricted to the same ten trials');
}

function validateVal08(input, contract) {
  if (!Object.hasOwn(input, 'val08')) return false;
  requireEvidence(isRecord(input.val08), contract, 'VAL08', 'VAL-08 evidence must be an object');
  requireEvidence(equalSets(input.workloadIds, contract.freeze.val08.rows), contract, 'VAL08', 'VAL-08 workload rows do not match the frozen pair');
  requireEvidence(equalArrays(input.val08.order, ['Root A', 'Root B', 'Root A']), contract, 'VAL08', 'VAL-08 order assertion is incomplete');
  requireEvidence(input.val08.hostTaskYield === true, contract, 'VAL08', 'VAL-08 host-task yield assertion is missing');
  requireEvidence(nonEmptyString(input.val08.callbackIdentity) && nonEmptyString(input.val08.progress) && input.val08.noDuplicateExecution === true, contract, 'VAL08', 'VAL-08 production assertions are incomplete');
  return true;
}

function validateDistribution(input, rowClass, contract) {
  if (!Array.isArray(input.artifacts) && rowClass !== 'not_timed') return false;
  requireEvidence(rowClass === 'not_timed', contract, 'CLASS', 'distribution evidence must be classified as not_timed');
  requireEvidence(Array.isArray(input.artifacts) && input.artifacts.length > 0 && input.artifacts.every(nonEmptyString), contract, 'PROVENANCE', 'distribution artifacts are missing');
  requireEvidence(input.rowId === contract.distributionRow.id, contract, 'IDENTITY', 'distribution evidence is not classified against the frozen distribution row');
  requireEvidence(nonEmptyString(input.checksums) && input.installedConsumerProvenance === true, contract, 'PROVENANCE', 'distribution provenance is incomplete');
  return true;
}

function validatePairing(input, contract) {
  const hasPairing = Array.isArray(input.pairs) || Object.hasOwn(input, 'pairMetadata');
  if (!hasPairing) return false;
  if (Array.isArray(input.pairs)) {
    requireEvidence(equalSets(input.pairs, contract.rotatablePairs), contract, 'PAIRING', 'paired rows are missing or pooled');
    requireEvidence(input.rotatedOrder === true && input.tupleIsolation === true, contract, 'PAIRING', 'paired ordering or tuple isolation is missing');
    requireEvidence(Array.isArray(input.w14RecoveryOrders) && equalSets(input.w14RecoveryOrders.map(normalizeOrder), contract.w14RecoveryOrders), contract, 'PAIRING', 'W14 recovery orders do not match the manifest');
  }
  if (Object.hasOwn(input, 'pairMetadata')) {
    requireEvidence(isRecord(input.pairMetadata), contract, 'PAIRING', 'pairMetadata must be an object');
    const val08Pair = input.pairMetadata?.['W08/W09'];
    requireEvidence(isRecord(val08Pair) && nonEmptyString(val08Pair.exactOrder), contract, 'PAIRING', 'W08/W09 exact interleaving order is missing');
    requireEvidence(isRecord(val08Pair.members) && isRecord(val08Pair.members.W08) && isRecord(val08Pair.members.W09), contract, 'PAIRING', 'W08/W09 member metadata is incomplete');

    const frozenW08 = contract.rowsByShortId.get('W08');
    const frozenW09 = contract.rowsByShortId.get('W09');
    requireEvidence(frozenW08 && frozenW09, contract, 'PAIRING', 'frozen W08/W09 pairing rows are missing');
    const expectedOrder = `oddMeasuredTrial: ${frozenW08.reset.oddMeasuredTrial.join(' → ')}; evenMeasuredTrial: ${frozenW08.reset.evenMeasuredTrial.join(' → ')}`;
    requireEvidence(normalizeOrder(val08Pair.exactOrder) === normalizeOrder(expectedOrder), contract, 'PAIRING', 'W08/W09 exact interleaving order does not match the frozen odd/even contract');

    const w08 = val08Pair.members.W08;
    const w09 = val08Pair.members.W09;
    requireEvidence(val08Pair.comparison_group === frozenW08.comparison_group && val08Pair.comparison_group === frozenW09.comparison_group, contract, 'PAIRING', 'W08/W09 shared comparison_group does not match the frozen contract');
    requireEvidence(w08.comparison_group === val08Pair.comparison_group && w09.comparison_group === val08Pair.comparison_group, contract, 'PAIRING', 'W08/W09 members do not share the frozen comparison_group');
    requireEvidence(equalJson(w08.fixture_tuple, frozenW08.fixture_tuple) && equalJson(w09.fixture_tuple, frozenW09.fixture_tuple), contract, 'PAIRING', 'W08/W09 fixture_tuple metadata is missing or mismatched');
    requireEvidence(['size', 'sourceRevision', 'environment'].every((field) => w08.fixture_tuple[field] === w09.fixture_tuple[field]), contract, 'PAIRING', 'W08/W09 shared fixture_tuple fields do not match');
    requireEvidence(equalJson(w08.reset, frozenW08.reset) && equalJson(w09.reset, frozenW09.reset) && equalJson(w08.reset, w09.reset), contract, 'PAIRING', 'W08/W09 reset metadata is missing or mismatched');
  }
  return true;
}

function validateThroughput(input, contract) {
  const hasThroughput = Object.hasOwn(input, 'completedOperationCount') || Object.hasOwn(input, 'throughput');
  if (!hasThroughput) return false;
  if (Object.hasOwn(input, 'completedOperationCount')) {
    requireEvidence(Number.isFinite(input.completedOperationCount) && input.completedOperationCount > 0, contract, 'THROUGHPUT', 'completed operation count is invalid');
    requireEvidence(nonEmptyString(input.throughputFormula) && /completedOperationCount\s*\/\s*sameTrialDuration/i.test(input.throughputFormula), contract, 'THROUGHPUT', 'throughput is not same-trial derived');
    requireEvidence(nonEmptyString(input.denominatorMetric) && contract.timedDenominators.has(input.denominatorMetric), contract, 'THROUGHPUT', 'throughput denominator is outside the frozen boundary');
    requireEvidence(input.thresholdClaim === false, contract, 'THROUGHPUT', 'throughput must not make a threshold claim');
  }
  if (Object.hasOwn(input, 'throughput')) {
    requireEvidence(isRecord(input.throughput), contract, 'THROUGHPUT', 'throughput must be an object');
    requireEvidence(isRecord(input.throughput.duration), contract, 'THROUGHPUT', 'throughput.duration must be an object');
    const source = input.throughput.duration.source;
    requireEvidence(source === undefined || (nonEmptyString(source) && /same[- ]?trial|same[- ]?tuple/i.test(source)), contract, 'THROUGHPUT', 'throughput duration belongs to a different row or tuple');
  }
  return true;
}

function validateTuple(input, contract) {
  if (!Array.isArray(input.tupleKey)) return false;
  requireEvidence(equalArrays(input.tupleKey, contract.expectedTupleFields), contract, 'TUPLE', 'tuple key does not contain the complete isolation boundary');
  requireEvidence(input.pooledTuples === false && input.validationRowsOutsideRuntimeSummary === true, contract, 'TUPLE', 'tuple pooling or class separation is invalid');
  return true;
}

function validateSafeReference(reference, field, contract, allowAnchor = false) {
  requireEvidence(nonEmptyString(reference), contract, 'PROVENANCE', `${field} must be a non-empty relative reference`, { field });
  const [filePart, anchor] = reference.split('#', 2);
  requireEvidence(!path.isAbsolute(filePart) && !filePart.split(/[\\/]+/).includes('..') && (!allowAnchor || (anchor !== undefined && nonEmptyString(anchor))), contract, 'PROVENANCE', `${field} must remain within the evidence root`, { field });
}

function validateArtifactReferences(input, contract) {
  for (const field of ['artifact', 'summary']) {
    if (Object.hasOwn(input, field)) validateSafeReference(input[field], field, contract);
  }
  if (Object.hasOwn(input, 'artifacts')) {
    requireEvidence(Array.isArray(input.artifacts), contract, 'PROVENANCE', 'artifacts must be an array');
    for (const artifact of input.artifacts) validateSafeReference(artifact, 'artifacts', contract);
  }
  if (Object.hasOwn(input, 'artifactPath')) validateSafeReference(input.artifactPath, 'artifactPath', contract);
  if (Object.hasOwn(input, 'rawRowLinks')) {
    requireEvidence(Array.isArray(input.rawRowLinks) && input.rawRowLinks.length > 0, contract, 'PROVENANCE', 'rawRowLinks must contain at least one row reference');
    for (const link of input.rawRowLinks) validateSafeReference(link, 'rawRowLinks', contract, true);
  }
}

function validateProvenance(input, contract, mode) {
  const provenanceArtifact = typeof input.artifact === 'string' && /provenance/i.test(input.artifact);
  const hasProvenance = provenanceArtifact || Object.hasOwn(input, 'artifactPath') || ['artifactSha256', 'sourceSha', 'environment', 'command', 'rawRowLinks', 'externalCandidateIdentity'].some((field) => Object.hasOwn(input, field));
  if (!hasProvenance) return false;
  requireEvidence(!Object.hasOwn(input, 'containingDocumentationSha'), contract, 'PROVENANCE', 'containing documentation SHA must be omitted');
  requireEvidence(nonEmptyString(input.artifactSha256), contract, 'PROVENANCE', 'artifactSha256 must be a non-empty string', { field: 'artifactSha256' });
  requireEvidence(nonEmptyString(input.sourceSha), contract, 'PROVENANCE', 'sourceSha must be a non-empty string', { field: 'sourceSha' });
  requireEvidence(nonEmptyString(input.environment), contract, 'PROVENANCE', 'environment must be a non-empty string', { field: 'environment' });
  requireEvidence(nonEmptyString(input.command), contract, 'PROVENANCE', 'command must be a non-empty string', { field: 'command' });
  requireEvidence(nonEmptyString(input.externalCandidateIdentity), contract, 'PROVENANCE', 'externalCandidateIdentity must be a non-empty string', { field: 'externalCandidateIdentity' });
  requireEvidence(Array.isArray(input.rawRowLinks) && input.rawRowLinks.length > 0 && input.rawRowLinks.every(nonEmptyString), contract, 'PROVENANCE', 'rawRowLinks must be a non-empty string array', { field: 'rawRowLinks' });
  if (Object.hasOwn(input, 'artifactPath')) {
    const artifactPath = path.resolve(contract.evidenceDir, input.artifactPath);
    requireEvidence(artifactPath.startsWith(`${path.resolve(contract.evidenceDir)}${path.sep}`), contract, 'PROVENANCE', 'artifactPath escapes the evidence root', { field: 'artifactPath' });
    requireEvidence(fs.existsSync(artifactPath) && fs.statSync(artifactPath).isFile(), contract, 'PROVENANCE', 'artifactPath is not a readable file', { field: 'artifactPath' });
    const evidenceRoot = fs.realpathSync(contract.evidenceDir);
    requireEvidence(fs.realpathSync(artifactPath).startsWith(`${evidenceRoot}${path.sep}`), contract, 'PROVENANCE', 'artifactPath resolves outside the evidence root', { field: 'artifactPath' });
    requireEvidence(/^[a-f0-9]{64}$/i.test(input.artifactSha256), contract, 'PROVENANCE', 'artifactSha256 must be a SHA-256 digest for artifactPath', { field: 'artifactSha256' });
    const digest = crypto.createHash('sha256').update(fs.readFileSync(artifactPath)).digest('hex');
    requireEvidence(input.artifactSha256.toLowerCase() === digest, contract, 'PROVENANCE', 'artifactSha256 does not match artifactPath', { field: 'artifactSha256' });
  } else {
    requireEvidence(mode.startsWith('synthetic') && input.artifactSha256 === 'synthetic-symbolic-hash', contract, 'PROVENANCE', 'symbolic provenance must use the explicit synthetic schema');
  }
  return true;
}

function validatePendingDepth(input, contract) {
  const fields = ['pending_queue_depth', 'tupleCount', 'tupleIds', 'beforeAfterStatePreserved', 'hasPendingWork', 'batchDepth'];
  const hasPendingEvidence = fields.some((field) => Object.hasOwn(input, field));
  if (!hasPendingEvidence) return false;
  requireEvidence(input.pending_queue_depth === 'unavailable', contract, 'PENDING', 'numeric pending queue depth is not permitted');
  requireEvidence(input.tupleCount === contract.observationTupleIds.length, contract, 'PENDING', 'pending-depth tuple count does not match the manifest');
  requireEvidence(equalSets(input.tupleIds, contract.observationTupleIds), contract, 'PENDING', 'pending-depth tuple IDs do not match the manifest');
  for (const field of ['beforeAfterStatePreserved', 'hasPendingWork', 'batchDepth']) {
    requireEvidence(Object.hasOwn(input, field), contract, 'PENDING', `pending-depth field ${field} is missing`, { field });
  }
  requireEvidence(input.beforeAfterStatePreserved === true, contract, 'PENDING', 'pending-depth before/after state was not preserved');
  return true;
}

function validateCandidateInput(input, contract, mode = 'candidate') {
  requireEvidence(input && typeof input === 'object' && !Array.isArray(input), contract, 'SCHEMA', 'candidate input must be an object');
  if (input.suppliedArtifact === false) blockEvidence(contract, 'M56-B-ARTIFACT', 'required evidence is unavailable and cannot be inspected');
  requireEvidence(!Object.hasOwn(input, 'containingDocumentationSha'), contract, 'PROVENANCE', 'containing documentation SHA must be omitted');
  const rowClass = rowClassOf(input, contract);
  validateArtifactReferences(input, contract);
  validateRuntimeSummary(input, contract);
  validateGateBoundary(input, contract);
  const legacy = validateLegacy(input, rowClass, contract);
  if (legacy) return { resultClass: rowClass };
  validateWorkloadIdentity(input, rowClass, contract);
  if (rowClass === 'timed_success' || rowClass === 'expected_failure') validateTrials(input, contract);
  const distribution = validateDistribution(input, rowClass, contract);
  const val08 = validateVal08(input, contract);
  const pairing = validatePairing(input, contract);
  const throughput = validateThroughput(input, contract);
  const tuple = validateTuple(input, contract);
  const provenance = validateProvenance(input, contract, mode);
  const pending = validatePendingDepth(input, contract);
  const recognized = distribution || val08 || pairing || throughput || tuple || provenance || pending;
  if (!recognized && rowClass === undefined && !Object.hasOwn(input, 'existingGates')) rejectEvidence(contract, 'SCHEMA', 'candidate input has no recognized evidence class');
  if (rowClass === 'not_timed' && !distribution) rejectEvidence(contract, 'PROVENANCE', 'not_timed evidence has no distribution artifact set');
  return { resultClass: rowClass ?? 'timed_success' };
}

function validateCandidateReference(reference, field, contract, allowAnchor = false) {
  requireEvidence(nonEmptyString(reference), contract, 'PROVENANCE', `${field} must be a non-empty relative reference`, { field });
  const [filePart, anchor] = reference.split('#', 2);
  requireEvidence(!filePart.includes('\0') && !path.isAbsolute(filePart) && !filePart.split(/[\\/]+/).includes('..') && (!allowAnchor || nonEmptyString(anchor)), contract, 'PROVENANCE', `${field} must stay within the candidate root`, { field });
}

function candidateRootRealPath(candidateRoot, contract) {
  if (!fs.existsSync(candidateRoot)) blockEvidence(contract, 'M56-B-ARTIFACT', 'candidate evidence directory is unavailable', { candidateRoot });
  let stats;
  try {
    stats = fs.statSync(candidateRoot);
  } catch (error) {
    blockEvidence(contract, 'M56-B-ARTIFACT', 'candidate evidence directory cannot be inspected', { candidateRoot, error: String(error) });
  }
  requireEvidence(stats.isDirectory(), contract, 'SCHEMA', 'candidate root must be a directory', { candidateRoot });
  return fs.realpathSync(candidateRoot);
}

function resolveCandidateArtifact(candidateRoot, candidateRootReal, reference, contract, field) {
  validateCandidateReference(reference, field, contract);
  const resolved = path.resolve(candidateRoot, reference);
  requireEvidence(resolved.startsWith(`${path.resolve(candidateRoot)}${path.sep}`), contract, 'PROVENANCE', `${field} escapes the candidate root`, { field });
  if (!fs.existsSync(resolved)) blockEvidence(contract, 'M56-B-ARTIFACT', `${field} is unavailable`, { field, reference });
  let stats;
  try {
    stats = fs.statSync(resolved);
  } catch (error) {
    blockEvidence(contract, 'M56-B-ARTIFACT', `${field} cannot be inspected`, { field, reference, error: String(error) });
  }
  requireEvidence(stats.isFile(), contract, 'PROVENANCE', `${field} must identify a regular file`, { field, reference });
  const realPath = fs.realpathSync(resolved);
  requireEvidence(realPath.startsWith(`${candidateRootReal}${path.sep}`), contract, 'PROVENANCE', `${field} resolves outside the candidate root`, { field, reference });
  return { resolved, realPath };
}

function validateCandidateIdentity(bundle, contract) {
  requireEvidence(bundle.schemaVersion === 1 && bundle.schema === CANDIDATE_SCHEMA, contract, 'SCHEMA', 'candidate bundle schema is missing or unsupported');
  requireEvidence(bundle.synthetic !== true && !Object.hasOwn(bundle, 'syntheticSchema'), contract, 'SCHEMA', 'synthetic evidence cannot be relabeled as candidate evidence');
  const forbiddenFields = new Set(['fixtureId', 'kind', 'expected', 'expectedOutcome', 'expectedExit', 'expectedCode', 'syntheticProvenance', 'syntheticSchema', 'containingDocumentationSha']);
  const rejectFixtureFields = (value, location) => {
    if (Array.isArray(value)) {
      value.forEach((entry, index) => rejectFixtureFields(entry, `${location}[${index}]`));
      return;
    }
    if (!isRecord(value)) return;
    for (const [field, nested] of Object.entries(value)) {
      requireEvidence(!forbiddenFields.has(field), contract, 'SCHEMA', `candidate bundle contains fixture-only field ${field}`, { location: `${location}.${field}` });
      rejectFixtureFields(nested, `${location}.${field}`);
    }
  };
  rejectFixtureFields(bundle, 'bundle');
  requireEvidence(nonEmptyString(bundle.candidateId), contract, 'IDENTITY', 'candidateId is missing');
  const identity = bundle.candidateIdentity;
  requireEvidence(isRecord(identity), contract, 'PROVENANCE', 'candidateIdentity must be an object');
  requireEvidence(SOURCE_REVISION_PATTERN.test(identity.sourceRevision ?? ''), contract, 'PROVENANCE', 'candidate source revision must be an immutable 40-hex revision');
  requireEvidence(nonEmptyString(identity.environment), contract, 'PROVENANCE', 'candidate environment is missing');
  requireEvidence(nonEmptyString(identity.command), contract, 'PROVENANCE', 'candidate command is missing');
  requireEvidence(isRecord(identity.toolchain), contract, 'PROVENANCE', 'candidate toolchain is missing');
  for (const field of ['node', 'pnpm', 'rust', 'wasmBindgen']) {
    requireEvidence(TOOLCHAIN_VERSION_PATTERN.test(identity.toolchain[field] ?? '') && identity.toolchain[field] === contract.toolchainPins[field], contract, 'PROVENANCE', `candidate toolchain field ${field} does not match the repository pin`, { field });
  }
  requireEvidence(nonEmptyString(identity.externalCandidateIdentity) && /^(?:https?:\/\/|pr:|ci:)/i.test(identity.externalCandidateIdentity), contract, 'PROVENANCE', 'externalCandidateIdentity must identify an immutable PR or CI record');
  requireEvidence(!Object.hasOwn(bundle, 'containingDocumentationSha') && !Object.hasOwn(identity, 'containingDocumentationSha'), contract, 'PROVENANCE', 'containing documentation SHA must be omitted');
  return identity;
}

function validateCandidateArtifacts(bundle, candidateRoot, candidateRootReal, contract) {
  requireEvidence(Array.isArray(bundle.artifacts) && bundle.artifacts.length > 0, contract, 'PROVENANCE', 'candidate artifacts are missing');
  const artifacts = new Map();
  const paths = new Set();
  for (const artifact of bundle.artifacts) {
    requireEvidence(isRecord(artifact), contract, 'PROVENANCE', 'candidate artifact entry is malformed');
    requireEvidence(nonEmptyString(artifact.artifactId) && !artifacts.has(artifact.artifactId), contract, 'PROVENANCE', 'candidate artifactId is missing or duplicated');
    requireEvidence(nonEmptyString(artifact.path) && !paths.has(artifact.path), contract, 'PROVENANCE', 'candidate artifact path is missing or duplicated');
    requireEvidence(/^[a-f0-9]{64}$/i.test(artifact.sha256 ?? ''), contract, 'PROVENANCE', 'candidate artifact sha256 must be a SHA-256 digest');
    requireEvidence(['runtime-raw-rows', 'runtime-summaries', 'authoritative-observations', 'regression-gate'].includes(artifact.role), contract, 'PROVENANCE', 'candidate artifact role is missing or outside the typed candidate inventory');
    const resolved = resolveCandidateArtifact(candidateRoot, candidateRootReal, artifact.path, contract, 'artifact.path');
    const bytes = fs.readFileSync(resolved.realPath);
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    requireEvidence(artifact.sha256.toLowerCase() === digest, contract, 'PROVENANCE', 'candidate artifact sha256 does not match file content', { artifactId: artifact.artifactId });
    let parsed;
    try {
      parsed = JSON.parse(bytes.toString('utf8'));
    } catch (error) {
      rejectEvidence(contract, 'PROVENANCE', 'candidate artifact bytes are not valid JSON', { artifactId: artifact.artifactId, error: String(error) });
    }
    requireEvidence(isRecord(parsed), contract, 'PROVENANCE', 'candidate artifact JSON must be an object', { artifactId: artifact.artifactId });
    artifacts.set(artifact.artifactId, { ...artifact, realPath: resolved.realPath, parsed });
    paths.add(artifact.path);
  }
  return artifacts;
}

function validateCandidateArtifactLink(reference, artifact, anchor, contract, field) {
  validateCandidateReference(reference, field, contract, true);
  const [filePart, linkAnchor] = reference.split('#', 2);
  requireEvidence(filePart === artifact.path && linkAnchor === anchor, contract, 'PROVENANCE', `${field} does not identify the declared artifact and row`, { field });
}

function validateCandidateControl(control, frozenRow, contract) {
  requireEvidence(isRecord(control), contract, 'TUPLE', 'candidate control must be an object');
  const expected = frozenRow.controlValues ?? {};
  requireEvidence(equalArrays(Object.keys(control).sort(), Object.keys(expected).sort()), contract, 'TUPLE', 'candidate control keys do not match the frozen workload');
  for (const [field, frozenValue] of Object.entries(expected)) {
    const value = control[field];
    if (Array.isArray(frozenValue)) requireEvidence(frozenValue.includes(value), contract, 'TUPLE', `candidate control ${field} is outside the frozen values`, { field });
    else requireEvidence(value !== undefined && value !== null && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'), contract, 'TUPLE', `candidate control ${field} is missing`, { field });
  }
}

function candidateControlVariants(frozenRow) {
  const fields = Object.entries(frozenRow.controlValues ?? {});
  if (fields.length === 0) return [{}];
  let variants = [{}];
  for (const [field, frozenValue] of fields) {
    const values = Array.isArray(frozenValue) ? frozenValue : [undefined];
    variants = variants.flatMap((variant) => values.map((value) => value === undefined ? { ...variant, [field]: '*' } : { ...variant, [field]: value }));
  }
  return variants;
}

function candidateCoverageKey(row) {
  const control = Object.fromEntries(Object.entries(row.control ?? {}).filter(([field]) => ['batchWidth', 'observerCount'].includes(field)));
  return JSON.stringify([row.workloadId, row.size, row.metric, control]);
}

function requiredCandidateCoverage(contract) {
  const required = new Set();
  for (const frozenRow of contract.runtimeRows) {
    for (const size of frozenRow.sizes) {
      for (const metric of frozenRow.metricIds ?? [frozenRow.metricId]) {
        for (const control of candidateControlVariants(frozenRow)) required.add(JSON.stringify([frozenRow.id, size, metric, Object.fromEntries(Object.entries(control).filter(([field]) => ['batchWidth', 'observerCount'].includes(field)))]));
      }
    }
  }
  return required;
}

function validateCandidateCoverage(raw, contract) {
  const expectedWorkloads = new Set(contract.runtimeRows.map((row) => row.id));
  const observedWorkloads = new Set([...raw.groups.values()].map((rows) => rows[0].workloadId));
  requireEvidence(equalSets([...observedWorkloads].sort(), [...expectedWorkloads].sort()), contract, 'IDENTITY', 'candidate runtime coverage does not contain exactly the frozen W01-W16 workload set');
  const expected = requiredCandidateCoverage(contract);
  const observed = new Map();
  for (const rows of raw.groups.values()) {
    const key = candidateCoverageKey(rows[0]);
    requireEvidence(!observed.has(key), contract, 'TUPLE', 'candidate contains duplicate concrete workload/size/metric coverage', { key, tupleIds: [observed.get(key), rows[0].tupleId] });
    observed.set(key, rows[0].tupleId);
  }
  for (const key of expected) requireEvidence(observed.has(key), contract, 'IDENTITY', 'candidate omits a required concrete workload/size/metric/control tuple', { key });
}

function validateCandidatePendingState(row, contract) {
  requireEvidence(Object.hasOwn(row, 'pendingState'), contract, 'PENDING', 'candidate raw row is missing its required pendingState observation');
  requireEvidence(isRecord(row.pendingState), contract, 'PENDING', 'pendingState must be an object');
  for (const field of ['queueDepth', 'pendingQueueDepth', 'pending_queue_depth']) if (Object.hasOwn(row.pendingState, field)) requireEvidence(row.pendingState[field] === 'unavailable', contract, 'PENDING', 'numeric pending queue depth is not permitted');
  if (row.pendingState.state === 'unavailable') {
    requireEvidence(nonEmptyString(row.pendingState.reason) && nonEmptyString(row.pendingState.escalationId), contract, 'PENDING', 'unavailable pendingState requires a reason and escalationId');
    return row.pendingState;
  }
  requireEvidence(row.pendingState.state === 'available', contract, 'PENDING', 'pendingState must be available or unavailable');
  requireEvidence(typeof row.pendingState.hasPendingWork === 'boolean' && Number.isInteger(row.pendingState.batchDepth) && row.pendingState.batchDepth >= 0 && row.pendingState.beforeAfterStatePreserved === true, contract, 'PENDING', 'pendingState observation is incomplete');
  return row.pendingState;
}

function validateCandidateRawRows(bundle, identity, artifacts, contract) {
  requireEvidence(Array.isArray(bundle.rawRows) && bundle.rawRows.length > 0, contract, 'SCHEMA', 'candidate rawRows are missing');
  const rowsById = new Map();
  const groups = new Map();
  const unavailable = [];
  const pendingUnavailable = [];
  const matrixRowsById = new Map(contract.matrix.rows.map((row) => [row.id, row]));
  for (const row of bundle.rawRows) {
    requireEvidence(isRecord(row), contract, 'SCHEMA', 'candidate raw row is malformed');
    requireEvidence(nonEmptyString(row.rawRowId) && !rowsById.has(row.rawRowId), contract, 'IDENTITY', 'candidate rawRowId is missing or duplicated');
    requireEvidence(nonEmptyString(row.tupleId), contract, 'IDENTITY', 'candidate tupleId is missing');
    requireEvidence(nonEmptyString(row.rowId), contract, 'IDENTITY', 'candidate rowId is missing');
    requireEvidence(nonEmptyString(row.workloadId) && matrixRowsById.has(row.workloadId), contract, 'IDENTITY', 'candidate workloadId is not in W01-W16 frozen scope');
    const frozenRow = matrixRowsById.get(row.workloadId);
    const frozenClass = rowResultClass(frozenRow);
    requireEvidence(frozenRow.shortId !== 'W17', contract, 'CLASS', 'W17 distribution evidence is outside this M56-05 ingestion slice');
    if (frozenClass === undefined) {
      requireEvidence(Array.isArray(frozenRow.resultClassInstanceIds) && nonEmptyString(row.resultClassInstanceId) && frozenRow.resultClassInstanceIds.includes(row.resultClassInstanceId), contract, 'CLASS', 'candidate resultClassInstanceId is not in the frozen per-instance class set');
      requireEvidence(row.resultClassInstanceId.startsWith(`${frozenRow.id}-S${row.size}-`), contract, 'CLASS', 'candidate resultClassInstanceId is not bound to the candidate workload size');
      requireEvidence(row.resultClass === resultClassFromInstance(row.resultClassInstanceId), contract, 'CLASS', 'candidate resultClass does not match its frozen per-instance result class');
    } else {
      requireEvidence(row.resultClass === frozenClass && (row.resultClass === 'timed_success' || row.resultClass === 'expected_failure'), contract, 'CLASS', 'candidate resultClass does not match the frozen workload');
    }
    requireEvidence(nonEmptyString(row.metric) && (frozenRow.metricIds ?? [frozenRow.metricId]).includes(row.metric), contract, 'TUPLE', 'candidate metric is outside the frozen workload boundary');
    for (const field of ['scenario', 'layer', 'executionMode', 'fixture']) requireEvidence(row[field] === (field === 'scenario' ? frozenRow.domain : frozenRow[field]), contract, 'TUPLE', `candidate ${field} does not match the frozen workload`, { field });
    requireEvidence(Number.isInteger(row.size) && frozenRow.sizes.includes(row.size), contract, 'TUPLE', 'candidate size is outside the frozen workload boundary');
    validateCandidateControl(row.control, frozenRow, contract);
    requireEvidence(nonEmptyString(row.sourceRevision) && row.sourceRevision === identity.sourceRevision, contract, 'PROVENANCE', 'candidate raw row sourceRevision is not bound to candidateIdentity');
    requireEvidence(equalJson(row.environment, identity.environment), contract, 'PROVENANCE', 'candidate raw row environment is not bound to candidateIdentity');
    requireEvidence(equalArrays(row.tupleKey, contract.expectedTupleFields), contract, 'TUPLE', 'candidate raw row tupleKey is incomplete');
    requireEvidence(nonEmptyString(row.artifactId) && artifacts.has(row.artifactId), contract, 'PROVENANCE', 'candidate raw row artifactId is missing or unknown');
    validateCandidateArtifactLink(row.rawRowLink, artifacts.get(row.artifactId), row.rawRowId, contract, 'rawRowLink');
    requireEvidence(row.phase === 'warmup' || row.phase === 'measured', contract, 'TRIALS', 'candidate raw row phase is invalid');
    if (row.phase === 'warmup') requireEvidence(Number.isInteger(row.warmupIndex) && row.warmupIndex >= 1 && row.warmupIndex <= 2 && !Object.hasOwn(row, 'trialIndex'), contract, 'TRIALS', 'candidate warmup index is invalid');
    else requireEvidence(Number.isInteger(row.trialIndex) && row.trialIndex >= 1 && row.trialIndex <= 10 && !Object.hasOwn(row, 'warmupIndex'), contract, 'TRIALS', 'candidate measured trial index is invalid');
    requireEvidence(isRecord(row.observation) && (row.observation.state === 'available' || row.observation.state === 'unavailable'), contract, 'TRIALS', 'candidate observation state is missing');
    requireEvidence(isRecord(row.calibration), contract, 'TRIALS', 'candidate calibration evidence is missing');
    if (row.observation.state === 'available') {
      requireEvidence(Number.isFinite(row.observation.valueNs) && row.observation.valueNs > 0, contract, 'TRIALS', 'candidate observation value must be a positive finite duration');
      requireEvidence(row.calibration.state === 'calibrated' && row.calibration.timerReliable === true && row.calibration.durationNs === row.observation.valueNs && Number.isInteger(row.calibration.attempts) && row.calibration.attempts > 0 && nonEmptyString(row.calibration.policy), contract, 'TRIALS', 'candidate duration is not positively calibrated with a reliable timer');
    }
    else {
      requireEvidence(nonEmptyString(row.observation.reason) && nonEmptyString(row.observation.escalationId), contract, 'TRIALS', 'unavailable candidate observation requires a reason and escalationId');
      requireEvidence(row.calibration.state === 'unavailable' && nonEmptyString(row.calibration.reason) && nonEmptyString(row.calibration.escalationId), contract, 'TRIALS', 'unavailable candidate observation requires unavailable calibration evidence');
      unavailable.push(row);
    }
    const pendingState = validateCandidatePendingState(row, contract);
    if (pendingState.state === 'unavailable') {
      const blockedRow = { ...row, observation: { state: 'unavailable', availabilityClass: 'pending-state', reason: pendingState.reason, escalationId: pendingState.escalationId } };
      unavailable.push(blockedRow);
      pendingUnavailable.push(blockedRow);
    }
    const artifact = artifacts.get(row.artifactId);
    requireEvidence(artifact.role === 'runtime-raw-rows' && artifact.parsed.artifactType === 'runtime-raw-rows' && artifact.parsed.sourceRevision === identity.sourceRevision && Array.isArray(artifact.parsed.rawRows), contract, 'PROVENANCE', 'candidate raw row artifact does not contain a typed runtime raw-row payload');
    const rawAnchors = artifact.parsed.rawRows.filter((entry) => entry?.rawRowId === row.rawRowId);
    requireEvidence(rawAnchors.length === 1 && equalJson(rawAnchors[0], row), contract, 'PROVENANCE', 'candidate raw row does not match its unique anchored artifact bytes', { rawRowId: row.rawRowId, artifactId: row.artifactId });
    rowsById.set(row.rawRowId, row);
    if (!groups.has(row.tupleId)) groups.set(row.tupleId, []);
    groups.get(row.tupleId).push(row);
  }

  for (const [tupleId, rows] of groups) {
    const identityFields = rows[0];
    for (const row of rows.slice(1)) {
      for (const field of ['rowId', 'workloadId', 'metric', 'scenario', 'layer', 'executionMode', 'fixture', 'size', 'control', 'tupleKey', 'sourceRevision', 'environment', 'resultClass', 'resultClassInstanceId']) requireEvidence(equalJson(row[field], identityFields[field]), contract, 'TUPLE', `candidate tuple ${tupleId} contains pooled or mismatched fields`, { tupleId, field });
    }
    const warmups = rows.filter((row) => row.phase === 'warmup').sort((left, right) => left.warmupIndex - right.warmupIndex);
    const measured = rows.filter((row) => row.phase === 'measured').sort((left, right) => left.trialIndex - right.trialIndex);
    requireEvidence(equalArrays(warmups.map((row) => row.warmupIndex), [1, 2]), contract, 'TRIALS', `candidate tuple ${tupleId} does not contain exactly two warmups`, { tupleId });
    requireEvidence(equalArrays(measured.map((row) => row.trialIndex), contract.matrix.sharedPolicy.trialIndices), contract, 'TRIALS', `candidate tuple ${tupleId} does not contain the exact ten measured trials`, { tupleId });
  }
  const rawArtifacts = [...artifacts.values()].filter((artifact) => artifact.role === 'runtime-raw-rows');
  requireEvidence(rawArtifacts.length > 0, contract, 'PROVENANCE', 'candidate runtime raw-row artifact inventory is missing');
  for (const artifact of rawArtifacts) {
    requireEvidence(Array.isArray(artifact.parsed.rawRows), contract, 'PROVENANCE', 'candidate raw-row artifact payload is not an array', { artifactId: artifact.artifactId });
    const payloadIds = new Set();
    for (const entry of artifact.parsed.rawRows) {
      requireEvidence(isRecord(entry) && nonEmptyString(entry.rawRowId) && !payloadIds.has(entry.rawRowId), contract, 'PROVENANCE', 'candidate raw-row artifact contains a malformed or duplicate payload record', { artifactId: artifact.artifactId, rawRowId: entry?.rawRowId });
      payloadIds.add(entry.rawRowId);
    }
    const declaredRows = bundle.rawRows.filter((row) => row.artifactId === artifact.artifactId);
    const declaredIds = declaredRows.map((row) => row.rawRowId);
    requireEvidence(equalSets([...payloadIds].sort(), [...declaredIds].sort()), contract, 'PROVENANCE', 'candidate raw-row artifact and bundle entries are not bidirectionally reconciled', { artifactId: artifact.artifactId });
    for (const row of declaredRows) requireEvidence(equalJson(artifact.parsed.rawRows.find((entry) => entry.rawRowId === row.rawRowId), row), contract, 'PROVENANCE', 'candidate raw-row artifact payload differs from its bundle entry', { artifactId: artifact.artifactId, rawRowId: row.rawRowId });
  }
  return { rowsById, groups, unavailable, pendingUnavailable };
}

function pairGroupKey(rows, includeMetric = true) {
  const row = rows[0];
  return JSON.stringify([row.size, includeMetric ? row.metric : undefined, row.pairingTuple]);
}

function comparableControlForGroup(group, pairId, contract) {
  const row = group[0];
  const firstMeasured = group.find((candidate) => candidate.phase === 'measured');
  const declaredWork = firstMeasured?.pairExecution?.declaredWork;
  const frozenRow = contract.rowsByShortId.get(row.workloadId.slice(-3));
  if (pairId === 'W03/W04' || pairId === 'W08/W09') {
    requireEvidence(Number.isInteger(declaredWork) && declaredWork > 0, contract, 'PAIRING', `candidate ${pairId} comparable declared work is missing`);
    return { declaredWork };
  }
  if (pairId === 'W05/W06') return { batchWidth: row.control.batchWidth };
  if (pairId === 'W10/W11') {
    const expectedPendingWork = frozenRow?.controlValues?.pendingWork;
    requireEvidence(row.control.pendingWork === expectedPendingWork, contract, 'PAIRING', 'candidate W10/W11 pendingWork does not match the frozen no-work control');
    return { pendingWork: expectedPendingWork };
  }
  if (pairId === 'W12/W13') {
    const expectedValue = frozenRow?.controlValues?.failingBindingPosition;
    requireEvidence(row.control.failingBindingPosition === expectedValue, contract, 'PAIRING', 'candidate W12/W13 failing binding position does not match its frozen workload control');
    return { failingBindingPosition: expectedValue === 'declared' || /^same declared position as W12$/i.test(String(expectedValue)) ? 'declared' : expectedValue };
  }
  if (pairId === 'W14/W15/W16') {
    if (row.workloadId === 'M56-F07-W14') {
      requireEvidence(nonEmptyString(row.control.pauseTrigger), contract, 'PAIRING', 'candidate W14 pause trigger is missing from the triad control');
      return { pauseTrigger: row.control.pauseTrigger };
    }
    return row.pairingTuple?.comparableControl;
  }
  return {};
}

function validatePairExecutionEvidence(memberGroups, memberShortIds, pairId, contract) {
  const byMember = memberGroups.map((groups) => {
    const map = new Map();
    for (const group of groups) {
      const key = pairGroupKey(group, memberShortIds.length !== 3);
      requireEvidence(!map.has(key), contract, 'PAIRING', `candidate ${pairId} contains duplicate concrete control groups`, { key });
      map.set(key, group);
    }
    return map;
  });
  const keys = [...byMember[0].keys()].sort();
  for (const member of byMember.slice(1)) requireEvidence(equalSets(keys, [...member.keys()].sort()), contract, 'PAIRING', `candidate ${pairId} concrete paired tuple coverage is not aligned`);
  for (const key of keys) {
    const groups = byMember.map((member) => member.get(key));
    const comparableControls = groups.map((group) => {
      const expected = comparableControlForGroup(group, pairId, contract);
      const actual = group[0].pairingTuple?.comparableControl;
      requireEvidence(isRecord(actual) && equalJson(actual, expected), contract, 'PAIRING', `candidate ${pairId} comparable control is not bound to its frozen control values`);
      return actual;
    });
    for (const control of comparableControls.slice(1)) requireEvidence(equalJson(control, comparableControls[0]), contract, 'PAIRING', `candidate ${pairId} comparable control differs between members`);
    const measuredGroups = groups.map((group) => group.filter((row) => row.phase === 'measured').sort((left, right) => left.trialIndex - right.trialIndex));
    const trialIndices = measuredGroups[0].map((row) => row.trialIndex);
    for (const measured of measuredGroups) requireEvidence(equalArrays(measured.map((row) => row.trialIndex), trialIndices), contract, 'PAIRING', `candidate ${pairId} measured trial indices are not aligned`);
    for (let index = 0; index < measuredGroups[0].length; index += 1) {
      const trialIndex = trialIndices[index];
      const expectedOrder = memberShortIds.length === 3
        ? (trialIndex % 2 === 1 ? ['reset', 'W14', 'reset', 'W15', 'reset', 'W16'] : ['reset', 'W14', 'reset', 'W16', 'reset', 'W15'])
        : (trialIndex % 2 === 1 ? ['reset', memberShortIds[0], 'reset', memberShortIds[1]] : ['reset', memberShortIds[1], 'reset', memberShortIds[0]]);
      const rows = measuredGroups.map((group) => group[index]);
      if (pairId === 'W10/W11' || pairId === 'W12/W13') for (const row of rows) {
        const expected = comparableControlForGroup([row], pairId, contract);
        requireEvidence(isRecord(row.pairingTuple?.comparableControl) && equalJson(row.pairingTuple.comparableControl, expected), contract, 'PAIRING', `candidate ${pairId} measured trial ${trialIndex} comparable control is not bound to its frozen workload row`);
      }
      const checkpointIds = [];
      for (const row of rows) {
        requireEvidence(isRecord(row.pairExecution) && row.pairExecution.trialIndex === trialIndex, contract, 'PAIRING', `candidate ${pairId} paired trial execution provenance is missing or misindexed`);
        requireEvidence(equalArrays(row.pairExecution.executionOrder, expectedOrder), contract, 'PAIRING', `candidate ${pairId} paired trial execution order does not match the frozen reset contract`);
        requireEvidence(equalArrays(row.pairExecution.resetBoundaries, ['before-first-member', 'between-members', 'after-second-member']) && nonEmptyString(row.pairExecution.resetStateId), contract, 'PAIRING', `candidate ${pairId} paired trial reset provenance is incomplete`);
        requireEvidence(isRecord(row.pairExecution.resetEvidence) && row.pairExecution.resetEvidence.beforeFirstMember === true && row.pairExecution.resetEvidence.betweenMembers === true && row.pairExecution.resetEvidence.afterSecondMember === true && nonEmptyString(row.pairExecution.resetEvidence.baselineId), contract, 'PAIRING', `candidate ${pairId} paired trial reset observation is incomplete`);
        requireEvidence(isRecord(row.pairingTuple) && row.pairingTuple.size === row.size && (row.pairingTuple.metric === row.metric || memberShortIds.length === 3) && row.pairingTuple.sourceRevision === row.sourceRevision && equalJson(row.pairingTuple.environment, row.environment) && nonEmptyString(row.pairingTuple.sharedFixture) && nonEmptyString(row.pairingTuple.calibrationPolicy) && Array.isArray(row.pairingTuple.correctnessAssertions) && row.pairingTuple.correctnessAssertions.length > 0, contract, 'PAIRING', `candidate ${pairId} comparable tuple evidence is incomplete`);
        requireEvidence(Number.isInteger(row.pairExecution.declaredWork) && row.pairExecution.declaredWork > 0, contract, 'PAIRING', `candidate ${pairId} concrete comparable work is missing`);
        const controlWork = Object.entries(row.control ?? {}).find(([field, value]) => /(?:operationCount|generatedWrites|batchWidth|observerCount)/i.test(field) && Number.isInteger(value) && value > 0)?.[1];
        if (controlWork !== undefined) requireEvidence(controlWork === row.pairExecution.declaredWork, contract, 'PAIRING', `candidate ${pairId} concrete comparable work is not bound to its control`);
        if (memberShortIds.length === 3) {
          requireEvidence(isRecord(row.pairExecution.checkpointEvidence) && row.pairExecution.checkpointEvidence.establishedBy === 'W14' && nonEmptyString(row.pairExecution.checkpointEvidence.checkpointId) && nonEmptyString(row.pairExecution.checkpointEvidence.cloneId) && row.pairExecution.checkpointEvidence.trigger === comparableControls[0].pauseTrigger, contract, 'PAIRING', 'candidate W14-W16 checkpoint/reset evidence is incomplete or not bound to the W14 trigger');
          checkpointIds.push(row.pairExecution.checkpointEvidence.checkpointId);
        }
      }
      const first = rows[0];
      for (const row of rows.slice(1)) {
        requireEvidence(equalJson(row.pairingTuple, first.pairingTuple), contract, 'PAIRING', `candidate ${pairId} comparable tuple identity differs between members`);
        requireEvidence(row.pairExecution.declaredWork === first.pairExecution.declaredWork && row.pairExecution.resetStateId === first.pairExecution.resetStateId && equalJson(row.pairExecution.resetEvidence, first.pairExecution.resetEvidence), contract, 'PAIRING', `candidate ${pairId} concrete work or reset identity differs between members`);
      }
      if (memberShortIds.length === 3) requireEvidence(new Set(checkpointIds).size === 1, contract, 'PAIRING', 'candidate W14-W16 members do not use the same settled PAUSED checkpoint');
    }
  }
}

function validateCandidatePairings(bundle, raw, contract) {
  const pairings = bundle.pairings;
  requireEvidence(Array.isArray(pairings), contract, 'PAIRING', 'candidate pairings are missing');
  const pairingsById = new Map();
  for (const pairing of pairings) {
    requireEvidence(isRecord(pairing) && nonEmptyString(pairing.pairId) && !pairingsById.has(pairing.pairId), contract, 'PAIRING', 'candidate pairing descriptor is malformed or duplicated');
    pairingsById.set(pairing.pairId, pairing);
  }
  const presentWorkloads = new Set([...raw.groups.values()].map((rows) => rows[0].workloadId));
  for (const pairId of contract.rotatablePairs) {
    const [firstShortId, secondShortId] = pairId.split('/');
    const first = contract.rowsByShortId.get(firstShortId);
    const second = contract.rowsByShortId.get(secondShortId);
    if (!presentWorkloads.has(first.id) && !presentWorkloads.has(second.id)) continue;
    requireEvidence(presentWorkloads.has(first.id) && presentWorkloads.has(second.id), contract, 'PAIRING', `candidate pair ${pairId} is incomplete`);
    const pairing = pairingsById.get(pairId);
    requireEvidence(pairing, contract, 'PAIRING', `candidate pair ${pairId} metadata is missing`);
    requireEvidence(equalSets(pairing.workloadIds, [first.id, second.id]), contract, 'PAIRING', `candidate pair ${pairId} workload IDs are invalid`);
    if (pairId === 'W08/W09') {
      requireEvidence(isRecord(pairing.members) && isRecord(pairing.members.W08) && isRecord(pairing.members.W09), contract, 'PAIRING', 'candidate W08/W09 member metadata is incomplete');
      const expectedOrder = `oddMeasuredTrial: ${first.reset.oddMeasuredTrial.join(' → ')}; evenMeasuredTrial: ${first.reset.evenMeasuredTrial.join(' → ')}`;
      requireEvidence(normalizeOrder(pairing.exactOrder) === normalizeOrder(expectedOrder), contract, 'PAIRING', 'candidate W08/W09 order does not match the frozen odd/even contract');
      requireEvidence(pairing.comparison_group === first.comparison_group && pairing.comparison_group === second.comparison_group, contract, 'PAIRING', 'candidate W08/W09 comparison_group is not frozen');
      for (const [shortId, frozen] of [['W08', first], ['W09', second]]) {
        const member = pairing.members[shortId];
        requireEvidence(member.comparison_group === pairing.comparison_group && equalJson(member.fixture_tuple, frozen.fixture_tuple) && equalJson(member.reset, frozen.reset), contract, 'PAIRING', `candidate ${shortId} pair metadata does not match the frozen contract`);
      }
      requireEvidence(equalJson(pairing.members.W08.fixture_tuple, pairing.members.W09.fixture_tuple) || (pairing.members.W08.fixture_tuple.size === pairing.members.W09.fixture_tuple.size && pairing.members.W08.fixture_tuple.sourceRevision === pairing.members.W09.fixture_tuple.sourceRevision && pairing.members.W08.fixture_tuple.environment === pairing.members.W09.fixture_tuple.environment), contract, 'PAIRING', 'candidate W08/W09 shared fixture tuple is mismatched');
      requireEvidence(equalJson(pairing.members.W08.reset, pairing.members.W09.reset), contract, 'PAIRING', 'candidate W08/W09 reset metadata is mismatched');
    } else {
      const expectedOrder = { oddMeasuredTrial: [firstShortId, secondShortId], evenMeasuredTrial: [secondShortId, firstShortId] };
      requireEvidence(equalJson(pairing.order, expectedOrder), contract, 'PAIRING', `candidate pair ${pairId} order does not match the frozen rotation`);
    }
    for (const workloadId of [first.id, second.id]) {
      const rows = [...raw.groups.values()].filter((group) => group[0].workloadId === workloadId).flat();
      requireEvidence(rows.every((row) => row.pairId === pairId && (pairId !== 'W08/W09' || row.comparisonGroup === pairing.comparison_group)), contract, 'PAIRING', `candidate ${workloadId} rows are not bound to ${pairId}`);
    }
    validatePairExecutionEvidence(
      [first.id, second.id].map((workloadId) => [...raw.groups.values()].filter((group) => group[0].workloadId === workloadId)),
      [firstShortId, secondShortId],
      pairId,
      contract,
    );
    if (pairId === 'W08/W09') {
      const firstRows = [...raw.groups.values()].find((group) => group[0].workloadId === first.id);
      const secondRows = [...raw.groups.values()].find((group) => group[0].workloadId === second.id);
      const firstMeasured = firstRows.filter((row) => row.phase === 'measured').sort((left, right) => left.trialIndex - right.trialIndex);
      const secondMeasured = secondRows.filter((row) => row.phase === 'measured').sort((left, right) => left.trialIndex - right.trialIndex);
      requireEvidence(firstMeasured.length === secondMeasured.length, contract, 'PAIRING', 'candidate W08/W09 measured trial counts are not aligned');
      for (let index = 0; index < firstMeasured.length; index += 1) {
        const left = firstMeasured[index];
        const right = secondMeasured[index];
        const expectedOrder = (left.trialIndex % 2 === 1) ? ['reset', 'W08', 'reset', 'W09'] : ['reset', 'W09', 'reset', 'W08'];
        for (const row of [left, right]) {
          requireEvidence(isRecord(row.pairExecution) && row.pairExecution.trialIndex === left.trialIndex, contract, 'PAIRING', 'candidate paired trial execution provenance is missing or misindexed');
          requireEvidence(equalArrays(row.pairExecution.executionOrder, expectedOrder), contract, 'PAIRING', 'candidate paired trial execution order does not match the frozen odd/even reset contract');
          requireEvidence(equalArrays(row.pairExecution.resetBoundaries, ['before-first-member', 'between-members', 'after-second-member']) && nonEmptyString(row.pairExecution.resetStateId), contract, 'PAIRING', 'candidate paired trial reset provenance is incomplete');
          requireEvidence(Number.isInteger(row.pairExecution.declaredWork) && row.pairExecution.declaredWork > 0 && row.pairExecution.memberWork === row.pairExecution.declaredWork, contract, 'PAIRING', 'candidate paired trial concrete work is not positive and self-consistent');
          const controlWork = Object.entries(row.control).find(([field, value]) => /(?:work|writes|count)/i.test(field) && Number.isInteger(value) && value > 0)?.[1];
          requireEvidence(controlWork === row.pairExecution.memberWork, contract, 'PAIRING', 'candidate paired trial concrete work is not bound to its control');
        }
        requireEvidence(left.pairExecution.declaredWork === right.pairExecution.declaredWork && left.pairExecution.memberWork === right.pairExecution.memberWork && left.pairExecution.resetStateId === right.pairExecution.resetStateId, contract, 'PAIRING', 'candidate W08/W09 paired trial work or reset identity differs');
      }
    }
  }
  const triadPresent = ['W14', 'W15', 'W16'].some((shortId) => presentWorkloads.has(contract.rowsByShortId.get(shortId).id));
  if (triadPresent) {
    requireEvidence(['W14', 'W15', 'W16'].every((shortId) => presentWorkloads.has(contract.rowsByShortId.get(shortId).id)), contract, 'PAIRING', 'candidate W14-W16 triad is incomplete');
    const triad = pairingsById.get('W14/W15/W16');
    requireEvidence(triad && equalSets(triad.workloadIds, ['M56-F07-W14', 'M56-F07-W15', 'M56-F07-W16']) && equalJson(triad.triad, contract.rowsByShortId.get('W14').triad), contract, 'PAIRING', 'candidate W14-W16 triad metadata is missing or mismatched');
    requireEvidence(isRecord(triad.members), contract, 'PAIRING', 'candidate W14-W16 triad members are missing');
    for (const shortId of ['W14', 'W15', 'W16']) {
      const frozen = contract.rowsByShortId.get(shortId);
      const member = triad.members[shortId];
      requireEvidence(isRecord(member) && member.comparison_group === frozen.comparison_group && equalJson(member.fixture_tuple, frozen.fixture_tuple) && equalJson(member.reset, frozen.reset) && equalJson(member.triad, frozen.triad), contract, 'PAIRING', `candidate ${shortId} triad metadata does not match the frozen contract`);
    }
    for (const workloadId of ['M56-F07-W14', 'M56-F07-W15', 'M56-F07-W16']) {
      const rows = [...raw.groups.values()].filter((group) => group[0].workloadId === workloadId).flat();
      requireEvidence(rows.every((row) => row.pairId === 'W14/W15/W16'), contract, 'PAIRING', `candidate ${workloadId} rows are not bound to the frozen triad`);
    }
    validatePairExecutionEvidence(
      ['M56-F07-W14', 'M56-F07-W15', 'M56-F07-W16'].map((workloadId) => [...raw.groups.values()].filter((group) => group[0].workloadId === workloadId)),
      ['W14', 'W15', 'W16'],
      'W14/W15/W16',
      contract,
    );
  }
  return pairingsById;
}

function validateCandidateVal08(bundle, raw, pairingsById, contract) {
  const hasW08 = [...raw.groups.values()].some((rows) => rows[0].workloadId === 'M56-F07-W08');
  if (!hasW08) return;
  const val08 = bundle.val08;
  requireEvidence(isRecord(val08), contract, 'VAL08', 'candidate VAL-08 evidence is missing');
  requireEvidence(val08.pairId === 'W08/W09' && equalSets(val08.workloadIds, contract.freeze.val08.rows), contract, 'VAL08', 'candidate VAL-08 workload identity is invalid');
  requireEvidence(pairingsById.has('W08/W09'), contract, 'VAL08', 'candidate VAL-08 pairing is missing');
  requireEvidence(equalArrays(val08.order, ['Root A', 'Root B', 'Root A']) && val08.hostTaskYield === true, contract, 'VAL08', 'candidate VAL-08 order or host-task assertion is incomplete');
  requireEvidence(nonEmptyString(val08.callbackIdentity) && nonEmptyString(val08.progress) && val08.noDuplicateExecution === true && val08.finalQuiescence === true, contract, 'VAL08', 'candidate VAL-08 production assertions are incomplete');
  requireEvidence(isRecord(val08.w09Control) && nonEmptyString(val08.w09Control.callbackIdentity) && nonEmptyString(val08.w09Control.progress) && val08.w09Control.noDuplicateExecution === true && val08.w09Control.finalQuiescence === true && val08.w09Control.hostTaskYieldClaim === false, contract, 'VAL08', 'candidate W09 control assertions are incomplete');
  const pairTupleIds = [...raw.groups.values()].filter((rows) => ['M56-F07-W08', 'M56-F07-W09'].includes(rows[0].workloadId)).map((rows) => rows[0].tupleId).sort();
  requireEvidence(Array.isArray(val08.tupleIds) && equalArrays([...val08.tupleIds].sort(), pairTupleIds), contract, 'VAL08', 'candidate VAL-08 tuple coverage is incomplete');
  for (const group of raw.groups.values()) if (['M56-F07-W08', 'M56-F07-W09'].includes(group[0].workloadId)) for (const row of group) if (row.pendingState.state === 'available') requireEvidence(row.pendingState.hasPendingWork === false && row.pendingState.batchDepth === 0 && row.pendingState.beforeAfterStatePreserved === true, contract, 'VAL08', 'candidate W08/W09 raw pending observation is not final quiescence');
}

function validateCandidateVal08Quiescence(raw, authoritative, contract) {
  if (authoritative.unavailable.length > 0) return;
  for (const size of [16, 64, 256]) {
    const observation = authoritative.byId.get(`M56-S04-S${size}-IDLE-BD0`);
    for (const group of raw.groups.values()) if (['M56-F07-W08', 'M56-F07-W09'].includes(group[0].workloadId) && group[0].size === size) for (const row of group) if (row.pendingState.state === 'available') requireEvidence(row.pendingState.hasPendingWork === observation.hasPendingWork && row.pendingState.batchDepth === observation.batchDepth, contract, 'VAL08', 'candidate W08/W09 raw pending state does not match the authoritative final quiescence observation', { size, tupleId: row.tupleId });
  }
}

function validateCandidateSummaries(bundle, identity, artifacts, raw, contract) {
  requireEvidence(Array.isArray(bundle.summaries), contract, 'SUMMARY', 'candidate summaries are missing');
  const summariesByTuple = new Map();
  for (const summary of bundle.summaries) {
    requireEvidence(isRecord(summary) && nonEmptyString(summary.summaryId) && !summariesByTuple.has(summary.tupleId), contract, 'SUMMARY', 'candidate summary is malformed or duplicated');
    const group = raw.groups.get(summary.tupleId);
    requireEvidence(group, contract, 'SUMMARY', 'candidate summary references an unknown tuple');
    const first = group[0];
    requireEvidence(summary.resultClass === first.resultClass && summary.metric === first.metric && summary.workloadId === first.workloadId && summary.sourceRevision === identity.sourceRevision && equalJson(summary.environment, identity.environment), contract, 'SUMMARY', 'candidate summary identity is not bound to its raw rows');
    for (const field of ['rowId', 'scenario', 'layer', 'executionMode', 'fixture', 'size', 'control', 'tupleKey']) requireEvidence(equalJson(summary[field], first[field]), contract, 'SUMMARY', `candidate summary ${field} does not match its complete tuple identity`, { field, tupleId: summary.tupleId });
    if (Object.hasOwn(first, 'resultClassInstanceId')) requireEvidence(summary.resultClassInstanceId === first.resultClassInstanceId, contract, 'SUMMARY', 'candidate summary per-instance result class is not bound to its raw rows');
    requireEvidence(nonEmptyString(summary.artifactId) && artifacts.has(summary.artifactId), contract, 'PROVENANCE', 'candidate summary artifactId is missing or unknown');
    validateCandidateArtifactLink(summary.summaryLink, artifacts.get(summary.artifactId), summary.summaryId, contract, 'summaryLink');
    const measured = group.filter((row) => row.phase === 'measured').sort((left, right) => left.trialIndex - right.trialIndex);
    const measuredIds = measured.map((row) => row.rawRowId);
    requireEvidence(equalArrays(summary.rawRowIds, measuredIds) && equalArrays(summary.p95InputRawRowIds, measuredIds), contract, 'SUMMARY', 'candidate summary is not linked to the same ten measured raw rows');
    requireEvidence(isRecord(summary.p95), contract, 'SUMMARY', 'candidate p95 summary is missing');
    if (measured.some((row) => row.observation.state === 'unavailable')) requireEvidence(summary.p95.state === 'unavailable' && nonEmptyString(summary.p95.reason) && !Object.hasOwn(summary.p95, 'valueNs'), contract, 'SUMMARY', 'unavailable measured rows cannot receive a numeric p95');
    else {
      const values = measured.map((row) => row.observation.valueNs).sort((left, right) => left - right);
      requireEvidence((!Object.hasOwn(summary.p95, 'state') || summary.p95.state === 'available') && Number.isFinite(summary.p95.valueNs) && summary.p95.valueNs === values[Math.ceil(values.length * 0.95) - 1], contract, 'SUMMARY', 'candidate p95 does not match the same ten measured rows');
    }
    const summaryArtifact = artifacts.get(summary.artifactId);
    requireEvidence(summaryArtifact.role === 'runtime-summaries' && summaryArtifact.parsed.artifactType === 'runtime-summaries' && summaryArtifact.parsed.sourceRevision === identity.sourceRevision && Array.isArray(summaryArtifact.parsed.summaries), contract, 'PROVENANCE', 'candidate summary artifact does not contain a typed runtime summary payload');
    const summaryAnchors = summaryArtifact.parsed.summaries.filter((entry) => entry?.summaryId === summary.summaryId);
    requireEvidence(summaryAnchors.length === 1 && equalJson(summaryAnchors[0], summary), contract, 'PROVENANCE', 'candidate summary does not match its unique anchored artifact bytes', { summaryId: summary.summaryId, artifactId: summary.artifactId });
    if (Object.hasOwn(summary, 'thresholdClaim')) requireEvidence(summary.thresholdClaim === false, contract, 'SUMMARY', 'candidate summary contains a threshold claim');
    const allowed = contract.rowsByShortId.get(first.workloadId.slice(-3))?.boundaries?.throughputDenominators ?? [];
    if (allowed.length > 0) requireEvidence(isRecord(summary.throughput), contract, 'THROUGHPUT', 'candidate throughput derivation is missing');
    if (Object.hasOwn(summary, 'throughput')) requireEvidence(isRecord(summary.throughput) && Number.isFinite(summary.throughput.completedOperationCount) && summary.throughput.completedOperationCount > 0 && nonEmptyString(summary.throughput.formula) && /completedOperationCount\s*\/\s*sameTrialDuration/i.test(summary.throughput.formula) && allowed.includes(summary.throughput.denominatorMetric), contract, 'THROUGHPUT', 'candidate throughput derivation is incomplete or outside the frozen boundary');
    summariesByTuple.set(summary.tupleId, summary);
  }
  for (const [tupleId, group] of raw.groups) {
    if (group.some((row) => row.observation.state === 'unavailable')) requireEvidence(!summariesByTuple.has(tupleId), contract, 'SUMMARY', `candidate unavailable tuple ${tupleId} must be excluded from summaries`);
    else requireEvidence(summariesByTuple.has(tupleId), contract, 'SUMMARY', `candidate tuple ${tupleId} has no summary`);
  }
  const summaryArtifacts = [...artifacts.values()].filter((artifact) => artifact.role === 'runtime-summaries');
  requireEvidence(summaryArtifacts.length > 0, contract, 'PROVENANCE', 'candidate runtime summary artifact inventory is missing');
  for (const artifact of summaryArtifacts) {
    requireEvidence(Array.isArray(artifact.parsed.summaries), contract, 'PROVENANCE', 'candidate summary artifact payload is not an array', { artifactId: artifact.artifactId });
    const payloadIds = new Set();
    for (const entry of artifact.parsed.summaries) {
      requireEvidence(isRecord(entry) && nonEmptyString(entry.summaryId) && !payloadIds.has(entry.summaryId), contract, 'PROVENANCE', 'candidate summary artifact contains a malformed or duplicate payload record', { artifactId: artifact.artifactId, summaryId: entry?.summaryId });
      payloadIds.add(entry.summaryId);
    }
    const declaredSummaries = bundle.summaries.filter((summary) => summary.artifactId === artifact.artifactId);
    const declaredIds = declaredSummaries.map((summary) => summary.summaryId);
    requireEvidence(equalSets([...payloadIds].sort(), [...declaredIds].sort()), contract, 'PROVENANCE', 'candidate summary artifact and bundle entries are not bidirectionally reconciled', { artifactId: artifact.artifactId });
    for (const summary of declaredSummaries) requireEvidence(equalJson(artifact.parsed.summaries.find((entry) => entry.summaryId === summary.summaryId), summary), contract, 'PROVENANCE', 'candidate summary artifact payload differs from its bundle entry', { artifactId: artifact.artifactId, summaryId: summary.summaryId });
  }
}

function validateCandidateGates(bundle, identity, artifacts, contract) {
  requireEvidence(Array.isArray(bundle.regressionGateOutputs) && equalSets(bundle.regressionGateOutputs.map((gate) => gate?.gateId), [...contract.candidateRequiredGateIds]), contract, 'GATE', 'candidate runtime scope requires the declared V-BENCH and V-DOM-BENCH gate outputs');
  const gateIds = new Set();
  for (const gate of bundle.regressionGateOutputs) {
    requireEvidence(isRecord(gate) && nonEmptyString(gate.gateId) && !gateIds.has(gate.gateId), contract, 'GATE', 'candidate gate output is malformed or duplicated');
    const inventory = contract.manifest.validatorInventory.find((entry) => entry.id === gate.gateId);
    requireEvidence(inventory && nonEmptyString(inventory.command), contract, 'GATE', 'candidate gate is not in the declared validator inventory', { gateId: gate.gateId });
    const declaredTokens = inventory.command.trim().split(/\s+/);
    const resultTokenIndex = declaredTokens.findIndex((token) => /^<[^>]+>$/.test(token));
    const rawCommandTokens = nonEmptyString(gate.command) ? gate.command.trim().split(/\s+/) : [];
    const separatorCount = rawCommandTokens.filter((token) => token === '--').length;
    requireEvidence(separatorCount <= 1, contract, 'GATE', 'candidate gate command contains multiple argv separators', { gateId: gate.gateId });
    const commandTokens = rawCommandTokens.filter((token) => token !== '--');
    requireEvidence(resultTokenIndex >= 0 && declaredTokens.filter((token) => /^<[^>]+>$/.test(token)).length === 1 && commandTokens.length === declaredTokens.length && !/[;&|`$()]/.test(gate.command), contract, 'GATE', 'candidate gate command does not match the declared executable and result-file argument', { gateId: gate.gateId });
    for (let index = 0; index < declaredTokens.length; index += 1) if (index !== resultTokenIndex) requireEvidence(commandTokens[index] === declaredTokens[index], contract, 'GATE', 'candidate gate executable or fixed command argument differs from the declared validator inventory', { gateId: gate.gateId });
    const resultPath = commandTokens[resultTokenIndex];
    requireEvidence(nonEmptyString(resultPath) && !/[;&|`$()]/.test(resultPath) && gate.resultPath === resultPath, contract, 'GATE', 'candidate gate result-file argument is missing or not bound to the gate record', { gateId: gate.gateId });
    requireEvidence(nonEmptyString(gate.command) && gate.observed === true && gate.sourceRevision === identity.sourceRevision, contract, 'GATE', 'candidate gate output provenance is incomplete');
    requireEvidence(gate.exitStatus === 0, contract, 'GATE', 'candidate existing gate did not pass');
    requireEvidence(isRecord(gate.observedOutput) && gate.observedOutput.status === 'pass' && gate.observedOutput.gateId === gate.gateId && gate.observedOutput.command === gate.command && gate.observedOutput.resultPath === gate.resultPath && gate.observedOutput.sourceRevision === identity.sourceRevision && gate.observedOutput.exitStatus === gate.exitStatus, contract, 'GATE', 'candidate gate observed output is missing or contradictory');
    requireEvidence(nonEmptyString(gate.artifactId) && artifacts.has(gate.artifactId), contract, 'PROVENANCE', 'candidate gate artifactId is missing or unknown');
    const artifact = artifacts.get(gate.artifactId);
    requireEvidence(artifact.role === 'regression-gate' && artifact.parsed.artifactType === 'regression-gate' && equalJson(artifact.parsed.gate, gate) && equalJson(artifact.parsed.observedOutput, gate.observedOutput), contract, 'PROVENANCE', 'candidate gate output does not match its parsed artifact bytes', { gateId: gate.gateId, artifactId: gate.artifactId });
    gateIds.add(gate.gateId);
  }
  const gateArtifacts = [...artifacts.values()].filter((artifact) => artifact.role === 'regression-gate');
  requireEvidence(equalSets(gateArtifacts.map((artifact) => artifact.artifactId).sort(), bundle.regressionGateOutputs.map((gate) => gate.artifactId).sort()), contract, 'PROVENANCE', 'candidate regression-gate artifact inventory is not bidirectionally reconciled');
}

function validateCandidateAuthoritativeObservations(bundle, identity, artifacts, contract) {
  requireEvidence(Array.isArray(bundle.pendingObservations) && equalSets(bundle.pendingObservations.map((observation) => observation?.tupleId), contract.observationTupleIds), contract, 'PENDING', 'candidate authoritative observation coverage does not match the twelve frozen S04 tuple IDs');
  const observationArtifacts = [...artifacts.values()].filter((artifact) => artifact.role === 'authoritative-observations');
  requireEvidence(observationArtifacts.length === 1, contract, 'PROVENANCE', 'candidate authoritative observation artifact inventory must contain exactly one artifact');
  const artifact = observationArtifacts[0];
  requireEvidence(artifact.parsed.artifactType === 'authoritative-observations' && artifact.parsed.sourceRevision === identity.sourceRevision && Array.isArray(artifact.parsed.observations), contract, 'PROVENANCE', 'candidate authoritative observation artifact is not typed or source-bound');
  const payloadIds = new Set();
  const unavailable = [];
  for (const observation of bundle.pendingObservations) {
    requireEvidence(isRecord(observation) && contract.observationTupleIds.includes(observation.tupleId) && !payloadIds.has(observation.tupleId), contract, 'PENDING', 'candidate authoritative observation record is malformed or duplicated');
    payloadIds.add(observation.tupleId);
    requireEvidence(observation.sourceRevision === identity.sourceRevision && equalJson(observation.environment, identity.environment), contract, 'PROVENANCE', 'candidate authoritative observation provenance is not bound to candidateIdentity');
    requireEvidence(nonEmptyString(observation.artifactId) && observation.artifactId === artifact.artifactId, contract, 'PROVENANCE', 'candidate authoritative observation artifact binding is invalid');
    validateCandidateArtifactLink(observation.observationLink, artifact, observation.tupleId, contract, 'observationLink');
    requireEvidence(observation.pending_queue_depth === 'unavailable' && !Object.hasOwn(observation, 'queueDepth') && !Object.hasOwn(observation, 'pendingQueueDepth'), contract, 'PENDING', 'pending queue depth must be explicitly unavailable');
    const match = /^M56-S04-S(16|64|256)-(IDLE|PENDING)-BD(0|1|2)$/.exec(observation.tupleId);
    requireEvidence(match, contract, 'PENDING', 'candidate authoritative observation tuple identity is malformed');
    if (observation.state === 'available') {
      const expectedPending = match[2] === 'PENDING';
      requireEvidence(observation.hasPendingWork === expectedPending && observation.batchDepth === Number(match[3]) && observation.beforeAfterStatePreserved === true, contract, 'PENDING', 'candidate authoritative observation contradicts its frozen quiescence tuple');
    } else if (observation.state === 'unavailable') {
      requireEvidence(nonEmptyString(observation.reason) && nonEmptyString(observation.escalationId) && !Object.hasOwn(observation, 'hasPendingWork') && !Object.hasOwn(observation, 'batchDepth'), contract, 'PENDING', 'unavailable authoritative observation is malformed');
      unavailable.push(observation);
    } else requireEvidence(false, contract, 'PENDING', 'candidate authoritative observation state is invalid');
  }
  requireEvidence(equalSets([...payloadIds].sort(), contract.observationTupleIds.slice().sort()), contract, 'PENDING', 'candidate authoritative observation records are incomplete');
  const artifactIds = new Set();
  for (const entry of artifact.parsed.observations) {
    requireEvidence(isRecord(entry) && nonEmptyString(entry.tupleId) && !artifactIds.has(entry.tupleId), contract, 'PROVENANCE', 'candidate authoritative observation artifact contains a malformed or duplicate payload record');
    artifactIds.add(entry.tupleId);
  }
  requireEvidence(equalSets([...artifactIds].sort(), contract.observationTupleIds.slice().sort()), contract, 'PROVENANCE', 'candidate authoritative observation artifact and bundle entries are not bidirectionally reconciled');
  for (const observation of bundle.pendingObservations) requireEvidence(equalJson(artifact.parsed.observations.find((entry) => entry.tupleId === observation.tupleId), observation), contract, 'PROVENANCE', 'candidate authoritative observation artifact payload differs from its bundle entry');
  return { unavailable, byId: new Map(bundle.pendingObservations.map((observation) => [observation.tupleId, observation])) };
}

function validateCandidateBundle(bundle, candidateRoot, contract) {
  requireEvidence(isRecord(bundle), contract, 'SCHEMA', 'candidate bundle must be an object');
  const identity = validateCandidateIdentity(bundle, contract);
  const rootReal = candidateRootRealPath(candidateRoot, contract);
  const artifacts = validateCandidateArtifacts(bundle, candidateRoot, rootReal, contract);
  const raw = validateCandidateRawRows(bundle, identity, artifacts, contract);
  validateCandidateCoverage(raw, contract);
  const pairings = validateCandidatePairings(bundle, raw, contract);
  validateCandidateVal08(bundle, raw, pairings, contract);
  const authoritative = validateCandidateAuthoritativeObservations(bundle, identity, artifacts, contract);
  const hasW08 = raw.groups.has([...raw.groups.keys()].find((tupleId) => raw.groups.get(tupleId)?.[0].workloadId === 'M56-F07-W08'));
  if (hasW08 && authoritative.unavailable.length === 0) {
    for (const size of [16, 64, 256]) {
      const observation = authoritative.byId.get(`M56-S04-S${size}-IDLE-BD0`);
      requireEvidence(observation?.state === 'available' && observation.hasPendingWork === false && observation.batchDepth === 0, contract, 'VAL08', 'VAL-08 final quiescence is not bound to an authoritative idle observation', { size });
    }
  }
  validateCandidateVal08Quiescence(raw, authoritative, contract);
  const incompleteSummaries = authoritative.unavailable.length > 0 || raw.pendingUnavailable.length > 0;
  if (incompleteSummaries) {
    requireEvidence(Array.isArray(bundle.summaries) && bundle.summaries.length === 0, contract, 'SUMMARY', 'candidate with unavailable required authoritative observations cannot contain numeric summaries');
    for (const artifact of artifacts.values()) if (artifact.role === 'runtime-summaries') requireEvidence(Array.isArray(artifact.parsed.summaries) && artifact.parsed.summaries.length === 0, contract, 'SUMMARY', 'candidate with unavailable required authoritative observations cannot retain numeric summary artifact records');
  }
  else validateCandidateSummaries(bundle, identity, artifacts, raw, contract);
  validateCandidateGates(bundle, identity, artifacts, contract);
  const referencedArtifactIds = new Set([
    ...[...raw.rowsById.values()].map((row) => row.artifactId),
    ...bundle.summaries.map((summary) => summary.artifactId),
    ...(incompleteSummaries ? [...artifacts.values()].filter((artifact) => artifact.role === 'runtime-summaries').map((artifact) => artifact.artifactId) : []),
    ...bundle.pendingObservations.map((observation) => observation.artifactId),
    ...bundle.regressionGateOutputs.map((gate) => gate.artifactId),
  ]);
  requireEvidence(equalSets([...artifacts.keys()].sort(), [...referencedArtifactIds].sort()), contract, 'PROVENANCE', 'candidate artifact inventory contains unreferenced or undeclared artifacts');
  if (incompleteSummaries) blockEvidence(contract, 'M56-B-OBSERVATION', 'candidate evidence contains an explicitly unavailable required observation', { unavailableTupleIds: authoritative.unavailable.map((observation) => observation.tupleId), unavailableRawRowIds: raw.pendingUnavailable.map((row) => row.rawRowId) });
  const unavailable = raw.unavailable;
  if (unavailable.length > 0) {
    const clockUnavailable = unavailable.find((row) => row.observation.availabilityClass === 'clock');
    blockEvidence(contract, clockUnavailable ? 'M56-B-CLOCK' : 'M56-B-OBSERVATION', 'candidate evidence contains an explicitly unavailable required observation', { unavailableRawRowIds: unavailable.map((row) => row.rawRowId) });
  }
  return { resultClass: 'candidate_bundle', candidateId: bundle.candidateId, runtimeRowCount: raw.groups.size };
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function getPathValue(input, pathText) {
  const parts = splitPath(pathText);
  let value = input;
  for (const part of parts) {
    if (value === null || value === undefined) return undefined;
    value = value[part];
  }
  return value;
}

function splitPath(pathText) {
  return [...String(pathText).matchAll(/([^.[\]]+)|\[([^\]]+)\]/g)].map((match) => match[1] ?? match[2]);
}

function setPathValue(input, pathText, value) {
  const parts = splitPath(pathText);
  assert(parts.length > 0, 'mutation path is empty');
  let current = input;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index];
    const nextPart = parts[index + 1];
    if (current[part] === undefined || current[part] === null) current[part] = /^\d+$/.test(nextPart) ? [] : {};
    current = current[part];
  }
  current[parts.at(-1)] = clone(value);
}

function deletePathValue(input, pathText) {
  const parts = splitPath(pathText);
  assert(parts.length > 0, 'mutation path is empty');
  let current = input;
  for (const part of parts.slice(0, -1)) {
    current = current?.[part];
  }
  if (current === undefined || current === null) fail(`mutation path does not exist: ${pathText}`);
  delete current[parts.at(-1)];
}

function canonicalLeafPath(value) {
  return value.replace(/\[([^\]]+)\]/g, '.$1').replace(/^\./, '');
}

function leafDiffs(left, right, prefix = '') {
  if (left === right) return [];
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return [prefix];
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  const diffs = [];
  for (const key of keys) {
    const next = prefix ? `${prefix}.${key}` : key;
    if (!Object.hasOwn(left, key) || !Object.hasOwn(right, key)) diffs.push(next);
    else diffs.push(...leafDiffs(left[key], right[key], next));
  }
  return diffs;
}

function validateMutationIsolation(fixture) {
  const input = fixture.input;
  const mutation = input?.mutation;
  assert(mutation?.isolateThisMutation === true, 'negative mutation is not explicitly isolated');
  if (input.derivedBase?.syntheticStartingInput && input.derivedBase.syntheticMutatedInput) {
    const before = input.derivedBase.syntheticStartingInput;
    const after = input.derivedBase.syntheticMutatedInput;
    const diffs = leafDiffs(before, after);
    assert(diffs.length === 1, 'negative before/after input has more than one changed leaf');
    assert(mutation.remove === true || mutation.path.includes('m56ValidationResult') || mutation.path.includes('exactOrder'), 'explicit negative mutation is not a removal');
    const declared = mutation.assertion;
    assert(declared?.changedLeafCount === 1 && declared.allOtherLeavesUnchanged === true, 'negative mutation assertion is incomplete');
    assert(Array.isArray(declared.changedLeafPaths) && declared.changedLeafPaths.length === 1, 'negative changed-leaf path is missing');
    assert(canonicalLeafPath(declared.changedLeafPaths[0]).endsWith(canonicalLeafPath(diffs[0])), 'declared changed leaf does not match before/after inputs');
    return { changedLeafPaths: diffs };
  }
  return { changedLeafPaths: [mutation.path] };
}

function applyMutation(input, mutation) {
  const mutated = clone(input);
  assert(mutation?.isolateThisMutation === true, 'negative mutation is not explicitly isolated');
  if (mutation.path.startsWith('tupleKey.') && Array.isArray(mutated.tupleKey)) {
    const field = mutation.path.slice('tupleKey.'.length);
    const index = mutated.tupleKey.indexOf(field);
    assert(index >= 0, `tuple key mutation target is absent: ${mutation.path}`);
    mutated.tupleKey[index] = clone(mutation.pool ?? mutation.set);
    return mutated;
  }
  if (mutation.remove !== undefined) {
    const target = getPathValue(mutated, mutation.path);
    if (Array.isArray(target)) {
      const index = target.indexOf(mutation.remove);
      assert(index >= 0, `mutation removal target is absent: ${mutation.path}`);
      target.splice(index, 1);
    } else {
      deletePathValue(mutated, mutation.path);
    }
  } else if (mutation.from !== undefined) {
    assert(getPathValue(mutated, mutation.path) === mutation.from, 'mutation source does not match its base');
    setPathValue(mutated, mutation.path, mutation.to);
  } else if (mutation.pool !== undefined) {
    setPathValue(mutated, mutation.path, mutation.pool);
  } else if (mutation.source !== undefined) {
    setPathValue(mutated, mutation.path, { source: mutation.source });
  } else if (mutation.set !== undefined) {
    setPathValue(mutated, mutation.path, mutation.set);
  } else {
    fail('negative mutation has no supported operation');
  }
  return mutated;
}

function findBaseInput(fixture, contract) {
  const baseId = fixture.baseFixture;
  assert(typeof baseId === 'string', 'negative fixture base is missing');
  const base = contract.caseDescriptors.find((candidate) => candidate.id === baseId);
  assert(base?.fixture?.kind === 'positive', `negative base fixture ${baseId} is not a positive fixture`);
  return base.fixture.input;
}

function buildNegativeInput(fixture, contract) {
  validateMutationIsolation(fixture);
  if (fixture.input.derivedBase?.syntheticMutatedInput) return clone(fixture.input.derivedBase.syntheticMutatedInput);
  return applyMutation(findBaseInput(fixture, contract), fixture.input.mutation);
}

function syntheticAuxiliaryProvenanceInput() {
  return {
    artifact: 'm56-evidence-missing-hash.json',
    rowClass: 'timed_success',
    workloadId: 'M56-F07-W01',
    warmupCount: 2,
    trialIndices: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    validTrialCount: 10,
    p95Input: 'same ten trial rows',
    artifactSha256: 'synthetic-symbolic-hash',
    sourceSha: 'synthetic-source-revision',
    environment: 'synthetic-environment',
    command: 'synthetic-fixture-command',
    rawRowLinks: ['m56-evidence-missing-hash.json#row-1'],
    externalCandidateIdentity: 'synthetic-candidate',
  };
}

function evaluateCandidate(input, contract, mode = 'candidate') {
  try {
    const validation = validateCandidateInput(input, contract, mode);
    return { outcome: 'accepted', code: null, resultClass: validation.resultClass };
  } catch (error) {
    if (error instanceof EvidenceRejection) return { outcome: 'validation_rejection', code: error.code, resultClass: 'validation_rejection', reason: error.message, ...error.details };
    if (error instanceof EvidenceBlocked) return { outcome: 'blocked', code: error.code, resultClass: 'blocked', reason: error.message, ...error.details };
    throw error;
  }
}

function fixtureResult(contract, fixtureId, evaluation, details = {}) {
  return result(contract, fixtureId, evaluation.outcome, evaluation.code, evaluation.resultClass, { ...evaluation, ...details });
}

function validateFixture(fixture, contract) {
  syntheticProvenanceCheck(fixture, contract);
  if (fixture.kind === 'positive') {
    const evaluation = evaluateCandidate(fixture.input, contract, 'synthetic-fixture');
    return fixtureResult(contract, fixture.fixtureId, evaluation, { validationMode: 'synthetic-contract' });
  }
  if (fixture.kind === 'negative') {
    const candidate = buildNegativeInput(fixture, contract);
    const evaluation = evaluateCandidate(candidate, contract, 'synthetic-fixture');
    return fixtureResult(contract, fixture.fixtureId, evaluation, { validationMode: 'synthetic-contract', changedLeafPaths: validateMutationIsolation(fixture).changedLeafPaths });
  }
  if (fixture.kind === 'auxiliary-availability-example') {
    const evaluation = evaluateCandidate(fixture.input, contract, 'synthetic-fixture');
    return fixtureResult(contract, fixture.fixtureId, evaluation, { escalationId: 'M56-B-ARTIFACT', validationMode: 'synthetic-contract' });
  }
  if (fixture.kind === 'auxiliary-provenance-example') {
    const candidate = applyMutation(syntheticAuxiliaryProvenanceInput(), fixture.input.mutation);
    const evaluation = evaluateCandidate(candidate, contract, 'synthetic-fixture');
    return fixtureResult(contract, fixture.fixtureId, evaluation, { validationMode: 'synthetic-contract', changedLeafPaths: [fixture.input.mutation.path] });
  }
  fail(`unsupported fixture kind ${fixture.kind}`);
}

function findCase(contract, selector) {
  if (!selector) return contract.caseDescriptors;
  const normalizedSelector = selector.split(path.sep).join('/');
  const direct = contract.caseDescriptors.find((candidate) => candidate.id === selector || candidate.file === normalizedSelector || relativeFixturePath(candidate.filePath) === normalizedSelector);
  assert(direct, `fixture selector not found: ${selector}`);
  return [direct];
}

function emit(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

export function runSyntheticInput(manifestArgument, evidenceArgument, input) {
  try {
    const manifestPath = path.resolve(manifestArgument);
    const evidenceDir = path.resolve(evidenceArgument);
    assert(fs.statSync(evidenceDir).isDirectory(), 'evidence directory is not a directory');
    const contract = loadContract(manifestPath, evidenceDir);
    const evaluation = evaluateCandidate(input, contract, 'synthetic-probe');
    const output = fixtureResult(contract, 'synthetic-input', evaluation, { validationMode: 'synthetic-contract' });
    return { output, exitCode: output.exit };
  } catch (error) {
    return {
      output: { validator: 'M56-V-EVIDENCE', outcome: 'validator_error', exit: EXIT.validator_error, code: 'M56-E-SCHEMA', reason: error instanceof Error ? error.message : String(error) },
      exitCode: EXIT.validator_error,
    };
  }
}

export function runSyntheticFixture(manifestArgument, evidenceArgument, fixture) {
  try {
    const manifestPath = path.resolve(manifestArgument);
    const evidenceDir = path.resolve(evidenceArgument);
    assert(fs.statSync(evidenceDir).isDirectory(), 'evidence directory is not a directory');
    const contract = loadContract(manifestPath, evidenceDir);
    const output = validateFixture(fixture, contract);
    return { output, exitCode: output.exit };
  } catch (error) {
    return {
      output: { validator: 'M56-V-EVIDENCE', outcome: 'validator_error', exit: EXIT.validator_error, code: 'M56-E-SCHEMA', reason: error instanceof Error ? error.message : String(error) },
      exitCode: EXIT.validator_error,
    };
  }
}

function candidateResult(contract, candidateId, outcome, code, resultClass, details = {}) {
  const exit = EXIT[outcome];
  assert(Number.isInteger(exit), `unknown outcome ${outcome}`);
  if (code !== null) {
    const validCodes = outcome === 'blocked' ? contract.validator.stableEscalationCodes : contract.validator.stableRejectionCodes;
    assert(validCodes.includes(code), `unstable result code ${code}`);
  }
  return {
    validator: contract.validator.id,
    contractVersion: contract.validator.contractVersion,
    candidateSchema: CANDIDATE_SCHEMA,
    synthetic: false,
    candidateId: candidateId ?? 'unknown',
    outcome,
    exit,
    code,
    resultClass,
    runtimeSummaryEligible: outcome === 'accepted',
    ...details,
  };
}

export function runCandidateBundle(manifestArgument, candidateRootArgument, bundleArgument) {
  let contract;
  let candidateId = 'unknown';
  try {
    const manifestPath = path.resolve(manifestArgument);
    const candidateRoot = path.resolve(candidateRootArgument);
    contract = loadContract(manifestPath, candidateRoot, { loadFixtures: false });
    let bundle = bundleArgument;
    if (bundle === undefined) {
      const bundlePath = path.join(candidateRoot, 'm56-candidate-bundle.json');
      if (!fs.existsSync(bundlePath)) blockEvidence(contract, 'M56-B-ARTIFACT', 'candidate bundle file is unavailable', { bundlePath });
      try {
        bundle = readJson(bundlePath);
      } catch (error) {
        rejectEvidence(contract, 'SCHEMA', 'candidate bundle JSON is malformed', { bundlePath, error: String(error) });
      }
    }
    if (isRecord(bundle) && nonEmptyString(bundle.candidateId)) candidateId = bundle.candidateId;
    const evaluation = (() => {
      try {
        return { outcome: 'accepted', code: null, ...validateCandidateBundle(bundle, candidateRoot, contract) };
      } catch (error) {
        if (error instanceof EvidenceRejection) return { outcome: 'validation_rejection', code: error.code, resultClass: 'validation_rejection', reason: error.message, ...error.details };
        if (error instanceof EvidenceBlocked) return { outcome: 'blocked', code: error.code, resultClass: 'blocked', reason: error.message, ...error.details };
        throw error;
      }
    })();
    const output = candidateResult(contract, candidateId, evaluation.outcome, evaluation.code, evaluation.resultClass, { ...evaluation, validationMode: 'candidate-bundle' });
    return { output, exitCode: output.exit };
  } catch (error) {
    if (contract && error instanceof EvidenceRejection) {
      const output = candidateResult(contract, candidateId, 'validation_rejection', error.code, 'validation_rejection', { reason: error.message, ...error.details, validationMode: 'candidate-bundle' });
      return { output, exitCode: output.exit };
    }
    if (contract && error instanceof EvidenceBlocked) {
      const output = candidateResult(contract, candidateId, 'blocked', error.code, 'blocked', { reason: error.message, ...error.details, validationMode: 'candidate-bundle' });
      return { output, exitCode: output.exit };
    }
    return {
      output: { validator: 'M56-V-EVIDENCE', contractVersion: contract?.validator.contractVersion, candidateSchema: CANDIDATE_SCHEMA, synthetic: false, candidateId, outcome: 'validator_error', exit: EXIT.validator_error, code: 'M56-E-SCHEMA', runtimeSummaryEligible: false, reason: error instanceof Error ? error.message : String(error), validationMode: 'candidate-bundle' },
      exitCode: EXIT.validator_error,
    };
  }
}

export function runValidator(manifestArgument, evidenceArgument, selector) {
  try {
    const manifestPath = path.resolve(manifestArgument);
    const evidenceDir = path.resolve(evidenceArgument);
    assert(fs.statSync(evidenceDir).isDirectory(), 'evidence directory is not a directory');
    const contract = loadContract(manifestPath, evidenceDir);
    const selected = findCase(contract, selector);
    const results = selected.map((candidate) => validateFixture(candidate.fixture, contract));
    if (selector) {
      return { output: results[0], exitCode: results[0].exit };
    }
    const output = {
      validator: contract.validator.id,
      contractVersion: contract.validator.contractVersion,
      synthetic: true,
      syntheticSchema: SYNTHETIC_SCHEMA,
      validationMode: 'synthetic-contract',
      cases: results,
      summary: {
        total: results.length,
        accepted: results.filter((entry) => entry.outcome === 'accepted').length,
        validation_rejection: results.filter((entry) => entry.outcome === 'validation_rejection').length,
        blocked: results.filter((entry) => entry.outcome === 'blocked').length,
        validator_error: results.filter((entry) => entry.outcome === 'validator_error').length,
      },
    };
    return { output, exitCode: 0 };
  } catch (error) {
    return {
      output: { validator: 'M56-V-EVIDENCE', outcome: 'validator_error', exit: EXIT.validator_error, code: 'M56-E-SCHEMA', reason: error instanceof Error ? error.message : String(error) },
      exitCode: EXIT.validator_error,
    };
  }
}

function main() {
  const [mode, manifestArgument, evidenceArgument, selector] = process.argv.slice(2);
  if (mode === '--candidate') {
    if (!manifestArgument || !evidenceArgument || selector) {
      emit({ validator: 'M56-V-EVIDENCE', candidateSchema: CANDIDATE_SCHEMA, synthetic: false, outcome: 'validator_error', exit: EXIT.validator_error, code: 'M56-E-SCHEMA', runtimeSummaryEligible: false, reason: 'usage: node scripts/validate_m56_evidence.mjs --candidate <manifest.json> <candidate-dir>' });
      process.exitCode = EXIT.validator_error;
      return;
    }
    const { output, exitCode } = runCandidateBundle(manifestArgument, evidenceArgument);
    emit(output);
    process.exitCode = exitCode;
    return;
  }
  const [legacyManifestArgument, legacyEvidenceArgument, legacySelector] = process.argv.slice(2);
  if (!legacyManifestArgument || !legacyEvidenceArgument) {
    emit({ validator: 'M56-V-EVIDENCE', outcome: 'validator_error', exit: EXIT.validator_error, code: 'M56-E-SCHEMA', reason: 'usage: node scripts/validate_m56_evidence.mjs <manifest.json> <evidence-dir> [fixture-id|fixture-file]' });
    process.exitCode = EXIT.validator_error;
    return;
  }
  const { output, exitCode } = runValidator(legacyManifestArgument, legacyEvidenceArgument, legacySelector);
  emit(output);
  process.exitCode = exitCode;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
