import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// M5.1 validation-only model. This is deliberately not imported by any
// runtime package and does not implement the production scheduler. It models
// the supplied G1-G6 contracts so their state transitions can be tested before
// M5.2 implementation.

class TaskLoop {
  microtasks = [];
  hostTasks = [];

  queueMicrotask(callback) { this.microtasks.push(callback); }
  queueHostTask(callback) { this.hostTasks.push(callback); }

  runMicrotasks(limit = 100) {
    for (let count = 0; this.microtasks.length > 0; count += 1) {
      if (count >= limit) throw new Error("microtask loop exceeded its bound");
      this.microtasks.shift()();
    }
  }

  runOneHostTask() {
    this.runMicrotasks();
    const current = this.hostTasks.shift();
    if (current === undefined) return false;
    current();
    this.runMicrotasks();
    return true;
  }

  runUntilIdle(limit = 100) {
    for (let step = 0; step < limit; step += 1) {
      this.runMicrotasks();
      if (this.hostTasks.length === 0) return;
      this.runOneHostTask();
    }
    throw new Error("task loop did not become idle within the bound");
  }

  get idle() { return this.microtasks.length === 0 && this.hostTasks.length === 0; }
}

class ValidationRoot {
  constructor(id, loop, mode, { continuationBudget = 3 } = {}) {
    assert.ok(mode === "manual" || mode === "automatic");
    this.id = id;
    this.loop = loop;
    this.mode = mode;
    this.lifecycle = "created";
    this.executionState = "inactive";
    this.automaticActive = false;
    this.executing = false;
    this.notifying = false;
    this.batchDepth = 0;
    this.pending = [];
    this.bindings = new Map();
    this.observers = [];
    this.observerErrors = [];
    // Callback failures are retained separately from expected observer
    // failures so assertions inside intentionally caught callbacks cannot be
    // silently converted into a passing scenario.
    this.callbackErrors = [];
    this.errorEvents = [];
    this.deliveredErrors = [];
    this.deliveringError = false;
    this.deliveringSafetyDiagnostic = false;
    this.diagnostics = [];
    this.token = 0;
    this.nextRequestId = 0;
    this.requestEpoch = 0;
    this.scheduledRequest = undefined;
    this.failStopError = undefined;
    this.continuationBudget = continuationBudget;
    this.continuationCount = 0;
  }

  get state() { return this.lifecycle; }
  get status() { return this.executionState; }

  register(id, update) {
    assert.equal(typeof update, "function");
    assert.equal(this.bindings.has(id), false);
    this.bindings.set(id, update);
  }

  addObserver(observer) {
    assert.equal(typeof observer, "function");
    this.observers.push(observer);
  }

  mount(bootstrapId, { failed = false } = {}) {
    assert.equal(this.lifecycle, "created");
    if (failed) {
      this.lifecycle = "disposed";
      this.executionState = "inactive";
      return { ok: false, code: "mount_failed" };
    }
    assert.equal(this.bindings.has(bootstrapId), true);
    this.lifecycle = "mounted";
    this.enqueue(bootstrapId);
    this.executionState = this.pending.length > 0 ? "pending" : "idle";
    // G5.11: automatic coordination is activated only after mount succeeds.
    return { ok: true };
  }

  activateAutomatic() {
    if (this.mode !== "automatic" || this.lifecycle !== "mounted" || this.automaticActive) {
      return { ok: false, code: "invalid_execution_activation" };
    }
    this.automaticActive = true;
    this.requestMicrotask();
    return { ok: true };
  }

  enableAutomatic() {
    throw new Error("execution mode is immutable; select it at root creation");
  }

  enqueue(id) {
    if (!this.pending.includes(id)) this.pending.push(id);
    if (this.lifecycle === "mounted" && this.executionState === "idle") this.executionState = "pending";
  }

  notifyInvalidation() {
    if (this.notifying) return;
    this.notifying = true;
    try {
      for (const observer of this.observers) {
        try { observer(this); } catch (error) {
          this.observerErrors.push(error);
          this.callbackErrors.push(error);
        }
      }
    } finally {
      this.notifying = false;
    }
  }

