import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Historical M5.1 real-stack probe migrated to the production M5.2 contract.
// This validates the current runtime without implementing a scheduler.
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bindgenDirectory = process.env.RUSEACT_WASM_BINDGEN_OUT;
if (bindgenDirectory === undefined) throw new Error("RUSEACT_WASM_BINDGEN_OUT is required");
const wasmPath = path.join(path.resolve(bindgenDirectory), "ruseact_wasm.js");
const outputDirectory = mkdtempSync(path.join(repositoryRoot, "target", "m5.1-real-stack-"));

function compileRuntime() {
  execFileSync("corepack", [
    "pnpm", "exec", "tsc", "--target", "ES2022", "--module", "NodeNext",
    "--moduleResolution", "NodeNext", "--strict", "--skipLibCheck",
    "--declaration", "false", "--noEmit", "false", "--outDir", outputDirectory,
    "packages/ruseact/src/index.ts",
  ], { cwd: repositoryRoot, stdio: "inherit" });
  writeFileSync(path.join(outputDirectory, "package.json"), '{"type":"module"}\n');
}

function value(result, operation) {
  assert.equal(result.ok, true, `${operation}: ${JSON.stringify(result)}`);
  return result.value;
}

function expectError(result, code, operation) {
  assert.equal(result.ok, false, `${operation} unexpectedly succeeded`);
  assert.equal(result.error.code, code, `${operation}: ${JSON.stringify(result.error)}`);
}

async function makeRuntime(runtimeModule, wasmModule) {
  return value(await runtimeModule.createReactiveCore(() => wasmModule), "createReactiveCore");
}

