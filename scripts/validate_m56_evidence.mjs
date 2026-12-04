#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const EXIT = Object.freeze({ accepted: 0, validation_rejection: 2, blocked: 3, validator_error: 4 });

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

function equalArrays(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => value === right[index]);
}

function equalSets(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length && new Set(left).size === left.length && left.every((value) => right.includes(value));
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
    outcome,
    exit,
    code,
    resultClass,
    runtimeSummaryEligible,
    ...details,
  };
}

function rejection(contract, fixtureId, code, reason, details = {}) {
  return result(contract, fixtureId, 'validation_rejection', code, 'validation_rejection', { reason, ...details });
}

function blocked(contract, fixtureId, code, reason, details = {}) {
  return result(contract, fixtureId, 'blocked', code, 'blocked', { reason, ...details });
}

function positiveInputResult(input, contract) {
  assert(input && typeof input === 'object' && !Array.isArray(input), 'positive input must be an object');
  const rowClass = input.rowClass ?? (input.rowClassByWorkload ? 'timed_success' : undefined);
  const allowedClasses = new Set(['timed_success', 'expected_failure', 'legacy_regression', 'not_timed']);
  assert(allowedClasses.has(rowClass), `unsupported positive row class ${rowClass}`);

  const policy = contract.matrix.sharedPolicy;
  if (Object.hasOwn(input, 'warmupCount') || Object.hasOwn(input, 'trialIndices') || Object.hasOwn(input, 'validTrialCount')) {
    assert(input.warmupCount === policy.warmups, 'warmup count does not match the frozen policy');
    assert(equalArrays(input.trialIndices, policy.trialIndices), 'measured trial indices do not match the frozen policy');
    assert(input.validTrialCount === policy.measuredTrials, 'valid trial count does not match the frozen policy');
    assert(typeof input.p95Input === 'string' && /same\s+ten\s+trial/i.test(input.p95Input), 'p95 input is not restricted to the same ten trials');
  }

  if (rowClass === 'legacy_regression') {
    assert(input.legacyRowCount === 12 && input.positiveSamplesPerRow === 3, 'legacy keyed-list shape is incomplete');
    assert(input.m56RuntimeSummary === false, 'legacy evidence must remain outside the runtime summary');
  }

  if (Object.hasOwn(input, 'val08')) {
    const val08Rows = contract.freeze.val08.rows;
    assert(equalSets(input.workloadIds, val08Rows), 'VAL-08 workload rows do not match the frozen pair');
    assert(equalArrays(input.val08.order, ['Root A', 'Root B', 'Root A']), 'VAL-08 order assertion is incomplete');
    assert(input.val08.hostTaskYield === true, 'VAL-08 host-task yield assertion is missing');
    assert(input.val08.callbackIdentity && input.val08.progress && input.val08.noDuplicateExecution === true, 'VAL-08 production assertions are incomplete');
  }

  if (Object.hasOwn(input, 'legacyRowCount')) assert(rowClass === 'legacy_regression', 'legacy fields require legacy_regression');

  if (Array.isArray(input.artifacts)) {
    assert(input.rowId === contract.distributionRow.id, 'distribution evidence is not classified against the frozen distribution row');
    assert(rowClass === 'not_timed', 'distribution evidence must be not_timed');
    assert(input.artifacts.length > 0 && input.checksums && input.installedConsumerProvenance === true, 'distribution provenance is incomplete');
  }

  if (Array.isArray(input.pairs)) {
    assert(equalSets(input.pairs, contract.rotatablePairs), 'paired rows are missing or pooled');
    assert(input.rotatedOrder === true && input.tupleIsolation === true, 'paired ordering or tuple isolation is missing');
    assert(Array.isArray(input.w14RecoveryOrders) && equalSets(input.w14RecoveryOrders.map(normalizeOrder), contract.w14RecoveryOrders), 'W14 recovery orders do not match the manifest');
  }

  if (Object.hasOwn(input, 'completedOperationCount')) {
    assert(Number.isFinite(input.completedOperationCount) && input.completedOperationCount > 0, 'completed operation count is invalid');
    assert(typeof input.throughputFormula === 'string' && /completedOperationCount\s*\/\s*sameTrialDuration/i.test(input.throughputFormula), 'throughput is not same-trial derived');
    assert(contract.timedDenominators.has(input.denominatorMetric), 'throughput denominator is outside the frozen boundary');
    assert(input.thresholdClaim === false, 'throughput must not make a threshold claim');
  }

  if (Array.isArray(input.tupleKey)) {
    assert(equalArrays(input.tupleKey, contract.expectedTupleFields), 'tuple key does not contain the complete isolation boundary');
    assert(input.pooledTuples === false && input.validationRowsOutsideRuntimeSummary === true, 'tuple pooling or class separation is invalid');
  }

  if (Object.hasOwn(input, 'artifactSha256') || Object.hasOwn(input, 'rawRowLinks') || Object.hasOwn(input, 'externalCandidateIdentity')) {
    for (const field of ['artifactSha256', 'sourceSha', 'environment', 'command', 'rawRowLinks', 'externalCandidateIdentity']) {
      assert(input[field] !== undefined && input[field] !== null && input[field] !== '', `provenance field ${field} is missing`);
    }
  }

  if (Object.hasOwn(input, 'pending_queue_depth')) {
    assert(input.pending_queue_depth === 'unavailable', 'numeric pending queue depth is not permitted');
    assert(input.tupleCount === contract.observationTupleIds.length, 'pending-depth tuple count does not match the manifest');
    assert(equalSets(input.tupleIds, contract.observationTupleIds), 'pending-depth tuple IDs do not match the manifest');
    assert(input.beforeAfterStatePreserved === true && input.hasPendingWork && input.batchDepth, 'pending-depth observation fields are incomplete');
  }

  return { resultClass: rowClass };
}