  write(id, sourceRoot = undefined) {
    assert.equal(this.lifecycle, "mounted");
    this.enqueue(id);
    this.notifyInvalidation();
    // G4.15: a synchronous cross-root write yields through a host task.
    if (sourceRoot !== undefined && sourceRoot !== this && sourceRoot.executing) {
      this.requestHostContinuation();
    } else {
      this.requestMicrotask();
    }
    return { ok: true, value: "changed" };
  }

  beginBatch() {
    assert.equal(this.lifecycle, "mounted");
    this.batchDepth += 1;
    return { ok: true };
  }

  endBatch() {
    if (this.lifecycle !== "mounted" || this.batchDepth === 0) {
      return { ok: false, code: "batch_not_active" };
    }
    this.batchDepth -= 1;
    if (this.batchDepth === 0 && this.pending.length > 0) {
      this.notifyInvalidation();
      this.requestMicrotask();
    }
    return { ok: true };
  }

  invalidateScheduling() {
    this.requestEpoch += 1;
    this.scheduledRequest = undefined;
  }

  request(kind) {
    if (this.mode !== "automatic" || !this.automaticActive || this.executing || this.batchDepth > 0) return false;
    if (this.lifecycle !== "mounted" || this.failStopError !== undefined || this.pending.length === 0) return false;
    if (this.scheduledRequest !== undefined) return false;
    const request = { id: ++this.nextRequestId, epoch: this.requestEpoch, token: this.token, kind };
    this.scheduledRequest = request;
    const callback = () => {
      // A stale callback must not clear a newer request.
      if (this.scheduledRequest?.id === request.id) this.scheduledRequest = undefined;
      if (request.epoch !== this.requestEpoch || request.token !== this.token || this.lifecycle !== "mounted") return;
      if (this.batchDepth > 0) return;
      this.flush(kind === "microtask" ? "microtask" : "continuation");
    };
    if (kind === "microtask") this.loop.queueMicrotask(callback);
    else this.loop.queueHostTask(callback);
    return true;
  }

  requestMicrotask() { return this.request("microtask"); }
  requestHostContinuation() { return this.request("host"); }

  reportError(error, trigger, { deliver = true } = {}) {
    const event = { rootId: this.id, trigger, error };
    this.errorEvents.push(event);
    // G5.20: an error handler cannot recursively deliver another error.
    if (deliver && typeof this.onExecutionError === "function" && !this.deliveringError) {
      this.deliveringError = true;
      this.deliveredErrors.push(event);
      try { this.onExecutionError(event); }
      catch (handlerError) {
        this.observerErrors.push(handlerError);
        this.callbackErrors.push(handlerError);
      }
      finally { this.deliveringError = false; }
    }
  }

