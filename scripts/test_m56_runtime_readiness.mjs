#!/usr/bin/env node

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  READINESS_SCHEMA,
  TOOLCHAIN_PROOF_SCHEMA,
  TOOLCHAIN_TRUST_SCHEMA,
  runReadiness,
  validateToolchainProof,
} from './m56_runtime_readiness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(path.join(root, 'docs/m5.6-evidence-manifest.json'), 'utf8'));
const pins = { node: process.version.replace(/^v/, ''), pnpm: '12.16.1', rust: '1.99.0', wasmBindgen: '0.2.130' };
const homeDirectory = '/home/fake';
const executables = {
  node: '/fake/node',
  pnpm: '/fake/pnpm-corepack-shim',
  rustc: '/fake/rustc-rustup-shim',
  cargo: '/fake/cargo-rustup-shim',
  wasmBindgen: '/home/fake/.cargo/bin/wasm-bindgen',
  chrome: '/fake/Google Chrome.app/Contents/MacOS/Google Chrome',
};
const chromeInfoPath = '/fake/Google Chrome.app/Contents/Info.plist';
const chromeInfo = '<key>CFBundleShortVersionString</key><string>158.0.8127.108</string>';
const pnpmInfoPath = `${homeDirectory}/.cache/node/corepack/v1/pnpm/${pins.pnpm}/package.json`;
const rustcPath = `${homeDirectory}/.rustup/toolchains/${pins.rust}-aarch64-apple-darwin/bin/rustc`;
const cargoPath = `${homeDirectory}/.rustup/toolchains/${pins.rust}-aarch64-apple-darwin/bin/cargo`;
const wasmBindgenPath = executables.wasmBindgen;
const generatedPaths = [
  'target/m5.6-browser-bindgen/ruseact_wasm.js',
  'target/m5.6-browser-bindgen/ruseact_wasm_bg.wasm',
];
const nativeMagic = Buffer.from([0x7f, 0x45, 0x4c, 0x46]);

function fakeFs(presentPaths = generatedPaths, { nonFiles = [], symlinks = [], nlinks = {}, readOverrides = {} } = {}) {
  const files = new Set(presentPaths.map((entry) => path.join('/repo', entry)));
  [executables.node, executables.chrome, rustcPath, cargoPath, wasmBindgenPath].forEach((entry) => files.add(entry));
  const nonFileSet = new Set(nonFiles);
  const symlinkSet = new Set(symlinks);
  return {
    readFile: (filePath) => {
      if (readOverrides[filePath] !== undefined) return readOverrides[filePath];
      if (filePath === chromeInfoPath) return chromeInfo;
      if (filePath === pnpmInfoPath) return JSON.stringify({ name: 'pnpm', version: pins.pnpm });
      throw new Error('test metadata is not supplied');
    },
    readFileBytes: (filePath) => {
      if (readOverrides[filePath] !== undefined) return readOverrides[filePath];
      if (filePath === rustcPath || filePath === cargoPath || filePath === wasmBindgenPath) return nativeMagic;
      throw new Error(`missing bytes ${filePath}`);
    },
    stat: (filePath) => {
      if (files.has(filePath) || symlinkSet.has(filePath) || nonFileSet.has(filePath)) {
        return { isFile: () => !nonFileSet.has(filePath), isSymbolicLink: () => symlinkSet.has(filePath), mode: 0o755, nlink: nlinks[filePath] ?? 1 };
      }
      const error = new Error(`missing ${filePath}`);
      error.code = 'ENOENT';
      throw error;
    },
  };
}

function fakeCommands(calls = []) {
  return (command) => {
    calls.push(command);
    throw new Error(`prohibited launcher invocation: ${command}`);
  };
}

function run(overrides = {}) {
  return runReadiness({
    manifest,
    repoRoot: '/repo',
    pins,
    platform: 'darwin',
    arch: 'arm64',
    homeDirectory,
    fsApi: fakeFs(),
    commandRunner: fakeCommands(),
    executables,
    generatedPaths,
    ...overrides,
  });
}

