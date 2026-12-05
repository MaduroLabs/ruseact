#!/usr/bin/env node

import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const READINESS_SCHEMA = 'M56-RUNTIME-READINESS/v1';
export const READINESS_EXIT = Object.freeze({ ready: 0, invalid: 2, unavailable: 3, unexpected: 4 });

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

function versionFrom(text) {
  return String(text ?? '').match(/(?:^|\s|v)(\d+\.\d+\.\d+)(?:$|\s)/)?.[1];
}

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function defaultFsApi() {
  return {
    readFile: (filePath) => fs.readFileSync(filePath, 'utf8'),
    stat: (filePath) => fs.statSync(filePath),
  };
}

function defaultCommandRunner(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error === undefined ? undefined : String(result.error),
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
  return { rows: new Map(rows.map((row) => [row.shortId, row])), tuples };
}

function fileExists(fsApi, filePath) {
  try {
    const stat = fsApi.stat(filePath);
    return typeof stat.isFile !== 'function' || stat.isFile();
  } catch {
    return false;
  }
}

function probeCommand(commandRunner, id, command, expected, parser = versionFrom) {
  let result;
  try {
    result = commandRunner(command, ['--version']);
  } catch (error) {
    return { id, executable: command, status: 'unavailable', expected, observed: null, diagnostic: String(error) };
  }
  const observedText = `${result.stdout ?? ''}`.trim();
  const observed = parser(observedText);
  if (result.status !== 0 || observed === undefined) return { id, executable: command, status: 'unavailable', expected, observed, output: observedText, diagnostic: result.error ?? `${id} --version failed` };
  if (expected !== undefined && observed !== expected) return { id, executable: command, status: 'unavailable', expected, observed, output: observedText, diagnostic: `${id} version mismatch` };
  return { id, executable: command, status: 'available', expected, observed, output: observedText };
}

function browserParser(text) {
  return String(text).match(/(?:Chrome|Chromium)\s+(\d+\.\d+\.\d+(?:\.\d+)?)/)?.[1] ?? versionFrom(text);
}

function buildCoverage(rows, tuples, capabilities) {
  const statusFor = () => {
    const missingCapabilities = REQUIRED_CAPABILITIES.filter((id) => capabilities[id]?.status !== 'available');
    return { status: missingCapabilities.length === 0 ? 'ready' : 'blocked', requiredCapabilities: REQUIRED_CAPABILITIES.slice(), missingCapabilities };
  };
  const workloadCoverage = WORKLOAD_IDS.map((shortId) => {
    const row = rows.get(shortId);
    return { id: row.id, shortId, kind: 'workload', executionMode: row.executionMode, layer: row.layer, ...statusFor() };
  });
  const observationCoverage = tuples.map((tuple) => ({ id: tuple.id, shortId: 'S04', kind: 'authoritative-observation', fixtureSize: tuple.fixtureSize, ...statusFor() }));
  return [...workloadCoverage, ...observationCoverage];
}

export function runReadiness({
  manifest,
  repoRoot = ROOT,
  platform = process.platform,
  arch = process.arch,
  fsApi = defaultFsApi(),
  commandRunner = defaultCommandRunner,
  pins,
  executables = {},
  generatedPaths = DEFAULT_GENERATED_PATHS,
} = {}) {
  const report = {
    readiness: 'preflight-only',
    readinessSchema: READINESS_SCHEMA,
    source: 'manifest-and-host-preflight',
    runtimeQualified: false,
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
    const commandSpecs = [
      ['node', executables.node ?? process.execPath, resolvedPins.node],
      ['pnpm', executables.pnpm ?? 'pnpm', resolvedPins.pnpm],
      ['rustc', executables.rustc ?? 'rustc', resolvedPins.rust],
      ['cargo', executables.cargo ?? 'cargo', resolvedPins.rust],
      ['wasm-bindgen-cli', executables.wasmBindgen ?? 'wasm-bindgen', resolvedPins.wasmBindgen],
    ];
    const capabilities = Object.fromEntries(commandSpecs.map(([id, executable, expected]) => [id === 'wasm-bindgen-cli' ? 'wasm-bindgen-cli' : id, probeCommand(commandRunner, id, executable, expected)]));
    const chromeExecutable = executables.chrome ?? (platform === 'darwin' ? DEFAULT_CHROME : 'chromium');
    if (platform === 'darwin' && !fileExists(fsApi, chromeExecutable)) capabilities.chrome = { id: 'chrome', executable: chromeExecutable, status: 'unavailable', observed: null, diagnostic: 'Chrome executable is not a regular file' };
    else capabilities.chrome = probeCommand(commandRunner, 'chrome', chromeExecutable, undefined, browserParser);
    const inspectedPaths = generatedPaths.map((relativePath) => ({ path: relativePath, present: fileExists(fsApi, path.join(repoRoot, relativePath)) }));
    const presentPaths = inspectedPaths.filter((entry) => entry.present).map((entry) => entry.path);
    const hasWebBinding = presentPaths.some((entry) => entry.includes('browser-bindgen') && entry.endsWith('.js')) && presentPaths.some((entry) => entry.includes('browser-bindgen') && entry.endsWith('_bg.wasm'));
    capabilities['generated-wasm-browser'] = { id: 'generated-wasm-browser', status: hasWebBinding ? 'available' : 'unavailable', inspectedOnly: true, loaded: false, presentPaths, searchedPaths: inspectedPaths.map((entry) => entry.path), diagnostic: hasWebBinding ? undefined : 'no complete generated browser binding pair was found' };
    report.capabilities = capabilities;
    const unavailable = Object.values(capabilities).filter((capability) => capability.status !== 'available');
    for (const capability of unavailable) report.diagnostics.push({ code: 'M56-R-PREREQUISITE', kind: 'unavailable', capability: capability.id, message: capability.diagnostic ?? `${capability.id} is unavailable` });
    report.coverage = buildCoverage(coverage.rows, coverage.tuples, capabilities);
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