  flush(trigger = "manual") {
    if (this.lifecycle !== "mounted") return { ok: false, code: "invalid_root_state" };
    if (this.executionState === "faulted") return { ok: false, code: "faulted_root" };
    if (this.executing) return { ok: false, code: "reentrant_flush" };
    if (this.batchDepth > 0) return { ok: true, drained: 0, gated: true };
    const wasPaused = this.executionState === "paused";

    if (trigger === "manual") {
      this.invalidateScheduling();
      this.continuationCount = 0;
    } else if (trigger === "continuation" && this.continuationCount >= this.continuationBudget) {
      // G4.12/G4.13: PAUSED preserves pending work and requires recovery.
      this.automaticActive = false;
      this.executionState = "paused";
      const diagnostic = {
        code: "continuation_budget_exhausted",
        kind: "safety_diagnostic",
        rootId: this.id,
        pending: this.pending.length,
        continuationCount: this.continuationCount,
      };
      this.diagnostics.push(diagnostic);
      // State and scheduling are settled before diagnostic delivery. A handler
      // may inspect the diagnostic, but synchronous resume() is rejected until
      // delivery returns. This prevents an always-resume handler from bypassing
      // the convergence guard. Explicit recovery after delivery remains valid.
      this.deliveringSafetyDiagnostic = true;
      try {
        this.reportError(diagnostic, trigger);
      } finally {
        this.deliveringSafetyDiagnostic = false;
      }
      return { ok: false, ...diagnostic };
    } else if (trigger === "continuation") {
      this.continuationCount += 1;
    }

    // Validate before consuming. The real bridge does not currently expose
    // this non-destructive boundary; this model makes the required contract
    // explicit without changing production behavior.
    const snapshot = [...this.pending];
    const invalid = snapshot.find((id) => !this.bindings.has(id));
    if (invalid !== undefined) {
      this.failStopError = { code: "unknown_pending_binding", id: invalid, trigger };
      this.executionState = "faulted";
      this.automaticActive = false;
      this.reportError(this.failStopError, trigger, { deliver: trigger !== "manual" });
      return { ok: false, code: "unknown_pending_binding" };
    }

    this.pending = [];
    this.executionState = "running";
    this.executing = true;
    let processed = 0;
    let failure;
    let failureCode;
    try {
      for (const id of snapshot) {
        processed += 1;
        let result;
        try { result = this.bindings.get(id)(this); }
        catch (error) {
          failure = { code: "binding_update_threw", id, message: String(error) };
          failureCode = "binding_update_threw";
          break;
        }
        if (result?.ok === false) {
          failure = result.error ?? { code: "binding_update_failed", id };
          failureCode = failure.code;
          break;
        }
      }
    } finally {
      this.executing = false;
    }

    if (failure !== undefined) {
      this.failStopError = failure;
      this.executionState = "faulted";
      this.automaticActive = false;
      // G5.2/G5.3/G5.9: establish FAULTED and release the execution guard
      // before invoking user error delivery. Do not replay the snapshot.
      this.reportError(this.failStopError, trigger, { deliver: trigger !== "manual" });
      return { ok: false, code: failureCode, processed };
    }

    if (wasPaused) {
      // A permitted explicit step does not silently recover a paused root.
      // resume() is the only operation that re-enables automatic execution.
      this.executionState = "paused";
    } else if (this.pending.length > 0) {
      this.executionState = "pending";
      this.requestHostContinuation();
    } else {
      this.executionState = "idle";
      this.continuationCount = 0;
    }
    return { ok: true, drained: snapshot.length, trigger };
  }

  resume() {
    if (this.executionState !== "paused") return { ok: false, code: "resume_not_allowed" };
    if (this.deliveringSafetyDiagnostic) {
      return { ok: false, code: "resume_during_safety_diagnostic" };
    }
    this.continuationCount = 0;
    this.automaticActive = true;
    this.executionState = this.pending.length > 0 ? "pending" : "idle";
    this.requestMicrotask();
    return { ok: true };
  }

  dispose({ cleanupFailure = false } = {}) {
    if (this.executing) return { ok: false, code: "root_busy" };
    this.invalidateScheduling();
    this.automaticActive = false;
    this.token += 1;
    if (cleanupFailure) {
      this.lifecycle = "cleanup_failed";
      return { ok: false, code: "root_cleanup_failed" };
    }
    this.lifecycle = "disposed";
    this.executionState = "inactive";
    return { ok: true };
  }
}

const scenarios = [];
function scenario(name, run) {
  try {
    run();
    scenarios.push({ name, status: "passed" });
  } catch (error) {
    scenarios.push({ name, status: "failed", error: error instanceof Error ? error.message : String(error) });
  }
}

function assertNoCallbackFailures(root) {
  assert.deepEqual(root.callbackErrors, [], "an intentionally caught callback failed");
}

scenario("automatic mode is immutable and bootstrap activates after mount", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop, "automatic");
  const events = [];
  root.register("bootstrap", () => { events.push("bootstrap"); });
  assert.deepEqual(root.mount("bootstrap"), { ok: true });
  assert.deepEqual(events, []);
  assert.throws(() => root.enableAutomatic(), /immutable/);
  assert.deepEqual(root.activateAutomatic(), { ok: true });
  loop.runMicrotasks();
  assert.deepEqual(events, ["bootstrap"]);
});

scenario("manual roots do not activate automatically", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("manual", loop, "manual");
  let runs = 0;
  root.register("bootstrap", () => { runs += 1; });
  root.mount("bootstrap");
  loop.runUntilIdle();
  assert.equal(runs, 0);
  assert.deepEqual(root.flush(), { ok: true, drained: 1, trigger: "manual" });
  assert.equal(runs, 1);
});

