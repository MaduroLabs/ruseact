import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// M5.1 F08 deliberately builds a temporary copy of the reviewed Ruseact
// sources. Once M5.2 production observation exists, the historical experiment
// remains pinned to the M5.1 merge baseline so its evidence stays reproducible.
// The copy receives only test-only observation exports and a test-only
// TypeScript notification adapter. No production source or ABI is changed by
// this probe.

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const targetRoot = join(repositoryRoot, "target");
mkdirSync(targetRoot, { recursive: true });
const workDir = mkdtempSync(join(targetRoot, "m5.1-actual-contract-"));
const bindgenDirectory = join(workDir, "bindgen");
const runtimeDirectory = join(workDir, "runtime");
const historicalBaseline = process.env.RUSEACT_M5_1_HISTORICAL_BASELINE ??
  "6a7267816ff7cb12dbb9456e2398a808af214e70";

function gitShow(relativePath) {
  return execFileSync("git", ["show", `${historicalBaseline}:${relativePath}`], {
    cwd: repositoryRoot,
  });
}

function copyBaselineFile(relativePath) {
  const destination = join(workDir, relativePath);
  mkdirSync(resolve(destination, ".."), { recursive: true });
  writeFileSync(destination, gitShow(relativePath));
}

function copyBaselineDirectory(directory) {
  const paths = execFileSync(
    "git",
    ["ls-tree", "-r", "--name-only", historicalBaseline, "--", directory],
    { cwd: repositoryRoot, encoding: "utf8" },
  ).trim();
  if (paths.length === 0) throw new Error(`historical baseline has no ${directory} files`);
  for (const relativePath of paths.split("\n")) {
    copyBaselineFile(relativePath);
  }
}

function patchOnce(relativePath, marker, replacement) {
  const file = join(workDir, relativePath);
  const source = readFileSync(file, "utf8");
  const occurrences = source.split(marker).length - 1;
  assert.equal(occurrences, 1, `${relativePath}: expected one patch marker, found ${occurrences}`);
  writeFileSync(file, source.replace(marker, replacement));
}

function prepareWorkspace() {
  for (const entry of [
    "Cargo.toml",
    "Cargo.lock",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.json",
  ]) {
    copyBaselineFile(entry);
  }
  for (const directory of ["crates", "packages"]) {
    copyBaselineDirectory(directory);
  }

  patchOnce(
    "crates/ruseact-core/src/lib.rs",
    "    /// Begins an explicit batch.\n    ///\n    /// Dirty propagation still occurs for each changed signal, but pending\n    /// computation IDs cannot be drained until the outermost matching\n    /// [`Self::end_batch`] completes.\n    pub fn begin_batch(&mut self) -> Result<(), BatchError> {\n",
    "    /// Returns whether authoritative pending work exists without consuming it.\n    /// This method is added only to the temporary F08 validation copy.\n    pub const fn has_pending_work(&self) -> bool {\n        !self.pending_computations.is_empty()\n    }\n\n    /// Returns authoritative nested batch depth for the temporary F08 copy.\n    pub const fn batch_depth(&self) -> usize {\n        self.batch_depth\n    }\n\n    /// Begins an explicit batch.\n    ///\n    /// Dirty propagation still occurs for each changed signal, but pending\n    /// computation IDs cannot be drained until the outermost matching\n    /// end_batch completes.\n    pub fn begin_batch(&mut self) -> Result<(), BatchError> {\n",
  );

  patchOnce(
    "crates/ruseact-wasm/src/lib.rs",
    "    #[cfg(target_arch = \"wasm32\")]\n    pub fn create_signal(&mut self, value: JsValue)",
    `    /// Test-only observation extension for the isolated M5.1 F08 copy.\n    /// Returns [has_pending_work, batch_depth] from the actual graph.\n    #[cfg(target_arch = "wasm32")]\n    pub fn experimental_work_state(&self) -> Result<Uint32Array, JsValue> {\n        self.ensure_active("experimental_work_state")\n            .map_err(BridgeError::to_js)?;\n        let graph = self\n            .graph\n            .as_ref()\n            .ok_or(BridgeError::simple("disposed_instance", "experimental_work_state"))\n            .map_err(BridgeError::to_js)?;\n        let values = [u32::from(graph.has_pending_work()), graph.batch_depth() as u32];\n        Ok(Uint32Array::from(values.as_slice()))\n    }\n\n    #[cfg(target_arch = "wasm32")]\n    pub fn create_signal(&mut self, value: JsValue)`,
  );

  patchOnce(
    "packages/ruseact/src/wasm.ts",
    "  drain_pending_computations(): unknown;\n",
    "  drain_pending_computations(): unknown;\n  experimental_work_state(): unknown;\n",
  );
  patchOnce(
    "packages/ruseact/src/wasm.ts",
    '  "drain_pending_computations",\n',
    '  "drain_pending_computations",\n  "experimental_work_state",\n',
  );
  patchOnce(
    "packages/ruseact/src/runtime.ts",
    "  dispose(): CoreResult<void> {\n",
    `  experimentalObserveWork(): CoreResult<{ readonly hasPendingWork: boolean; readonly batchDepth: number }> {\n    if (this.disposed) {\n      return failure(makeError("disposed_instance", "experimental_work_state"));\n    }\n    const result = callBridge("experimental_work_state", () =>\n      this.bridge.experimental_work_state(),\n    );\n    if (!result.ok) {\n      return result;\n    }\n    if (!isUint32Array(result.value) || result.value.length !== 2 ||\n      (result.value[0] !== 0 && result.value[0] !== 1)) {\n      return failure(makeError("internal_invariant", "experimental_work_state", { kind: "internal" }));\n    }\n    return success({\n      hasPendingWork: result.value[0] === 1,\n      batchDepth: result.value[1],\n    });\n  }\n\n  dispose(): CoreResult<void> {\n`,
  );
}

