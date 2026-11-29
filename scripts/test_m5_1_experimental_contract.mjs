import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// This is an isolated M5.1 contract proof, not a production ABI extension.
// The tiny Rust fixture provides authoritative work and batch state through a
// real wasm32 module. The adapter models the proposed TypeScript runtime
// notification boundary without importing or modifying production packages.

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const targetRoot = join(repositoryRoot, "target");
mkdirSync(targetRoot, { recursive: true });
const workDir = mkdtempSync(join(targetRoot, "m5.1-contract-poc-"));
const sourcePath = join(workDir, "contract_fixture.rs");
const wasmPath = join(workDir, "contract_fixture.wasm");

const rustSource = String.raw`#![no_std]

use core::panic::PanicInfo;

#[panic_handler]
fn panic(_info: &PanicInfo<'_>) -> ! {
    loop {}
}

static mut VALUE: u32 = 0;
static mut PENDING: u32 = 0;
static mut DIRTY: u32 = 0;
static mut BATCH_DEPTH: u32 = 0;

fn mark_pending() {
    unsafe {
        PENDING = 1;
        DIRTY = 1;
    }
}

#[no_mangle]
pub extern "C" fn bootstrap_work() {
    mark_pending();
}

#[no_mangle]
pub extern "C" fn set_signal(value: u32) -> u32 {
    unsafe {
        if VALUE == value {
            return 0;
        }
        VALUE = value;
    }
    mark_pending();
    1
}

#[no_mangle]
pub extern "C" fn begin_batch() -> u32 {
    unsafe {
        if BATCH_DEPTH == u32::MAX {
            return 0;
        }
        BATCH_DEPTH += 1;
    }
    1
}

#[no_mangle]
pub extern "C" fn end_batch() -> u32 {
    unsafe {
        if BATCH_DEPTH == 0 {
            return 0;
        }
        BATCH_DEPTH -= 1;
    }
    1
}

#[no_mangle]
pub extern "C" fn has_pending_work() -> u32 {
    unsafe { (PENDING != 0) as u32 }
}

#[no_mangle]
pub extern "C" fn batch_depth() -> u32 {
    unsafe { BATCH_DEPTH }
}

#[no_mangle]
pub extern "C" fn dirty() -> u32 {
    unsafe { DIRTY }
}

#[no_mangle]
pub extern "C" fn drain() -> u32 {
    unsafe {
        if BATCH_DEPTH != 0 {
            return 0;
        }
        let count = PENDING;
        PENDING = 0;
        DIRTY = 0;
        count
    }
}
`;

writeFileSync(sourcePath, rustSource);
execFileSync("rustc", [
  "--edition=2021",
  "--target", "wasm32-unknown-unknown",
  "--crate-type", "cdylib",
  "-C", "panic=abort",
  "-O",
  sourcePath,
  "-o", wasmPath,
], { cwd: repositoryRoot, stdio: "pipe" });

const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath), {});
const exports = instance.exports;
for (const name of [
  "bootstrap_work",
  "set_signal",
  "begin_batch",
  "end_batch",
  "has_pending_work",
  "batch_depth",
  "dirty",
  "drain",
]) {
  assert.equal(typeof exports[name], "function", `missing fixture export ${name}`);
}

class ExperimentalRuntimeContract {
  constructor(wasmExports) {
    this.exports = wasmExports;
    this.invalidationObservers = new Set();
    this.batchObservers = new Set();
    this.observerErrors = [];
  }

  observeWork() {
    // This is the proposed non-destructive observation contract. It reads
    // authoritative Rust/WASM state and performs no queue operation.
    return Object.freeze({
      hasPendingWork: this.exports.has_pending_work() === 1,
      batchDepth: this.exports.batch_depth(),
    });
  }

  onInvalidation(observer) {
    assert.equal(typeof observer, "function");
    this.invalidationObservers.add(observer);
    return () => this.invalidationObservers.delete(observer);
  }

  onBatchEligible(observer) {
    assert.equal(typeof observer, "function");
    this.batchObservers.add(observer);
    return () => this.batchObservers.delete(observer);
  }

  notify(observers, event) {
    for (const observer of observers) {
      try {
        observer(event);
      } catch (error) {
        // Observer failures do not change an already committed Rust write or
        // successful batch boundary, and do not prevent other observers.
        this.observerErrors.push(error);
      }
    }
  }

  setSignal(value) {
    const changed = this.exports.set_signal(value) === 1;
    if (changed) this.notify(this.invalidationObservers, { kind: "changed-write" });
    return { ok: true, value: changed ? "changed" : "unchanged" };
  }

  beginBatch() {
    return this.exports.begin_batch() === 1
      ? { ok: true }
      : { ok: false, code: "batch_depth_overflow" };
  }