const ready = run();
assert.equal(ready.exitCode, 3);
assert.equal(ready.report.readiness, 'preflight-only');
assert.equal(ready.report.readinessSchema, READINESS_SCHEMA);
assert.equal(ready.report.status, 'blocked');
assert.equal(ready.report.runtimeQualified, false);
assert.equal(ready.report.runtimeStatus, 'unverified');
assert.equal(ready.report.candidateEvidenceEmitted, false);
assert.equal(ready.report.coverage.length, 28);
assert.equal(ready.report.coverage.filter((entry) => entry.status === 'blocked').length, 28);
assert.equal(ready.report.coverage.filter((entry) => entry.shortId === 'S04').length, 12);
assert.equal(ready.report.capabilities.node.observed, pins.node);
assert.equal(ready.report.capabilities.pnpm.observed, pins.pnpm);
assert.equal(ready.report.capabilities.rustc.observed, null);
assert.equal(ready.report.capabilities.rustc.observedVersion, false);
assert.match(ready.report.capabilities.rustc.diagnostic, /unverified/);
assert.equal(ready.report.capabilities.cargo.status, 'unavailable');
assert.equal(ready.report.capabilities['wasm-bindgen-cli'].status, 'unavailable');
assert.match(ready.report.capabilities['wasm-bindgen-cli'].diagnostic, /unverified/);
assert.equal(ready.report.diagnostics.filter((entry) => entry.capability === 'rustc').length, 1);
assert.equal(ready.report.toolchainProofs.rustc.diagnostic.code, 'M56-R-PROOF-UNAVAILABLE');
assert.equal(ready.report.capabilities['generated-wasm-browser'].inspectedOnly, true);
assert.equal(ready.report.capabilities['generated-wasm-browser'].loaded, false);
assert.deepEqual(ready.report.capabilities['generated-wasm-browser'].bindingPairs, [{ js: generatedPaths[0], wasm: generatedPaths[1] }]);
assert.equal(ready.report.capabilities.chrome.metadataSource, chromeInfoPath);
assert.equal(ready.report.coverage.find((entry) => entry.shortId === 'W01').runtimeObligations.executionMode, 'automatic');
assert.equal(ready.report.coverage.find((entry) => entry.shortId === 'W08').runtimeObligations.reset.oddMeasuredTrial[1], 'W08');
assert.deepEqual(ready.report.coverage.find((entry) => entry.shortId === 'W14').runtimeObligations.triad.members, ['M56-F07-W14', 'M56-F07-W15', 'M56-F07-W16']);
assert.equal(ready.report.coverage.find((entry) => entry.id === 'M56-S04-S16-IDLE-BD0').runtimeObligations.expectedObservation.before.batchDepth, 0);
assert.equal(ready.report.coverage.find((entry) => entry.shortId === 'W01').runtimeStatus, 'unverified');

const launcherCalls = [];
run({ commandRunner: fakeCommands(launcherCalls) });
assert.deepEqual(launcherCalls, []);

const versionMismatch = run({ pins: { ...pins, node: '22.23.2' } });
assert.equal(versionMismatch.exitCode, 3);
assert.equal(versionMismatch.report.capabilities.node.status, 'unavailable');
assert.match(versionMismatch.report.diagnostics.find((entry) => entry.capability === 'node').message, /version mismatch/);

const missingPnpmMetadata = run({ fsApi: fakeFs(generatedPaths, { readOverrides: { [pnpmInfoPath]: '{"name":"pnpm","version":"12.26.0"}' } }) });
assert.equal(missingPnpmMetadata.exitCode, 3);
assert.equal(missingPnpmMetadata.report.capabilities.pnpm.status, 'unavailable');

const malformedPins = run({ pins: { ...pins, pnpm: '' } });
assert.equal(malformedPins.exitCode, 2);
assert.equal(malformedPins.report.status, 'invalid');
assert.equal(malformedPins.report.diagnostics[0].code, 'M56-R-PINS');

const missingBindings = run({ fsApi: fakeFs([]) });
assert.equal(missingBindings.exitCode, 3);
assert.equal(missingBindings.report.capabilities['generated-wasm-browser'].status, 'unavailable');
assert.equal(missingBindings.report.capabilities['generated-wasm-browser'].loaded, false);