function run(command, args, cwd) {
  execFileSync(command, args, { cwd, stdio: "inherit" });
}

function compileRuntime() {
  run(
    "node",
    [
      join(repositoryRoot, "node_modules/typescript/bin/tsc"),
      "--target", "ES2022",
      "--module", "NodeNext",
      "--moduleResolution", "NodeNext",
      "--strict",
      "--skipLibCheck",
      "--declaration", "false",
      "--noEmit", "false",
      "--outDir", runtimeDirectory,
      "packages/ruseact/src/index.ts",
    ],
    workDir,
  );
  writeFileSync(join(runtimeDirectory, "package.json"), '{"type":"module"}\n');
}

function successful(result, operation) {
  assert.equal(result.ok, true, `${operation}: ${JSON.stringify(result)}`);
  return result.value;
}

function makeExperimentalRuntime(core) {
  const invalidationObservers = new Set();
  const batchObservers = new Set();
  const observerErrors = [];

  function notify(observers, event) {
    for (const observer of observers) {
      try {
        observer(event);
      } catch (error) {
        observerErrors.push(error);
      }
    }
  }

  const runtime = {
    observerErrors,
    onInvalidation(observer) {
      assert.equal(typeof observer, "function");
      invalidationObservers.add(observer);
      return () => invalidationObservers.delete(observer);
    },
    onBatchEligible(observer) {
      assert.equal(typeof observer, "function");
      batchObservers.add(observer);
      return () => batchObservers.delete(observer);
    },
    observeWork() {
      return successful(core.experimentalObserveWork(), "experimentalObserveWork");
    },
    createSignal: (value) => core.createSignal(value),
    get: (signal) => core.get(signal),
    createComputation: () => core.createComputation(),
    disposeComputation: (computation) => core.disposeComputation(computation),
    subscribe: (signal, computation) => core.subscribe(signal, computation),
    unsubscribe: (signal, computation) => core.unsubscribe(signal, computation),
    replaceDependencies: (computation, dependencies) =>
      core.replaceDependencies(computation, dependencies),
    drainPendingComputations: () => core.drainPendingComputations(),
    disposeSignal: (signal) => core.disposeSignal(signal),
    dispose: () => core.dispose(),
    set(signal, value) {
      const result = core.set(signal, value);
      if (result.ok && result.value === "changed") {
        notify(invalidationObservers, { kind: "changed-write" });
      }
      return result;
    },
    beginBatch() {
      return core.beginBatch();
    },
    endBatch() {
      const result = core.endBatch();
      if (result.ok && runtime.observeWork().batchDepth === 0) {
        notify(batchObservers, { kind: "batch-complete" });
      }
      return result;
    },
  };
  return runtime;
}

