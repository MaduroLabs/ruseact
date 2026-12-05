#!/usr/bin/env node

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  READINESS_SCHEMA,
  runReadiness,
} from './m56_runtime_readiness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(path.join(root, 'docs/m5.6-evidence-manifest.json'), 'utf8'));
const pins = { node: '24.22.3', pnpm: '12.16.1', rust: '1.99.0', wasmBindgen: '0.2.130' };
const executables = {
  node: '/fake/node',
  pnpm: '/fake/pnpm',
  rustc: '/fake/rustc',
  cargo: '/fake/cargo',
  wasmBindgen: '/fake/wasm-bindgen',
  chrome: '/fake/Google Chrome.app/Contents/MacOS/Google Chrome',
};
const chromeInfoPath = '/fake/Google Chrome.app/Contents/Info.plist';
const chromeInfo = '<key>CFBundleShortVersionString</key><string>158.0.8127.108</string>';
const generatedPaths = [
  'target/m5.6-browser-bindgen/ruseact_wasm.js',
  'target/m5.6-browser-bindgen/ruseact_wasm_bg.wasm',
];

function fakeFs(presentPaths = generatedPaths, { nonFiles = [], symlinks = [] } = {}) {
  const files = new Set(presentPaths.map((entry) => path.join('/repo', entry)));
  for (const executable of Object.values(executables)) files.add(executable);
  files.add(executables.chrome);
  files.add('/fake/chromium');
  const nonFileSet = new Set(nonFiles);
  const symlinkSet = new Set(symlinks);
  return {
    readFile: (filePath) => {
      if (filePath === chromeInfoPath) return chromeInfo;
      throw new Error('test pins are injected');
    },
    stat: (filePath) => {
      if (files.has(filePath) || symlinkSet.has(filePath) || nonFileSet.has(filePath)) return { isFile: () => !nonFileSet.has(filePath), isSymbolicLink: () => symlinkSet.has(filePath), mode: 0o755 };
      const error = new Error(`missing ${filePath}`);
      error.code = 'ENOENT';
      throw error;
    },
  };
}

function fakeCommands(overrides = {}, calls = []) {
  const outputs = {
    '/fake/node': 'v24.22.3\n',
    '/fake/pnpm': '12.16.1\n',
    '/fake/rustc': 'rustc 1.99.0 (fake)\n',
    '/fake/cargo': 'cargo 1.99.0 (fake)\n',
    '/fake/wasm-bindgen': 'wasm-bindgen 0.2.130\n',
    ...overrides,
  };
  return (command, args) => {
    calls.push(command);
    assert.deepEqual(args, ['--version']);
    if (outputs[command] === undefined) return { status: 127, stdout: '', stderr: 'not found' };
    return { status: 0, stdout: outputs[command], stderr: '' };
  };
}

function run(overrides = {}) {
  return runReadiness({
    manifest,
    repoRoot: '/repo',
    pins,
    platform: 'darwin',
    arch: 'arm64',
    fsApi: fakeFs(),
    commandRunner: fakeCommands(),
    executables,
    generatedPaths,
    ...overrides,
  });
}

const ready = run();
assert.equal(ready.exitCode, 0);
assert.equal(ready.report.readiness, 'preflight-only');
assert.equal(ready.report.readinessSchema, READINESS_SCHEMA);
assert.equal(ready.report.status, 'ready');
assert.equal(ready.report.runtimeQualified, false);
assert.equal(ready.report.candidateEvidenceEmitted, false);
assert.equal(ready.report.coverage.length, 28);
assert.equal(ready.report.coverage.filter((entry) => entry.status === 'ready').length, 28);
assert.equal(ready.report.coverage.filter((entry) => entry.shortId === 'S04').length, 12);
assert.equal(ready.report.capabilities['generated-wasm-browser'].inspectedOnly, true);
assert.equal(ready.report.capabilities['generated-wasm-browser'].loaded, false);
assert.deepEqual(ready.report.capabilities['generated-wasm-browser'].bindingPairs, [{ js: generatedPaths[0], wasm: generatedPaths[1] }]);
assert.equal(ready.report.capabilities.chrome.metadataSource, chromeInfoPath);
assert.equal(ready.report.notVerified.includes('runtime-driver-execution'), true);