try {
  compileRuntime();
  const runtimeModule = await import(pathToFileURL(path.join(outputDirectory, "index.js")).href);
  const wasmModule = await import(pathToFileURL(wasmPath).href);
  const scenarios = [];
  const scenario = async (name, callback) => {
    const runtime = await makeRuntime(runtimeModule, wasmModule);
    try {
      await callback(runtime);
      scenarios.push({ name, status: "passed" });
    } finally {
      assert.equal(runtime.dispose().ok, true, `${name}: dispose`);
    }
  };

  await scenario("production observation preserves pending work and ordering", async (runtime) => {
    assert.deepEqual(value(runtime.observeWorkState(), "empty state"), { hasPendingWork: false, batchDepth: 0 });
    const signal = value(runtime.createSignal(0), "signal");
    const first = value(runtime.createComputation(), "first computation");
    const second = value(runtime.createComputation(), "second computation");
    value(runtime.subscribe(signal, first), "subscribe first");
    value(runtime.subscribe(signal, second), "subscribe second");
    value(runtime.set(signal, 1), "changed write");
    const before = value(runtime.observeWorkState(), "pending state");
    assert.deepEqual(before, { hasPendingWork: true, batchDepth: 0 });
    assert.deepEqual(value(runtime.observeWorkState(), "repeated state"), before);
    assert.deepEqual(value(runtime.drainPendingComputations(), "ordered drain"), [first, second]);
    assert.deepEqual(value(runtime.observeWorkState(), "drained state"), { hasPendingWork: false, batchDepth: 0 });
  });

  await scenario("notifications distinguish committed changed and unchanged writes", async (runtime) => {
    const signal = value(runtime.createSignal(0), "signal");
    const unobserved = value(runtime.createSignal(0), "unobserved signal");
    const invalidations = [];
    const errors = [];
    value(runtime.onInvalidation((event) => invalidations.push(event.kind)), "invalidation observer");
    value(runtime.onObserverError((event) => errors.push(event.phase)), "error observer");
    assert.equal(value(runtime.set(unobserved, 1), "unsubscribed changed write"), "changed");
    assert.equal(value(runtime.set(signal, 0), "unchanged write"), "unchanged");
    assert.equal(value(runtime.set(signal, 1), "changed write"), "changed");
    expectError(runtime.set(signal, NaN), "unsupported_value", "failed write");
    assert.deepEqual(invalidations, ["changed-write", "changed-write"]);
    assert.deepEqual(errors, []);
  });

  await scenario("observer lifecycle uses snapshot delivery and isolates exceptions", async (runtime) => {
    const signal = value(runtime.createSignal(0), "signal");
    const events = [];
    const observerErrors = [];
    let secondCalls = 0;
    let thirdSubscription;
    value(runtime.onObserverError((event) => observerErrors.push(event)), "error observer");
    value(runtime.onObserverError(() => { throw new Error("error observer failure"); }), "throwing error observer");
    let secondSubscription;
    value(runtime.onInvalidation(() => {
      secondSubscription.unsubscribe();
      thirdSubscription = value(runtime.onInvalidation(() => events.push("third")), "third observer");
      assert.fail("callback assertion must be reported outside delivery");
    }), "first observer");
    secondSubscription = value(runtime.onInvalidation(() => { secondCalls += 1; }), "second observer");
    value(runtime.onInvalidation(() => events.push("survivor")), "survivor observer");
    assert.equal(value(runtime.set(signal, 1), "first delivery"), "changed");
    assert.equal(secondCalls, 0);
    assert.deepEqual(events, ["survivor"]);
    assert.equal(observerErrors.length, 1);
    assert.equal(observerErrors[0].phase, "invalidation");
    assert.match(observerErrors[0].error.message, /callback assertion must be reported/);
    assert.equal(value(runtime.set(signal, 2), "second delivery"), "changed");
    assert.deepEqual(events, ["survivor", "survivor", "third"]);
    assert.equal(thirdSubscription.unsubscribe().ok, true);
    assert.equal(thirdSubscription.unsubscribe().ok, true);
  });

  await scenario("reentrant writes and batch observers remain bounded", async (runtime) => {
    const first = value(runtime.createSignal(0), "first signal");
    const second = value(runtime.createSignal(0), "second signal");
    const writes = [];
    const observerErrors = [];
    let reentrantWriteResult;
    value(runtime.onObserverError((event) => observerErrors.push(event)), "reentrant error observer");
    let reenteredWrite = false;
    value(runtime.onInvalidation((event) => {
      writes.push(event.kind);
      if (!reenteredWrite) {
        reenteredWrite = true;
        reentrantWriteResult = runtime.set(second, 1);
      }
    }), "reentrant write observer");
    const batchEvents = [];
    let reentrantBatchBeginResult;
    let reentrantBatchEndResult;
    let reenteredBatch = false;
    value(runtime.onBatchComplete(() => {
      batchEvents.push("completed");
      if (!reenteredBatch) {
        reenteredBatch = true;
        reentrantBatchBeginResult = runtime.beginBatch();
        reentrantBatchEndResult = runtime.endBatch();
      }
    }), "reentrant batch observer");
    assert.equal(value(runtime.set(first, 1), "initial write"), "changed");
    assert.deepEqual(writes, ["changed-write", "changed-write"]);
    assert.deepEqual(reentrantWriteResult, { ok: true, value: "changed" });
    assert.deepEqual(observerErrors, []);
    value(runtime.beginBatch(), "batch begin");
    value(runtime.endBatch(), "batch end");
    assert.deepEqual(batchEvents, ["completed", "completed"]);
    assert.deepEqual(reentrantBatchBeginResult, { ok: true, value: undefined });
    assert.deepEqual(reentrantBatchEndResult, { ok: true, value: undefined });
    assert.deepEqual(observerErrors, []);
  });

  await scenario("finite and non-convergent invalidation reentrancy is bounded", async (runtime) => {
    const signal = value(runtime.createSignal(0), "bounded signal");
    const diagnostics = [];
    const nestedWrites = [];
    value(runtime.onObserverError((event) => {
      if (event.phase === "notification-overflow") diagnostics.push(event);
    }), "reentrancy diagnostic observer");

    let finiteCalls = 0;
    let finiteSubscription;
    finiteSubscription = value(runtime.onInvalidation(() => {
      finiteCalls += 1;
      if (finiteCalls < 128) {
        nestedWrites.push(runtime.set(signal, finiteCalls + 1));
      } else {
        finiteSubscription.unsubscribe();
      }
    }), "finite observer");
    assert.equal(value(runtime.set(signal, 1), "finite root write"), "changed");
    assert.equal(finiteCalls, 128);
    assert.equal(nestedWrites.length, 127);
    assert.equal(nestedWrites.every((result) => result.ok && result.value === "changed"), true);
    assert.equal(value(runtime.get(signal), "finite final value"), 128);

    let nonConvergentCalls = 0;
    let nonConvergentSubscription;
    nonConvergentSubscription = value(runtime.onInvalidation(() => {
      nonConvergentCalls += 1;
      nestedWrites.push(runtime.set(signal, 1000 + nonConvergentCalls));
      if (nonConvergentCalls === 1024) {
        nonConvergentSubscription.unsubscribe();
      }
    }), "non-convergent observer");
    assert.equal(value(runtime.set(signal, 1000), "non-convergent root write"), "changed");
    assert.equal(nonConvergentCalls, 1024);
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].error.code, "notification_overflow");
    assert.equal(value(runtime.observeNotificationStatus(), "overflow status").state, "overflowed");
    assert.equal(nestedWrites.every((result) => result.ok && result.value === "changed"), true);
  });

  await scenario("error-observer reentrancy is iterative and isolated", async (runtime) => {
    const signal = value(runtime.createSignal(0), "error reentrancy signal");
    let invalidations = 0;
    let errorEvents = 0;
    let recoveryResult;
    value(runtime.onInvalidation(() => {
      invalidations += 1;
      if (invalidations === 1) {
        throw new Error("first invalidation failure");
      }
    }), "failing invalidation observer");
    value(runtime.onObserverError(() => {
      errorEvents += 1;
      if (errorEvents === 1) {
        recoveryResult = runtime.set(signal, 2);
      }
    }), "reentrant error observer");
    assert.equal(value(runtime.set(signal, 1), "error reentrancy root write"), "changed");
    assert.equal(invalidations, 2);
    assert.equal(errorEvents, 1);
    assert.deepEqual(recoveryResult, { ok: true, value: "changed" });
  });

  await scenario("nested batches emit one outermost completion notification", async (runtime) => {
    const signal = value(runtime.createSignal(false), "signal");
    const computation = value(runtime.createComputation(), "computation");
    value(runtime.subscribe(signal, computation), "subscribe");
    const events = [];
    const batchErrors = [];
    value(runtime.onObserverError((event) => batchErrors.push(event)), "batch error observer");
    value(runtime.onBatchComplete((event) => events.push(event.kind)), "batch observer");
    value(runtime.onBatchComplete(() => { throw new Error("batch observer failure"); }), "throwing batch observer");
    value(runtime.beginBatch(), "outer begin");
    value(runtime.set(signal, true), "batched write");
    await Promise.resolve();
    value(runtime.beginBatch(), "inner begin");
    assert.deepEqual(value(runtime.observeWorkState(), "nested state"), { hasPendingWork: true, batchDepth: 2 });
    assert.deepEqual(value(runtime.drainPendingComputations(), "active drain"), []);
    value(runtime.endBatch(), "inner end");
    assert.deepEqual(events, []);
    assert.deepEqual(value(runtime.observeWorkState(), "inner state"), { hasPendingWork: true, batchDepth: 1 });
    value(runtime.endBatch(), "outer end");
    assert.deepEqual(events, ["outermost-batch-completed"]);
    assert.equal(batchErrors.length, 1);
    assert.equal(batchErrors[0].phase, "batch-completion");
    assert.equal(batchErrors[0].error.message, "batch observer failure");
    assert.deepEqual(value(runtime.drainPendingComputations(), "outer drain"), [computation]);
    expectError(runtime.endBatch(), "batch_not_active", "invalid end");
    assert.deepEqual(events, ["outermost-batch-completed"]);
  });

  await scenario("pending bootstrap and lifecycle isolation are preserved", async (runtime) => {
    const signal = value(runtime.createSignal(0), "signal");
    const computation = value(runtime.createComputation(), "computation");
    value(runtime.subscribe(signal, computation), "subscribe");
    value(runtime.set(signal, 1), "bootstrap write");
    const observed = [];
    value(runtime.onInvalidation(() => observed.push("later")), "late observer");
    assert.deepEqual(observed, []);
    assert.equal(value(runtime.set(signal, 2), "later write"), "changed");
    assert.deepEqual(observed, ["later"]);
    value(runtime.disposeComputation(computation), "dispose computation");
    assert.deepEqual(value(runtime.observeWorkState(), "post-disposal state"), { hasPendingWork: false, batchDepth: 0 });
    const replacement = value(runtime.createComputation(), "replacement computation");
    assert.notEqual(replacement, computation);
  });

  await scenario("independent runtime instances reject foreign handles", async (first) => {
    const second = await makeRuntime(runtimeModule, wasmModule);
    try {
      const firstSignal = value(first.createSignal(0), "first signal");
      expectError(second.get(firstSignal), "foreign_instance", "foreign signal");
      assert.deepEqual(value(first.observeWorkState(), "first state"), { hasPendingWork: false, batchDepth: 0 });
      assert.deepEqual(value(second.observeWorkState(), "second state"), { hasPendingWork: false, batchDepth: 0 });
    } finally {
      assert.equal(second.dispose().ok, true);
    }
  });

  class MalformedStateCore extends wasmModule.WasmCore {
    observe_work_state() { return new Uint32Array([2, 0]); }
  }
  const malformedModule = { ...wasmModule, WasmCore: MalformedStateCore };
  const malformed = await makeRuntime(runtimeModule, malformedModule);
  try {
    const errors = [];
    const batchEvents = [];
    value(malformed.onObserverError((event) => errors.push(event.phase)), "malformed error observer");
    value(malformed.onBatchComplete((event) => batchEvents.push(event.kind)), "malformed batch observer");
    expectError(malformed.observeWorkState(), "internal_invariant", "malformed state");
    const signal = value(malformed.createSignal(0), "malformed signal");
    const computation = value(malformed.createComputation(), "malformed computation");
    value(malformed.subscribe(signal, computation), "malformed subscribe");
    value(malformed.beginBatch(), "malformed begin");
    assert.equal(value(malformed.set(signal, 1), "malformed batched write"), "changed");
    const ended = malformed.endBatch();
    assert.equal(ended.ok, true, "committed batch remains successful");
    assert.deepEqual(errors, ["batch-completion"]);
    assert.deepEqual(batchEvents, []);
    assert.deepEqual(value(malformed.drainPendingComputations(), "malformed pending preservation"), [computation]);
  } finally {
    assert.equal(malformed.dispose().ok, true);
  }

  const postCommitObservation = await makeRuntime(runtimeModule, malformedModule);
  try {
    const postCommitErrors = [];
    let postCommitOperation;
    value(postCommitObservation.onObserverError((event) => {
      postCommitErrors.push(event);
      if (event.phase === "invalidation") {
        postCommitOperation = {
          begin: postCommitObservation.beginBatch(),
          end: postCommitObservation.endBatch(),
        };
      }
    }), "post-commit error observer");
    value(postCommitObservation.onInvalidation(() => {
      throw new Error("initial observer failure");
    }), "post-commit failing invalidation observer");
    const postCommitSignal = value(postCommitObservation.createSignal(0), "post-commit trigger signal");
    assert.equal(value(postCommitObservation.set(postCommitSignal, 1), "post-commit trigger write"), "changed");
    assert.equal(postCommitOperation.begin.ok, true);
    assert.equal(postCommitOperation.end.ok, true, "committed end_batch remains successful");
    assert.deepEqual(postCommitErrors.map((event) => event.phase), ["invalidation", "batch-completion"]);
    assert.equal(postCommitErrors[1].error.code, "internal_invariant");
    assert.equal(value(postCommitObservation.observeNotificationStatus(), "post-commit status").hasPendingObserverError, false);
    scenarios.push({ name: "post-commit observation failures inside error delivery are retained", status: "passed" });
  } finally {
    assert.equal(postCommitObservation.dispose().ok, true);
  }

  class UnknownPendingCore extends wasmModule.WasmCore {
    drain_pending_computations() { return new Uint32Array([0xfffffffe, 0]); }
  }
  const unknownModule = { ...wasmModule, WasmCore: UnknownPendingCore };
  const unknown = await makeRuntime(runtimeModule, unknownModule);
  try {
    expectError(unknown.drainPendingComputations(), "internal_invariant", "unknown pending identity");
  } finally {
    assert.equal(unknown.dispose().ok, true);
  }

  const disposedRuntime = await makeRuntime(runtimeModule, wasmModule);
  const disposedSubscription = value(
    disposedRuntime.onInvalidation(() => {}),
    "disposal observer",
  );
  assert.equal(disposedRuntime.dispose().ok, true, "runtime disposal");
  expectError(disposedRuntime.observeWorkState(), "disposed_instance", "post-disposal observation");
  expectError(disposedRuntime.onInvalidation(() => {}), "disposed_instance", "post-disposal registration");
  assert.equal(disposedSubscription.unsubscribe().ok, true, "disposed subscription cleanup");
  assert.equal(disposedSubscription.unsubscribe().ok, true, "disposed subscription remains idempotent");

  console.log(JSON.stringify({
    schemaVersion: 2,
    status: "passed",
    kind: "m5.2-production-runtime-notifications",
    scenarioCount: scenarios.length + 3,
    scenarios: [...scenarios, { name: "malformed observation", status: "passed" }, { name: "unknown pending identity", status: "passed" }, { name: "runtime disposal", status: "passed" }],
    contract: {
      observation: "non-destructive [hasPendingWork, batchDepth]",
      invalidation: "successful changed writes only",
      batchCompletion: "successful outermost batch completion only",
      scheduler: "not implemented",
    },
  }, null, 2));
} finally {
  rmSync(outputDirectory, { recursive: true, force: true });
}
