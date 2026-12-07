#!/usr/bin/env node

import fs from 'node:fs';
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

function defaultFsApi() {
  return {
    readFile: (filePath) => fs.readFileSync(filePath, 'utf8'),
    lstat: (filePath) => fs.lstatSync(filePath),
  };
}

function canonicalAbsolute(value) {
  return typeof value === 'string' && path.isAbsolute(value) && path.resolve(value) === value;
}

function sameKeys(value, expected) {
  return isRecord(value)
    && Object.keys(value).length === expected.length
    && expected.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function statPath(fsApi, filePath, label) {
  if (typeof fsApi.lstat !== 'function') return blocked('M56-A-STORE-FS', `${label} cannot be checked without lstat metadata`);
  try {
    return { ok: true, stat: fsApi.lstat(filePath) };
  } catch (error) {
    return blocked('M56-A-STORE-MISSING', `${label} is unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function checkOwnerReadOnly(stat, expectedUid, expectedGid, label, directory = false) {
  if (typeof stat?.isSymbolicLink !== 'function' || stat.isSymbolicLink()) return blocked('M56-A-STORE-LINK', `${label} must not be a symbolic link`);
  if (directory ? typeof stat.isDirectory !== 'function' || !stat.isDirectory() : typeof stat.isFile !== 'function' || !stat.isFile()) return blocked('M56-A-STORE-TYPE', `${label} has the wrong filesystem type`);
  if (typeof stat.mode !== 'number' || (stat.mode & 0o222) !== 0) return blocked('M56-A-STORE-WRITABLE', `${label} has writable permission bits`);
  if (typeof stat.uid !== 'number' || typeof stat.gid !== 'number' || stat.uid !== expectedUid || stat.gid !== expectedGid) return blocked('M56-A-STORE-OWNER', `${label} ownership is unavailable or does not match the verifier configuration`);
  if (!directory && (typeof stat.nlink !== 'number' || stat.nlink !== 1)) return blocked('M56-A-STORE-LINK', `${label} must be a single-link regular file`);
  return { ok: true };
}

function validNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function validateVerifierConfig(verifierConfig) {
  if (!isRecord(verifierConfig) || verifierConfig.schema !== VERIFIER_CONFIG_SCHEMA) return malformed('M56-A-CONFIG-SCHEMA', 'verifier configuration schema is missing or unsupported');
  if (!validNonEmptyString(verifierConfig.authorityId) || ['manifest', 'proof', 'candidate'].includes(verifierConfig.authorityId)) return malformed('M56-A-CONFIG-AUTHORITY', 'verifier authority is missing or self-asserted');
  if (!canonicalAbsolute(verifierConfig.storeRoot)) return malformed('M56-A-CONFIG-PATH', 'storeRoot must be a canonical absolute path');
  if (!validNonEmptyString(verifierConfig.storeFile) || path.basename(verifierConfig.storeFile) !== verifierConfig.storeFile) return malformed('M56-A-CONFIG-PATH', 'storeFile must be one fixed relative filename');
  if (!isRecord(verifierConfig.batch) || !validNonEmptyString(verifierConfig.batch.anchorId) || !validNonEmptyString(verifierConfig.batch.source) || ['manifest', 'proof', 'candidate'].includes(verifierConfig.batch.source)) return malformed('M56-A-CONFIG-BATCH', 'authorized batch identifier/source is missing or self-asserted');
  if (!validNonEmptyString(verifierConfig.hostId) || !validNonEmptyString(verifierConfig.platform) || !validNonEmptyString(verifierConfig.arch)) return malformed('M56-A-CONFIG-HOST', 'verifier host binding is incomplete');
  if (!Number.isSafeInteger(verifierConfig.ownerUid) || !Number.isSafeInteger(verifierConfig.ownerGid)) return malformed('M56-A-CONFIG-OWNER', 'verifier owner uid/gid is missing');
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

export function loadAuthorizedToolchainBatch({ verifierConfig, fsApi = defaultFsApi() } = {}) {
  const configResult = validateVerifierConfig(verifierConfig);
  if (!configResult.ok) return configResult;
  const rootResult = statPath(fsApi, verifierConfig.storeRoot, 'anchor store root');
  if (!rootResult.ok) return rootResult;
  const rootCheck = checkOwnerReadOnly(rootResult.stat, verifierConfig.ownerUid, verifierConfig.ownerGid, 'anchor store root', true);
  if (!rootCheck.ok) return rootCheck;
  const storePath = path.join(verifierConfig.storeRoot, verifierConfig.storeFile);
  const storeResult = statPath(fsApi, storePath, 'anchor store file');
  if (!storeResult.ok) return storeResult;
  const storeCheck = checkOwnerReadOnly(storeResult.stat, verifierConfig.ownerUid, verifierConfig.ownerGid, 'anchor store file');
  if (!storeCheck.ok) return storeCheck;
  if (typeof fsApi.readFile !== 'function') return blocked('M56-A-STORE-FS', 'anchor store contents cannot be read');
  let store;
  try {
    store = JSON.parse(fsApi.readFile(storePath));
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
