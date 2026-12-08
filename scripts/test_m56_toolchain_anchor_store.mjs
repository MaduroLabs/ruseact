#!/usr/bin/env node

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ANCHOR_STORE_EXIT,
  ANCHOR_STORE_SCHEMA,
  VERIFIER_CONFIG_SCHEMA,
  loadAuthorizedToolchainBatch,
} from './m56_toolchain_anchor_store.mjs';
import {
  READINESS_EXIT,
  TOOLCHAIN_PROOF_SCHEMA,
  TOOLCHAIN_TRUST_SCHEMA,
  runReadiness,
} from './m56_runtime_readiness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(path.join(root, 'docs/m5.6-evidence-manifest.json'), 'utf8'));
const pins = { node: process.version.replace(/^v/, ''), pnpm: '12.16.1', rust: '1.99.0', wasmBindgen: '0.2.130' };
const repoRoot = '/repo';
const homeDirectory = '/home/fake';
const storeRoot = '/owner-controlled/toolchain-anchors';
const storeFile = 'batch.json';
const storePath = `${storeRoot}/${storeFile}`;
const chromePath = '/fake/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromeInfoPath = '/fake/Google Chrome.app/Contents/Info.plist';
const pnpmInfoPath = `${homeDirectory}/.cache/node/corepack/v1/pnpm/${pins.pnpm}/package.json`;
const generatedPaths = [
  'target/m5.6-browser-bindgen/ruseact_wasm.js',
  'target/m5.6-browser-bindgen/ruseact_wasm_bg.wasm',
];
const batch = { anchorId: 'owner-local-batch-v1', source: 'owner-local-anchor-store' };
const host = { hostId: 'synthetic-mac-host-01', platform: 'darwin', arch: 'arm64' };
const toolData = [
  { tool: 'rustc', version: pins.rust, resolvedPath: '/owner-controlled/bin/rustc', bytes: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x11]) },
  { tool: 'cargo', version: pins.rust, resolvedPath: '/owner-controlled/bin/cargo', bytes: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x22]) },
  { tool: 'wasm-bindgen-cli', version: pins.wasmBindgen, resolvedPath: '/owner-controlled/bin/wasm-bindgen', bytes: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x33]) },
];
const verifierConfig = {
  schema: VERIFIER_CONFIG_SCHEMA,
  authorityId: 'owner-controlled-local-verifier-v1',
  storeRoot,
  storeFile,
  batch,
  ...host,
  ownerUid: 501,
  ownerGid: 20,
  tools: Object.fromEntries(toolData.map(({ tool, version, resolvedPath }) => [tool, { identity: tool, version, resolvedPath }])),
};

function makeStore(overrides = {}) {
  const tools = {};
  for (const entry of toolData) {
    const binarySha256 = createHash('sha256').update(entry.bytes).digest('hex');
    const common = {
      tool: entry.tool,
      identity: entry.tool,
      version: entry.version,
      platform: host.platform,
      arch: host.arch,
      hostId: host.hostId,
      resolvedPath: entry.resolvedPath,
      binarySha256,
      observedAt: 1_700_000_000_000 - 1000,
    };
    tools[entry.tool] = {
      proof: { schema: TOOLCHAIN_PROOF_SCHEMA, anchorId: batch.anchorId, ...common },
      anchor: { schema: TOOLCHAIN_TRUST_SCHEMA, ...batch, ...common },
    };
  }
  return {
    schema: ANCHOR_STORE_SCHEMA,
    authorityId: verifierConfig.authorityId,
    batch: { ...batch },
    host: { ...host },
    tools,
    ...overrides,
  };
}

function metadata({ type = 'file', mode = 0o444, uid = 501, gid = 20, nlink = 1, symbolicLink = false } = {}) {
  return {
    isFile: () => type === 'file',
    isDirectory: () => type === 'directory',
    isSymbolicLink: () => symbolicLink,
    mode,
    uid,
    gid,
    nlink,
  };
}

