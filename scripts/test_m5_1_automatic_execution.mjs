import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// M5.1 validation-only model. This is deliberately not imported by any
// runtime package and does not claim to implement the production scheduler.
// It exercises the proposed ownership, task ordering, interruption, and
// fail-stop contracts before an M5.2 implementation exists.

class TaskLoop {
  microtasks = [];
  hostTasks = [];

  queueMicrotask(callback) {
    this.microtasks.push(callback);
  }

  queueHostTask(callback) {
    this.hostTasks.push(callback);
  }

  runMicrotasks() {
    while (this.microtasks.length > 0) {
      const current = this.microtasks.shift();
      current();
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

  get idle() {
    return this.microtasks.length === 0 && this.hostTasks.length === 0;
  }
}

class ValidationRoot {
  constructor(id, loop) {
    this.id = id;
    this.loop = loop;
    this.state = "created";
    this.automatic = false;
    this.executing = false;
    this.batchDepth = 0;
    this.pending = [];
    this.bindings = new Map();
    this.token = 0;
    this.microtaskQueued = false;
    this.hostTaskQueued = false;
    this.failStopError = undefined;
  }

  register(id, update) {
    assert.equal(typeof update, "function");
    assert.equal(this.bindings.has(id), false);
    this.bindings.set(id, update);
  }

  mount(bootstrapId) {
    assert.equal(this.state, "created");
    assert.equal(this.bindings.has(bootstrapId), true);
    this.state = "mounted";
    this.enqueue(bootstrapId);
    this.requestMicrotask();
  }

  enableAutomatic() {
    assert.equal(this.state, "mounted");
    this.automatic = true;
    this.requestMicrotask();
  }

  enqueue(id) {
    if (!this.pending.includes(id)) this.pending.push(id);
  }

  write(id) {
    assert.equal(this.state, "mounted");
    this.enqueue(id);
    this.requestMicrotask();
  }

  beginBatch() {
    assert.equal(this.state, "mounted");
    this.batchDepth += 1;
  }

  endBatch() {
    if (this.state !== "mounted" || this.batchDepth === 0) {
      return { ok: false, code: "batch_not_active" };
    }
    this.batchDepth -= 1;
    if (this.batchDepth === 0 && this.pending.length > 0) this.requestMicrotask();
    return { ok: true };
  }

  requestMicrotask() {
    if (!this.automatic || this.executing || this.batchDepth > 0 || this.microtaskQueued) return;
    if (this.state !== "mounted" || this.failStopError !== undefined) return;
    this.microtaskQueued = true;
    const token = this.token;
    this.loop.queueMicrotask(() => {
      this.microtaskQueued = false;
      if (token !== this.token || this.state !== "mounted") return;
      if (this.batchDepth > 0) return;
      this.flush("microtask");
    });
  }

  requestHostContinuation() {
    if (!this.automatic || this.hostTaskQueued || this.state !== "mounted" || this.failStopError !== undefined) return;
    this.hostTaskQueued = true;
    const token = this.token;
    this.loop.queueHostTask(() => {
      this.hostTaskQueued = false;
      if (token !== this.token || this.state !== "mounted") return;
      if (this.batchDepth > 0) return;
      this.flush("continuation");
    });
  }

  flush(trigger = "manual") {
    if (this.state !== "mounted") return { ok: false, code: "invalid_root_state" };
    if (this.failStopError !== undefined) return { ok: false, code: "automatic_execution_stopped" };
    if (this.executing) return { ok: false, code: "reentrant_flush" };
    if (this.batchDepth > 0) return { ok: true, drained: 0, gated: true };

    // The snapshot is validated before pending work is consumed. This is the
    // non-destructive safety boundary the current runtime does not expose.
    const snapshot = [...this.pending];
    const invalid = snapshot.find((id) => !this.bindings.has(id));
    if (invalid !== undefined) {
      this.failStopError = { code: "unknown_pending_binding", id: invalid, trigger };
      this.automatic = false;
      return { ok: false, code: "unknown_pending_binding" };
    }

    this.pending = [];
    this.executing = true;
    let processed = 0;
    try {
      for (const id of snapshot) {
        processed += 1;
        const result = this.bindings.get(id)(this);
        if (result?.ok === false) {
          for (const remaining of snapshot.slice(processed)) this.enqueue(remaining);
          this.failStopError = result.error ?? { code: "binding_update_failed" };
          this.automatic = false;
          return { ok: false, code: this.failStopError.code };
        }
      }
    } finally {
      this.executing = false;
    }

    // Work generated by an update is deliberately not flushed recursively.
    // It is a future host task, so one-pass semantics remain observable.
    if (this.pending.length > 0) this.requestHostContinuation();
    return { ok: true, drained: snapshot.length, trigger };
  }

  dispose({ cleanupFailure = false } = {}) {
    if (this.executing) return { ok: false, code: "root_busy" };
    if (cleanupFailure) {
      this.state = "cleanup_failed";
      this.automatic = false;
      this.token += 1;
      return { ok: false, code: "root_cleanup_failed" };
    }
    this.state = "disposed";
    this.automatic = false;
    this.token += 1;
    return { ok: true };
  }
}

const scenarios = [];
function scenario(name, run) {
  try {
    run();
    scenarios.push({ name, status: "passed" });
  } catch (error) {
    scenarios.push({
      name,
      status: "failed",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

scenario("bootstrap work runs in an opt-in microtask", () => {
  const loop = new TaskLoop();
  const events = [];
  const root = new ValidationRoot("root-a", loop);
  root.register("bootstrap", () => { events.push("bootstrap"); });
  root.mount("bootstrap");
  assert.deepEqual(events, []);
  root.enableAutomatic();
  loop.runMicrotasks();
  assert.deepEqual(events, ["bootstrap"]);
});

scenario("generated work is deferred to a future host task", () => {
  const loop = new TaskLoop();
  const events = [];
  const root = new ValidationRoot("root-a", loop);
  root.register("bootstrap", () => { events.push("bootstrap"); });
  root.register("generated", () => { events.push("generated"); });
  root.mount("bootstrap");
  root.enableAutomatic();
  root.bindings.set("bootstrap", () => { events.push("bootstrap"); root.write("generated"); });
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
  const root = new ValidationRoot("root-a", loop);
  let runs = 0;
  root.register("bootstrap", () => { runs += 1; });
  root.register("work", () => { runs += 1; });
  root.mount("bootstrap");
  root.enableAutomatic();
  loop.runUntilIdle();
  root.write("work");
  loop.runUntilIdle();
  assert.equal(runs, 2);
  assert.equal(root.pending.length, 0);
  assert.equal(loop.idle, true);
});

scenario("nested batches gate automatic execution until the outer boundary", () => {
  const loop = new TaskLoop();
  const events = [];
  const root = new ValidationRoot("root-a", loop);
  root.register("bootstrap", () => {});
  root.register("work", () => { events.push("work"); });
  root.mount("bootstrap");
  root.enableAutomatic();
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
  const root = new ValidationRoot("root-a", loop);
  root.register("bootstrap", () => {});
  root.register("work", () => { events.push("work"); });
  root.mount("bootstrap");
  root.enableAutomatic();
  loop.runUntilIdle();
  root.beginBatch();
  root.write("work");
  loop.queueHostTask(() => root.endBatch());
  loop.runMicrotasks();
  assert.deepEqual(events, []);
  loop.runOneHostTask();
  assert.deepEqual(events, ["work"]);
});

scenario("stale callbacks are ignored after root disposal", () => {
  const loop = new TaskLoop();
  const events = [];
  const root = new ValidationRoot("root-a", loop);
  root.register("bootstrap", () => { events.push("unexpected"); });
  root.mount("bootstrap");
  root.enableAutomatic();
  assert.deepEqual(root.dispose(), { ok: true });
  loop.runUntilIdle();
  assert.deepEqual(events, []);
});

scenario("cross-root invalidations stay isolated", () => {
  const loop = new TaskLoop();
  const events = [];
  const first = new ValidationRoot("root-a", loop);
  const second = new ValidationRoot("root-b", loop);
  for (const root of [first, second]) {
    root.register("bootstrap", () => {});
    root.register("work", () => { events.push(root.id); });
    root.mount("bootstrap");
    root.enableAutomatic();
  }
  loop.runUntilIdle();
  first.write("work");
  loop.runUntilIdle();
  assert.deepEqual(events, ["root-a"]);
  assert.equal(second.pending.length, 0);
});

scenario("partial snapshot failure preserves pending work and stops", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop);
  root.register("bootstrap", () => {});
  root.mount("bootstrap");
  root.enableAutomatic();
  loop.runUntilIdle();
  root.enqueue("unknown");
  const result = root.flush("manual-validation");
  assert.deepEqual(result, { ok: false, code: "unknown_pending_binding" });
  assert.deepEqual(root.pending, ["unknown"]);
  assert.equal(root.automatic, false);
  assert.deepEqual(root.flush(), { ok: false, code: "automatic_execution_stopped" });
});

scenario("lifecycle reentrancy is rejected without recursive execution", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop);
  let reentrantFlush;
  let reentrantDispose;
  root.register("bootstrap", () => {});
  root.register("work", (current) => {
    reentrantFlush = current.flush();
    reentrantDispose = current.dispose();
  });
  root.mount("bootstrap");
  root.enableAutomatic();
  loop.runUntilIdle();
  root.write("work");
  loop.runUntilIdle();
  assert.deepEqual(reentrantFlush, { ok: false, code: "reentrant_flush" });
  assert.deepEqual(reentrantDispose, { ok: false, code: "root_busy" });
  assert.equal(root.state, "mounted");
});

scenario("cleanup failure establishes a non-retrying recovery boundary", () => {
  const loop = new TaskLoop();
  const root = new ValidationRoot("root-a", loop);
  root.register("bootstrap", () => {});
  root.register("work", () => {});
  root.mount("bootstrap");
  root.enableAutomatic();
  loop.runUntilIdle();
  root.write("work");
  const result = root.dispose({ cleanupFailure: true });
  assert.deepEqual(result, { ok: false, code: "root_cleanup_failed" });
  assert.equal(root.state, "cleanup_failed");
  assert.deepEqual(root.pending, ["work"]);
  assert.equal(root.automatic, false);
});

const failed = scenarios.filter((entry) => entry.status === "failed");
const report = {
  schemaVersion: 1,
  status: failed.length === 0 ? "passed" : "failed",
  model: "isolated validation-only scheduler model; not production code",
  scenarioCount: scenarios.length,
  scenarios,
  limitations: [
    "This model does not prove the current Rust/WASM/TypeScript stack emits notifications.",
    "It does not measure browser task ordering or host-specific microtask timing.",
    "It deliberately does not implement a production scheduler or public API.",
  ],
};

if (process.env.RUSEACT_M5_1_POC_OUT !== undefined) {
  const output = resolve(process.env.RUSEACT_M5_1_POC_OUT);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
}

console.log(JSON.stringify(report, null, 2));
if (failed.length > 0) process.exitCode = 1;
