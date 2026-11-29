import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// This probe uses the real generated WASM module and the real TypeScript
// runtime. It intentionally demonstrates the current M5 boundary: writes and
// batch gating are observable, while notification and non-destructive work
// observation are not yet public contracts.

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

try {
  compileRuntime();
  const runtimeModule = await import(pathToFileURL(path.join(outputDirectory, "index.js")).href);
  const wasmModule = await import(pathToFileURL(wasmPath).href);
  const created = await runtimeModule.createReactiveCore(() => wasmModule);
  const runtime = value(created, "createReactiveCore");
  const prototypeNames = new Set([
    ...Object.keys(runtime),
    ...Object.getOwnPropertyNames(Object.getPrototypeOf(runtime)),
  ]);

  // The absence of these names is evidence of the current unsupported
  // notification/observation contract, not a recommendation to add them here.
  assert.equal(prototypeNames.has("onInvalidation"), false);
  assert.equal(prototypeNames.has("observePending"), false);
  assert.equal(prototypeNames.has("batchDepth"), false);

  const signal = value(runtime.createSignal(0), "createSignal");
  const unobserved = value(runtime.createSignal(0), "createUnobservedSignal");
  const computation = value(runtime.createComputation(), "createComputation");
  value(runtime.subscribe(signal, computation), "subscribe");

  assert.equal(value(runtime.set(unobserved, 1), "unchanged-subscriber-free-write"), "changed");
  assert.deepEqual(value(runtime.drainPendingComputations(), "drain-subscriber-free-write"), []);

  assert.equal(value(runtime.set(signal, 1), "changed-write"), "changed");
  assert.deepEqual(value(runtime.drainPendingComputations(), "drain-changed-write"), [computation]);
  assert.deepEqual(value(runtime.drainPendingComputations(), "second-drain"), []);

  value(runtime.beginBatch(), "beginBatch");
  assert.equal(value(runtime.set(signal, 2), "batched-write"), "changed");
  assert.deepEqual(value(runtime.drainPendingComputations(), "drain-inside-batch"), []);
  value(runtime.endBatch(), "endBatch");
  assert.deepEqual(value(runtime.drainPendingComputations(), "drain-after-batch"), [computation]);

  assert.equal(value(runtime.set(signal, 3), "first-repeated-write"), "changed");
  assert.equal(value(runtime.set(signal, 4), "second-repeated-write"), "changed");
  assert.deepEqual(value(runtime.drainPendingComputations(), "drain-repeated-writes"), [computation]);

  const report = {
    schemaVersion: 1,
    status: "passed",
    stack: "real generated wasm-bindgen Node module plus compiled packages/ruseact runtime",
    observations: {
      changedWriteResult: "changed",
      unchangedSubscriberFreeWriteDoesNotQueue: true,
      activeBatchDrainIsEmptyWithoutConsumption: true,
      postBatchDrainReturnsPendingIdentity: true,
      repeatedWritesAreDeduplicated: true,
      secondDrainIsEmpty: true,
      notificationSurfaceExposed: false,
      nonDestructivePendingObservationExposed: false,
      authoritativeBatchDepthExposed: false,
      destructiveDrainDemonstrated: true,
    },
    limitations: [
      "This probe cannot validate a notification contract that is not exposed.",
      "It does not implement a scheduler or inspect private Rust state.",
      "Renderer coordinator behavior remains covered by existing hosted Chromium suites, not this Node probe.",
    ],
  };
  console.log(JSON.stringify(report, null, 2));
  value(runtime.dispose(), "dispose");
} finally {
  rmSync(outputDirectory, { recursive: true, force: true });
}