scenario("generated work is deferred to a future host task", () => {
  const loop = new TaskLoop();
  const events = [];
  const root = new ValidationRoot("root-a", loop, "automatic");
  root.register("bootstrap", () => { events.push("bootstrap"); root.write("generated"); });
  root.register("generated", () => { events.push("generated"); });
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runMicrotasks();
  assert.deepEqual(events, ["bootstrap"]);
  assert.deepEqual(root.pending, ["generated"]);
  assert.equal(loop.hostTasks.length, 1);
  loop.runOneHostTask();
  assert.deepEqual(events, ["bootstrap", "generated"]);
  assert.equal(root.pending.length, 0);
});

scenario("automatic execution reaches quiescence without recursive flush", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop, "automatic");
  let runs = 0;
  root.register("bootstrap", () => { runs += 1; });
  root.register("work", () => { runs += 1; });
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runUntilIdle();
  root.write("work");
  loop.runUntilIdle();
  assert.equal(runs, 2);
  assert.equal(root.status, "idle");
  assert.equal(loop.idle, true);
});

scenario("nested batches and callbacks encountering open batches are gated", () => {
  const loop = new TaskLoop();
  const events = [];
  const root = new ValidationRoot("root-a", loop, "automatic");
  root.register("bootstrap", () => {});
  root.register("work", () => { events.push("work"); });
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runUntilIdle();
  root.beginBatch();
  root.write("work");
  root.beginBatch();
  root.write("work");
  loop.runMicrotasks();
  assert.deepEqual(events, []);
  assert.deepEqual(root.endBatch(), { ok: true });
  loop.runMicrotasks();
  assert.deepEqual(events, []);
  assert.deepEqual(root.endBatch(), { ok: true });
  loop.runMicrotasks();
  assert.deepEqual(events, ["work"]);
});

scenario("an asynchronous batch boundary does not expose partial work", () => {
  const loop = new TaskLoop();
  const events = [];
  const root = new ValidationRoot("root-a", loop, "automatic");
  root.register("bootstrap", () => {});
  root.register("work", () => { events.push("work"); });
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runUntilIdle();
  root.beginBatch();
  root.write("work");
  loop.queueHostTask(() => root.endBatch());
  loop.runMicrotasks();
  assert.deepEqual(events, []);
  loop.runOneHostTask();
  assert.deepEqual(events, ["work"]);
});

scenario("one outstanding request spans microtask and host scheduling", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop, "automatic");
  root.register("bootstrap", () => {});
  root.register("work", () => {});
  root.mount("bootstrap");
  root.activateAutomatic();
  root.write("work");
  assert.equal(loop.microtasks.length, 1);
  root.write("work");
  assert.equal(loop.microtasks.length, 1);
  loop.runUntilIdle();
  assert.equal(root.scheduledRequest, undefined);
});

scenario("explicit flush invalidates an older callback without clearing a newer one", () => {
  const loop = new TaskLoop();
  const events = [];
  const root = new ValidationRoot("root-a", loop, "automatic");
  root.register("bootstrap", () => { events.push("bootstrap"); root.write("generated"); });
  root.register("generated", () => { events.push("generated"); });
  root.mount("bootstrap");
  root.activateAutomatic();
  assert.deepEqual(root.flush(), { ok: true, drained: 1, trigger: "manual" });
  assert.equal(root.scheduledRequest?.kind, "host");
  loop.runMicrotasks();
  assert.equal(root.scheduledRequest?.kind, "host");
  loop.runUntilIdle();
  assert.deepEqual(events, ["bootstrap", "generated"]);
});

scenario("stale callbacks are ignored after root disposal", () => {
  const loop = new TaskLoop();
  const events = [];
  const root = new ValidationRoot("root-a", loop, "automatic");
  root.register("bootstrap", () => { events.push("unexpected"); });
  root.mount("bootstrap");
  root.activateAutomatic();
  assert.deepEqual(root.dispose(), { ok: true });
  loop.runUntilIdle();
  assert.deepEqual(events, []);
});