const mismatchedPaths = [
  'target/m2.4-browser-bindgen/ruseact_wasm.js',
  'target/m5.4-browser-bindgen/ruseact_wasm_bg.wasm',
];
const mismatchedBindings = run({ generatedPaths: mismatchedPaths, fsApi: fakeFs(mismatchedPaths) });
assert.equal(mismatchedBindings.exitCode, 3);
assert.equal(mismatchedBindings.report.capabilities['generated-wasm-browser'].status, 'unavailable');

const wrongType = run({ fsApi: fakeFs(generatedPaths, { nonFiles: ['/repo/target/m5.6-browser-bindgen/ruseact_wasm_bg.wasm'] }) });
assert.equal(wrongType.exitCode, 3);
assert.equal(wrongType.report.capabilities['generated-wasm-browser'].status, 'unavailable');

const regularWrapperCalls = [];
const regularWrapperPath = '/fake/wasm-bindgen-wrapper';
const regularWrapper = run({
  executables: { ...executables, wasmBindgen: regularWrapperPath },
  fsApi: fakeFs(generatedPaths, { readOverrides: { [regularWrapperPath]: Buffer.from('#!/bin/sh\n# wrapper\n') } }),
  commandRunner: fakeCommands(regularWrapperCalls),
});
assert.equal(regularWrapper.exitCode, 3);
assert.equal(regularWrapper.report.capabilities['wasm-bindgen-cli'].status, 'unavailable');
assert.deepEqual(regularWrapperCalls, []);

const hardlinkCalls = [];
const hardlinkLike = run({
  fsApi: fakeFs(generatedPaths, { nlinks: { [wasmBindgenPath]: 2 } }),
  commandRunner: fakeCommands(hardlinkCalls),
});
assert.equal(hardlinkLike.exitCode, 3);
assert.match(hardlinkLike.report.capabilities['wasm-bindgen-cli'].diagnostic, /hard links/);
assert.deepEqual(hardlinkCalls, []);

const malformedChrome = run({ fsApi: fakeFs(generatedPaths, { readOverrides: { [chromeInfoPath]: '<key>CFBundleShortVersionString</key><string>not-a-version</string>' } }) });
assert.equal(malformedChrome.exitCode, 3);
assert.equal(malformedChrome.report.capabilities.chrome.status, 'unavailable');

const incompleteManifest = structuredClone(manifest);
incompleteManifest.m56F07WorkloadMatrix.rows = incompleteManifest.m56F07WorkloadMatrix.rows.filter((row) => row.shortId !== 'W16');
const incompleteCoverage = run({ manifest: incompleteManifest });
assert.equal(incompleteCoverage.exitCode, 2);
assert.equal(incompleteCoverage.report.status, 'invalid');
assert.equal(incompleteCoverage.report.diagnostics[0].code, 'M56-R-COVERAGE');

const unsupportedPlatform = run({ platform: 'win32', arch: 'x64' });
assert.equal(unsupportedPlatform.exitCode, 2);
assert.equal(unsupportedPlatform.report.diagnostics[0].code, 'M56-R-PLATFORM');

const linuxCalls = [];
const linux = run({ platform: 'linux', arch: 'x64', commandRunner: fakeCommands(linuxCalls) });
assert.equal(linux.exitCode, 3);
assert.equal(linux.report.platform.name, 'linux');
assert.equal(linux.report.capabilities.chrome.status, 'unavailable');
assert.equal(linux.report.capabilities.chrome.metadataSource, 'not-verified');
assert.equal(linux.report.capabilities.chrome.observed, null);
assert.deepEqual(linuxCalls, []);

