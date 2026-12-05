#!/usr/bin/env node

import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const READINESS_SCHEMA = 'M56-RUNTIME-READINESS/v1';
export const READINESS_EXIT = Object.freeze({ ready: 0, invalid: 2, unavailable: 3, unexpected: 4 });
export const TOOLCHAIN_PROOF_SCHEMA = 'M56-RUNTIME-TOOLCHAIN-PROOF/v1';
export const TOOLCHAIN_TRUST_SCHEMA = 'M56-RUNTIME-TOOLCHAIN-TRUST/v1';
export const TOOLCHAIN_PROOF_TOOLS = Object.freeze(['rustc', 'cargo', 'wasm-bindgen-cli']);
const TOOLCHAIN_PROOF_MAX_AGE_MS = 5 * 60 * 1000;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKLOAD_IDS = Object.freeze(Array.from({ length: 16 }, (_, index) => `W${String(index + 1).padStart(2, '0')}`));
const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEFAULT_GENERATED_PATHS = Object.freeze([
  'target/wasm32-unknown-unknown/release/ruseact_wasm.wasm',
  'target/m2.3-node-bindgen/ruseact_wasm.js',
  'target/m2.3-node-bindgen/ruseact_wasm_bg.wasm',
  'target/m2.4-browser-bindgen/ruseact_wasm.js',
  'target/m2.4-browser-bindgen/ruseact_wasm_bg.wasm',
  'target/m2.5-node-bindgen/ruseact_wasm.js',
  'target/m2.5-node-bindgen/ruseact_wasm_bg.wasm',
  'target/m5.2-node-bindgen/ruseact_wasm.js',
  'target/m5.2-node-bindgen/ruseact_wasm_bg.wasm',
  'target/m5.3-browser-bindgen/ruseact_wasm.js',
  'target/m5.3-browser-bindgen/ruseact_wasm_bg.wasm',
  'target/m5.4-browser-bindgen/ruseact_wasm.js',
  'target/m5.4-browser-bindgen/ruseact_wasm_bg.wasm',
]);
const NOT_VERIFIED = Object.freeze([
  'runtime-driver-execution',
  'browser-user-agent',
  'timer-resolution',
  'cross-origin-isolation',
  'generated-wasm-import-or-execution',
  'candidate-evidence-capture',
]);
const REQUIRED_CAPABILITIES = Object.freeze([
  'node',
  'pnpm',
  'rustc',
  'cargo',
  'wasm-bindgen-cli',
  'chrome',
  'generated-wasm-browser',
]);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function proofFailure(tool, code, message) {
  return {
    schema: TOOLCHAIN_PROOF_SCHEMA,
    tool,
    status: 'unavailable',
    exitCode: READINESS_EXIT.unavailable,
    diagnostic: { code, message },
  };
}

function defaultFsApi() {
  return {
    readFile: (filePath) => fs.readFileSync(filePath, 'utf8'),
    readFileBytes: (filePath) => fs.readFileSync(filePath),
    stat: (filePath) => fs.statSync(filePath),
    lstat: (filePath) => fs.lstatSync(filePath),
  };
}

