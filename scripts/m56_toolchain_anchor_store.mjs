#!/usr/bin/env node

import path from 'node:path';

export const ANCHOR_STORE_SCHEMA = 'M56-RUNTIME-ANCHOR-STORE/v1';
export const VERIFIER_CONFIG_SCHEMA = 'M56-RUNTIME-ANCHOR-VERIFIER/v1';
export const ANCHOR_STORE_TOOLS = Object.freeze(['rustc', 'cargo', 'wasm-bindgen-cli']);
export const ANCHOR_STORE_EXIT = Object.freeze({ ready: 0, malformed: 2, blocked: 3 });

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function failure(exitCode, code, message) {
  return { status: 'blocked', exitCode, diagnostic: { code, message } };
}

function malformed(code, message) {
  return failure(ANCHOR_STORE_EXIT.malformed, code, message);
}

function blocked(code, message) {
  return failure(ANCHOR_STORE_EXIT.blocked, code, message);
}

function canonicalAbsolute(value) {
  return typeof value === 'string' && path.isAbsolute(value) && path.resolve(value) === value;
}

function sameKeys(value, expected) {
  return isRecord(value)
    && Object.keys(value).length === expected.length
    && expected.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function checkOwnerReadOnly(stat, expectedUid, expectedGid, label, directory = false) {
  if (!isRecord(stat) || stat.symbolicLink !== false) return blocked('M56-A-STORE-LINK', `${label} must explicitly report a non-symbolic path`);
  if (stat.type !== (directory ? 'directory' : 'file')) return blocked('M56-A-STORE-TYPE', `${label} has the wrong filesystem type`);
  if (!Number.isSafeInteger(stat.mode) || stat.mode < 0 || stat.mode > 0o17777) return blocked('M56-A-STORE-MODE', `${label} mode is not a valid POSIX permission value`);
  if ((stat.mode & 0o222) !== 0) return blocked('M56-A-STORE-WRITABLE', `${label} has writable permission bits`);
  if (!Number.isSafeInteger(stat.uid) || stat.uid < 0 || !Number.isSafeInteger(stat.gid) || stat.gid < 0 || stat.uid !== expectedUid || stat.gid !== expectedGid) return blocked('M56-A-STORE-OWNER', `${label} ownership is unavailable or does not match the verifier configuration`);
  if (!Number.isSafeInteger(stat.nlink) || stat.nlink < 1 || (!directory && stat.nlink !== 1)) return blocked('M56-A-STORE-LINK', `${label} must report a valid single-link count`);
  return { ok: true };
}

function validNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function validateVerifierConfig(verifierConfig) {
  if (!isRecord(verifierConfig) || verifierConfig.schema !== VERIFIER_CONFIG_SCHEMA) return malformed('M56-A-CONFIG-SCHEMA', 'verifier configuration schema is missing or unsupported');
  if (!validNonEmptyString(verifierConfig.authorityId) || ['manifest', 'proof', 'candidate'].includes(verifierConfig.authorityId)) return malformed('M56-A-CONFIG-AUTHORITY', 'verifier authority is missing or self-asserted');
  if (!canonicalAbsolute(verifierConfig.storeRoot)) return malformed('M56-A-CONFIG-PATH', 'storeRoot must be a canonical absolute path');
  if (!validNonEmptyString(verifierConfig.storeFile) || verifierConfig.storeFile.includes('\0') || verifierConfig.storeFile.includes('/') || verifierConfig.storeFile.includes('\\') || verifierConfig.storeFile === '.' || verifierConfig.storeFile === '..' || path.basename(verifierConfig.storeFile) !== verifierConfig.storeFile) return malformed('M56-A-CONFIG-PATH', 'storeFile must be one fixed relative filename without dot segments or NUL');
  if (!isRecord(verifierConfig.batch) || !validNonEmptyString(verifierConfig.batch.anchorId) || !validNonEmptyString(verifierConfig.batch.source) || ['manifest', 'proof', 'candidate'].includes(verifierConfig.batch.source)) return malformed('M56-A-CONFIG-BATCH', 'authorized batch identifier/source is missing or self-asserted');
  if (!validNonEmptyString(verifierConfig.hostId) || !validNonEmptyString(verifierConfig.platform) || !validNonEmptyString(verifierConfig.arch)) return malformed('M56-A-CONFIG-HOST', 'verifier host binding is incomplete');
  if (!Number.isSafeInteger(verifierConfig.ownerUid) || verifierConfig.ownerUid < 0 || !Number.isSafeInteger(verifierConfig.ownerGid) || verifierConfig.ownerGid < 0) return malformed('M56-A-CONFIG-OWNER', 'verifier owner uid/gid is missing or invalid');
  if (!sameKeys(verifierConfig.tools, ANCHOR_STORE_TOOLS)) return malformed('M56-A-CONFIG-TOOLS', 'verifier tool assignments must cover exactly the approved tools');
  for (const tool of ANCHOR_STORE_TOOLS) {
    const assignment = verifierConfig.tools[tool];
    if (!isRecord(assignment) || assignment.identity !== tool || !validNonEmptyString(assignment.version) || !canonicalAbsolute(assignment.resolvedPath)) return malformed('M56-A-CONFIG-TOOLS', `${tool} assignment must fix identity, version, and canonical path`);
  }
  return { ok: true };
}

function checkStoreShape(store, verifierConfig) {
  if (!isRecord(store) || store.schema !== ANCHOR_STORE_SCHEMA) return malformed('M56-A-STORE-SCHEMA', 'anchor store schema is missing or unsupported');
  if (store.authorityId !== verifierConfig.authorityId) return blocked('M56-A-STORE-AUTHORITY', 'anchor store authority does not match the independently controlled verifier authority');
  if (!isRecord(store.batch) || store.batch.anchorId !== verifierConfig.batch.anchorId || store.batch.source !== verifierConfig.batch.source) return blocked('M56-A-STORE-BATCH', 'anchor store batch does not match the verifier batch context');
  if (!isRecord(store.host) || store.host.hostId !== verifierConfig.hostId || store.host.platform !== verifierConfig.platform || store.host.arch !== verifierConfig.arch) return blocked('M56-A-STORE-HOST', 'anchor store host binding does not match the verifier host context');
  if (!sameKeys(store.tools, ANCHOR_STORE_TOOLS)) return blocked('M56-A-STORE-TOOLS', 'anchor store must contain exactly the approved tools');
  for (const tool of ANCHOR_STORE_TOOLS) {
    const record = store.tools[tool];
    const assignment = verifierConfig.tools[tool];
    if (!isRecord(record) || !isRecord(record.proof) || !isRecord(record.anchor)) return blocked('M56-A-STORE-RECORD', `${tool} proof and anchor records are incomplete`);
    for (const recordName of ['proof', 'anchor']) {
      const entry = record[recordName];
      if (entry.tool !== tool || entry.identity !== assignment.identity || entry.version !== assignment.version || entry.resolvedPath !== assignment.resolvedPath || entry.platform !== verifierConfig.platform || entry.arch !== verifierConfig.arch || entry.hostId !== verifierConfig.hostId) return blocked('M56-A-STORE-BINDING', `${tool} ${recordName} attempts to override verifier identity, pin, host, or assigned path`);
    }
    if (record.proof.anchorId !== verifierConfig.batch.anchorId || record.anchor.anchorId !== verifierConfig.batch.anchorId || record.anchor.source !== verifierConfig.batch.source) return blocked('M56-A-STORE-BATCH', `${tool} record does not belong to the verifier batch context`);
  }
  return { ok: true };
}

export function loadAuthorizedToolchainBatch({ verifierConfig, fsApi } = {}) {
  const configResult = validateVerifierConfig(verifierConfig);
  if (!configResult.ok) return configResult;
  if (!isRecord(fsApi) || typeof fsApi.readSnapshot !== 'function') return blocked('M56-A-STORE-FS', 'an explicit readSnapshot backend is required; no ambient filesystem backend is available');
  const storePath = path.join(verifierConfig.storeRoot, verifierConfig.storeFile);
  let snapshot;
  try {
    snapshot = fsApi.readSnapshot({ rootPath: verifierConfig.storeRoot, storePath });
  } catch (error) {
    return blocked('M56-A-STORE-MISSING', `anchor store snapshot is unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(snapshot) || !isRecord(snapshot.root) || !isRecord(snapshot.store) || snapshot.root.path !== verifierConfig.storeRoot || snapshot.store.path !== storePath || !(snapshot.store.bytes instanceof Uint8Array)) return blocked('M56-A-STORE-SNAPSHOT', 'readSnapshot must bind root/store metadata and store bytes in one explicit snapshot');
  const rootCheck = checkOwnerReadOnly(snapshot.root, verifierConfig.ownerUid, verifierConfig.ownerGid, 'anchor store root', true);
  if (!rootCheck.ok) return rootCheck;
  const storeCheck = checkOwnerReadOnly(snapshot.store, verifierConfig.ownerUid, verifierConfig.ownerGid, 'anchor store file');
  if (!storeCheck.ok) return storeCheck;
  let store;
  try {
    store = JSON.parse(new TextDecoder().decode(snapshot.store.bytes));
  } catch (error) {
    return blocked('M56-A-STORE-MALFORMED', `anchor store JSON is malformed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const storeResultShape = checkStoreShape(store, verifierConfig);
  if (!storeResultShape.ok) return storeResultShape;
  return {
    status: 'ready',
    exitCode: ANCHOR_STORE_EXIT.ready,
    storePath,
    authority: { authorityId: verifierConfig.authorityId, ownerUid: verifierConfig.ownerUid, ownerGid: verifierConfig.ownerGid },
    inputs: {
      toolchainProofs: Object.fromEntries(ANCHOR_STORE_TOOLS.map((tool) => [tool, store.tools[tool].proof])),
      trustedToolchainAnchors: Object.fromEntries(ANCHOR_STORE_TOOLS.map((tool) => [tool, store.tools[tool].anchor])),
      trustedHostId: verifierConfig.hostId,
      trustedToolchainProvenance: verifierConfig.batch,
      expectedToolchainPaths: Object.fromEntries(ANCHOR_STORE_TOOLS.map((tool) => [tool, verifierConfig.tools[tool].resolvedPath])),
    },
  };
}