const proofPath = '/trusted/rustc-1.99.0-aarch64-apple-darwin';
const proofBytes = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x01]);
const proofHash = '29279482a3fb688ecd94fc57a759bb35d0dd1fe44dedf4cc810ad93bd1b3a598';
const proofNow = 1_700_000_000_000;
const trustedHostId = 'synthetic-mac-host-01';
const proofAnchor = {
  schema: TOOLCHAIN_TRUST_SCHEMA,
  anchorId: 'synthetic-rustc-anchor-v1',
  source: 'independent-test-fixture',
  tool: 'rustc',
  identity: 'rustc',
  version: '1.99.0',
  platform: 'darwin',
  arch: 'arm64',
  hostId: trustedHostId,
  resolvedPath: proofPath,
  binarySha256: proofHash,
  observedAt: proofNow - 1000,
};
const proof = {
  schema: TOOLCHAIN_PROOF_SCHEMA,
  anchorId: proofAnchor.anchorId,
  tool: 'rustc',
  identity: 'rustc',
  version: '1.99.0',
  platform: 'darwin',
  arch: 'arm64',
  hostId: trustedHostId,
  resolvedPath: proofPath,
  binarySha256: proofHash,
  observedAt: proofNow - 1000,
};
const proofReads = [];
const proofFs = {
  stat: () => ({ isFile: () => true, isSymbolicLink: () => false, mode: 0o755, nlink: 1 }),
  lstat: () => ({ isFile: () => true, isSymbolicLink: () => false, mode: 0o755, nlink: 1 }),
  readFileBytes: (filePath) => { proofReads.push(filePath); assert.equal(filePath, proofPath); return proofBytes; },
};
const proofInvocations = [];
const trustedProvenance = { anchorId: proofAnchor.anchorId, source: proofAnchor.source };
const validProof = validateToolchainProof({ tool: 'rustc', proof, trustedAnchor: proofAnchor, trustedHostId, trustedProvenance, expectedPath: proofPath, fsApi: proofFs, platform: 'darwin', arch: 'arm64', expectedVersion: '1.99.0', nowMs: proofNow, commandRunner: () => proofInvocations.push('called') });
assert.equal(validProof.status, 'verified');
assert.equal(validProof.exitCode, 0);
assert.deepEqual(proofReads, [proofPath]);
assert.deepEqual(proofInvocations, []);

function proofCase(proofOverrides = {}, anchorOverrides = {}, options = {}) {
  return validateToolchainProof({
    tool: 'rustc',
    proof: { ...proof, ...proofOverrides },
    trustedAnchor: { ...proofAnchor, ...anchorOverrides },
    fsApi: proofFs,
    platform: 'darwin',
    arch: 'arm64',
    trustedHostId,
    trustedProvenance,
    expectedPath: proofPath,
    expectedVersion: '1.99.0',
    nowMs: proofNow,
    ...options,
  });
}

assert.equal(proofCase({ binarySha256: '0'.repeat(64) }).exitCode, 3);
assert.equal(proofCase({ platform: 'linux' }, { platform: 'linux' }).diagnostic.code, 'M56-R-PROOF-HOST');
assert.equal(proofCase({ arch: 'x64' }, { arch: 'x64' }).diagnostic.code, 'M56-R-PROOF-HOST');
assert.equal(proofCase({ hostId: 'other-mac-host' }, { hostId: 'other-mac-host' }).diagnostic.code, 'M56-R-PROOF-HOST');
assert.equal(proofCase({ version: '1.98.0' }, { version: '1.98.0' }).diagnostic.code, 'M56-R-PROOF-VERSION');
assert.equal(proofCase({ tool: 'cargo', identity: 'cargo' }, { tool: 'cargo', identity: 'cargo' }).diagnostic.code, 'M56-R-PROOF-HOST');
assert.equal(proofCase({ observedAt: proofNow - (6 * 60 * 1000) }, { observedAt: proofNow - (6 * 60 * 1000) }).diagnostic.code, 'M56-R-PROOF-STALE');
assert.equal(proofCase({ observedAt: proofNow }).diagnostic.code, 'M56-R-PROOF-MISMATCH');
assert.equal(proofCase({ observedAt: 1.5 }, { observedAt: 1.5 }).diagnostic.code, 'M56-R-PROOF-FRESHNESS');
assert.equal(validateToolchainProof({ tool: 'rustc', proof: undefined, trustedAnchor: proofAnchor, fsApi: proofFs, platform: 'darwin', arch: 'arm64', trustedHostId, trustedProvenance, expectedPath: proofPath, expectedVersion: '1.99.0', nowMs: proofNow }).diagnostic.code, 'M56-R-PROOF-UNAVAILABLE');
assert.equal(proofCase({}, { source: 'manifest' }).diagnostic.code, 'M56-R-PROOF-UNTRUSTED');
assert.equal(proofCase({ trustedAnchor: proofAnchor }).diagnostic.code, 'M56-R-PROOF-SELF-ASSERTION');
const wrapperProof = proofCase({}, {}, { fsApi: { stat: proofFs.stat, lstat: proofFs.lstat, readFileBytes: () => Buffer.from('#!/bin/sh\nwrapper\n') } });
assert.equal(wrapperProof.diagnostic.code, 'M56-R-PROOF-BINARY');
assert.equal(proofCase({ resolvedPath: '/other/tool' }).diagnostic.code, 'M56-R-PROOF-MISMATCH');
assert.equal(proofCase({}, {}, { expectedPath: '/other/tool' }).diagnostic.code, 'M56-R-PROOF-PATH');
assert.equal(proofCase({}, {}, { expectedPath: '/trusted/../trusted/rustc-1.99.0-aarch64-apple-darwin' }).diagnostic.code, 'M56-R-PROOF-PATH');
assert.equal(proofCase({}, {}, { expectedPath: '/trusted/other-native' }).diagnostic.code, 'M56-R-PROOF-PATH');
assert.equal(proofCase({}, {}, { trustedProvenance: undefined }).diagnostic.code, 'M56-R-PROOF-UNTRUSTED');