export function validateToolchainProof({
  tool,
  proof,
  trustedAnchor,
  fsApi = defaultFsApi(),
  platform = process.platform,
  arch = process.arch,
  trustedHostId,
  trustedProvenance,
  expectedPath,
  expectedVersion,
  nowMs = Date.now(),
  maxAgeMs = TOOLCHAIN_PROOF_MAX_AGE_MS,
} = {}) {
  if (!TOOLCHAIN_PROOF_TOOLS.includes(tool)) return proofFailure(tool, 'M56-R-PROOF-TOOL', 'tool is outside the approved proof contract');
  if (!isRecord(proof)) return proofFailure(tool, 'M56-R-PROOF-UNAVAILABLE', 'no toolchain proof was supplied');
  if (!isRecord(trustedAnchor)) return proofFailure(tool, 'M56-R-PROOF-UNTRUSTED', 'no independent trust anchor was supplied');
  if (!isRecord(trustedProvenance) || typeof trustedProvenance.anchorId !== 'string' || typeof trustedProvenance.source !== 'string') return proofFailure(tool, 'M56-R-PROOF-UNTRUSTED', 'no independent trust provenance was supplied');
  if (typeof trustedHostId !== 'string' || trustedHostId.length === 0) return proofFailure(tool, 'M56-R-PROOF-UNTRUSTED', 'no independent opaque host identity was supplied');
  if (isRecord(proof.trustedAnchor) || isRecord(proof.anchor)) return proofFailure(tool, 'M56-R-PROOF-SELF-ASSERTION', 'proof cannot carry its own trust anchor');
  if (proof.schema !== TOOLCHAIN_PROOF_SCHEMA || trustedAnchor.schema !== TOOLCHAIN_TRUST_SCHEMA) return proofFailure(tool, 'M56-R-PROOF-SCHEMA', 'proof and trust anchor schemas do not match');
  const requiredAnchor = ['anchorId', 'tool', 'identity', 'version', 'platform', 'arch', 'hostId', 'resolvedPath', 'binarySha256', 'source'];
  const requiredProof = ['anchorId', 'tool', 'identity', 'version', 'platform', 'arch', 'hostId', 'resolvedPath', 'binarySha256'];
  if (!requiredAnchor.every((key) => typeof trustedAnchor[key] === 'string' && trustedAnchor[key].length > 0) || !requiredProof.every((key) => typeof proof[key] === 'string' && proof[key].length > 0)) return proofFailure(tool, 'M56-R-PROOF-MALFORMED', 'proof or trust anchor is missing a required field');
  if (trustedAnchor.source === 'manifest' || trustedAnchor.source === 'proof' || trustedAnchor.source === 'candidate') return proofFailure(tool, 'M56-R-PROOF-UNTRUSTED', 'manifest, proof, and candidate data cannot serve as the trust anchor');
  if (trustedAnchor.anchorId !== trustedProvenance.anchorId || trustedAnchor.source !== trustedProvenance.source) return proofFailure(tool, 'M56-R-PROOF-UNTRUSTED', 'trust anchor provenance does not match the independent caller provenance');
  const exactFields = ['anchorId', 'tool', 'identity', 'version', 'platform', 'arch', 'hostId', 'resolvedPath', 'binarySha256', 'observedAt'];
  if (exactFields.some((key) => proof[key] !== trustedAnchor[key])) return proofFailure(tool, 'M56-R-PROOF-MISMATCH', 'proof does not exactly match the independent trust anchor');
  if (proof.tool !== tool || proof.identity !== tool || proof.platform !== platform || proof.arch !== arch || proof.hostId !== trustedHostId) return proofFailure(tool, 'M56-R-PROOF-HOST', 'proof tool identity, host platform, architecture, or opaque host identity does not match this host');
  if (typeof expectedVersion !== 'string' || expectedVersion.length === 0 || proof.version !== expectedVersion) return proofFailure(tool, 'M56-R-PROOF-VERSION', 'proof version does not match the separately supplied repository pin');
  const canonicalExpectedPath = typeof expectedPath === 'string' && path.isAbsolute(expectedPath) ? path.resolve(expectedPath) : undefined;
  if (canonicalExpectedPath === undefined || expectedPath !== canonicalExpectedPath || proof.resolvedPath !== canonicalExpectedPath) return proofFailure(tool, 'M56-R-PROOF-PATH', 'proof resolved path does not match the canonical independently assigned local binary path');
  if (!path.isAbsolute(proof.resolvedPath) || !/^[0-9a-f]{64}$/.test(proof.binarySha256) || !/^[0-9a-f]{64}$/.test(trustedAnchor.binarySha256)) return proofFailure(tool, 'M56-R-PROOF-MALFORMED', 'proof path or SHA-256 value is malformed');
  if (!Number.isSafeInteger(proof.observedAt) || !Number.isSafeInteger(trustedAnchor.observedAt) || !Number.isSafeInteger(nowMs) || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0) return proofFailure(tool, 'M56-R-PROOF-FRESHNESS', 'proof observation time or freshness bound is malformed');
  const ageMs = nowMs - proof.observedAt;
  if (ageMs < 0 || ageMs > maxAgeMs) return proofFailure(tool, 'M56-R-PROOF-STALE', 'proof observation is outside the allowed freshness window');
  if (typeof fsApi.readFileBytes !== 'function') return proofFailure(tool, 'M56-R-PROOF-HASH', 'read-only binary hashing is unavailable');
  const localBinary = inspectFile(fsApi, canonicalExpectedPath, { executable: true, rejectMultiLink: true });
  if (!localBinary.present) return proofFailure(tool, 'M56-R-PROOF-PATH', `assigned local binary is unavailable: ${localBinary.diagnostic}`);
  let observedHash;
  let binaryBytes;
  try {
    binaryBytes = fsApi.readFileBytes(proof.resolvedPath);
    if (!bytesHaveKnownNativeMagic(binaryBytes)) return proofFailure(tool, 'M56-R-PROOF-BINARY', 'assigned local binary is not a verified native binary');
    observedHash = createHash('sha256').update(binaryBytes).digest('hex');
  } catch (error) {
    return proofFailure(tool, 'M56-R-PROOF-HASH', `resolved binary could not be hashed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (observedHash !== proof.binarySha256 || observedHash !== trustedAnchor.binarySha256) return proofFailure(tool, 'M56-R-PROOF-HASH', 'resolved binary hash does not match the independent trust anchor');
  return {
    schema: TOOLCHAIN_PROOF_SCHEMA,
    tool,
    status: 'verified',
    exitCode: READINESS_EXIT.ready,
    observed: { identity: proof.identity, version: proof.version, platform: proof.platform, arch: proof.arch, resolvedPath: proof.resolvedPath, binarySha256: observedHash, observedAt: proof.observedAt },
    trustAnchor: { anchorId: trustedAnchor.anchorId, source: trustedAnchor.source },
  };
}

function readPins(repoRoot, fsApi) {
  try {
    const node = fsApi.readFile(path.join(repoRoot, '.nvmrc')).trim().replace(/^v/, '');
    const packageJson = JSON.parse(fsApi.readFile(path.join(repoRoot, 'package.json')));
    const packageManager = String(packageJson.packageManager ?? '').match(/^pnpm@(.+)$/)?.[1];
    const rustToolchain = fsApi.readFile(path.join(repoRoot, 'rust-toolchain.toml')).match(/^channel\s*=\s*"([^"]+)"/m)?.[1];
    const cargoLock = fsApi.readFile(path.join(repoRoot, 'Cargo.lock'));
    const wasmBindgen = cargoLock.match(/name = "wasm-bindgen"\s+version = "([^"]+)"/)?.[1];
    if (![node, packageManager, rustToolchain, wasmBindgen].every((value) => typeof value === 'string' && value.length > 0)) throw new Error('repository pins are incomplete');
    return { node, pnpm: packageManager, rust: rustToolchain, wasmBindgen };
  } catch (error) {
    throw new Error(`M56-R-PINS: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function validateManifest(manifest) {
  const matrix = manifest?.m56F07WorkloadMatrix;
  const frozen = manifest?.m56F02ContractFreeze?.frozenRows;
  if (!isRecord(matrix) || !Array.isArray(matrix.rows) || !isRecord(manifest?.m56F07WorkloadMatrix?.authoritativeObservation) || !Array.isArray(matrix.authoritativeObservation.tuples) || !isRecord(frozen)) throw new Error('M56-R-COVERAGE: frozen manifest sections are missing');
  const rows = matrix.rows;
  const rowIds = rows.map((row) => row?.shortId);
  if (rows.length !== 17 || new Set(rowIds).size !== 17 || !WORKLOAD_IDS.every((id) => rowIds.includes(id)) || !rowIds.includes('W17')) throw new Error('M56-R-COVERAGE: workload rows must contain W01-W17 exactly once');
  const tuples = matrix.authoritativeObservation.tuples;
  const expectedTupleIds = frozen.authoritativeObservationTupleIds;
  if (!Array.isArray(expectedTupleIds) || expectedTupleIds.length !== 12 || tuples.length !== 12 || new Set(tuples.map((tuple) => tuple?.id)).size !== 12 || tuples.some((tuple) => !expectedTupleIds.includes(tuple?.id)) || expectedTupleIds.some((id) => !tuples.some((tuple) => tuple?.id === id))) throw new Error('M56-R-COVERAGE: authoritative observation tuples must contain the frozen twelve S04 IDs');
  if (rows.some((row) => !isRecord(row) || typeof row.id !== 'string' || typeof row.shortId !== 'string')) throw new Error('M56-R-COVERAGE: every workload row needs id and shortId');
  return { rows: new Map(rows.map((row) => [row.shortId, row])), tuples, observation: matrix.authoritativeObservation };
}

function inspectFile(fsApi, filePath, { executable = false, rejectMultiLink = false } = {}) {
  try {
    const stat = typeof fsApi.lstat === 'function' ? fsApi.lstat(filePath) : fsApi.stat(filePath);
    if (typeof stat.isSymbolicLink === 'function' && stat.isSymbolicLink()) return { present: false, diagnostic: 'path is a symbolic-link shim' };
    if (typeof stat.isFile !== 'function' || !stat.isFile()) return { present: false, diagnostic: 'path is not a regular file' };
    if (rejectMultiLink && typeof stat.nlink === 'number' && stat.nlink !== 1) return { present: false, diagnostic: 'path has multiple hard links and is not independently verified' };
    if (executable && typeof stat.mode === 'number' && (stat.mode & 0o111) === 0) return { present: false, diagnostic: 'file is not executable' };
    return { present: true };
  } catch {
    return { present: false, diagnostic: 'file is unavailable' };
  }
}

function fileExists(fsApi, filePath) {
  return inspectFile(fsApi, filePath).present;
}

function bytesHaveKnownNativeMagic(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return false;
  const magic = [...bytes.subarray(0, 4)];
  return magic.join(',') === '127,69,76,70' || [
    '254,237,250,206', '206,250,237,254', '254,237,250,207', '207,250,237,254',
    '202,254,186,190', '190,186,254,202',
  ].includes(magic.join(','));
}

function inspectNativeTool(fsApi, id, executable, expected, metadataSource) {
  const inspected = inspectFile(fsApi, executable, { executable: true, rejectMultiLink: true });
  if (!inspected.present) return { id, executable, status: 'unavailable', expected, observed: null, metadataSource, launched: false, diagnostic: `${id} direct executable unavailable: ${inspected.diagnostic}` };
  try {
    const bytes = typeof fsApi.readFileBytes === 'function' ? fsApi.readFileBytes(executable) : fsApi.readFile(executable);
    if (!bytesHaveKnownNativeMagic(bytes)) return { id, executable, status: 'unavailable', expected, observed: null, metadataSource, launched: false, diagnostic: `${id} direct executable is not a verified native binary` };
  } catch (error) {
    return { id, executable, status: 'unavailable', expected, observed: null, metadataSource, launched: false, diagnostic: `${id} binary metadata unavailable: ${error instanceof Error ? error.message : String(error)}` };
  }
  return {
    id,
    executable,
    status: 'unavailable',
    expected,
    observed: null,
    observedVersion: false,
    metadataSource,
    launched: false,
    diagnostic: `${id} identity, architecture, and pinned version are unverified; direct binary presence is insufficient and launcher invocation is skipped`,
  };
}

function inspectNode(expected, executable) {
  const observed = process.version.replace(/^v/, '');
  return { id: 'node', executable, status: observed === expected ? 'available' : 'unavailable', expected, observed, observedVersion: true, metadataSource: 'process.version', launched: false, diagnostic: observed === expected ? undefined : 'node version mismatch' };
}

function corepackPnpmMetadataPath(homeDirectory, version) {
  return path.join(homeDirectory, '.cache', 'node', 'corepack', 'v1', 'pnpm', version, 'package.json');
}

function inspectPnpm(fsApi, expected, launcher, homeDirectory) {
  const metadataSource = corepackPnpmMetadataPath(homeDirectory, expected);
  let metadata;
  try {
    metadata = JSON.parse(fsApi.readFile(metadataSource));
  } catch (error) {
    return { id: 'pnpm', launcher, status: 'unavailable', expected, observed: null, metadataSource, launched: false, diagnostic: `pnpm Corepack cache metadata unavailable: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (metadata?.name !== 'pnpm' || metadata?.version !== expected) return { id: 'pnpm', launcher, status: 'unavailable', expected, observed: metadata?.version ?? null, metadataSource, launched: false, diagnostic: 'pnpm Corepack cache metadata does not match the pinned package' };
  return { id: 'pnpm', launcher, status: 'available', expected, observed: metadata.version, observedVersion: true, metadataSource, launched: false, diagnostic: 'pnpm package metadata verified; launcher invocation skipped' };
}

function rustTargetTriple(platform, arch) {
  if (platform === 'darwin' && arch === 'arm64') return 'aarch64-apple-darwin';
  if (platform === 'darwin' && arch === 'x64') return 'x86_64-apple-darwin';
  if (platform === 'linux' && arch === 'arm64') return 'aarch64-unknown-linux-gnu';
  if (platform === 'linux' && arch === 'x64') return 'x86_64-unknown-linux-gnu';
  return undefined;
}

function rustToolchainExecutable(homeDirectory, version, target, tool) {
  return path.join(homeDirectory, '.rustup', 'toolchains', `${version}-${target}`, 'bin', tool);
}

function plistString(xml, key) {
  return String(xml).match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`))?.[1];
}

function chromeInfoPlistPath(executable) {
  const marker = executable.indexOf('.app/');
  return marker === -1 ? undefined : `${executable.slice(0, marker + '.app'.length)}/Contents/Info.plist`;
}

function inspectMacChrome(fsApi, executable) {
  const executableFile = inspectFile(fsApi, executable, { executable: true });
  if (!executableFile.present) return { id: 'chrome', executable, status: 'unavailable', observed: null, diagnostic: `Chrome executable unavailable: ${executableFile.diagnostic}` };
  const infoPath = chromeInfoPlistPath(executable);
  if (infoPath === undefined) return { id: 'chrome', executable, status: 'unavailable', observed: null, diagnostic: 'Chrome bundle Info.plist path could not be derived' };
  let plist;
  try {
    plist = fsApi.readFile(infoPath);
  } catch (error) {
    return { id: 'chrome', executable, metadataSource: infoPath, status: 'unavailable', observed: null, diagnostic: `Chrome bundle metadata unavailable: ${error instanceof Error ? error.message : String(error)}` };
  }
  const observed = plistString(plist, 'CFBundleShortVersionString') ?? plistString(plist, 'CFBundleVersion');
  if (observed === undefined) return { id: 'chrome', executable, metadataSource: infoPath, status: 'unavailable', observed: null, diagnostic: 'Chrome bundle metadata has no version' };
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(observed)) return { id: 'chrome', executable, metadataSource: infoPath, status: 'unavailable', observed, diagnostic: 'Chrome bundle version metadata is malformed' };
  return { id: 'chrome', executable, metadataSource: infoPath, status: 'available', observed, launched: false };
}

function inspectLinuxChrome(fsApi, executable) {
  const inspected = path.isAbsolute(executable) ? inspectFile(fsApi, executable, { executable: true }) : undefined;
  return {
    id: 'chrome',
    executable,
    status: 'unavailable',
    observed: null,
    metadataSource: 'not-verified',
    inspected: inspected?.present ?? false,
    launched: false,
    diagnostic: 'Linux browser version metadata is unavailable without executing a browser; launch skipped',
  };
}

function bindingKey(relativePath) {
  const slash = relativePath.lastIndexOf('/');
  const directory = slash === -1 ? '' : relativePath.slice(0, slash);
  const basename = relativePath.slice(slash + 1);
  if (basename.endsWith('.js')) return `${directory}/${basename.slice(0, -'.js'.length)}`;
  if (basename.endsWith('_bg.wasm')) return `${directory}/${basename.slice(0, -'_bg.wasm'.length)}`;
  return undefined;
}

function findBrowserBindingPairs(inspectedPaths) {
  const pairs = new Map();
  for (const entry of inspectedPaths) {
    if (!entry.present || !entry.path.includes('browser-bindgen')) continue;
    const key = bindingKey(entry.path);
    if (key === undefined) continue;
    const pair = pairs.get(key) ?? {};
    if (entry.path.endsWith('.js')) pair.js = entry.path;
    if (entry.path.endsWith('_bg.wasm')) pair.wasm = entry.path;
    pairs.set(key, pair);
  }
  return [...pairs.values()].filter((pair) => pair.js !== undefined && pair.wasm !== undefined);
}

function runtimeObligations(row) {
  const obligations = {
    executionMode: row.executionMode,
    fixture: row.fixture,
    sizes: row.sizes,
    controlValues: row.controlValues ?? {},
    metricIds: row.metricIds ?? (row.metricId === undefined ? [] : [row.metricId]),
    boundary: row.boundaries ?? row.boundary ?? null,
    assertions: row.assertions ?? [],
  };
  if (row.pairedRowIds?.length > 0) obligations.pairedRows = row.pairedRowIds;
  if (row.reset !== undefined) obligations.reset = row.reset;
  if (row.triad !== undefined) obligations.triad = row.triad;
  if (row.comparison_group !== undefined) obligations.comparisonGroup = row.comparison_group;
  if (row.fixture_tuple !== undefined) obligations.fixtureTuple = row.fixture_tuple;
  return obligations;
}

function buildCoverage(rows, tuples, observation, capabilities) {
  const statusFor = () => {
    const missingCapabilities = REQUIRED_CAPABILITIES.filter((id) => capabilities[id]?.status !== 'available');
    const status = missingCapabilities.length === 0 ? 'ready' : 'blocked';
    return {
      status,
      hostFloorStatus: status,
      requiredCapabilities: REQUIRED_CAPABILITIES.slice(),
      missingCapabilities,
      runtimeStatus: 'unverified',
      runtimeQualified: false,
    };
  };
  const workloadCoverage = WORKLOAD_IDS.map((shortId) => {
    const row = rows.get(shortId);
    return { id: row.id, shortId, kind: 'workload', layer: row.layer, runtimeObligations: runtimeObligations(row), ...statusFor() };
  });
  const observationCoverage = tuples.map((tuple) => ({
    id: tuple.id,
    shortId: 'S04',
    kind: 'authoritative-observation',
    fixtureSize: tuple.fixtureSize,
    runtimeObligations: {
      executionMode: observation.executionMode,
      metricId: observation.metricId,
      domain: observation.domain,
      layer: observation.layer,
      expectedObservation: tuple.expectedObservation,
      expectedFields: observation.expectedObservation?.fields ?? ['hasPendingWork', 'batchDepth'],
    },
    ...statusFor(),
  }));
  return [...workloadCoverage, ...observationCoverage];
}

export function runReadiness({
  manifest,
  repoRoot = ROOT,
  platform = process.platform,
  arch = process.arch,
  fsApi = defaultFsApi(),
  pins,
  executables = {},
  generatedPaths = DEFAULT_GENERATED_PATHS,
  homeDirectory = os.homedir(),
  toolchainProofs,
  trustedToolchainAnchors,
  trustedHostId,
  trustedToolchainProvenance,
  expectedToolchainPaths,
  nowMs = Date.now(),
} = {}) {
  const report = {
    readiness: 'preflight-only',
    readinessSchema: READINESS_SCHEMA,
    source: 'manifest-and-host-preflight',
    runtimeQualified: false,
    runtimeStatus: 'unverified',
    candidateEvidenceEmitted: false,
    platform: { name: platform, arch },
    diagnostics: [],
    notVerified: NOT_VERIFIED.slice(),
  };
  try {
    if (!['darwin', 'linux'].includes(platform)) {
      report.diagnostics.push({ code: 'M56-R-PLATFORM', kind: 'invalid', message: `unsupported host platform: ${platform}` });
      report.status = 'invalid';
      report.exitCode = READINESS_EXIT.invalid;
      return { report, exitCode: report.exitCode };
    }
    const coverage = validateManifest(manifest);
    const resolvedPins = pins ?? readPins(repoRoot, fsApi);
    if (!isRecord(resolvedPins) || !['node', 'pnpm', 'rust', 'wasmBindgen'].every((key) => typeof resolvedPins[key] === 'string' && resolvedPins[key].length > 0)) throw new Error('M56-R-PINS: repository pins are incomplete');
    report.pins = resolvedPins;
    const target = rustTargetTriple(platform, arch);
    const defaultToolchainPaths = {
      rustc: target === undefined ? undefined : rustToolchainExecutable(homeDirectory, resolvedPins.rust, target, 'rustc'),
      cargo: target === undefined ? undefined : rustToolchainExecutable(homeDirectory, resolvedPins.rust, target, 'cargo'),
      'wasm-bindgen-cli': path.join(homeDirectory, '.cargo', 'bin', 'wasm-bindgen'),
    };
    const assignedToolchainPaths = { ...defaultToolchainPaths, ...expectedToolchainPaths };
    report.toolchainProofs = Object.fromEntries(TOOLCHAIN_PROOF_TOOLS.map((tool) => [tool, validateToolchainProof({
      tool,
      proof: toolchainProofs?.[tool],
      trustedAnchor: trustedToolchainAnchors?.[tool],
      fsApi,
      platform,
      arch,
      trustedHostId,
      trustedProvenance: trustedToolchainProvenance,
      expectedPath: assignedToolchainPaths[tool],
      expectedVersion: tool === 'wasm-bindgen-cli' ? resolvedPins.wasmBindgen : resolvedPins.rust,
      nowMs,
    })]));
    const wasmBindgenExecutable = executables.wasmBindgen ?? path.join(homeDirectory, '.cargo', 'bin', 'wasm-bindgen');
    const rustcExecutable = defaultToolchainPaths.rustc;
    const cargoExecutable = defaultToolchainPaths.cargo;
    const capabilities = {
      node: inspectNode(resolvedPins.node, executables.node ?? process.execPath),
      pnpm: inspectPnpm(fsApi, resolvedPins.pnpm, executables.pnpm ?? 'Corepack launcher skipped', homeDirectory),
      rustc: rustcExecutable === undefined
        ? { id: 'rustc', status: 'unavailable', expected: resolvedPins.rust, observed: null, launched: false, diagnostic: 'No supported pinned Rust target is known; Rustup launcher skipped' }
        : { ...inspectNativeTool(fsApi, 'rustc', rustcExecutable, resolvedPins.rust, 'rustup toolchain directory metadata'), launcher: path.join(homeDirectory, '.cargo', 'bin', 'rustc') },
      cargo: cargoExecutable === undefined
        ? { id: 'cargo', status: 'unavailable', expected: resolvedPins.rust, observed: null, launched: false, diagnostic: 'No supported pinned Cargo target is known; Rustup launcher skipped' }
        : { ...inspectNativeTool(fsApi, 'cargo', cargoExecutable, resolvedPins.rust, 'rustup toolchain directory metadata'), launcher: path.join(homeDirectory, '.cargo', 'bin', 'cargo') },
      'wasm-bindgen-cli': inspectNativeTool(fsApi, 'wasm-bindgen-cli', wasmBindgenExecutable, resolvedPins.wasmBindgen, 'direct local binary metadata'),
    };
    for (const tool of TOOLCHAIN_PROOF_TOOLS) {
      const proofResult = report.toolchainProofs[tool];
      if (proofResult.status === 'verified') capabilities[tool] = { ...capabilities[tool], status: 'available', executable: proofResult.observed.resolvedPath, expected: proofResult.observed.version, observed: proofResult.observed.version, observedVersion: true, proof: proofResult, diagnostic: undefined };
    }
    const chromeExecutable = executables.chrome ?? (platform === 'darwin' ? DEFAULT_CHROME : 'chromium');
    capabilities.chrome = platform === 'darwin' ? inspectMacChrome(fsApi, chromeExecutable) : inspectLinuxChrome(fsApi, chromeExecutable);
    const inspectedPaths = generatedPaths.map((relativePath) => ({ path: relativePath, present: fileExists(fsApi, path.join(repoRoot, relativePath)) }));
    const presentPaths = inspectedPaths.filter((entry) => entry.present).map((entry) => entry.path);
    const bindingPairs = findBrowserBindingPairs(inspectedPaths);
    const hasWebBinding = bindingPairs.length > 0;
    capabilities['generated-wasm-browser'] = { id: 'generated-wasm-browser', status: hasWebBinding ? 'available' : 'unavailable', inspectedOnly: true, loaded: false, presentPaths, searchedPaths: inspectedPaths.map((entry) => entry.path), bindingPairs, diagnostic: hasWebBinding ? undefined : 'no complete same-directory, same-basename generated browser binding pair was found' };
    report.capabilities = capabilities;
    const unavailable = Object.values(capabilities).filter((capability) => capability.status !== 'available');
    for (const capability of unavailable) report.diagnostics.push({ code: 'M56-R-PREREQUISITE', kind: 'unavailable', capability: capability.id, message: capability.diagnostic ?? `${capability.id} is unavailable` });
    report.coverage = buildCoverage(coverage.rows, coverage.tuples, coverage.observation, capabilities);
    report.status = unavailable.length === 0 ? 'ready' : 'blocked';
    report.exitCode = report.status === 'ready' ? READINESS_EXIT.ready : READINESS_EXIT.unavailable;
    return { report, exitCode: report.exitCode };
  } catch (error) {
    report.status = error instanceof Error && error.message.startsWith('M56-R-') ? 'invalid' : 'unexpected';
    report.diagnostics.push({ code: report.status === 'invalid' ? error.message.split(':', 1)[0] : 'M56-R-UNEXPECTED', kind: report.status, message: error instanceof Error ? error.message : String(error) });
    report.exitCode = report.status === 'invalid' ? READINESS_EXIT.invalid : READINESS_EXIT.unexpected;
    return { report, exitCode: report.exitCode };
  }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifestPath = path.join(ROOT, 'docs/m5.6-evidence-manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    process.stdout.write(stableJson({
      readiness: 'preflight-only',
      readinessSchema: READINESS_SCHEMA,
      source: 'manifest-and-host-preflight',
      runtimeQualified: false,
      runtimeStatus: 'unverified',
      candidateEvidenceEmitted: false,
      platform: { name: process.platform, arch: process.arch },
      status: 'invalid',
      diagnostics: [{ code: 'M56-R-MANIFEST', kind: 'invalid', message: error instanceof Error ? error.message : String(error) }],
      notVerified: NOT_VERIFIED.slice(),
      exitCode: READINESS_EXIT.invalid,
    }));
    process.exitCode = READINESS_EXIT.invalid;
  }
  if (manifest !== undefined) {
    const result = runReadiness({ manifest, repoRoot: ROOT });
    process.stdout.write(`${stableJson(result.report)}`);
    process.exitCode = result.exitCode;
  }
}