scenario("cross-root generated writes use host-task continuation", () => {
  const loop = new TaskLoop();
  const events = [];
  const first = new ValidationRoot("root-a", loop, "automatic");
  const second = new ValidationRoot("root-b", loop, "automatic");
  first.register("bootstrap", () => {});
  second.register("bootstrap", () => {});
  first.register("work", (current) => { events.push("root-a-work"); second.write("work", current); });
  second.register("work", (current) => { events.push("root-b-work"); first.write("ack", current); });
  first.register("ack", () => { events.push("root-a-ack"); });
  first.mount("bootstrap");
  second.mount("bootstrap");
  first.activateAutomatic();
  second.activateAutomatic();
  loop.runUntilIdle();
  first.write("work");
  loop.runMicrotasks();
  assert.deepEqual(events, ["root-a-work"]);
  loop.runOneHostTask();
  assert.deepEqual(events, ["root-a-work", "root-b-work"]);
  assert.equal(loop.hostTasks.length, 1);
  loop.runUntilIdle();
  assert.deepEqual(events, ["root-a-work", "root-b-work", "root-a-ack"]);
});

scenario("partial snapshot failure faults after successful execution without replay", () => {
  const loop = new TaskLoop();
  const events = [];
  const root = new ValidationRoot("root-a", loop, "automatic");
  root.register("bootstrap", () => {});
  root.register("first", (current) => { events.push("first"); current.write("generated"); });
  root.register("second", () => { events.push("second"); throw new Error("evaluator failure"); });
  root.register("third", () => { events.push("third"); });
  root.register("generated", () => { events.push("generated"); });
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runUntilIdle();
  root.enqueue("first");
  root.enqueue("second");
  root.enqueue("third");
  const result = root.flush("manual");
  assert.deepEqual(result, { ok: false, code: "binding_update_threw", processed: 2 });
  assert.deepEqual(events, ["first", "second"]);
  assert.deepEqual(root.pending, ["generated"]);
  assert.equal(root.status, "faulted");
  assert.deepEqual(root.flush(), { ok: false, code: "faulted_root" });
  assert.deepEqual(root.resume(), { ok: false, code: "resume_not_allowed" });
});

scenario("convergence budget pauses automatic work without hanging the task loop", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop, "automatic", { continuationBudget: 2 });
  root.register("bootstrap", () => {});
  root.register("loop", (current) => { current.write("loop"); });
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runUntilIdle();
  root.write("loop");
  assert.doesNotThrow(() => loop.runUntilIdle(20));
  assert.equal(root.status, "paused");
  assert.deepEqual(root.pending, ["loop"]);
  assert.equal(root.flush().ok, true);
  assert.equal(root.status, "paused");
  assert.equal(root.automaticActive, false);
});

scenario("safety diagnostics reject synchronous always-resume recovery", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop, "automatic", { continuationBudget: 0 });
  let deliveries = 0;
  root.register("bootstrap", () => {});
  root.register("loop", (current) => { current.write("loop"); });
  root.onExecutionError = (event) => {
    if (event.error.code !== "continuation_budget_exhausted") return;
    deliveries += 1;
    // An always-resume handler cannot synchronously bypass the guard. The
    // pending work remains available for an explicit recovery step later.
    assert.deepEqual(root.resume(), {
      ok: false,
      code: "resume_during_safety_diagnostic",
    });
  };
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runUntilIdle();
  root.enqueue("loop");
  root.requestHostContinuation();
  loop.runUntilIdle(20);
  assert.equal(deliveries, 1);
  assert.equal(root.status, "paused");
  assert.equal(root.automaticActive, false);
  assert.deepEqual(root.pending, ["loop"]);
  assert.deepEqual(root.resume(), { ok: true });
  assert.equal(root.automaticActive, true);
  assertNoCallbackFailures(root);
  // The resumed chain is bounded by the same guard and pauses again rather
  // than being recursively recovered by the handler.
  loop.runUntilIdle(20);
  assert.equal(root.status, "paused");
  assert.equal(deliveries, 2);
  assertNoCallbackFailures(root);
});