const verifiedFs = fakeFs();
const verifiedStat = verifiedFs.stat;
verifiedFs.stat = (filePath) => filePath === proofPath ? proofFs.stat(filePath) : verifiedStat(filePath);
verifiedFs.lstat = verifiedFs.stat;
verifiedFs.readFileBytes = (filePath) => filePath === proofPath ? proofBytes : nativeMagic;
const verifiedReadiness = run({
  fsApi: verifiedFs,
  toolchainProofs: { rustc: proof },
  trustedToolchainAnchors: { rustc: proofAnchor },
  trustedHostId,
  trustedToolchainProvenance: trustedProvenance,
  expectedToolchainPaths: { rustc: proofPath },
  nowMs: proofNow,
});
assert.equal(verifiedReadiness.report.toolchainProofs.rustc.status, 'verified');
assert.equal(verifiedReadiness.report.capabilities.rustc.status, 'available');
assert.equal(verifiedReadiness.report.capabilities.rustc.observed, '1.99.0');
assert.equal(verifiedReadiness.report.status, 'blocked');

const toolchainBatch = {
  anchorId: 'synthetic-toolchain-batch-v1',
  source: 'independent-test-fixture-batch',
};
const batchToolData = [
  { tool: 'rustc', version: pins.rust, path: '/trusted/rustc-1.99.0-aarch64-apple-darwin', bytes: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x11]) },
  { tool: 'cargo', version: pins.rust, path: '/trusted/cargo-1.99.0-aarch64-apple-darwin', bytes: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x22]) },
  { tool: 'wasm-bindgen-cli', version: pins.wasmBindgen, path: '/trusted/wasm-bindgen-0.2.130-aarch64-apple-darwin', bytes: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x33]) },
];
const batchProofs = {};
const batchAnchors = {};
const batchBytes = new Map();
for (const entry of batchToolData) {
  const binarySha256 = createHash('sha256').update(entry.bytes).digest('hex');
  const common = {
    tool: entry.tool,
    identity: entry.tool,
    version: entry.version,
    platform: 'darwin',
    arch: 'arm64',
    hostId: trustedHostId,
    resolvedPath: entry.path,
    binarySha256,
    observedAt: proofNow - 1000,
  };
  batchAnchors[entry.tool] = { schema: TOOLCHAIN_TRUST_SCHEMA, ...toolchainBatch, ...common };
  batchProofs[entry.tool] = { schema: TOOLCHAIN_PROOF_SCHEMA, anchorId: toolchainBatch.anchorId, ...common };
  batchBytes.set(entry.path, entry.bytes);
}
const batchBaseFs = fakeFs();
const batchFs = {
  ...batchBaseFs,
  stat: (filePath) => batchBytes.has(filePath) ? proofFs.stat(filePath) : batchBaseFs.stat(filePath),
  lstat: (filePath) => batchBytes.has(filePath) ? proofFs.lstat(filePath) : batchBaseFs.stat(filePath),
  readFileBytes: (filePath) => batchBytes.get(filePath) ?? batchBaseFs.readFileBytes(filePath),
};
const batchPaths = Object.fromEntries(batchToolData.map((entry) => [entry.tool, entry.path]));
const batchReadiness = run({
  fsApi: batchFs,
  toolchainProofs: batchProofs,
  trustedToolchainAnchors: batchAnchors,
  trustedHostId,
  trustedToolchainProvenance: toolchainBatch,
  expectedToolchainPaths: batchPaths,
  nowMs: proofNow,
});
assert.equal(batchReadiness.exitCode, 0);
assert.equal(batchReadiness.report.status, 'ready');
assert.equal(batchReadiness.report.runtimeQualified, false);
assert.equal(batchReadiness.report.runtimeStatus, 'unverified');
for (const entry of batchToolData) {
  assert.equal(batchReadiness.report.toolchainProofs[entry.tool].status, 'verified');
  assert.equal(batchReadiness.report.capabilities[entry.tool].status, 'available');
}
assert.deepEqual(
  new Set(Object.values(batchAnchors).map(({ anchorId, source }) => `${anchorId}:${source}`)),
  new Set([`${toolchainBatch.anchorId}:${toolchainBatch.source}`]),
);
assert.equal(new Set(batchToolData.map((entry) => entry.path)).size, 3);
assert.equal(new Set(batchToolData.map((entry) => batchAnchors[entry.tool].binarySha256)).size, 3);