function getSimplePath(input, field) {
  if (field === 'trialIndices' || field === 'warmupCount' || field === 'rowClass') return input[field];
  return undefined;
}

function getPathValue(input, pathText) {
  const parts = pathText.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let value = input;
  for (const part of parts) {
    if (value === null || value === undefined) return undefined;
    value = value[part];
  }
  return value;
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

function stableCodeForMutation(mutationPath, contract) {
  const pathText = mutationPath.toLowerCase();
  let suffix = 'SCHEMA';
  if (pathText.includes('runtimesummary') || pathText.includes('resultclass')) suffix = 'CLASS';
  else if (pathText.includes('m56validationresult') || pathText.includes('existinggates')) suffix = 'GATE';
  else if (pathText.includes('rowclass')) suffix = 'LEGACY';
  else if (pathText.includes('containingdocumentationsha') || pathText.includes('artifactsha256')) suffix = 'PROVENANCE';
  else if (pathText.includes('val08')) suffix = 'VAL08';
  else if (pathText.includes('pair') || pathText.includes('exactorder') || pathText.includes('reset')) suffix = 'PAIRING';
  else if (pathText.includes('throughput')) suffix = 'THROUGHPUT';
  else if (pathText.includes('tuplekey') || pathText.includes('pool')) suffix = 'TUPLE';
  else if (pathText.includes('pending_queue_depth')) suffix = 'PENDING';
  else if (pathText.includes('trial') || pathText.includes('warmup')) suffix = 'TRIALS';
  const code = `M56-E-${suffix}`;
  assert(contract.validator.stableRejectionCodes.includes(code), `manifest does not declare ${code}`);
  return code;
}

function validateExplicitMutation(fixture, contract) {
  const input = fixture.input;
  const mutation = input?.mutation;
  assert(mutation?.isolateThisMutation === true, 'negative mutation is not explicitly isolated');
  const code = stableCodeForMutation(mutation.path, contract);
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
    return { code, changedLeafPaths: diffs };
  }

  const base = fixture.baseFixture;
  assert(typeof base === 'string', 'negative fixture base is missing');
  const baseInput = contract.caseDescriptors.find((candidate) => candidate.id === base)?.fixture?.input;
  assert(baseInput, `negative base fixture ${base} is not available`);
  const pathText = mutation.path;
  if (mutation.remove !== undefined) {
    const value = getPathValue(baseInput, pathText);
    if (Array.isArray(value)) assert(value.includes(mutation.remove), 'negative removal target is absent');
    else assert(value !== undefined, 'negative removal target is absent');
  } else if (mutation.from !== undefined) {
    const field = pathText.split('.')[0];
    assert(getSimplePath(baseInput, field) === mutation.from, 'negative relabel source does not match its base');
    assert(mutation.to !== undefined && mutation.to !== mutation.from, 'negative relabel target is invalid');
  } else if (mutation.pool !== undefined) {
    assert(Array.isArray(mutation.pool) && mutation.pool.length > 1, 'negative pool mutation is not a pool');
    assert(pathText.startsWith('tupleKey.'), 'negative pool mutation is outside tuple isolation');
    assert(Array.isArray(baseInput.tupleKey), 'negative pool base has no tuple key');
  } else if (mutation.source !== undefined) {
    assert(typeof mutation.source === 'string' && /different|cross|other/i.test(mutation.source), 'negative cross-row source is not explicit');
  } else if (mutation.set !== undefined) {
    assert(pathText.length > 0, 'negative set path is missing');
  } else {
    fail('negative mutation has no supported operation');
  }
  return { code, changedLeafPaths: [mutation.path] };
}

function validateFixture(fixture, contract) {
  syntheticProvenanceCheck(fixture, contract);
  if (fixture.kind === 'positive') {
    const positive = positiveInputResult(fixture.input, contract);
    return result(contract, fixture.fixtureId, 'accepted', null, positive.resultClass, { validationMode: 'synthetic-contract' });
  }
  if (fixture.kind === 'negative') {
    const mutation = validateExplicitMutation(fixture, contract);
    return rejection(contract, fixture.fixtureId, mutation.code, 'isolated synthetic mutation violates the frozen evidence contract', { validationMode: 'synthetic-contract', changedLeafPaths: mutation.changedLeafPaths });
  }
  if (fixture.kind === 'auxiliary-availability-example') {
    assert(fixture.input?.suppliedArtifact === false && /unavailable/i.test(fixture.input?.retrieval ?? ''), 'blocked auxiliary case is not an unavailable artifact');
    return blocked(contract, fixture.fixtureId, 'M56-B-ARTIFACT', 'required evidence is unavailable and cannot be inspected', { escalationId: 'M56-B-ARTIFACT', validationMode: 'synthetic-contract' });
  }
  if (fixture.kind === 'auxiliary-provenance-example') {
    assert(fixture.input?.suppliedArtifact === true, 'provenance auxiliary case must supply an artifact');
    const mutation = fixture.input.mutation;
    assert(mutation?.isolateThisMutation === true && mutation.remove === true, 'missing-hash auxiliary mutation is not isolated');
    const mutationResult = { code: stableCodeForMutation(mutation.path, contract), changedLeafPaths: [mutation.path] };
    const resultCode = mutationResult.code;
    assert(resultCode === 'M56-E-PROVENANCE', 'missing-hash auxiliary case did not map to provenance');
    return rejection(contract, fixture.fixtureId, resultCode, 'supplied artifact is missing its required cryptographic hash', { validationMode: 'synthetic-contract', changedLeafPaths: mutationResult.changedLeafPaths });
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