function fakeFs({ store = makeStore(), rawStore, rootMode = 0o555, fileMode = 0o444, rootSymbolicLink = false, fileSymbolicLink = false, fileType = 'file', toolOverrides = {}, missingStore = false, ownerUid = 501, ownerGid = 20, snapshotRootOverrides = {}, snapshotFileOverrides = {} } = {}) {
  const files = new Map();
  files.set(storeRoot, metadata({ type: 'directory', mode: rootMode, symbolicLink: rootSymbolicLink, uid: ownerUid, gid: ownerGid }));
  if (!missingStore) files.set(storePath, metadata({ type: fileType, mode: fileMode, symbolicLink: fileSymbolicLink, uid: ownerUid, gid: ownerGid }));
  files.set(chromePath, metadata({ mode: 0o555 }));
  for (const entry of toolData) files.set(entry.resolvedPath, metadata({ ...toolOverrides[entry.tool], mode: toolOverrides[entry.tool]?.mode ?? 0o555 }));
  for (const relativePath of generatedPaths) files.set(path.join(repoRoot, relativePath), metadata());
  const snapshotEntry = (filePath, stat, bytes, overrides = {}) => ({
    path: filePath,
    type: stat.isDirectory() ? 'directory' : 'file',
    symbolicLink: stat.isSymbolicLink(),
    mode: stat.mode,
    uid: stat.uid,
    gid: stat.gid,
    nlink: stat.nlink,
    ...(bytes === undefined ? {} : { bytes }),
    ...overrides,
  });
  return {
    readSnapshot: ({ rootPath, storePath: requestedStorePath }) => {
      const rootStat = files.get(rootPath);
      const storeStat = files.get(requestedStorePath);
      if (rootStat === undefined || storeStat === undefined) throw new Error('snapshot path is unavailable');
      return {
        root: snapshotEntry(rootPath, rootStat, undefined, snapshotRootOverrides),
        store: snapshotEntry(requestedStorePath, storeStat, Buffer.from(rawStore ?? JSON.stringify(store)), snapshotFileOverrides),
      };
    },
    lstat: (filePath) => {
      const stat = files.get(filePath);
      if (stat === undefined) throw new Error(`missing ${filePath}`);
      return stat;
    },
    readFile: (filePath) => {
      if (filePath === storePath) return rawStore ?? JSON.stringify(store);
      if (filePath === chromeInfoPath) return '<key>CFBundleShortVersionString</key><string>158.0.8127.108</string>';
      if (filePath === pnpmInfoPath) return JSON.stringify({ name: 'pnpm', version: pins.pnpm });
      throw new Error(`unexpected read ${filePath}`);
    },
    readFileBytes: (filePath) => {
      const entry = toolData.find((candidate) => candidate.resolvedPath === filePath);
      if (entry !== undefined) return entry.bytes;
      throw new Error(`unexpected binary read ${filePath}`);
    },
  };
}

function readinessBase(fsApi) {
  return {
    manifest,
    repoRoot,
    pins,
    platform: host.platform,
    arch: host.arch,
    homeDirectory,
    fsApi,
    executables: { node: '/fake/node', pnpm: 'Corepack launcher skipped', chrome: chromePath, wasmBindgen: toolData[2].resolvedPath },
    generatedPaths,
  };
}

function load(fsApi, config = verifierConfig) {
  return loadAuthorizedToolchainBatch({ verifierConfig: config, fsApi });
}

const fsApi = fakeFs();
const loaded = load(fsApi);
assert.equal(loaded.status, 'ready');
assert.equal(loaded.exitCode, ANCHOR_STORE_EXIT.ready);
assert.equal(loaded.storePath, storePath);
assert.equal(loaded.authority.authorityId, verifierConfig.authorityId);
const ready = runReadiness({ ...readinessBase(fsApi), ...loaded.inputs, nowMs: 1_700_000_000_000 });
assert.equal(ready.exitCode, READINESS_EXIT.ready);
assert.equal(ready.report.status, 'ready');
assert.equal(ready.report.runtimeQualified, false);
assert.equal(ready.report.runtimeStatus, 'unverified');
for (const entry of toolData) {
  assert.equal(ready.report.toolchainProofs[entry.tool].status, 'verified');
  assert.equal(ready.report.capabilities[entry.tool].status, 'available');
}