const wrongCallerAnchor = {
  ...batchAnchors.cargo,
  anchorId: 'synthetic-wrong-caller-binding-v1',
  source: 'wrong-caller-context',
};
const wrongCallerBinding = run({
  fsApi: batchFs,
  toolchainProofs: { ...batchProofs, cargo: { ...batchProofs.cargo, anchorId: wrongCallerAnchor.anchorId } },
  trustedToolchainAnchors: { ...batchAnchors, cargo: wrongCallerAnchor },
  trustedHostId,
  trustedToolchainProvenance: toolchainBatch,
  expectedToolchainPaths: batchPaths,
  nowMs: proofNow,
});
assert.equal(wrongCallerBinding.report.toolchainProofs.rustc.status, 'verified');
assert.equal(wrongCallerBinding.report.toolchainProofs['wasm-bindgen-cli'].status, 'verified');
assert.equal(wrongCallerBinding.report.toolchainProofs.cargo.diagnostic.code, 'M56-R-PROOF-UNTRUSTED');
assert.equal(wrongCallerBinding.report.capabilities.rustc.status, 'available');
assert.equal(wrongCallerBinding.report.capabilities['wasm-bindgen-cli'].status, 'available');
assert.equal(wrongCallerBinding.report.capabilities.cargo.status, 'unavailable');
assert.equal(wrongCallerBinding.report.status, 'blocked');
assert.equal(wrongCallerBinding.exitCode, 3);
assert.equal(wrongCallerBinding.report.runtimeQualified, false);

const productionCli = spawnSync(process.execPath, [path.join(root, 'scripts/m56_runtime_readiness.mjs')], { encoding: 'utf8' });
assert.equal(productionCli.status, 3);
const productionReport = JSON.parse(productionCli.stdout);
assert.equal(productionReport.toolchainProofs.rustc.diagnostic.code, 'M56-R-PROOF-UNAVAILABLE');
assert.equal(productionReport.runtimeQualified, false);

console.log(`M56 readiness passed metadata-only, versionless-native, proof identity/version/host/hash/freshness, wrapper, hardlink, pair, malformed, coverage, and platform cases across ${ready.report.coverage.length} frozen tuples.`);