scenario("PAUSED permits one explicit manual step without implicit recovery", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop, "automatic", { continuationBudget: 0 });
  let runs = 0;
  root.register("bootstrap", () => {});
  root.register("work", () => { runs += 1; });
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runUntilIdle();
  root.enqueue("work");
  root.requestHostContinuation();
  loop.runUntilIdle();
  assert.equal(root.status, "paused");
  assert.equal(runs, 0);
  assert.deepEqual(root.flush(), { ok: true, drained: 1, trigger: "manual" });
  assert.equal(runs, 1);
  assert.equal(root.status, "paused");
  assert.equal(root.automaticActive, false);
  assert.deepEqual(root.resume(), { ok: true });
  assert.equal(root.automaticActive, true);
  loop.runUntilIdle();
});

scenario("observer errors are isolated and observer-generated work is deferred", () => {
  const loop = new TaskLoop();
  const events = [];
  const first = new ValidationRoot("root-a", loop, "automatic");
  const second = new ValidationRoot("root-b", loop, "automatic");
  first.register("bootstrap", () => {});
  second.register("bootstrap", () => {});
  first.register("work", () => { events.push("work"); });
  second.register("observer-work", () => { events.push("observer-work"); });
  first.mount("bootstrap");
  second.mount("bootstrap");
  first.activateAutomatic();
  second.activateAutomatic();
  loop.runUntilIdle();
  first.addObserver((current) => { second.write("observer-work", current); throw new Error("observer failure"); });
  assert.deepEqual(first.write("work"), { ok: true, value: "changed" });
  loop.runUntilIdle();
  assert.deepEqual(events, ["observer-work", "work"]);
  assert.equal(first.observerErrors.length, 1);
  assert.equal(first.callbackErrors.length, 1);
  assert.equal(first.callbackErrors[0].message, "observer failure");
});

scenario("error handlers cannot recover a FAULTED root recursively", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop, "automatic");
  root.register("bootstrap", () => {});
  root.register("work", () => { throw new Error("failure"); });
  root.onExecutionError = () => {
    assert.equal(root.executing, false);
    assert.equal(root.status, "faulted");
    assert.deepEqual(root.resume(), { ok: false, code: "resume_not_allowed" });
  };
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runUntilIdle();
  root.write("work");
  loop.runUntilIdle();
  assert.equal(root.status, "faulted");
  assert.equal(root.errorEvents.length, 1);
  assert.equal(root.deliveredErrors.length, 1);
  assert.equal(root.deliveringError, false);
  assertNoCallbackFailures(root);
});

scenario("error delivery is reentrancy-guarded but distinct recovery cycles deliver", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop, "automatic", { continuationBudget: 0 });
  let deliveries = 0;
  root.register("bootstrap", () => {});
  root.register("loop", (current) => { current.write("loop"); });
  root.onExecutionError = (event) => {
    deliveries += 1;
    assert.equal(root.status, "paused");
    assert.equal(root.automaticActive, false);
    assert.equal(event.error.kind, "safety_diagnostic");
    assert.equal(event.error.pending, 1);
    if (deliveries === 1) {
      root.reportError({ code: "nested_handler_error" }, "error-handler");
    }
    assert.equal(event.error.code, "continuation_budget_exhausted");
  };
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runUntilIdle();
  root.enqueue("loop");
  root.requestHostContinuation();
  loop.runUntilIdle(20);
  assert.equal(root.status, "paused");
  assert.equal(root.automaticActive, false);
  assert.deepEqual(root.pending, ["loop"]);
  // Recovery is explicit and happens after diagnostic delivery has returned;
  // synchronous handler recovery is covered by the dedicated F07 scenario.
  assert.deepEqual(root.resume(), { ok: true });
  loop.runUntilIdle(20);
  assert.equal(root.status, "paused");
  assert.equal(root.diagnostics.length, 2);
  assert.equal(root.errorEvents.length, 3);
  assert.equal(root.deliveredErrors.length, 2);
  assert.equal(deliveries, 2);
  assert.notEqual(root.deliveredErrors[0], root.deliveredErrors[1]);
  assert.equal(root.deliveringError, false);
  assertNoCallbackFailures(root);
});

