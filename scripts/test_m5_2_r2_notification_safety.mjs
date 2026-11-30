import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Validation-only M5.2-R2 probe. It records the current bounded-delivery
// limitation without pretending that overflow has an approved recovery API.
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bindgenDirectory = process.env.RUSEACT_WASM_BINDGEN_OUT;
if (bindgenDirectory === undefined) throw new Error("RUSEACT_WASM_BINDGEN_OUT is required");
const wasmModulePath = path.join(path.resolve(bindgenDirectory), "ruseact_wasm.js");
const outputDirectory = mkdtempSync(path.join(os.tmpdir(), "ruseact-m5.2-r2-"));
const DELIVERY_BUDGET = 1024;

function value(result, operation) {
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

async function createRuntime(runtimeModule, wasmModule) {
  return value(
    await runtimeModule.createReactiveCore(() => wasmModule),
    "createReactiveCore",
  );
}

try {
  compileRuntime();
  const runtimeModule = await import(pathToFileURL(path.join(outputDirectory, "index.js")).href);
  const wasmModule = await import(pathToFileURL(wasmModulePath).href);
  const scenarios = [];

  const chainRuntime = await createRuntime(runtimeModule, wasmModule);
  try {
    const signal = value(chainRuntime.createSignal(0), "chain signal");
    const errors = [];
    value(chainRuntime.onObserverError((event) => errors.push(event)), "chain errors");
    let calls = 0;
    let subscription;
    subscription = value(chainRuntime.onInvalidation(() => {
      calls += 1;
      if (calls < 2048) {
        value(chainRuntime.set(signal, calls + 1), "chain write");
      } else {
        value(subscription.unsubscribe(), "chain unsubscribe");
      }
    }), "chain observer");
    value(chainRuntime.set(signal, 1), "chain root write");
    const firstTurn = calls;
    assert.equal(firstTurn, DELIVERY_BUDGET);
    assert.equal(errors.some((event) => event.error?.message?.includes("reentrancy budget")), true);
    value(chainRuntime.onInvalidation(() => {}), "chain recovery-turn observer");
    assert.equal(calls, 2048);
    scenarios.push({
      name: "finite chains beyond 1,024 are bounded and require a later delivery turn",
      status: "limitation-observed",
      first_turn_callbacks: firstTurn,
      final_callbacks: calls,
      retained_work_recovered_by_registration: true,
    });
  } finally {
    value(chainRuntime.dispose(), "chain dispose");
  }

  const fanoutRuntime = await createRuntime(runtimeModule, wasmModule);
  try {
    const first = value(fanoutRuntime.createSignal(0), "fanout first signal");
    const second = value(fanoutRuntime.createSignal(0), "fanout second signal");
    const errors = [];
    value(fanoutRuntime.onObserverError((event) => errors.push(event)), "fanout errors");
    let calls = 0;
    let subscription;
    subscription = value(fanoutRuntime.onInvalidation(() => {
      calls += 1;
      if (calls < 2048) {
        value(fanoutRuntime.set(first, calls * 2 + 1), "fanout first write");
        value(fanoutRuntime.set(second, calls * 2), "fanout second write");
      } else {
        value(subscription.unsubscribe(), "fanout unsubscribe");
      }
    }), "fanout observer");
    value(fanoutRuntime.set(first, 1), "fanout root write");
    const firstTurn = calls;
    assert.equal(firstTurn, DELIVERY_BUDGET);
    assert.equal(errors.some((event) => event.error?.message?.includes("reentrancy budget")), true);
    value(fanoutRuntime.onInvalidation(() => {}), "fanout recovery-turn observer");
    assert.equal(calls, 2048);
    scenarios.push({
      name: "fanout retains additional notification work across bounded turns",
      status: "limitation-observed",
      first_turn_callbacks: firstTurn,
      final_callbacks: calls,
      fanout_width: 2,
    });
  } finally {
    value(fanoutRuntime.dispose(), "fanout dispose");
  }

  const mixedRuntime = await createRuntime(runtimeModule, wasmModule);
  try {
    const signal = value(mixedRuntime.createSignal(0), "mixed signal");
    const errors = [];
    value(mixedRuntime.onObserverError((event) => errors.push(event)), "mixed errors");
    let calls = 0;
    let subscription;
    subscription = value(mixedRuntime.onInvalidation(() => {
      calls += 1;
      if (calls < 1025) value(mixedRuntime.set(signal, calls + 1), "mixed write");
      else value(subscription.unsubscribe(), "mixed unsubscribe");
      throw new Error(`ordinary callback error ${calls}`);
    }), "mixed observer");
    value(mixedRuntime.set(signal, 1), "mixed root write");
    assert.equal(calls <= DELIVERY_BUDGET, true);
    assert.equal(errors.some((event) => event.error?.message?.startsWith("ordinary callback error")), true);
    scenarios.push({
      name: "ordinary callback errors remain distinguishable from overflow evidence",
      status: "limitation-observed",
      callbacks_before_stop: calls,
      ordinary_error_count: errors.filter((event) => event.error?.message?.startsWith("ordinary callback error")).length,
    });
  } finally {
    value(mixedRuntime.dispose(), "mixed dispose");
  }

  const batchRuntime = await createRuntime(runtimeModule, wasmModule);
  try {
    const errors = [];
    value(batchRuntime.onObserverError((event) => errors.push(event)), "batch errors");
    let calls = 0;
    let subscription;
    subscription = value(batchRuntime.onBatchComplete(() => {
      calls += 1;
      if (calls < 2048) {
        value(batchRuntime.beginBatch(), "nested batch begin");
        value(batchRuntime.endBatch(), "nested batch end");
      } else {
        value(subscription.unsubscribe(), "batch unsubscribe");
      }
    }), "batch observer");
    value(batchRuntime.beginBatch(), "outer batch begin");
    value(batchRuntime.endBatch(), "outer batch end");
    assert.equal(calls, DELIVERY_BUDGET);
    assert.equal(errors.some((event) => event.error?.message?.includes("reentrancy budget")), true);
    scenarios.push({
      name: "batch-completion overflow is bounded but phase classification needs an explicit contract",
      status: "limitation-observed",
      callbacks_before_stop: calls,
      current_diagnostic_phase: errors.find((event) => event.error?.message?.includes("reentrancy budget"))?.phase,
    });
  } finally {
    value(batchRuntime.dispose(), "batch dispose");
  }

  const pendingRuntime = await createRuntime(runtimeModule, wasmModule);
  try {
    const signal = value(pendingRuntime.createSignal(0), "pending signal");
    const computation = value(pendingRuntime.createComputation(), "pending computation");
    value(pendingRuntime.subscribe(signal, computation), "pending subscription");
    let calls = 0;
    let subscription;
    subscription = value(pendingRuntime.onInvalidation(() => {
      calls += 1;
      if (calls < 1025) value(pendingRuntime.set(signal, calls + 1), "pending reentrant write");
      else value(subscription.unsubscribe(), "pending unsubscribe");
    }), "pending observer");
    value(pendingRuntime.set(signal, 1), "pending root write");
    assert.equal(calls, DELIVERY_BUDGET);
    assert.deepEqual(value(pendingRuntime.observeWorkState(), "pending observation"), { hasPendingWork: true, batchDepth: 0 });
    value(pendingRuntime.onInvalidation(() => {}), "pending recovery observer");
    value(pendingRuntime.disposeComputation(computation), "pending computation disposal");
    assert.deepEqual(value(pendingRuntime.observeWorkState(), "pending after disposal"), { hasPendingWork: false, batchDepth: 0 });
    scenarios.push({ name: "overflow does not consume or corrupt authoritative Rust pending work", status: "passed" });
  } finally {
    value(pendingRuntime.dispose(), "pending dispose");
  }

  console.log(JSON.stringify({
    schemaVersion: 1,
    status: "passed-with-open-architecture-decision",
    kind: "m5.2-r2-notification-safety-probe",
    deliveryBudget: DELIVERY_BUDGET,
    scenarios,
    limitation: "Current M5.2 retains overflow backlog but has no approved explicit recovery/coalescing contract.",
  }, null, 2));
} finally {
  rmSync(outputDirectory, { recursive: true, force: true });
}
