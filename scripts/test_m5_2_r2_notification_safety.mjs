import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Production M5.2-R3 acceptance coverage. This intentionally remains a
// synchronous runtime probe; it does not implement a scheduler or renderer.
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bindgenDirectory = process.env.RUSEACT_WASM_BINDGEN_OUT;
if (bindgenDirectory === undefined) throw new Error("RUSEACT_WASM_BINDGEN_OUT is required");
const wasmModulePath = path.join(path.resolve(bindgenDirectory), "ruseact_wasm.js");
const outputDirectory = mkdtempSync(path.join(os.tmpdir(), "ruseact-m5.2-r3-"));
const DELIVERY_BUDGET = 1024;

function value(result, operation) {
  assert.equal(result.ok, true, `${operation}: ${JSON.stringify(result)}`);
  return result.value;
}

function expectError(result, code, operation) {
  assert.equal(result.ok, false, `${operation} unexpectedly succeeded`);
  assert.equal(result.error.code, code, `${operation}: ${JSON.stringify(result.error)}`);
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

  const recoveryRuntime = await createRuntime(runtimeModule, wasmModule);
  try {
    const signal = value(recoveryRuntime.createSignal(0), "recovery signal");
    let calls = 0;
    let runawaySubscription;
    runawaySubscription = value(recoveryRuntime.onInvalidation(() => {
      calls += 1;
      if (calls < 4096) value(recoveryRuntime.set(signal, calls + 1), "runaway write");
    }), "runaway observer");
    value(recoveryRuntime.set(signal, 1), "runaway root write");
    assert.equal(calls, DELIVERY_BUDGET);
    const overflowed = value(recoveryRuntime.observeNotificationStatus(), "overflow status");
    assert.equal(overflowed.state, "overflowed");
    assert.equal(overflowed.hasPendingInvalidation, true);
    assert.equal(overflowed.overflow?.source, "invalidation");
    assert.equal(overflowed.overflow?.code, "notification_overflow");

    value(recoveryRuntime.onInvalidation(() => {}), "registration while overflowed");
    assert.equal(calls, DELIVERY_BUDGET, "registration must not resume delivery");
    value(recoveryRuntime.set(signal, 5000), "successful write while overflowed");
    assert.equal(value(recoveryRuntime.observeNotificationStatus(), "retained status").state, "overflowed");

    expectError(
      recoveryRuntime.resumeNotificationDelivery(),
      "notification_overflow",
      "renewed overflow during recovery",
    );
    assert.equal(calls, DELIVERY_BUDGET * 2, "a second explicit turn reaches the 2,048-event case");
    assert.equal(value(recoveryRuntime.observeNotificationStatus(), "renewed overflow").state, "overflowed");
    value(runawaySubscription.unsubscribe(), "remove runaway observer");
    value(recoveryRuntime.resumeNotificationDelivery(), "coalesced recovery after observer removal");
    assert.equal(value(recoveryRuntime.observeNotificationStatus(), "recovered status").state, "ready");
    value(recoveryRuntime.dispose(), "runaway disposal");
    scenarios.push({
      name: "finite chains at 1,025 and 2,048 events require explicit bounded recovery",
      status: "passed",
      total_callbacks: calls,
      delivery_budget: DELIVERY_BUDGET,
    });
  } finally {
    if (!recoveryRuntime.isDisposed()) value(recoveryRuntime.dispose(), "recovery cleanup");
  }

  const correctedRuntime = await createRuntime(runtimeModule, wasmModule);
  try {
    const signal = value(correctedRuntime.createSignal(0), "corrected signal");
    let calls = 0;
    let subscription;
    subscription = value(correctedRuntime.onInvalidation(() => {
      calls += 1;
      if (calls < 2048) value(correctedRuntime.set(signal, calls + 1), "corrected write");
    }), "corrected observer");
    value(correctedRuntime.set(signal, 1), "corrected root write");
    assert.equal(calls, DELIVERY_BUDGET);
    value(subscription.unsubscribe(), "corrected observer removal");
    expectError(
      correctedRuntime.resumeNotificationDelivery(),
      "notification_no_observer",
      "recovery without matching observer",
    );
    assert.equal(value(correctedRuntime.observeNotificationStatus(), "blocked recovery status").state, "overflowed");
    const replacement = value(correctedRuntime.onInvalidation(() => {}), "replacement observer");
    value(correctedRuntime.resumeNotificationDelivery(), "explicit corrected recovery");
    assert.equal(value(correctedRuntime.observeNotificationStatus(), "recovered status").state, "ready");
    value(replacement.unsubscribe(), "replacement observer removal");
    value(correctedRuntime.dispose(), "corrected disposal");
    scenarios.push({ name: "explicit recovery after observer correction uses one coalesced hint", status: "passed" });
  } finally {
    if (!correctedRuntime.isDisposed()) value(correctedRuntime.dispose(), "corrected cleanup");
  }

  const fanoutRuntime = await createRuntime(runtimeModule, wasmModule);
  try {
    const signal = value(fanoutRuntime.createSignal(0), "fanout signal");
    let writerCalls = 0;
    let firstPassiveCalls = 0;
    let secondPassiveCalls = 0;
    let writerSubscription;
    writerSubscription = value(fanoutRuntime.onInvalidation(() => {
      writerCalls += 1;
      if (writerCalls < 4096) value(fanoutRuntime.set(signal, writerCalls + 1), "fanout writer");
    }), "fanout writer observer");
    value(fanoutRuntime.onInvalidation(() => { firstPassiveCalls += 1; }), "fanout first passive observer");
    value(fanoutRuntime.onInvalidation(() => { secondPassiveCalls += 1; }), "fanout second passive observer");
    value(fanoutRuntime.set(signal, 1), "fanout root write");
    assert.equal(writerCalls, DELIVERY_BUDGET);
    assert.equal(firstPassiveCalls, DELIVERY_BUDGET);
    assert.equal(secondPassiveCalls, DELIVERY_BUDGET);
    const firstOverflow = value(fanoutRuntime.observeNotificationStatus(), "fanout overflow");
    assert.equal(firstOverflow.state, "overflowed");
    assert.equal(firstOverflow.hasPendingInvalidation, true);
    value(fanoutRuntime.set(signal, 9000), "fanout write while overflowed");
    const retained = value(fanoutRuntime.observeNotificationStatus(), "fanout retained overflow");
    assert.equal(retained.state, "overflowed");
    assert.equal(retained.hasPendingInvalidation, true);
    value(writerSubscription.unsubscribe(), "fanout writer removal");
    value(fanoutRuntime.resumeNotificationDelivery(), "fanout recovery");
    assert.equal(value(fanoutRuntime.observeNotificationStatus(), "fanout recovered").state, "ready");
    assert.equal(firstPassiveCalls, DELIVERY_BUDGET + 1);
    assert.equal(secondPassiveCalls, DELIVERY_BUDGET + 1);
    value(fanoutRuntime.dispose(), "fanout disposal");
    scenarios.push({
      name: "observer fanout retains one coalesced intent with bounded storage across overflow",
      status: "passed",
      fanout_width: 3,
      first_turn_events: DELIVERY_BUDGET,
    });
  } finally {
    if (!fanoutRuntime.isDisposed()) value(fanoutRuntime.dispose(), "fanout cleanup");
  }

  const diagnosticRuntime = await createRuntime(runtimeModule, wasmModule);
  try {
    const signal = value(diagnosticRuntime.createSignal(0), "diagnostic signal");
    const diagnostics = [];
    let recoveryResult;
    value(diagnosticRuntime.onObserverError((event) => {
      diagnostics.push(event);
      if (event.phase === "notification-overflow") {
        recoveryResult = diagnosticRuntime.resumeNotificationDelivery();
      }
    }), "diagnostic observer");
    let calls = 0;
    let subscription;
    subscription = value(diagnosticRuntime.onInvalidation(() => {
      calls += 1;
      if (calls < 2048) value(diagnosticRuntime.set(signal, calls + 1), "diagnostic write");
      throw new Error(`ordinary callback error ${calls}`);
    }), "ordinary-failure observer");
    value(diagnosticRuntime.set(signal, 1), "diagnostic root write");
    const status = value(diagnosticRuntime.observeNotificationStatus(), "diagnostic status");
    assert.equal(status.state, "overflowed");
    assert.equal(diagnostics.some((event) => event.phase === "notification-overflow"), true);
    const overflowEvent = diagnostics.find((event) => event.phase === "notification-overflow");
    assert.equal(overflowEvent.error.code, "notification_overflow");
    assert.equal(overflowEvent.error.source, "invalidation");
    assert.equal(overflowEvent.error.suppressedObserverErrors > 0, true);
    expectError(recoveryResult, "notification_reentrant_recovery", "diagnostic recovery");
    value(diagnosticRuntime.dispose(), "diagnostic disposal");
    scenarios.push({ name: "overflow diagnostic is distinct, structured, and reentrant recovery is rejected", status: "passed" });
  } finally {
    if (!diagnosticRuntime.isDisposed()) value(diagnosticRuntime.dispose(), "diagnostic cleanup");
  }

  const batchRuntime = await createRuntime(runtimeModule, wasmModule);
  try {
    const batchDiagnostics = [];
    value(batchRuntime.onObserverError((event) => batchDiagnostics.push(event)), "batch diagnostics");
    let calls = 0;
    let subscription;
    subscription = value(batchRuntime.onBatchComplete(() => {
      calls += 1;
      if (calls < 2048) {
        value(batchRuntime.beginBatch(), "recursive batch begin");
        value(batchRuntime.endBatch(), "recursive batch end");
      } else {
        value(subscription.unsubscribe(), "batch observer removal");
      }
    }), "batch observer");
    value(batchRuntime.beginBatch(), "outer batch begin");
    value(batchRuntime.endBatch(), "outer batch end");
    assert.equal(calls, DELIVERY_BUDGET);
    const batchStatus = value(batchRuntime.observeNotificationStatus(), "batch overflow status");
    assert.equal(batchStatus.state, "overflowed");
    assert.equal(batchStatus.overflow?.source, "batch-completion");
    assert.equal(batchDiagnostics.some((event) => event.phase === "notification-overflow"), true);
    value(batchRuntime.dispose(), "batch disposal");
    scenarios.push({ name: "batch-completion overflow preserves source classification", status: "passed" });
  } finally {
    if (!batchRuntime.isDisposed()) value(batchRuntime.dispose(), "batch cleanup");
  }

  const mixedRuntime = await createRuntime(runtimeModule, wasmModule);
  try {
    const signal = value(mixedRuntime.createSignal(0), "mixed signal");
    const mixedDiagnostics = [];
    value(mixedRuntime.onObserverError((event) => mixedDiagnostics.push(event)), "mixed diagnostics");
    let invalidationWrites = 0;
    value(mixedRuntime.onInvalidation(() => {
      invalidationWrites += 1;
      if (invalidationWrites === DELIVERY_BUDGET / 2) {
        value(mixedRuntime.set(signal, invalidationWrites + 0.5), "mixed boundary invalidation");
      }
    }), "mixed invalidation observer");
    let calls = 0;
    let subscription;
    subscription = value(mixedRuntime.onBatchComplete(() => {
      calls += 1;
      value(mixedRuntime.set(signal, calls), "mixed invalidation");
      if (calls < 2048) {
        value(mixedRuntime.beginBatch(), "mixed begin");
        value(mixedRuntime.endBatch(), "mixed end");
      } else {
        value(subscription.unsubscribe(), "mixed observer removal");
      }
    }), "mixed batch observer");
    value(mixedRuntime.beginBatch(), "mixed outer begin");
    value(mixedRuntime.endBatch(), "mixed outer end");
    assert.equal(calls + invalidationWrites, DELIVERY_BUDGET);
    const mixedStatus = value(mixedRuntime.observeNotificationStatus(), "mixed status");
    assert.equal(mixedStatus.overflow?.source, "mixed");
    assert.equal(mixedDiagnostics.some((event) => event.error?.source === "mixed"), true);
    value(mixedRuntime.dispose(), "mixed disposal");
    scenarios.push({ name: "mixed invalidation and batch intent reports mixed overflow source", status: "passed" });
  } finally {
    if (!mixedRuntime.isDisposed()) value(mixedRuntime.dispose(), "mixed cleanup");
  }

  const pendingRuntime = await createRuntime(runtimeModule, wasmModule);
  try {
    const signal = value(pendingRuntime.createSignal(0), "pending signal");
    const computation = value(pendingRuntime.createComputation(), "pending computation");
    value(pendingRuntime.subscribe(signal, computation), "pending subscription");
    const subscription = value(pendingRuntime.onInvalidation(() => {
      value(pendingRuntime.set(signal, 1), "pending reentrant write");
    }), "pending observer");
    value(pendingRuntime.set(signal, 2), "pending root write");
    assert.deepEqual(value(pendingRuntime.observeWorkState(), "pending state"), { hasPendingWork: true, batchDepth: 0 });
    value(subscription.unsubscribe(), "pending observer removal");
    value(pendingRuntime.disposeComputation(computation), "pending computation disposal");
    assert.deepEqual(value(pendingRuntime.observeWorkState(), "pending after disposal"), { hasPendingWork: false, batchDepth: 0 });
    value(pendingRuntime.resumeNotificationDelivery(), "non-overflow recovery no-op");
    value(pendingRuntime.dispose(), "pending disposal");
    scenarios.push({ name: "Rust pending work and authoritative batch state remain independent of notification delivery", status: "passed" });
  } finally {
    if (!pendingRuntime.isDisposed()) value(pendingRuntime.dispose(), "pending cleanup");
  }

  const disposedRuntime = await createRuntime(runtimeModule, wasmModule);
  const disposedSubscription = value(disposedRuntime.onInvalidation(() => {}), "disposed observer");
  value(disposedRuntime.dispose(), "overflow-independent disposal");
  expectError(disposedRuntime.observeNotificationStatus(), "disposed_instance", "disposed status");
  expectError(disposedRuntime.resumeNotificationDelivery(), "disposed_instance", "disposed recovery");
  value(disposedSubscription.unsubscribe(), "disposed token");
  scenarios.push({ name: "notification status and recovery reject disposed instances", status: "passed" });

  console.log(JSON.stringify({
    schemaVersion: 2,
    status: "passed",
    kind: "m5.2-r3-notification-overflow-acceptance",
    deliveryBudget: DELIVERY_BUDGET,
    scenarios,
    scheduler: "not implemented",
  }, null, 2));
} finally {
  rmSync(outputDirectory, { recursive: true, force: true });
}