scenario("execution error delivery permits controlled teardown after state establishment", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop, "automatic");
  let observed;
  root.register("bootstrap", () => {});
  root.register("work", () => { throw new Error("failure"); });
  root.onExecutionError = (event) => {
    observed = { code: event.error.code, state: root.status, executing: root.executing };
    assert.deepEqual(root.dispose(), { ok: true });
  };
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runUntilIdle();
  root.write("work");
  loop.runUntilIdle();
  assert.deepEqual(observed, { code: "binding_update_threw", state: "faulted", executing: false });
  assert.equal(root.state, "disposed");
  assert.equal(root.deliveringError, false);
  assertNoCallbackFailures(root);
});

scenario("manual flush returns failure without automatic error delivery", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("manual", loop, "manual");
  let deliveries = 0;
  root.register("bootstrap", () => {});
  root.register("work", () => { throw new Error("manual failure"); });
  root.onExecutionError = () => { deliveries += 1; };
  root.mount("bootstrap");
  assert.deepEqual(root.flush(), { ok: true, drained: 1, trigger: "manual" });
  root.enqueue("work");
  assert.deepEqual(root.flush(), { ok: false, code: "binding_update_threw", processed: 1 });
  assert.equal(deliveries, 0);
  assert.equal(root.errorEvents.length, 1);
  assert.equal(root.status, "faulted");
  assertNoCallbackFailures(root);
});

scenario("automatic execution delivers a structured failure event", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("automatic", loop, "automatic");
  const delivered = [];
  root.register("bootstrap", () => {});
  root.register("work", () => { throw new Error("automatic failure"); });
  root.onExecutionError = (event) => {
    delivered.push({ code: event.error.code, trigger: event.trigger, state: root.status });
  };
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runUntilIdle();
  root.write("work");
  loop.runUntilIdle();
  assert.deepEqual(delivered, [{
    code: "binding_update_threw",
    trigger: "microtask",
    state: "faulted",
  }]);
  assert.equal(root.status, "faulted");
  assertNoCallbackFailures(root);
});

scenario("cleanup failure disables coordination and leaves controlled teardown", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop, "automatic");
  root.register("bootstrap", () => {});
  root.register("work", () => {});
  root.mount("bootstrap");
  root.activateAutomatic();
  loop.runUntilIdle();
  root.write("work");
  const result = root.dispose({ cleanupFailure: true });
  assert.deepEqual(result, { ok: false, code: "root_cleanup_failed" });
  assert.equal(root.state, "cleanup_failed");
  assert.equal(root.automaticActive, false);
  assert.equal(root.scheduledRequest, undefined);
});

scenario("manual and automatic roots remain independent", () => {
  const loop = new TaskLoop();
  const manual = new ValidationRoot("manual", loop, "manual");
  const automatic = new ValidationRoot("automatic", loop, "automatic");
  const events = [];
  manual.register("bootstrap", () => { events.push("manual"); });
  automatic.register("bootstrap", () => { events.push("automatic"); });
  manual.mount("bootstrap");
  automatic.mount("bootstrap");
  automatic.activateAutomatic();
  loop.runUntilIdle();
  assert.deepEqual(events, ["automatic"]);
  assert.deepEqual(manual.flush(), { ok: true, drained: 1, trigger: "manual" });
  assert.deepEqual(events, ["automatic", "manual"]);
});

const failed = scenarios.filter((entry) => entry.status === "failed");
const report = {
  schemaVersion: 2,
  status: failed.length === 0 ? "passed" : "failed",
  model: "isolated validation-only scheduler model; not production code",
  scenarioCount: scenarios.length,
  scenarios,
  limitations: [
    "This model does not prove the current Rust/WASM/TypeScript stack emits notifications.",
    "It does not measure browser task ordering or host-specific microtask timing.",
    "It deliberately does not implement a production scheduler, public API, or ABI extension.",
    "The model's non-destructive preflight boundary is a required contract, not current bridge behavior.",
  ],
};

if (process.env.RUSEACT_M5_1_POC_OUT !== undefined) {
  const output = resolve(process.env.RUSEACT_M5_1_POC_OUT);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
}

console.log(JSON.stringify(report, null, 2));
if (failed.length > 0) process.exitCode = 1;
