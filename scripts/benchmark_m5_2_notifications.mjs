import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bindgenDirectory = process.env.RUSEACT_WASM_BINDGEN_OUT;
if (bindgenDirectory === undefined) throw new Error("RUSEACT_WASM_BINDGEN_OUT is required");
const outputDirectory = mkdtempSync(path.join(os.tmpdir(), "ruseact-m5.2-runtime-"));
const operations = 10_000;
const warmups = 2;
const trials = 5;
const observerCounts = [0, 1, 2];

function expectOk(result, operation) {
  assert.equal(result.ok, true, `${operation}: ${JSON.stringify(result)}`);
  return result.value;
}

function compileRuntime() {
  execFileSync("corepack", [
    "pnpm", "exec", "tsc", "--target", "ES2022", "--module", "NodeNext",
    "--moduleResolution", "NodeNext", "--strict", "--skipLibCheck",
    "--declaration", "false", "--noEmit", "false", "--outDir", outputDirectory,
    "packages/ruseact/src/index.ts",
  ], { cwd: repositoryRoot, stdio: "inherit" });
  writeFileSync(path.join(outputDirectory, "package.json"), '{"type":"module"}\n');
}

function median(values) {
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.floor(ordered.length / 2)];
}

function percentile(values, fraction) {
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.min(ordered.length - 1, Math.floor(ordered.length * fraction))];
}

function interleavedOrder(iteration) {
  const offset = iteration % observerCounts.length;
  return observerCounts.map((_, index) => observerCounts[(index + offset) % observerCounts.length]);
}

async function executeRuntimeTrial(runtimeModule, wasmModule, observerCount) {
  const runtime = expectOk(
    await runtimeModule.createReactiveCore(() => wasmModule),
    "createReactiveCore",
  );
  const signal = expectOk(runtime.createSignal(0), "createSignal");
  for (let index = 0; index < observerCount; index += 1) {
    expectOk(runtime.onInvalidation(() => {}), "onInvalidation");
  }

  const started = process.hrtime.bigint();
  for (let index = 0; index < operations; index += 1) {
    const write = runtime.set(signal, index + 1);
    assert.equal(write.ok, true, `set ${index}: ${JSON.stringify(write)}`);
    assert.equal(write.value, "changed", `set ${index} unexpectedly unchanged`);
  }
  const elapsed = Number(process.hrtime.bigint() - started);
  assert.equal(runtime.dispose().ok, true, "runtime dispose");
  return elapsed;
}

function executeDirectWasmTrial(wasmModule) {
  const core = new wasmModule.WasmCore();
  const signal = core.create_signal(0);
  const started = process.hrtime.bigint();
  for (let index = 0; index < operations; index += 1) {
    assert.equal(core.set_signal(signal, index + 1), true, `direct set ${index}`);
  }
  const elapsed = Number(process.hrtime.bigint() - started);
  core.dispose_signal(signal);
  signal.free();
  core.dispose();
  core.free();
  return elapsed;
}

async function collectRuntimeResults(runtimeModule, wasmModule) {
  const samples = new Map(observerCounts.map((count) => [count, []]));
  const executionOrder = [];

  for (let warmup = 0; warmup < warmups; warmup += 1) {
    for (const observerCount of interleavedOrder(warmup)) {
      await executeRuntimeTrial(runtimeModule, wasmModule, observerCount);
    }
  }
  for (let trial = 0; trial < trials; trial += 1) {
    const order = interleavedOrder(trial);
    executionOrder.push(order);
    for (const observerCount of order) {
      samples.get(observerCount).push(
        await executeRuntimeTrial(runtimeModule, wasmModule, observerCount),
      );
    }
  }

  return {
    executionOrder,
    results: observerCounts.map((observerCount) => {
      const values = samples.get(observerCount);
      return {
        mode: "typescript-runtime",
        observer_count: observerCount,
        operations,
        samples_ns: values,
        median_ns: median(values),
        p95_ns: percentile(values, 0.95),
        median_ns_per_write: median(values) / operations,
      };
    }),
  };
}

try {
  compileRuntime();
  const runtimeModule = await import(pathToFileURL(path.join(outputDirectory, "index.js")).href);
  const wasmModule = await import(pathToFileURL(path.join(path.resolve(bindgenDirectory), "ruseact_wasm.js")).href);

  const directSamples = [];
  for (let warmup = 0; warmup < warmups; warmup += 1) executeDirectWasmTrial(wasmModule);
  for (let trial = 0; trial < trials; trial += 1) directSamples.push(executeDirectWasmTrial(wasmModule));

  const runtimeResults = await collectRuntimeResults(runtimeModule, wasmModule);
  const directResult = {
    mode: "direct-wasm-boundary-baseline",
    observer_count: null,
    operations,
    samples_ns: directSamples,
    median_ns: median(directSamples),
    p95_ns: percentile(directSamples, 0.95),
    median_ns_per_write: median(directSamples) / operations,
    note: "Current direct-WASM boundary baseline; not a reconstructed historical checkout.",
  };

  console.log(JSON.stringify({
    schema_version: 2,
    benchmark: "m5.2-runtime-notification-overhead",
    metadata: {
      source_sha: process.env.RUSEACT_BENCHMARK_SOURCE_SHA ?? "not supplied",
      node_version: process.version,
      platform: `${os.platform()} ${os.release()} ${os.arch()}`,
      rust_version: process.env.RUSEACT_RUST_VERSION ?? "repository pin",
      wasm_bindgen_version: process.env.RUSEACT_WASM_BINDGEN_VERSION ?? "repository pin",
      timer: "process.hrtime.bigint()",
    },
    configuration: {
      operations,
      warmups,
      trials,
      observer_counts: observerCounts,
      runtime_execution_order: runtimeResults.executionOrder,
      validation: "Every changed write and setup/disposal operation is checked for success.",
    },
    results: [directResult, ...runtimeResults.results],
    interpretation: "Rust-native WASM/TypeScript runtime write overhead only; no scheduler performance claim.",
  }, null, 2));
} finally {
  rmSync(outputDirectory, { recursive: true, force: true });
}