const browserCalls = [];
run({ commandRunner: fakeCommands({}, browserCalls) });
assert.equal(browserCalls.some((command) => /chrome|chromium/i.test(command)), false);

const versionMismatch = run({ commandRunner: fakeCommands({ '/fake/node': 'v22.23.2\n' }) });
assert.equal(versionMismatch.exitCode, 3);
assert.equal(versionMismatch.report.status, 'blocked');
assert.equal(versionMismatch.report.capabilities.node.status, 'unavailable');
assert.match(versionMismatch.report.diagnostics.find((entry) => entry.capability === 'node').message, /version mismatch/);

const missingTool = run({ commandRunner: fakeCommands({ '/fake/wasm-bindgen': undefined }) });
assert.equal(missingTool.exitCode, 3);
assert.equal(missingTool.report.capabilities['wasm-bindgen-cli'].status, 'unavailable');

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

const unsafeCalls = [];
const unsafeExecutables = { ...executables, pnpm: '/fake/pnpm-corepack-shim', rustc: '/fake/rustc-rustup-shim', cargo: '/fake/cargo-rustup-shim' };
const unsafe = run({
  executables: unsafeExecutables,
  fsApi: fakeFs(generatedPaths, { symlinks: [unsafeExecutables.pnpm, unsafeExecutables.rustc, unsafeExecutables.cargo] }),
  commandRunner: fakeCommands({}, unsafeCalls),
});
assert.equal(unsafe.exitCode, 3);
assert.equal(unsafe.report.capabilities.pnpm.status, 'unavailable');
assert.equal(unsafe.report.capabilities.rustc.status, 'unavailable');
assert.equal(unsafe.report.capabilities.cargo.status, 'unavailable');
assert.equal(unsafeCalls.includes(unsafeExecutables.pnpm), false);
assert.equal(unsafeCalls.includes(unsafeExecutables.rustc), false);
assert.equal(unsafeCalls.includes(unsafeExecutables.cargo), false);

const malformedPins = run({ pins: { ...pins, pnpm: '' } });
assert.equal(malformedPins.exitCode, 2);
assert.equal(malformedPins.report.status, 'invalid');
assert.equal(malformedPins.report.diagnostics[0].code, 'M56-R-PINS');

const incompleteManifest = structuredClone(manifest);
incompleteManifest.m56F07WorkloadMatrix.rows = incompleteManifest.m56F07WorkloadMatrix.rows.filter((row) => row.shortId !== 'W16');
const incompleteCoverage = run({ manifest: incompleteManifest });
assert.equal(incompleteCoverage.exitCode, 2);
assert.equal(incompleteCoverage.report.status, 'invalid');
assert.equal(incompleteCoverage.report.diagnostics[0].code, 'M56-R-COVERAGE');

const unsupportedPlatform = run({ platform: 'win32', arch: 'x64' });
assert.equal(unsupportedPlatform.exitCode, 2);
assert.equal(unsupportedPlatform.report.diagnostics[0].code, 'M56-R-PLATFORM');

const linux = run({ platform: 'linux', arch: 'x64', executables: { ...executables, chrome: '/fake/chromium' }, commandRunner: fakeCommands({ '/fake/chromium': 'Chromium 158.0.8127.108\n' }) });
assert.equal(linux.exitCode, 3);
assert.equal(linux.report.platform.name, 'linux');
assert.equal(linux.report.capabilities.chrome.status, 'unavailable');
assert.equal(linux.report.capabilities.chrome.metadataSource, 'not-verified');
assert.equal(linux.report.capabilities.chrome.observed, null);

console.log(`M56 readiness passed positive, missing, mismatch, malformed, coverage, and platform cases across ${ready.report.coverage.length} frozen tuples.`);
