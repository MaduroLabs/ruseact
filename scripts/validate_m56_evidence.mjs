#!/usr/bin/env node

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const EXIT = Object.freeze({ accepted: 0, validation_rejection: 2, blocked: 3, validator_error: 4 });
const SYNTHETIC_SCHEMA = 'M56-SYNTHETIC-SYMBOLIC/v1';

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

function loadContract(manifestPath, evidenceDir) {
  const manifest = readJson(manifestPath);
  assert(manifest.schemaVersion === 1, 'manifest schemaVersion must be 1');
  const mechanism = manifest.futureM56ValidationMechanism;
  assert(mechanism && mechanism.futureValidator, 'future validator contract is missing');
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
  assert(matrix.rowCount === matrix.rows.length, 'workload matrix row count mismatch');
  assert(equalArrays(freeze.frozenRows.workloadIds, matrix.rows.map((row) => row.id)), 'frozen workload ordering mismatch');
  const observationTuples = matrix.authoritativeObservation?.tuples ?? [];
  const observationTupleIds = observationTuples.map((tuple) => tuple.id);
  assert(equalArrays(freeze.frozenRows.authoritativeObservationTupleIds, observationTupleIds), 'authoritative tuple ordering mismatch');

  const catalogPath = path.resolve(evidenceDir, 'expected-outcomes.json');
  const catalog = readJson(catalogPath);
  assert(catalog.schemaVersion === 1 && catalog.contract === validator.contractVersion, 'fixture catalog contract mismatch');
  assert(Array.isArray(catalog.cases) && catalog.cases.length > 0, 'fixture catalog has no cases');
  const catalogIds = new Set();
  const kindCounts = { positive: 0, negative: 0, auxiliary: 0 };
  const caseDescriptors = [];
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
  const [manifestArgument, evidenceArgument, selector] = process.argv.slice(2);
  if (!manifestArgument || !evidenceArgument) {
    emit({ validator: 'M56-V-EVIDENCE', outcome: 'validator_error', exit: EXIT.validator_error, code: 'M56-E-SCHEMA', reason: 'usage: node scripts/validate_m56_evidence.mjs <manifest.json> <evidence-dir> [fixture-id|fixture-file]' });
    process.exitCode = EXIT.validator_error;
    return;
  }
  const { output, exitCode } = runValidator(manifestArgument, evidenceArgument, selector);
  emit(output);
  process.exitCode = exitCode;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