const missingBackend = load();
assert.equal(missingBackend.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(missingBackend.diagnostic.code, 'M56-A-STORE-FS');

const missingSnapshotBytes = load({
  ...fsApi,
  readSnapshot: (request) => {
    const snapshot = fsApi.readSnapshot(request);
    delete snapshot.store.bytes;
    return snapshot;
  },
});
assert.equal(missingSnapshotBytes.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(missingSnapshotBytes.diagnostic.code, 'M56-A-STORE-SNAPSHOT');

const missingRootLink = load(fakeFs({ snapshotRootOverrides: { symbolicLink: undefined } }));
assert.equal(missingRootLink.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(missingRootLink.diagnostic.code, 'M56-A-STORE-LINK');

const nonBooleanFileLink = load(fakeFs({ snapshotFileOverrides: { symbolicLink: 'false' } }));
assert.equal(nonBooleanFileLink.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(nonBooleanFileLink.diagnostic.code, 'M56-A-STORE-LINK');

const malformedRootMode = load(fakeFs({ snapshotRootOverrides: { mode: Number.NaN } }));
assert.equal(malformedRootMode.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(malformedRootMode.diagnostic.code, 'M56-A-STORE-MODE');

const malformedFileMode = load(fakeFs({ snapshotFileOverrides: { mode: 0o20000 } }));
assert.equal(malformedFileMode.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(malformedFileMode.diagnostic.code, 'M56-A-STORE-MODE');

const missing = load(fakeFs({ missingStore: true }));
assert.equal(missing.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(missing.diagnostic.code, 'M56-A-STORE-MISSING');

const malformed = load(fakeFs(), { ...verifierConfig, schema: 'wrong' });
assert.equal(malformed.exitCode, ANCHOR_STORE_EXIT.malformed);
assert.equal(malformed.diagnostic.code, 'M56-A-CONFIG-SCHEMA');

const pathOverride = load(fakeFs(), { ...verifierConfig, storeFile: '../candidate.json' });
assert.equal(pathOverride.exitCode, ANCHOR_STORE_EXIT.malformed);
assert.equal(pathOverride.diagnostic.code, 'M56-A-CONFIG-PATH');

const dotSegment = load(fakeFs(), { ...verifierConfig, storeFile: './batch.json' });
assert.equal(dotSegment.exitCode, ANCHOR_STORE_EXIT.malformed);
assert.equal(dotSegment.diagnostic.code, 'M56-A-CONFIG-PATH');

const nulFilename = load(fakeFs(), { ...verifierConfig, storeFile: 'batch\0.json' });
assert.equal(nulFilename.exitCode, ANCHOR_STORE_EXIT.malformed);
assert.equal(nulFilename.diagnostic.code, 'M56-A-CONFIG-PATH');

const selfAuthority = load(fakeFs(), { ...verifierConfig, authorityId: 'candidate' });
assert.equal(selfAuthority.exitCode, ANCHOR_STORE_EXIT.malformed);
assert.equal(selfAuthority.diagnostic.code, 'M56-A-CONFIG-AUTHORITY');

const writableRoot = load(fakeFs({ rootMode: 0o755 }));
assert.equal(writableRoot.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(writableRoot.diagnostic.code, 'M56-A-STORE-WRITABLE');

const writableFile = load(fakeFs({ fileMode: 0o644 }));
assert.equal(writableFile.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(writableFile.diagnostic.code, 'M56-A-STORE-WRITABLE');

const ownerMismatch = load(fakeFs({ ownerUid: 500 }));
assert.equal(ownerMismatch.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(ownerMismatch.diagnostic.code, 'M56-A-STORE-OWNER');

const missingOwnership = load(fakeFs({ ownerUid: null }));
assert.equal(missingOwnership.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(missingOwnership.diagnostic.code, 'M56-A-STORE-OWNER');

const nonRegularStore = load(fakeFs({ fileType: 'directory' }));
assert.equal(nonRegularStore.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(nonRegularStore.diagnostic.code, 'M56-A-STORE-TYPE');

const malformedStore = load(fakeFs({ rawStore: '{' }));
assert.equal(malformedStore.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(malformedStore.diagnostic.code, 'M56-A-STORE-MALFORMED');

const rootLink = load(fakeFs({ rootSymbolicLink: true }));
assert.equal(rootLink.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(rootLink.diagnostic.code, 'M56-A-STORE-LINK');

const fileLink = load(fakeFs({ fileSymbolicLink: true }));
assert.equal(fileLink.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(fileLink.diagnostic.code, 'M56-A-STORE-LINK');

const unauthorizedStore = makeStore({ authorityId: 'other-authority' });
const unauthorized = load(fakeFs({ store: unauthorizedStore }));
assert.equal(unauthorized.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(unauthorized.diagnostic.code, 'M56-A-STORE-AUTHORITY');

const hostMismatchStore = makeStore({ host: { ...host, hostId: 'other-host' } });
const hostMismatch = load(fakeFs({ store: hostMismatchStore }));
assert.equal(hostMismatch.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(hostMismatch.diagnostic.code, 'M56-A-STORE-HOST');

const pathMismatchStore = makeStore();
pathMismatchStore.tools.rustc.proof.resolvedPath = '/other/rustc';
pathMismatchStore.tools.rustc.anchor.resolvedPath = '/other/rustc';
const pathMismatch = load(fakeFs({ store: pathMismatchStore }));
assert.equal(pathMismatch.exitCode, ANCHOR_STORE_EXIT.blocked);
assert.equal(pathMismatch.diagnostic.code, 'M56-A-STORE-BINDING');

const hashMismatchStore = makeStore();
hashMismatchStore.tools.rustc.proof.binarySha256 = '0'.repeat(64);
hashMismatchStore.tools.rustc.anchor.binarySha256 = '0'.repeat(64);
const hashFs = fakeFs({ store: hashMismatchStore });
const hashLoaded = load(hashFs);
assert.equal(hashLoaded.status, 'ready');
const hashMismatch = runReadiness({ ...readinessBase(hashFs), ...hashLoaded.inputs, nowMs: 1_700_000_000_000 });
assert.equal(hashMismatch.exitCode, READINESS_EXIT.unavailable);
assert.equal(hashMismatch.report.toolchainProofs.rustc.diagnostic.code, 'M56-R-PROOF-HASH');

const linkToolFs = fakeFs({ toolOverrides: { rustc: { symbolicLink: true } } });
const linkToolLoaded = load(linkToolFs);
assert.equal(linkToolLoaded.status, 'ready');
const linkTool = runReadiness({ ...readinessBase(linkToolFs), ...linkToolLoaded.inputs, nowMs: 1_700_000_000_000 });
assert.equal(linkTool.exitCode, READINESS_EXIT.unavailable);
assert.equal(linkTool.report.toolchainProofs.rustc.diagnostic.code, 'M56-R-PROOF-PATH');

const staleStore = makeStore();
staleStore.tools.cargo.proof.observedAt = 1_699_999_000_000;
staleStore.tools.cargo.anchor.observedAt = 1_699_999_000_000;
const staleFs = fakeFs({ store: staleStore });
const staleLoaded = load(staleFs);
const stale = runReadiness({ ...readinessBase(staleFs), ...staleLoaded.inputs, nowMs: 1_700_000_000_000 });
assert.equal(stale.exitCode, READINESS_EXIT.unavailable);
assert.equal(stale.report.toolchainProofs.cargo.diagnostic.code, 'M56-R-PROOF-STALE');

const futureStore = makeStore();
futureStore.tools.cargo.proof.observedAt = 1_700_000_000_001;
futureStore.tools.cargo.anchor.observedAt = 1_700_000_000_001;
const futureFs = fakeFs({ store: futureStore });
const futureLoaded = load(futureFs);
const future = runReadiness({ ...readinessBase(futureFs), ...futureLoaded.inputs, nowMs: 1_700_000_000_000 });
assert.equal(future.exitCode, READINESS_EXIT.unavailable);
assert.equal(future.report.toolchainProofs.cargo.diagnostic.code, 'M56-R-PROOF-STALE');

const provenanceMismatch = {
  ...loaded.inputs,
  toolchainProofs: { ...loaded.inputs.toolchainProofs, cargo: { ...loaded.inputs.toolchainProofs.cargo, anchorId: 'wrong-caller-batch' } },
  trustedToolchainAnchors: { ...loaded.inputs.trustedToolchainAnchors, cargo: { ...loaded.inputs.trustedToolchainAnchors.cargo, anchorId: 'wrong-caller-batch' } },
};
const provenance = runReadiness({ ...readinessBase(fsApi), ...provenanceMismatch, nowMs: 1_700_000_000_000 });
assert.equal(provenance.exitCode, READINESS_EXIT.unavailable);
assert.equal(provenance.report.toolchainProofs.rustc.status, 'verified');
assert.equal(provenance.report.toolchainProofs['wasm-bindgen-cli'].status, 'verified');
assert.equal(provenance.report.toolchainProofs.cargo.diagnostic.code, 'M56-R-PROOF-UNTRUSTED');
assert.equal(provenance.report.runtimeQualified, false);

const productionCli = spawnSync(process.execPath, [path.join(root, 'scripts/m56_runtime_readiness.mjs')], { encoding: 'utf8' });
assert.equal(productionCli.status, 3);
const productionReport = JSON.parse(productionCli.stdout);
assert.equal(productionReport.toolchainProofs.rustc.diagnostic.code, 'M56-R-PROOF-UNAVAILABLE');
assert.equal(productionReport.runtimeQualified, false);

console.log('M56 local anchor-store adapter passed authorized batch, boundary, binding, provenance, freshness, hash, link, launcher-free, and production fail-closed cases.');