const scenarios = [];
async function scenario(name, runScenario) {
  try {
    await runScenario();
    scenarios.push({ name, status: "passed" });
  } catch (error) {
    scenarios.push({
      name,
      status: "failed",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

let runtimeModule;
let wasmModule;

async function withRuntime(runScenario) {
  const created = await runtimeModule.createReactiveCore(() => wasmModule);
  const core = successful(created, "createReactiveCore");
  const runtime = makeExperimentalRuntime(core);
  try {
    await runScenario(runtime);
  } finally {
    const disposed = runtime.dispose();
    assert.equal(disposed.ok, true, `dispose: ${JSON.stringify(disposed)}`);
  }
}

try {
  prepareWorkspace();
  run("cargo", ["build", "-p", "ruseact-wasm", "--target", "wasm32-unknown-unknown", "--release", "--locked"], workDir);
  mkdirSync(bindgenDirectory, { recursive: true });
  run(
    "wasm-bindgen",
    [
      join(workDir, "target/wasm32-unknown-unknown/release/ruseact_wasm.wasm"),
      "--target", "nodejs",
      "--out-dir", bindgenDirectory,
    ],
    workDir,
  );
  compileRuntime();
  runtimeModule = await import(pathToFileURL(join(runtimeDirectory, "index.js")).href);
  wasmModule = await import(pathToFileURL(join(bindgenDirectory, "ruseact_wasm.js")).href);

  await scenario("actual stack observes bootstrap work before observer registration", async () => {
    await withRuntime(async (runtime) => {
      const signal = successful(runtime.createSignal(0), "createSignal");
      const computation = successful(runtime.createComputation(), "createComputation");
      successful(runtime.subscribe(signal, computation), "subscribe");
      successful(runtime.set(signal, 1), "set");
      const before = runtime.observeWork();
      const unsubscribe = runtime.onInvalidation(() => { throw new Error("observer failure"); });
      assert.deepEqual(runtime.observeWork(), before);
      assert.deepEqual(before, { hasPendingWork: true, batchDepth: 0 });
      assert.equal(runtime.observerErrors.length, 0);
      assert.deepEqual(successful(runtime.drainPendingComputations(), "drain"), [computation]);
      assert.equal(unsubscribe(), true);
    });
  });

  await scenario("actual stack validates changed writes, no-subscriber writes, and deduplication", async () => {
    await withRuntime(async (runtime) => {
      const signal = successful(runtime.createSignal(0), "createSignal");
      const unobserved = successful(runtime.createSignal(0), "createUnobservedSignal");
      const first = successful(runtime.createComputation(), "createComputation");
      const second = successful(runtime.createComputation(), "createComputation");
      successful(runtime.subscribe(signal, first), "subscribe first");
      successful(runtime.subscribe(signal, second), "subscribe second");
      let notifications = 0;
      runtime.onInvalidation(() => { notifications += 1; });
      runtime.onInvalidation(() => { throw new Error("observer failure"); });
      assert.equal(successful(runtime.set(unobserved, 1), "unobserved write"), "changed");
      assert.equal(runtime.observeWork().hasPendingWork, false);
      assert.deepEqual(successful(runtime.drainPendingComputations(), "unobserved drain"), []);
      assert.equal(successful(runtime.set(signal, 1), "changed write"), "changed");
      assert.equal(successful(runtime.set(signal, 1), "unchanged write"), "unchanged");
      assert.equal(successful(runtime.set(signal, 2), "second changed write"), "changed");
      assert.equal(notifications, 3);
      assert.equal(runtime.observerErrors.length, 3);
      assert.deepEqual(successful(runtime.drainPendingComputations(), "deduplicated drain"), [first, second]);
      assert.deepEqual(runtime.observeWork(), { hasPendingWork: false, batchDepth: 0 });
    });
  });

  await scenario("actual stack preserves nested batch depth and outer completion notification", async () => {
    await withRuntime(async (runtime) => {
      const signal = successful(runtime.createSignal(false), "createSignal");
      const computation = successful(runtime.createComputation(), "createComputation");
      successful(runtime.subscribe(signal, computation), "subscribe");
      const events = [];
      runtime.onBatchEligible((event) => { events.push(event.kind); });
      assert.equal(runtime.beginBatch().ok, true);
      assert.equal(runtime.beginBatch().ok, true);
      successful(runtime.set(signal, true), "batched write");
      assert.deepEqual(runtime.observeWork(), { hasPendingWork: true, batchDepth: 2 });
      assert.deepEqual(successful(runtime.drainPendingComputations(), "active batch drain"), []);
      assert.equal(runtime.endBatch().ok, true);
      assert.deepEqual(runtime.observeWork(), { hasPendingWork: true, batchDepth: 1 });
      assert.deepEqual(events, []);
      assert.equal(runtime.endBatch().ok, true);
      assert.deepEqual(events, ["batch-complete"]);
      assert.deepEqual(successful(runtime.drainPendingComputations(), "outer drain"), [computation]);
      assert.deepEqual(runtime.endBatch(), { ok: false, error: { kind: "operational", code: "batch_not_active", operation: "end_batch" } });
      assert.deepEqual(events, ["batch-complete"]);
    });
  });

  await scenario("actual stack retains disposal and repeated observation semantics", async () => {
    await withRuntime(async (runtime) => {
      const signal = successful(runtime.createSignal(0), "createSignal");
      const first = successful(runtime.createComputation(), "first computation");
      successful(runtime.subscribe(signal, first), "subscribe first");
      successful(runtime.set(signal, 1), "set first");
      assert.deepEqual(runtime.observeWork(), { hasPendingWork: true, batchDepth: 0 });
      assert.deepEqual(runtime.observeWork(), { hasPendingWork: true, batchDepth: 0 });
      successful(runtime.disposeComputation(first), "dispose first");
      assert.deepEqual(runtime.observeWork(), { hasPendingWork: false, batchDepth: 0 });
      assert.deepEqual(successful(runtime.drainPendingComputations(), "drain disposed"), []);
      const replacement = successful(runtime.createComputation(), "replacement computation");
      successful(runtime.subscribe(signal, replacement), "subscribe replacement");
      successful(runtime.set(signal, 2), "set replacement");
      assert.deepEqual(successful(runtime.drainPendingComputations(), "drain replacement"), [replacement]);
      assert.notEqual(replacement, first);
    });
  });

  await scenario("actual stack isolates observer registration, removal, and instances", async () => {
    await withRuntime(async (firstRuntime) => {
      await withRuntime(async (secondRuntime) => {
        const firstSignal = successful(firstRuntime.createSignal(0), "first signal");
        const firstComputation = successful(firstRuntime.createComputation(), "first computation");
        successful(firstRuntime.subscribe(firstSignal, firstComputation), "first subscribe");
        const secondSignal = successful(secondRuntime.createSignal(0), "second signal");
        let firstEvents = 0;
        const remove = firstRuntime.onInvalidation(() => { firstEvents += 1; });
        assert.equal(successful(firstRuntime.set(firstSignal, 1), "first set"), "changed");
        assert.equal(firstEvents, 1);
        assert.equal(remove(), true);
        successful(firstRuntime.set(firstSignal, 2), "second set");
        assert.equal(firstEvents, 1);
        const foreign = secondRuntime.set(firstSignal, 1);
        assert.equal(foreign.ok, false);
        assert.equal(foreign.error.code, "foreign_instance");
        const foreignSubscribe = secondRuntime.subscribe(secondSignal, firstComputation);
        assert.equal(foreignSubscribe.ok, false);
        assert.equal(foreignSubscribe.error.code, "foreign_instance");
      });
    });
  });

  const failed = scenarios.filter((entry) => entry.status === "failed");
  const report = {
    schemaVersion: 1,
    status: failed.length === 0 ? "passed" : "failed",
    kind: "m5.1-actual-ruseact-rust-wasm-typescript-contract",
    productionChanges: false,
    historicalBaseline,
    source: "temporary copy of the actual M5.1 merge baseline core, bridge, and TypeScript runtime",
    experimentalChanges: [
      "ReactiveGraph read-only has_pending_work and batch_depth methods in the temporary copy",
      "WasmCore experimental_work_state() export in the temporary copy",
      "TypeScript runtime experimentalObserveWork() adapter method in the temporary copy",
      "test-only notification observer adapter around actual runtime writes and batch completion",
    ],
    scenarioCount: scenarios.length,
    scenarios,
    limitations: [
      "The copied sources are intentionally pinned to the M5.1 merge baseline, not the current M5.2 production tree.",
      "The observation export and notification adapter are isolated historical validation code, not production APIs.",
      "This probe does not implement an automatic scheduler or claim M5.2 scheduler integration.",
    ],
  };
  console.log(JSON.stringify(report, null, 2));
  if (failed.length > 0) process.exitCode = 1;
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
