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

async function measure(runtimeModule, wasmModule, observerCount) {
  const samples = [];
  for (let warmup = 0; warmup < warmups; warmup += 1) {
    const runtime = (await runtimeModule.createReactiveCore(() => wasmModule)).value;
    const signal = runtime.createSignal(0).value;
    const subscriptions = [];
    for (let index = 0; index < observerCount; index += 1) {
      subscriptions.push(runtime.onInvalidation(() => {}).value);
    }
    for (let index = 0; index < operations; index += 1) runtime.set(signal, index + 1);
    runtime.dispose();
    for (const subscription of subscriptions) subscription.unsubscribe();
  }
  for (let trial = 0; trial < trials; trial += 1) {
    const runtime = (await runtimeModule.createReactiveCore(() => wasmModule)).value;
    const signal = runtime.createSignal(0).value;
    for (let index = 0; index < observerCount; index += 1) {
      runtime.onInvalidation(() => {});
    }
    const started = process.hrtime.bigint();
    for (let index = 0; index < operations; index += 1) runtime.set(signal, index + 1);
    const elapsed = Number(process.hrtime.bigint() - started);
    samples.push(elapsed);
    runtime.dispose();
  }
  return {
    observer_count: observerCount,
    operations,
    samples_ns: samples,
    median_ns: median(samples),
    p95_ns: percentile(samples, 0.95),
    median_ns_per_write: median(samples) / operations,
  };
}

try {
  compileRuntime();
  const runtimeModule = await import(pathToFileURL(path.join(outputDirectory, "index.js")).href);
  const wasmModule = await import(pathToFileURL(path.join(path.resolve(bindgenDirectory), "ruseact_wasm.js")).href);
  const report = {
    schema_version: 1,
    benchmark: "m5.2-runtime-notification-overhead",
    metadata: {
      source_sha: process.env.RUSEACT_BENCHMARK_SOURCE_SHA ?? "not supplied",
      node_version: process.version,
      platform: `${os.platform()} ${os.release()} ${os.arch()}`,
      rust_version: process.env.RUSEACT_RUST_VERSION ?? "repository pin",
      wasm_bindgen_version: process.env.RUSEACT_WASM_BINDGEN_VERSION ?? "repository pin",
      timer: "process.hrtime.bigint()",
    },
    configuration: { operations, warmups, trials },
    results: [
      await measure(runtimeModule, wasmModule, 0),
      await measure(runtimeModule, wasmModule, 1),
      await measure(runtimeModule, wasmModule, 2),
    ],
    interpretation: "Rust-native WASM/TypeScript runtime write overhead only; no scheduler performance claim.",
  };
  console.log(JSON.stringify(report, null, 2));
} finally {
  rmSync(outputDirectory, { recursive: true, force: true });
}