  endBatch() {
    if (this.exports.end_batch() !== 1) return { ok: false, code: "batch_not_active" };
    if (this.exports.batch_depth() === 0) {
      this.notify(this.batchObservers, { kind: "batch-complete" });
    }
    return { ok: true };
  }

  drainForAssertion() {
    return this.exports.drain();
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

scenario("bootstrap work is observable before registration", () => {
  exports.bootstrap_work();
  const runtime = new ExperimentalRuntimeContract(exports);
  assert.deepEqual(runtime.observeWork(), { hasPendingWork: true, batchDepth: 0 });
  let notified = 0;
  const unsubscribe = runtime.onInvalidation(() => { notified += 1; });
  assert.equal(notified, 0);
  assert.deepEqual(runtime.observeWork(), { hasPendingWork: true, batchDepth: 0 });
  assert.equal(exports.dirty(), 1);
  assert.equal(runtime.drainForAssertion(), 1);
  assert.equal(unsubscribe(), true);
});

scenario("changed writes notify, unchanged writes do not, and observers isolate errors", () => {
  const runtime = new ExperimentalRuntimeContract(exports);
  const events = [];
  const unsubscribe = runtime.onInvalidation((event) => { events.push(event.kind); });
  runtime.onInvalidation(() => { throw new Error("observer failure"); });
  assert.deepEqual(runtime.setSignal(1), { ok: true, value: "changed" });
  assert.deepEqual(runtime.setSignal(1), { ok: true, value: "unchanged" });
  assert.deepEqual(events, ["changed-write"]);
  assert.equal(runtime.observerErrors.length, 1);
  assert.equal(unsubscribe(), true);
  assert.deepEqual(runtime.setSignal(2), { ok: true, value: "changed" });
  assert.deepEqual(events, ["changed-write"]);
  assert.equal(runtime.drainForAssertion(), 1);
});

scenario("nested batches expose authoritative depth and notify only at the outer boundary", () => {
  const runtime = new ExperimentalRuntimeContract(exports);
  const batchEvents = [];
  const unsubscribe = runtime.onBatchEligible((event) => { batchEvents.push(event.kind); });
  assert.deepEqual(runtime.beginBatch(), { ok: true });
  assert.deepEqual(runtime.beginBatch(), { ok: true });
  runtime.setSignal(3);
  runtime.setSignal(4);
  assert.deepEqual(runtime.observeWork(), { hasPendingWork: true, batchDepth: 2 });
  assert.deepEqual(runtime.observeWork(), { hasPendingWork: true, batchDepth: 2 });
  assert.deepEqual(batchEvents, []);
  assert.deepEqual(runtime.endBatch(), { ok: true });
  assert.deepEqual(runtime.observeWork(), { hasPendingWork: true, batchDepth: 1 });
  assert.deepEqual(batchEvents, []);
  assert.deepEqual(runtime.endBatch(), { ok: true });
  assert.deepEqual(batchEvents, ["batch-complete"]);
  assert.deepEqual(runtime.observeWork(), { hasPendingWork: true, batchDepth: 0 });
  assert.equal(unsubscribe(), true);
  assert.equal(runtime.drainForAssertion(), 1);
});

scenario("invalid batch completion is structured and emits no eligibility notification", () => {
  const runtime = new ExperimentalRuntimeContract(exports);
  let notifications = 0;
  runtime.onBatchEligible(() => { notifications += 1; });
  assert.deepEqual(runtime.endBatch(), { ok: false, code: "batch_not_active" });
  assert.equal(notifications, 0);
  assert.deepEqual(runtime.observeWork(), { hasPendingWork: false, batchDepth: 0 });
});

scenario("observation is non-destructive for pending work and dirty state", () => {
  const runtime = new ExperimentalRuntimeContract(exports);
  runtime.setSignal(5);
  const before = runtime.observeWork();
  const repeated = runtime.observeWork();
  assert.deepEqual(before, { hasPendingWork: true, batchDepth: 0 });
  assert.deepEqual(repeated, before);
  assert.equal(exports.dirty(), 1);
  assert.equal(runtime.drainForAssertion(), 1);
  assert.deepEqual(runtime.observeWork(), { hasPendingWork: false, batchDepth: 0 });
  assert.equal(exports.dirty(), 0);
});

const failed = scenarios.filter((entry) => entry.status === "failed");
const report = {
  schemaVersion: 1,
  status: failed.length === 0 ? "passed" : "failed",
  kind: "m5.1-experimental-rust-wasm-typescript-contract",
  productionChanges: false,
  wasmFixture: "standalone rustc wasm32-unknown-unknown fixture",
  scenarios,
  limitations: [
    "The fixture is not ruseact-core and does not validate the production ABI implementation.",
    "The adapter is test-only and is not exported by packages/ruseact.",
    "Production notification and observation contracts remain unimplemented pending M5.2 approval.",
  ],
};

console.log(JSON.stringify(report, null, 2));
if (failed.length > 0) process.exitCode = 1;
