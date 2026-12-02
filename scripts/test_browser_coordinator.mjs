import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createReadStream, cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bindingDirectory = process.env.RUSEACT_BROWSER_BINDGEN_OUT;
if (bindingDirectory === undefined) {
  throw new Error("RUSEACT_BROWSER_BINDGEN_OUT must point to --target web wasm-bindgen output");
}
for (const file of ["ruseact_wasm.js", "ruseact_wasm_bg.wasm"]) {
  if (!existsSync(path.join(bindingDirectory, file))) {
    throw new Error(`missing browser binding output: ${path.join(bindingDirectory, file)}`);
  }
}

function findBrowser() {
  const candidates = [
    process.env.RUSEACT_BROWSER,
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
  ].filter((candidate) => candidate !== undefined);
  for (const candidate of candidates) {
    const result = spawnSync(candidate, ["--version"], { encoding: "utf8" });
    if (result.status === 0) return { command: candidate, version: result.stdout.trim() };
  }
  throw new Error(`no supported Chromium executable found; tried ${candidates.join(", ")}`);
}

function contentType(filePath) {
  if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (filePath.endsWith(".wasm")) return "application/wasm";
  return "application/octet-stream";
}

function runBrowser(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, 60000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        resolve({ error, signal: null, status: null, stderr, stdout });
      }
    });
    child.on("close", (status, signal) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        resolve({
          error: timedOut ? new Error("browser process timed out") : undefined,
          signal,
          status,
          stderr,
          stdout,
        });
      }
    });
  });
}

function browserPage() {
  return String.raw`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Ruseact M5.3/M5.4 coordinator lifecycle</title>
    <script type="importmap">{"imports":{"ruseact":"./ruseact/src/index.js"}}</script>
  </head>
  <body data-status="pending">
    <p>Running Ruseact M5.3 coordinator checks…</p>
    <script>
      window.__ruseactPublish = (result) => {
        document.body.dataset.status = result.ok ? "passed" : "failed";
        document.body.dataset.testResult = encodeURIComponent(JSON.stringify(result));
        document.body.textContent = result.ok
          ? "Ruseact M5.3/M5.4 coordinator lifecycle tests passed"
          : "Ruseact M5.3/M5.4 coordinator lifecycle tests failed";
      };
      const publishFailure = (message) => {
        if (document.body.dataset.status === "pending") {
          window.__ruseactPublish({ ok: false, checks: [], error: message });
        }
      };
      window.addEventListener("error", (event) => publishFailure(event.error?.message ?? event.message));
      window.addEventListener("unhandledrejection", (event) => publishFailure(String(event.reason)));
      window.setTimeout(() => publishFailure("coordinator watchdog expired"), 30000);
    </script>
    <script type="module">
      const checks = [];
      const check = (condition, name) => {
        if (!condition) throw new Error("check failed: " + name);
        checks.push(name);
      };
      const value = (result, name) => {
        if (result === null || typeof result !== "object" || result.ok !== true) {
          throw new Error(name + " failed: " + JSON.stringify(result));
        }
        checks.push(name);
        return result.value;
      };
      const expectError = (result, code, name) => {
        check(result?.ok === false, name + " returns an error");
        check(result.error.code === code, name + " reports " + code);
      };
      const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
      const microtask = () => Promise.resolve();

      class DeterministicHost {
        constructor() {
          this.microtasks = [];
          this.hostTasks = [];
          this.failNextMicrotask = false;
          this.failNextHostTask = false;
        }

        queueMicrotask(callback) {
          if (this.failNextMicrotask) {
            this.failNextMicrotask = false;
            throw new Error("deterministic microtask scheduling failure");
          }
          this.microtasks.push(callback);
        }

        queueHostTask(callback) {
          if (this.failNextHostTask) {
            this.failNextHostTask = false;
            throw new Error("deterministic host-task scheduling failure");
          }
          this.hostTasks.push(callback);
        }

        runMicrotasks(limit = 64) {
          let count = 0;
          while (this.microtasks.length > 0) {
            if (count++ >= limit) throw new Error("deterministic microtask loop exceeded limit");
            this.microtasks.shift()();
          }
        }

        runOneHostTask() {
          this.runMicrotasks();
          const callback = this.hostTasks.shift();
          if (callback === undefined) return false;
          callback();
          this.runMicrotasks();
          return true;
        }
      }

      function fakeRuntime() {
        let state = { hasPendingWork: false, batchDepth: 0 };
        let status = {
          state: "ready",
          hasPendingInvalidation: false,
          hasPendingBatchCompletion: false,
          hasPendingObserverError: false,
        };
        const observers = {
          invalidation: new Set(),
          batch: new Set(),
          error: new Set(),
        };
        const failures = { work: undefined, status: undefined };
        const result = (value) => ({ ok: true, value });
        const error = (code, operation) => ({
          ok: false,
          error: { kind: "internal", code, operation, resource: "root" },
        });
        const subscription = (set, callback) => ({
          ok: true,
          value: {
            unsubscribe: () => {
              set.delete(callback);
              return result(undefined);
            },
          },
        });
        return {
          setState(next) { state = { ...next }; },
          getState() { return { ...state }; },
          setStatus(next) { status = { ...status, ...next }; },
          failWork(code = "work_observation_failed") { failures.work = code; },
          failStatus(code = "status_observation_failed") { failures.status = code; },
          emitInvalidation() {
            for (const observer of [...observers.invalidation]) observer({ kind: "changed-write" });
          },
          emitBatch() {
            for (const observer of [...observers.batch]) observer({ kind: "outermost-batch-completed" });
          },
          emitError(event) {
            for (const observer of [...observers.error]) observer(event);
          },
          observeWorkState() {
            if (failures.work !== undefined) return error(failures.work, "observe_work_state");
            return result({ ...state });
          },
          observeNotificationStatus() {
            if (failures.status !== undefined) return error(failures.status, "observe_notification_status");
            return result({ ...status });
          },
          resumeNotificationDelivery() { return result(undefined); },
          onInvalidation(callback) { observers.invalidation.add(callback); return subscription(observers.invalidation, callback); },
          onBatchComplete(callback) { observers.batch.add(callback); return subscription(observers.batch, callback); },
          onObserverError(callback) { observers.error.add(callback); return subscription(observers.error, callback); },
        };
      }

      function deterministicCoordinatorChecks(coordinatorModule) {
        const { createRootExecutionCoordinator, measureExecutionDuration, readExecutionTime, startExecutionMeasurement } = coordinatorModule;
        const failures = [];
        const expect = (condition, name) => {
          if (!condition) failures.push(name);
          else checks.push("deterministic: " + name);
        };
        const make = (runtime, host, flush, options = {}) => createRootExecutionCoordinator(
          runtime,
          flush,
          () => true,
          { host, ...options },
        );

        function diagnosticCrossRoot(mode) {
          const host = new DeterministicHost();
          const sourceRuntime = fakeRuntime();
          const targetRuntime = fakeRuntime();
          let targetFlushes = 0;
          let sourceFlushes = 0;
          const notifyTarget = () => {
            targetRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
            targetRuntime.emitInvalidation();
          };
          const target = make(targetRuntime, host, () => {
            targetFlushes += 1;
            targetRuntime.setState({ hasPendingWork: false, batchDepth: 0 });
            return { ok: true, value: { executed: 1, skipped: 0, structural: 0 } };
          });
          const source = make(sourceRuntime, host, () => {
            sourceFlushes += 1;
            if (mode === "budget") {
              sourceRuntime.setState({ hasPendingWork: true, batchDepth: 1 });
              return { ok: true, value: { executed: 1, skipped: 0, structural: 0 } };
            }
            if (mode === "execution") {
              return {
                ok: false,
                error: { kind: "internal", code: "binding_failure", operation: "automatic_flush", resource: "root" },
              };
            }
            sourceRuntime.setState({ hasPendingWork: false, batchDepth: 0 });
            return { ok: true, value: { executed: 1, skipped: 0, structural: 0 } };
          }, {
            continuationBudget: mode === "budget" ? 0 : 3,
            onDiagnostic: notifyTarget,
            onExecutionError: notifyTarget,
          });
          expect(target.activate().ok, "diagnostic target activates for " + mode);
          expect(source.activate().ok, "diagnostic source activates for " + mode);
          if (mode === "budget") {
            sourceRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
            sourceRuntime.emitInvalidation();
            host.runMicrotasks();
            sourceRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
            sourceRuntime.emitBatch();
            host.runOneHostTask();
          } else if (mode === "overflow") {
            sourceRuntime.emitError({ phase: "notification-overflow", error: { code: "notification_overflow" } });
          } else if (mode === "observation") {
            sourceRuntime.failWork();
            sourceRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
            sourceRuntime.emitInvalidation();
          } else if (mode === "scheduling") {
            host.failNextMicrotask = true;
            sourceRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
            sourceRuntime.emitInvalidation();
          } else {
            sourceRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
            sourceRuntime.emitInvalidation();
            host.runMicrotasks();
          }
          const hostBoundary = host.microtasks.length === 0 && host.hostTasks.length === 1;
          if (hostBoundary) host.runOneHostTask();
          source.deactivate();
          target.deactivate();
          return { hostBoundary, targetFlushes, sourceFlushes };
        }

        const bootstrapHost = new DeterministicHost();
        const bootstrapRuntime = fakeRuntime();
        bootstrapRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        let bootstrapFlushes = 0;
        const bootstrap = make(bootstrapRuntime, bootstrapHost, () => {
          bootstrapFlushes += 1;
          bootstrapRuntime.setState({ hasPendingWork: false, batchDepth: 0 });
          return { ok: true, value: { executed: 1, skipped: 0, structural: 0 } };
        });
        expect(bootstrap.activate().ok, "deterministic bootstrap activates");
        expect(bootstrapHost.microtasks.length === 1, "bootstrap schedules existing work");
        bootstrapHost.runMicrotasks();
        expect(bootstrapFlushes === 1 && bootstrap.status === "idle", "bootstrap executes one snapshot");

        const deferredHost = new DeterministicHost();
        const deferredRuntime = fakeRuntime();
        deferredRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        let deferredFlushes = 0;
        const deferred = make(deferredRuntime, deferredHost, () => {
          deferredFlushes += 1;
          deferredRuntime.setState({ hasPendingWork: true, batchDepth: 1 });
          return { ok: true, value: { executed: 1, skipped: 0, structural: 0 } };
        });
        expect(deferred.activate().ok, "deferred coordinator activates");
        deferredHost.runMicrotasks();
        expect(deferredFlushes === 1 && deferredHost.hostTasks.length === 0, "generated work remains gated in a batch");
        deferredRuntime.setState({ hasPendingWork: true, batchDepth: 2 });
        deferredRuntime.emitBatch();
        expect(deferredHost.hostTasks.length === 0, "inner batch completion does not wake work");
        deferredRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        deferredRuntime.emitBatch();
        expect(deferredHost.hostTasks.length === 1 && deferredHost.microtasks.length === 0, "outer completion preserves host-task intent");
        deferredRuntime.setState({ hasPendingWork: false, batchDepth: 0 });
        deferredHost.runOneHostTask();
        expect(deferredFlushes === 1 && deferred.continuationCount === 0, "empty host callback consumes no continuation budget (flushes=" + deferredFlushes + ", count=" + deferred.continuationCount + ")");
        deferred.deactivate();

        const budgetHost = new DeterministicHost();
        const budgetRuntime = fakeRuntime();
        budgetRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        const budgetDiagnostics = [];
        let budgetFlushes = 0;
        const budget = make(budgetRuntime, budgetHost, () => {
          budgetFlushes += 1;
          budgetRuntime.setState({ hasPendingWork: true, batchDepth: 1 });
          return { ok: true, value: { executed: 1, skipped: 0, structural: 0 } };
        }, { continuationBudget: 0, onDiagnostic: (diagnostic) => budgetDiagnostics.push(diagnostic) });
        expect(budget.activate().ok, "budget coordinator activates");
        budgetHost.runMicrotasks();
        budgetRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        budgetRuntime.emitBatch();
        expect(budgetHost.hostTasks.length === 1, "eligible continuation is queued (hostTasks=" + budgetHost.hostTasks.length + ", status=" + budget.status + ")");
        budgetHost.runOneHostTask();
        expect(budget.status === "paused", "budget exhaustion pauses coordinator");
        expect(budgetFlushes === 1, "budget exhaustion does not execute an extra snapshot (flushes=" + budgetFlushes + ")");
        expect(budgetDiagnostics.some((diagnostic) => diagnostic.code === "continuation_budget_exhausted" && diagnostic.pendingWork === true), "budget diagnostic reports authoritative pending work");
        expect(budgetRuntime.getState().hasPendingWork, "budget exhaustion preserves authoritative work");

        const resetHost = new DeterministicHost();
        const resetRuntime = fakeRuntime();
        resetRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        let resetFlushes = 0;
        const reset = make(resetRuntime, resetHost, () => {
          resetFlushes += 1;
          if (resetFlushes === 1) {
            resetRuntime.setState({ hasPendingWork: true, batchDepth: 1 });
          } else {
            resetRuntime.setState({ hasPendingWork: false, batchDepth: 1 });
          }
          return { ok: true, value: { executed: 1, skipped: 0, structural: 0 } };
        });
        expect(reset.activate().ok, "reset-boundary coordinator activates");
        resetHost.runMicrotasks();
        resetRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        resetRuntime.emitBatch();
        resetHost.runOneHostTask();
        expect(resetFlushes === 2 && reset.continuationCount === 1, "generated continuation increments the guard");
        resetRuntime.setState({ hasPendingWork: false, batchDepth: 1 });
        reset.beforeManualFlush();
        reset.afterManualFlush({ ok: true, value: { executed: 0, skipped: 0, structural: 0 } });
        expect(reset.continuationCount === 1, "batch-gated manual no-op does not reset the guard");
        resetRuntime.setState({ hasPendingWork: false, batchDepth: 0 });
        resetRuntime.emitInvalidation();
        expect(reset.continuationCount === 0 && reset.status === "idle", "authoritative external quiescence resets obsolete accounting");
        resetRuntime.setState({ hasPendingWork: false, batchDepth: 0 });
        resetRuntime.emitBatch();
        expect(reset.continuationCount === 0 && reset.status === "idle", "empty outermost completion remains quiescent");
        reset.deactivate();

        const manualChainHost = new DeterministicHost();
        const manualChainRuntime = fakeRuntime();
        manualChainRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        let manualChainFlushes = 0;
        let manualChainWasRunning = false;
        let manualChain;
        const manualChainFlush = () => {
          manualChainFlushes += 1;
          manualChainWasRunning = manualChainWasRunning || (manualChain.isExecuting() && manualChain.status === "running");
          manualChainRuntime.setState({ hasPendingWork: false, batchDepth: 0 });
          manualChainRuntime.emitInvalidation();
          manualChainRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
          manualChainRuntime.emitInvalidation();
          return { ok: true, value: { executed: 1, skipped: 0, structural: 0 } };
        };
        manualChain = make(manualChainRuntime, manualChainHost, manualChainFlush, { continuationBudget: 1 });
        expect(manualChain.activate().ok, "manual execution-chain coordinator activates");
        manualChain.beforeManualFlush();
        manualChain.afterManualFlush(manualChainFlush());
        manualChainHost.runMicrotasks();
        manualChainHost.runOneHostTask();
        expect(manualChainWasRunning, "manual snapshot remains running during transient quiescence");
        expect(manualChain.continuationCount === 1, "manual snapshot preserves continuation accounting");
        manualChainHost.runOneHostTask();
        expect(manualChain.status === "paused" && manualChain.continuationCount === 1, "manual generated work cannot bypass the continuation budget");
        expect(manualChainRuntime.getState().hasPendingWork, "manual safety boundary preserves authoritative work");
        manualChain.deactivate();

        const obsoleteHost = new DeterministicHost();
        const obsoleteRuntime = fakeRuntime();
        obsoleteRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        let obsoleteFlushes = 0;
        const obsolete = make(obsoleteRuntime, obsoleteHost, () => {
          obsoleteFlushes += 1;
          obsoleteRuntime.setState(obsoleteFlushes === 1
            ? { hasPendingWork: true, batchDepth: 1 }
            : { hasPendingWork: false, batchDepth: 0 });
          return { ok: true, value: { executed: 1, skipped: 0, structural: 0 } };
        });
        expect(obsolete.activate().ok, "obsolete-request coordinator activates");
        obsoleteHost.runMicrotasks();
        obsoleteRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        obsoleteRuntime.emitBatch();
        expect(obsoleteHost.hostTasks.length === 1 && obsolete.scheduledRequest === "host-task", "generated continuation is outstanding before quiescence");
        obsoleteRuntime.setState({ hasPendingWork: false, batchDepth: 0 });
        obsoleteRuntime.emitInvalidation();
        expect(obsolete.scheduledRequest === undefined && obsolete.status === "idle", "confirmed quiescence invalidates the obsolete request");
        obsoleteRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        obsoleteRuntime.emitInvalidation();
        expect(obsoleteHost.microtasks.length === 1 && obsolete.scheduledRequest === "microtask", "new external work starts with an initial microtask");
        obsoleteHost.runMicrotasks();
        expect(obsoleteFlushes === 2 && obsolete.status === "idle", "stale host callback cannot execute or clear the new chain");
        obsoleteHost.runOneHostTask();
        expect(obsoleteFlushes === 2 && obsolete.status === "idle", "obsolete host callback remains inert after replacement");
        obsolete.deactivate();

        const freshHost = new DeterministicHost();
        const freshRuntime = fakeRuntime();
        freshRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        let freshFlushes = 0;
        const fresh = make(freshRuntime, freshHost, () => {
          freshFlushes += 1;
          if (freshFlushes === 1) {
            freshRuntime.setState({ hasPendingWork: true, batchDepth: 1 });
          } else {
            freshRuntime.setState({ hasPendingWork: false, batchDepth: 0 });
          }
          return { ok: true, value: { executed: 1, skipped: 0, structural: 0 } };
        }, { continuationBudget: 1 });
        expect(fresh.activate().ok, "fresh-budget coordinator activates");
        freshHost.runMicrotasks();
        freshRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        freshRuntime.emitBatch();
        freshHost.runOneHostTask();
        expect(freshFlushes === 2 && fresh.status === "idle", "independent chain receives a fresh continuation budget");
        fresh.deactivate();

        const failureHost = new DeterministicHost();
        const failureRuntime = fakeRuntime();
        failureRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        const failureDiagnostics = [];
        const failure = make(failureRuntime, failureHost, () => ({ ok: true, value: { executed: 0, skipped: 0, structural: 0 } }), {
          onDiagnostic: (diagnostic) => failureDiagnostics.push({ diagnostic, status: failure.status }),
        });
        failureHost.failNextMicrotask = true;
        const failedActivation = failure.activate();
        expect(failedActivation.ok && failure.status === "paused", "host scheduling failure pauses activation");
        expect(failureDiagnostics.length > 0 && failureDiagnostics[0].status === "paused", "diagnostic sees settled paused state");
        failureHost.failNextMicrotask = true;
        const recovery = failure.resume();
        expect(recovery.ok === false && recovery.error.code === "coordinator_schedule_failed", "resume reports scheduling failure");

        const hostFailureHost = new DeterministicHost();
        const hostFailureRuntime = fakeRuntime();
        hostFailureRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        const hostFailureDiagnostics = [];
        let hostFailureFlushes = 0;
        const hostFailure = make(hostFailureRuntime, hostFailureHost, () => {
          hostFailureFlushes += 1;
          hostFailureRuntime.setState({ hasPendingWork: true, batchDepth: 1 });
          return { ok: true, value: { executed: 1, skipped: 0, structural: 0 } };
        }, { onDiagnostic: (diagnostic) => hostFailureDiagnostics.push(diagnostic) });
        expect(hostFailure.activate().ok, "host-failure coordinator activates");
        hostFailureHost.runMicrotasks();
        hostFailureRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        hostFailureHost.failNextHostTask = true;
        hostFailureRuntime.emitBatch();
        expect(hostFailureFlushes === 1 && hostFailure.status === "paused" && hostFailureDiagnostics.some((diagnostic) => diagnostic.code === "coordinator_schedule_failed"), "host-task scheduling failure pauses safely");

        const activeOverflowHost = new DeterministicHost();
        const activeOverflowRuntime = fakeRuntime();
        const activeOverflowDiagnostics = [];
        const activeOverflow = make(activeOverflowRuntime, activeOverflowHost, () => ({ ok: true, value: { executed: 0, skipped: 0, structural: 0 } }), {
          onDiagnostic: (diagnostic) => activeOverflowDiagnostics.push(diagnostic),
        });
        expect(activeOverflow.activate().ok, "active-overflow coordinator activates");
        activeOverflowRuntime.setStatus({ state: "overflowed" });
        activeOverflowRuntime.emitError({ phase: "notification-overflow", error: { code: "notification_overflow", source: "mixed" } });
        expect(activeOverflow.status === "paused" && activeOverflowDiagnostics.some((diagnostic) => diagnostic.code === "notification_overflow"), "active notification overflow pauses coordination");

        for (const mode of ["budget", "overflow", "observation", "scheduling", "execution"]) {
          const evidence = diagnosticCrossRoot(mode);
          expect(evidence.hostBoundary && evidence.targetFlushes === 1, "" + mode + " diagnostics preserve host-task cross-root delivery");
        }

        const statusHost = new DeterministicHost();
        const statusRuntime = fakeRuntime();
        const statusDiagnostics = [];
        const status = make(statusRuntime, statusHost, () => ({ ok: true, value: { executed: 0, skipped: 0, structural: 0 } }), {
          onDiagnostic: (diagnostic) => statusDiagnostics.push({ diagnostic, status: status.status }),
        });
        statusRuntime.failStatus();
        const failedStatusActivation = status.activate();
        expect(failedStatusActivation.ok === false && statusDiagnostics[0]?.status === "paused", "notification-status failure settles before diagnosis");

        const reentrantHost = new DeterministicHost();
        const reentrantRuntime = fakeRuntime();
        let reentrantCoordinator;
        let reentrantResume;
        const reentrant = make(reentrantRuntime, reentrantHost, () => ({ ok: true, value: { executed: 0, skipped: 0, structural: 0 } }), {
          onDiagnostic: () => {
            reentrantResume = reentrantCoordinator.resume();
          },
        });
        reentrantCoordinator = reentrant;
        expect(reentrant.activate().ok, "diagnostic-reentrancy coordinator activates");
        reentrantHost.failNextMicrotask = true;
        reentrantRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        reentrantRuntime.emitInvalidation();
        expect(reentrant.status === "paused" && reentrantResume?.ok === false && reentrantResume.error.code === "resume_reentrant", "diagnostic recovery is rejected reentrantly");

        const observationHost = new DeterministicHost();
        const observationRuntime = fakeRuntime();
        const observationDiagnostics = [];
        const observation = make(observationRuntime, observationHost, () => ({ ok: true, value: { executed: 0, skipped: 0, structural: 0 } }), {
          onDiagnostic: (diagnostic) => observationDiagnostics.push(diagnostic),
        });
        expect(observation.activate().ok, "observation coordinator activates");
        observationRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        observationRuntime.failWork();
        observationRuntime.emitInvalidation();
        expect(observation.status === "paused" && observationDiagnostics.length === 1, "work-state failure pauses before diagnosis");

        const staleHost = new DeterministicHost();
        const staleRuntime = fakeRuntime();
        staleRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        let staleFlushes = 0;
        const stale = make(staleRuntime, staleHost, () => {
          staleFlushes += 1;
          staleRuntime.setState({ hasPendingWork: false, batchDepth: 0 });
          return { ok: true, value: { executed: 1, skipped: 0, structural: 0 } };
        });
        expect(stale.activate().ok, "stale-callback coordinator activates");
        const oldCallback = staleHost.microtasks[0];
        stale.beforeManualFlush();
        stale.afterManualFlush({ ok: true, value: { executed: 0, skipped: 0, structural: 0 } });
        const currentCallback = staleHost.hostTasks[0];
        oldCallback();
        oldCallback();
        currentCallback();
        expect(staleFlushes === 1, "stale callbacks cannot execute or clear a newer request");
        stale.deactivate();
        oldCallback();
        currentCallback();
        expect(staleFlushes === 1, "deactivated callbacks remain inert");

        const batchHost = new DeterministicHost();
        const batchRuntime = fakeRuntime();
        const batch = make(batchRuntime, batchHost, () => ({ ok: true, value: { executed: 0, skipped: 0, structural: 0 } }));
        expect(batch.activate().ok, "batch coordinator activates");
        batchRuntime.setState({ hasPendingWork: true, batchDepth: 2 });
        batchRuntime.emitInvalidation();
        expect(batchHost.microtasks.length === 0, "nested batch defers scheduling");
        batchRuntime.setState({ hasPendingWork: true, batchDepth: 1 });
        batchRuntime.emitBatch();
        expect(batchHost.microtasks.length === 0, "asynchronous inner completion remains deferred");
        batchRuntime.setState({ hasPendingWork: true, batchDepth: 0 });
        batchRuntime.emitBatch();
        expect(batchHost.microtasks.length === 1, "asynchronous outer completion schedules deferred work");
        batch.deactivate();

        const overflowHost = new DeterministicHost();
        const overflowRuntime = fakeRuntime();
        overflowRuntime.setStatus({ state: "overflowed" });
        const overflowDiagnostics = [];
        const overflow = make(overflowRuntime, overflowHost, () => ({ ok: true, value: { executed: 0, skipped: 0, structural: 0 } }), {
          onDiagnostic: (diagnostic) => overflowDiagnostics.push(diagnostic),
        });
        expect(overflow.activate().ok, "overflowed runtime activation is contained");
        expect(overflow.status === "paused" && overflowDiagnostics.length === 1, "pre-existing notification overflow is diagnosed");
        overflowRuntime.setStatus({ state: "ready" });
        expect(overflow.resume().ok, "notification recovery permits explicit coordinator recovery");
        overflow.deactivate();

        expect(failures.length === 0, "deterministic coordinator checks: " + failures.join(", "));
        return failures;
      }

      function viewFor(bindings) {
        return {
          protocol: "ruseact.template",
          version: 1,
          templateId: "m5.3-coordinator-view-" + Math.random(),
          instantiate: () => ({
            nodes: bindings.map((binding) => ({ id: binding.id, kind: "text", text: "" })),
            bindings: bindings.map((binding) => ({
              kind: "text",
              slot: binding.id,
              targetId: binding.id,
              dependencies: [binding.signal],
              evaluate: ({ runtime }) => {
                const current = runtime.get(binding.signal);
                if (!current.ok) return current;
                binding.evaluations += 1;
                if (binding.onEvaluate !== undefined) {
                  const effect = binding.onEvaluate(current.value, runtime);
                  if (effect !== undefined && !effect.ok) return effect;
                }
                return { ok: true, value: String(current.value) };
              },
            })),
            listeners: [],
          }),
        };
      }

      function compatibleRuntimeWithDrainFailure(runtime, createError) {
        let failNextDrain = true;
        const delegate = (method) => (...args) => runtime[method](...args);
        return {
          createSignal: delegate("createSignal"),
          get: delegate("get"),
          set: delegate("set"),
          disposeSignal: delegate("disposeSignal"),
          createComputation: delegate("createComputation"),
          disposeComputation: delegate("disposeComputation"),
          subscribe: delegate("subscribe"),
          unsubscribe: delegate("unsubscribe"),
          replaceDependencies: delegate("replaceDependencies"),
          beginBatch: delegate("beginBatch"),
          endBatch: delegate("endBatch"),
          drainPendingComputations: () => {
            if (failNextDrain) {
              failNextDrain = false;
              return { ok: false, error: createError() };
            }
            return runtime.drainPendingComputations();
          },
          observeWorkState: delegate("observeWorkState"),
          observeNotificationStatus: delegate("observeNotificationStatus"),
          resumeNotificationDelivery: delegate("resumeNotificationDelivery"),
          onInvalidation: delegate("onInvalidation"),
          onBatchComplete: delegate("onBatchComplete"),
          onObserverError: delegate("onObserverError"),
          dispose: delegate("dispose"),
        };
      }

      try {
        const [{ default: initializeWasm, ...wasm }, runtimeModule, rendererModule, coordinatorModule] = await Promise.all([
          import("./generated/ruseact_wasm.js"),
          import("./ruseact/src/index.js"),
          import("./ruseact-dom/src/renderer.js"),
          import("./ruseact-dom/src/coordinator.js"),
        ]);
        await initializeWasm();
        const { createReactiveCore } = runtimeModule;
        const { createRootForTests, createRoot } = rendererModule;
        const { createRootExecutionCoordinator, measureExecutionDuration, readExecutionTime, startExecutionMeasurement } = coordinatorModule;
        const deterministicFailures = deterministicCoordinatorChecks(coordinatorModule);
        if (deterministicFailures.length !== 0) {
          throw new Error("deterministic CoordinatorHost checks failed: " + deterministicFailures.join(", "));
        }
        checks.push("deterministic CoordinatorHost checks pass");

        check(Number.isFinite(measureExecutionDuration(undefined)) && measureExecutionDuration(undefined) === 0, "unavailable timing produces a safe zero duration");
        const performanceDescriptor = Object.getOwnPropertyDescriptor(globalThis, "performance");
        let throwingTimingInstalled = false;
        try {
          Object.defineProperty(globalThis, "performance", {
            configurable: true,
            value: { now: () => { throw new Error("timing source unavailable"); } },
          });
          throwingTimingInstalled = true;
        } catch {
          // The browser may expose a non-configurable performance object; the
          // production helper remains covered by its fallback path.
        }
        check(throwingTimingInstalled, "browser timing source can be fault-injected");
        if (throwingTimingInstalled) {
          check(Number.isFinite(readExecutionTime()), "throwing timing source falls back safely");
          const throwingStart = startExecutionMeasurement();
          check(throwingStart?.clock === "date", "failed performance source selects the date clock at measurement start");
          check(Number.isFinite(measureExecutionDuration(throwingStart)), "date-clock fallback produces a safe duration");
          if (performanceDescriptor === undefined) {
            delete globalThis.performance;
          } else {
            Object.defineProperty(globalThis, "performance", performanceDescriptor);
          }
        }

        const timingClockDescriptor = Object.getOwnPropertyDescriptor(globalThis, "performance");
        let timingClockInstalled = false;
        let timingClockCalls = 0;
        try {
          Object.defineProperty(globalThis, "performance", {
            configurable: true,
            value: { now: () => {
              timingClockCalls += 1;
              if (timingClockCalls === 1) return 100;
              throw new Error("finish timing source unavailable");
            } },
          });
          timingClockInstalled = true;
        } catch {
          // The browser may expose a non-configurable performance object. The
          // production helper remains covered by its fallback path.
        }
        if (timingClockInstalled) {
          const consistentClockStart = startExecutionMeasurement();
          check(consistentClockStart?.clock === "performance", "measurement captures its clock source");
          check(measureExecutionDuration(consistentClockStart) === 0, "clock failure between start and finish returns zero without mixing clocks");
          if (timingClockDescriptor === undefined) {
            delete globalThis.performance;
          } else {
            Object.defineProperty(globalThis, "performance", timingClockDescriptor);
          }
        }

        const nonMonotonicDescriptor = Object.getOwnPropertyDescriptor(globalThis, "performance");
        let nonMonotonicInstalled = false;
        let nonMonotonicCalls = 0;
        try {
          Object.defineProperty(globalThis, "performance", {
            configurable: true,
            value: { now: () => (nonMonotonicCalls++ === 0 ? 200 : 199) },
          });
          nonMonotonicInstalled = true;
        } catch {
          // The browser may expose a non-configurable performance object.
        }
        if (nonMonotonicInstalled) {
          const nonMonotonicStart = startExecutionMeasurement();
          check(nonMonotonicStart?.clock === "performance", "non-monotonic test captures performance clock");
          check(measureExecutionDuration(nonMonotonicStart) === 0, "non-monotonic timestamps return the safe duration fallback");
          if (nonMonotonicDescriptor === undefined) {
            delete globalThis.performance;
          } else {
            Object.defineProperty(globalThis, "performance", nonMonotonicDescriptor);
          }
        }

        const runtime = value(await createReactiveCore(() => wasm), "runtime initializes");
        const signal = value(runtime.createSignal(0), "signal creates");
        const container = document.createElement("main");
        document.body.appendChild(container);
        const binding = { id: "value", signal, evaluations: 0 };
        const executionReports = [];
        let throwFromReportObserver = false;
        const root = value(createRoot(container, runtime, {
          execution: "automatic",
          onExecutionReport: (report) => {
            executionReports.push(report);
            if (throwFromReportObserver) throw new Error("report observer isolation probe");
          },
        }), "automatic root creates");
        value(root.mount(viewFor([binding])), "automatic root mounts");
        check(root.execution === "automatic", "automatic root is opt-in");
        check(root.executionStatus === "idle", "automatic root starts idle after a clean mount");
        value(runtime.set(signal, 1), "changed write succeeds");
        await microtask();
        check(container.textContent === "1", "changed write flushes in a microtask");
        check(executionReports.some((report) => report.trigger === "microtask" && Number.isFinite(report.durationMs) && report.executionStatus === "idle"), "public execution report describes automatic work");
        check(executionReports.every((report) => !("status" in report)), "public execution report does not leak coordinator status fields");
        const beforeCoalesced = binding.evaluations;
        value(runtime.set(signal, 2), "first coalesced write succeeds");
        value(runtime.set(signal, 3), "second coalesced write succeeds");
        await microtask();
        check(container.textContent === "3", "coalesced writes expose the final value");
        check(binding.evaluations === beforeCoalesced + 1, "coalesced writes execute one snapshot");
        value(runtime.beginBatch(), "outer batch begins");
        value(runtime.set(signal, 4), "batched write succeeds");
        await microtask();
        check(container.textContent === "3", "open batch gates automatic execution");
        value(runtime.endBatch(), "outer batch ends");
        await microtask();
        check(container.textContent === "4", "outermost completion wakes automatic work");
        throwFromReportObserver = true;
        value(runtime.set(signal, 5), "report observer isolation write succeeds");
        await microtask();
        check(root.executionStatus === "idle", "report observer failure does not invalidate execution");
        check(root.executionDiagnostics.some((diagnostic) => diagnostic.code === "execution_report_observer_failed"), "report observer failure is diagnosed");

        const reportReentrantRuntime = value(await createReactiveCore(() => wasm), "reentrant report runtime initializes");
        const reportReentrantSignal = value(reportReentrantRuntime.createSignal(0), "reentrant report signal creates");
        const reportReentrantContainer = document.createElement("section");
        document.body.appendChild(reportReentrantContainer);
        let reportReentrantRoot;
        let reportReentrantWrites = 0;
        let reportReentrantCallbacks = 0;
        const reportReentrantFlushes = [];
        const reportReentrantBinding = {
          id: "reentrant-report",
          signal: reportReentrantSignal,
          evaluations: 0,
          onEvaluate: () => undefined,
        };
        reportReentrantRoot = value(createRoot(reportReentrantContainer, reportReentrantRuntime, {
          execution: "automatic",
          onExecutionReport: () => {
            reportReentrantCallbacks += 1;
            if (reportReentrantWrites === 0) {
              reportReentrantWrites += 1;
              const generated = reportReentrantRuntime.set(reportReentrantSignal, 2);
              if (!generated.ok) throw new Error("reentrant report write failed");
            }
            reportReentrantFlushes.push(reportReentrantRoot.flush());
          },
        }), "reentrant report root creates");
        value(reportReentrantRoot.mount(viewFor([reportReentrantBinding])), "reentrant report root mounts");
        value(reportReentrantRuntime.set(reportReentrantSignal, 1), "reentrant report write succeeds");
        await microtask();
        check(reportReentrantCallbacks === 1, "reentrant report callback does not recurse through nested flush reports");
        check(reportReentrantFlushes.length === 1 && reportReentrantFlushes[0]?.ok === true, "nested report flush commits successfully");
        check(reportReentrantRoot.executionDiagnostics.some((diagnostic) => diagnostic.code === "execution_report_reentrant"), "nested report suppression is diagnosed");
        await tick();
        check(reportReentrantContainer.textContent === "2", "callback-generated work remains usable after report suppression");
        value(reportReentrantRuntime.set(reportReentrantSignal, 3), "second reentrant report write succeeds");
        await microtask();
        check(reportReentrantCallbacks === 2 && reportReentrantFlushes.length === 2, "later report delivery remains bounded and usable");
        value(reportReentrantRoot.dispose(), "reentrant report root disposes");
        value(reportReentrantRuntime.dispose(), "reentrant report runtime disposes");
        document.body.removeChild(reportReentrantContainer);

        const m55CorrectiveFailures = [];
        const correctiveCheck = (condition, name) => {
          checks.push("corrective: " + name + (condition ? "" : " (FAILED)"));
          if (!condition) m55CorrectiveFailures.push(name);
        };
        const correctiveExpectError = (result, code, name) => {
          correctiveCheck(result?.ok === false, name + " returns an error");
          correctiveCheck(result?.error?.code === code, name + " reports " + code);
        };

        const sameRootReportRuntime = value(await createReactiveCore(() => wasm), "same-root report runtime initializes");
        const sameRootReportSignal = value(sameRootReportRuntime.createSignal(0), "same-root report signal creates");
        const sameRootReportContainer = document.createElement("section");
        document.body.appendChild(sameRootReportContainer);
        const sameRootReports = [];
        const sameRootWriteResults = [];
        const sameRootDiagnostics = [];
        let sameRootReportCallbacks = 0;
        const sameRootReportRoot = value(createRootForTests(sameRootReportContainer, sameRootReportRuntime, {
          continuationBudget: 2,
          onDiagnostic: (diagnostic) => sameRootDiagnostics.push(diagnostic),
          onExecutionReport: (report) => {
            sameRootReports.push(report);
            sameRootReportCallbacks += 1;
            // Bound the intentional changed-write loop so a failing
            // coordinator cannot keep the browser alive indefinitely.
            if (sameRootReportCallbacks <= 8) {
              sameRootWriteResults.push(sameRootReportRuntime.set(sameRootReportSignal, sameRootReportCallbacks + 1));
            }
          },
        }), "same-root report root creates");
        value(sameRootReportRoot.mount(viewFor([{
          id: "same-root-report",
          signal: sameRootReportSignal,
          evaluations: 0,
        }])), "same-root report root mounts");
        value(sameRootReportRuntime.set(sameRootReportSignal, 1), "same-root report write succeeds");
        await microtask();
        for (let index = 0; index < 12; index += 1) await tick();
        const sameRootHostReports = sameRootReports.filter((report) => report.trigger === "host-task");
        correctiveCheck(sameRootWriteResults.every((result) => result.ok && result.value === "changed"), "same-root report callback writes changed values");
        correctiveCheck(sameRootHostReports.length >= 2, "same-root report callback schedules host-task continuations");
        correctiveCheck(Math.max(...sameRootHostReports.map((report) => report.continuationCount)) === 2, "same-root report continuations consume the safety budget");
        const sameRootObservedStatus = sameRootReportRoot.executionStatus;
        correctiveCheck(sameRootObservedStatus === "paused", "same-root report continuation budget pauses the root");
        correctiveCheck(sameRootDiagnostics.some((diagnostic) => diagnostic.code === "continuation_budget_exhausted"), "same-root report budget exhaustion is diagnosed");
        const sameRootPendingState = value(sameRootReportRuntime.observeWorkState(), "same-root report pending state");
        correctiveCheck(sameRootPendingState.hasPendingWork, "same-root report budget exhaustion preserves pending work");
        value(sameRootReportRoot.dispose(), "same-root report root disposes");
        value(sameRootReportRuntime.dispose(), "same-root report runtime disposes");
        document.body.removeChild(sameRootReportContainer);

        const indirectSameRootRuntime = value(await createReactiveCore(() => wasm), "indirect same-root runtime initializes");
        const indirectSameRootSignal = value(indirectSameRootRuntime.createSignal(0), "indirect same-root signal creates");
        const indirectSameRootContainer = document.createElement("section");
        document.body.appendChild(indirectSameRootContainer);
        const indirectSameRootReports = [];
        const indirectSameRootDiagnostics = [];
        const indirectSameRootBegins = [];
        const indirectSameRootWrites = [];
        const indirectSameRootEnds = [];
        let indirectSameRootCallbacks = 0;
        const indirectSameRootRoot = value(createRootForTests(indirectSameRootContainer, indirectSameRootRuntime, {
          continuationBudget: 2,
          onDiagnostic: (diagnostic) => indirectSameRootDiagnostics.push(diagnostic),
          onExecutionReport: (report) => {
            indirectSameRootReports.push(report);
            indirectSameRootCallbacks += 1;
            // Route the same-root write through the real runtime's batch and
            // notification observers. The callback itself contains no test
            // assertions; outcomes are checked after the bounded drain.
            if (indirectSameRootCallbacks <= 8) {
              // Exercise an empty real-runtime batch before the changed write.
              const began = indirectSameRootRuntime.beginBatch();
              indirectSameRootBegins.push(began);
              const ended = indirectSameRootRuntime.endBatch();
              indirectSameRootEnds.push(ended);
              if (began.ok && ended.ok) {
                indirectSameRootWrites.push(indirectSameRootRuntime.set(indirectSameRootSignal, indirectSameRootCallbacks + 1));
              }
            }
          },
        }), "indirect same-root report root creates");
        value(indirectSameRootRoot.mount(viewFor([{
          id: "indirect-same-root",
          signal: indirectSameRootSignal,
          evaluations: 0,
        }])), "indirect same-root report root mounts");
        const indirectEmptyBatchBegin = indirectSameRootRuntime.beginBatch();
        const indirectEmptyBatchEnd = indirectSameRootRuntime.endBatch();
        correctiveCheck(
          indirectEmptyBatchBegin.ok && indirectEmptyBatchEnd.ok,
          "indirect same-root real runtime completes an empty batch",
        );
        correctiveCheck(
          value(indirectSameRootRuntime.observeWorkState(), "indirect same-root empty batch state").hasPendingWork === false &&
          indirectSameRootRoot.executionStatus === "idle",
          "indirect same-root empty batch preserves quiescence",
        );
        value(indirectSameRootRuntime.set(indirectSameRootSignal, 1), "indirect same-root trigger write succeeds");
        await microtask();
        for (let index = 0; index < 8; index += 1) await tick();
        const indirectSameRootHostReports = indirectSameRootReports.filter((report) => report.trigger === "host-task");
        correctiveCheck(indirectSameRootCallbacks === 3, "indirect same-root report delivery remains bounded");
        correctiveCheck(indirectSameRootBegins.length === 3 && indirectSameRootBegins.every((result) => result.ok), "indirect same-root report callback begins real batches");
        correctiveCheck(indirectSameRootWrites.length === 3 && indirectSameRootWrites.every((result) => result.ok && result.value === "changed"), "indirect same-root batch callback writes tracked values");
        correctiveCheck(indirectSameRootEnds.length === 3 && indirectSameRootEnds.every((result) => result.ok), "indirect same-root batch callbacks complete real batches");
        correctiveCheck(indirectSameRootHostReports.length === 2 && indirectSameRootHostReports.every((report, index) => report.continuationCount === index + 1), "indirect same-root notifications consume host-task continuations");
        const indirectSameRootObservedStatus = indirectSameRootRoot.executionStatus;
        correctiveCheck(indirectSameRootObservedStatus === "paused", "indirect same-root continuation budget pauses the root");
        correctiveCheck(indirectSameRootDiagnostics.some((diagnostic) => diagnostic.code === "continuation_budget_exhausted"), "indirect same-root budget exhaustion is diagnosed");
        correctiveCheck(indirectSameRootContainer.textContent === "3", "indirect same-root tracked writes commit only within the bounded snapshots");
        const indirectSameRootPendingState = value(indirectSameRootRuntime.observeWorkState(), "indirect same-root pending state");
        correctiveCheck(indirectSameRootPendingState.hasPendingWork, "indirect same-root budget exhaustion preserves pending work");
        value(indirectSameRootRoot.dispose(), "indirect same-root report root disposes");
        value(indirectSameRootRuntime.dispose(), "indirect same-root runtime disposes");
        document.body.removeChild(indirectSameRootContainer);

        const structuredDrainBaseRuntime = value(await createReactiveCore(() => wasm), "structured drain failure runtime initializes");
        // This failure is injected before the binding context can establish a
        // destructive snapshot. Its plausible progress fields must stay
        // unavailable even when the returned operation is unrelated.
        const structuredDrainRuntime = compatibleRuntimeWithDrainFailure(structuredDrainBaseRuntime, () => ({
          kind: "internal",
          code: "pre_snapshot_structured_failure",
          operation: "unrelated_pre_snapshot_operation",
          resource: "computation",
          pendingCount: 9,
          processedCount: 7,
          remainingCount: 1,
          executedCount: 6,
          skippedCount: 1,
          metadataOperation: "execute_binding",
          failureMarker: "underlying-structured-failure",
        }));
        const structuredDrainSignal = value(structuredDrainBaseRuntime.createSignal(0), "structured drain failure signal creates");
        const structuredDrainContainer = document.createElement("section");
        document.body.appendChild(structuredDrainContainer);
        const structuredDrainErrors = [];
        const structuredDrainReports = [];
        const structuredDrainRoot = value(createRoot(structuredDrainContainer, structuredDrainRuntime, {
          execution: "automatic",
          onExecutionError: (event) => structuredDrainErrors.push(event),
          onExecutionReport: (report) => structuredDrainReports.push(report),
        }), "structured drain failure root creates");
        value(structuredDrainRoot.mount(viewFor([{
          id: "structured-drain-failure",
          signal: structuredDrainSignal,
          evaluations: 0,
        }])), "structured drain failure root mounts");
        value(structuredDrainBaseRuntime.set(structuredDrainSignal, 1), "structured drain failure write succeeds");
        await microtask();
        const structuredDrainFailureReport = structuredDrainReports.find((report) => report.executionStatus === "faulted");
        correctiveCheck(structuredDrainErrors.length === 1 && structuredDrainErrors[0]?.error?.code === "pre_snapshot_structured_failure", "automatic delivery preserves the structured pre-snapshot failure");
        correctiveCheck(structuredDrainErrors[0]?.error?.failureMarker === "underlying-structured-failure", "automatic delivery preserves structured failure fields");
        correctiveCheck(structuredDrainErrors[0]?.error?.operation === "unrelated_pre_snapshot_operation", "pre-snapshot delivery preserves the unrelated operation");
        correctiveCheck(structuredDrainErrors[0]?.error?.metadataOperation === "execute_binding", "pre-snapshot delivery preserves unrelated operation metadata without using it as progress");
        correctiveCheck(
          structuredDrainFailureReport?.drainedCount === undefined &&
          structuredDrainFailureReport?.executedCount === undefined &&
          structuredDrainFailureReport?.skippedCount === undefined,
          "pre-snapshot report leaves unavailable progress metrics undefined",
        );
        correctiveCheck(structuredDrainRoot.executionStatus === "faulted", "pre-snapshot drain failure faults the root");
        const structuredDrainErrorCount = structuredDrainErrors.length;
        correctiveExpectError(structuredDrainRoot.flush(), "faulted_root", "faulted pre-snapshot root rejects explicit flush");
        correctiveCheck(structuredDrainErrors.length === structuredDrainErrorCount, "faulted pre-snapshot root does not duplicate automatic error delivery");
        value(structuredDrainRoot.dispose(), "structured drain failure root disposes");
        value(structuredDrainBaseRuntime.dispose(), "structured drain failure runtime disposes");
        document.body.removeChild(structuredDrainContainer);

        const explicitDrainBaseRuntime = value(await createReactiveCore(() => wasm), "explicit drain failure runtime initializes");
        const explicitBoundaryFailure = {
          kind: "internal",
          code: "explicit_pre_snapshot_failure",
          operation: "drain_pending_bindings",
          resource: "computation",
          failureMarker: "explicit-structured-failure",
        };
        const explicitDrainRuntime = compatibleRuntimeWithDrainFailure(explicitDrainBaseRuntime, () => explicitBoundaryFailure);
        const explicitDrainSignal = value(explicitDrainBaseRuntime.createSignal(0), "explicit drain failure signal creates");
        const explicitDrainContainer = document.createElement("section");
        document.body.appendChild(explicitDrainContainer);
        let explicitDrainErrorCallbacks = 0;
        const explicitDrainRoot = value(createRoot(explicitDrainContainer, explicitDrainRuntime, {
          execution: "automatic",
          onExecutionError: () => { explicitDrainErrorCallbacks += 1; },
        }), "explicit drain failure root creates");
        value(explicitDrainRoot.mount(viewFor([{
          id: "explicit-drain-failure",
          signal: explicitDrainSignal,
          evaluations: 0,
        }])), "explicit drain failure root mounts");
        value(explicitDrainBaseRuntime.set(explicitDrainSignal, 1), "explicit drain failure write succeeds");
        const explicitDrainResult = explicitDrainRoot.flush();
        correctiveExpectError(explicitDrainResult, "explicit_pre_snapshot_failure", "explicit flush returns its structured pre-snapshot failure");
        correctiveCheck(explicitDrainResult?.error === explicitBoundaryFailure, "explicit flush preserves the original structured error identity");
        correctiveCheck(explicitDrainResult?.error?.failureMarker === "explicit-structured-failure", "explicit flush preserves the underlying structured failure");
        await microtask();
        correctiveCheck(explicitDrainErrorCallbacks === 0, "explicit flush does not invoke the automatic error callback");
        value(explicitDrainRoot.dispose(), "explicit drain failure root disposes");
        value(explicitDrainBaseRuntime.dispose(), "explicit drain failure runtime disposes");
        document.body.removeChild(explicitDrainContainer);

        const throwingDrainBaseRuntime = value(await createReactiveCore(() => wasm), "throwing drain failure runtime initializes");
        const throwingDrainRuntime = compatibleRuntimeWithDrainFailure(throwingDrainBaseRuntime, () => ({
          kind: "internal",
          code: "throwing_pre_snapshot_failure",
          operation: "drain_pending_bindings",
          resource: "computation",
          get pendingCount() {
            throw new Error("pendingCount accessor failed");
          },
        }));
        const throwingDrainSignal = value(throwingDrainBaseRuntime.createSignal(0), "throwing drain failure signal creates");
        const throwingDrainContainer = document.createElement("section");
        document.body.appendChild(throwingDrainContainer);
        const throwingDrainErrors = [];
        const throwingDrainReports = [];
        const throwingDrainHostFailures = [];
        const captureThrowingDrainFailure = (event) => {
          throwingDrainHostFailures.push(event.error ?? event.message);
          event.preventDefault();
        };
        const previousThrowingDrainBodyStatus = document.body.dataset.status;
        document.body.dataset.status = "running";
        window.addEventListener("error", captureThrowingDrainFailure);
        const throwingDrainRoot = value(createRoot(throwingDrainContainer, throwingDrainRuntime, {
          execution: "automatic",
          onExecutionError: (event) => throwingDrainErrors.push(event),
          onExecutionReport: (report) => throwingDrainReports.push(report),
        }), "throwing drain failure root creates");
        value(throwingDrainRoot.mount(viewFor([{
          id: "throwing-drain-failure",
          signal: throwingDrainSignal,
          evaluations: 0,
        }])), "throwing drain failure root mounts");
        value(throwingDrainBaseRuntime.set(throwingDrainSignal, 1), "throwing drain failure write succeeds");
        await microtask();
        await tick();
        window.removeEventListener("error", captureThrowingDrainFailure);
        document.body.dataset.status = previousThrowingDrainBodyStatus;
        const throwingDrainFailureReport = throwingDrainReports.find((report) => report.executionStatus === "faulted");
        correctiveCheck(throwingDrainErrors.length === 1 && throwingDrainErrors[0]?.error?.code === "throwing_pre_snapshot_failure", "throwing progress accessors do not suppress automatic error delivery");
        correctiveCheck(throwingDrainFailureReport?.drainedCount === undefined && throwingDrainFailureReport?.executedCount === undefined && throwingDrainFailureReport?.skippedCount === undefined, "throwing progress accessors leave report metrics unavailable");
        correctiveCheck(throwingDrainHostFailures.length === 0, "throwing progress accessors do not escape as an uncaught host failure");
        correctiveCheck(throwingDrainRoot.executionStatus === "faulted", "throwing progress accessor failure faults the root");
        value(throwingDrainRoot.dispose(), "throwing drain failure root disposes");
        value(throwingDrainBaseRuntime.dispose(), "throwing drain failure runtime disposes");
        document.body.removeChild(throwingDrainContainer);
        if (m55CorrectiveFailures.length !== 0) {
          throw new Error("M5.5 corrective S1/S2 failures: " + m55CorrectiveFailures.join(", ") + "; observations=" + JSON.stringify({
            sameRoot: {
              callbackCount: sameRootReportCallbacks,
              reports: sameRootReports.map((report) => ({ trigger: report.trigger, continuationCount: report.continuationCount, executionStatus: report.executionStatus })),
              status: sameRootObservedStatus,
              pending: sameRootPendingState.hasPendingWork,
              diagnostics: sameRootDiagnostics.map((diagnostic) => diagnostic.code),
            },
            indirectSameRoot: {
              callbackCount: indirectSameRootCallbacks,
              reports: indirectSameRootReports.map((report) => ({ trigger: report.trigger, continuationCount: report.continuationCount, executionStatus: report.executionStatus })),
              status: indirectSameRootObservedStatus,
              pending: indirectSameRootPendingState.hasPendingWork,
              diagnostics: indirectSameRootDiagnostics.map((diagnostic) => diagnostic.code),
            },
            structuredDrain: {
              reports: structuredDrainReports,
              errors: structuredDrainErrors.map((event) => ({ code: event.error.code, failureMarker: event.error.failureMarker })),
            },
            throwingDrain: {
              errorCount: throwingDrainErrors.length,
              hostFailures: throwingDrainHostFailures.map((failure) => failure instanceof Error ? failure.message : String(failure)),
            },
          }));
        }

        const reportSourceRuntime = value(await createReactiveCore(() => wasm), "report source runtime initializes");
        const reportTargetRuntime = value(await createReactiveCore(() => wasm), "report target runtime initializes");
        const reportSourceSignal = value(reportSourceRuntime.createSignal(0), "report source signal creates");
        const reportTargetSignal = value(reportTargetRuntime.createSignal(0), "report target signal creates");
        const reportTargetContainer = document.createElement("section");
        const reportSourceContainer = document.createElement("section");
        document.body.append(reportTargetContainer, reportSourceContainer);
        const reportTargetRoot = value(createRoot(reportTargetContainer, reportTargetRuntime, { execution: "automatic" }), "report target root creates");
        const reportSourceRoot = value(createRoot(reportSourceContainer, reportSourceRuntime, {
          execution: "automatic",
          onExecutionReport: () => reportTargetRuntime.set(reportTargetSignal, 42),
        }), "report source root creates");
        value(reportTargetRoot.mount(viewFor([{ id: "report-target", signal: reportTargetSignal, evaluations: 0 }])), "report target root mounts");
        value(reportSourceRoot.mount(viewFor([{ id: "report-source", signal: reportSourceSignal, evaluations: 0 }])), "report source root mounts");
        value(reportSourceRuntime.set(reportSourceSignal, 1), "report source write succeeds");
        await microtask();
        check(reportTargetContainer.textContent === "0", "report observer cross-root work is not recursive");
        await tick();
        check(reportTargetContainer.textContent === "42", "report observer cross-root work yields to a host task");
        value(reportSourceRoot.dispose(), "report source root disposes");
        value(reportTargetRoot.dispose(), "report target root disposes");
        value(reportSourceRuntime.dispose(), "report source runtime disposes");
        value(reportTargetRuntime.dispose(), "report target runtime disposes");

        const legacyRuntime = Object.create(runtime);
        for (const method of ["observeWorkState", "observeNotificationStatus", "resumeNotificationDelivery", "onInvalidation", "onBatchComplete", "onObserverError"]) {
          legacyRuntime[method] = undefined;
        }
        expectError(createRoot(document.createElement("section"), legacyRuntime, { execution: "automatic" }), "unsupported_runtime", "legacy runtime rejects automatic mode");
        expectError(createRoot(document.createElement("section"), null, { execution: "automatic" }), "unsupported_runtime", "null runtime rejects automatic mode");
        expectError(createRoot(document.createElement("section"), runtime, { execution: "invalid" }), "invalid_execution_mode", "invalid execution option is rejected");
        expectError(createRoot(document.createElement("section"), runtime, { execution: "manual", onExecutionReport: () => {} }), "invalid_root_options", "manual root rejects automatic callback options");
        expectError(createRoot(document.createElement("section"), runtime, { execution: "automatic", onExecutionReport: 1 }), "invalid_root_options", "automatic root rejects invalid callback options");

        const bootstrapRuntime = value(await createReactiveCore(() => wasm), "bootstrap runtime initializes");
        const bootstrapSignal = value(bootstrapRuntime.createSignal(0), "bootstrap signal creates");
        const bootstrapComputation = value(bootstrapRuntime.createComputation(), "bootstrap computation creates");
        value(bootstrapRuntime.subscribe(bootstrapSignal, bootstrapComputation), "bootstrap computation subscribes");
        value(bootstrapRuntime.set(bootstrapSignal, 1), "bootstrap pending write succeeds before activation");
        const bootstrapHost = new DeterministicHost();
        let bootstrapFlushes = 0;
        const bootstrapCoordinator = createRootExecutionCoordinator(
          bootstrapRuntime,
          () => {
            const pending = bootstrapRuntime.drainPendingComputations();
            if (!pending.ok) return pending;
            bootstrapFlushes += 1;
            return { ok: true, value: { drainedCount: pending.value.length, executedCount: pending.value.length, skippedCount: 0, pendingAfter: "not-inspected" } };
          },
          () => true,
          { host: bootstrapHost },
        );
        check(value(bootstrapRuntime.observeWorkState(), "bootstrap pending state").hasPendingWork, "pending work exists before coordinator activation");
        value(bootstrapCoordinator.activate(), "bootstrap coordinator activates");
        check(bootstrapCoordinator.status === "pending", "pre-activation work is visible at coordinator activation");
        check(bootstrapHost.microtasks.length === 1, "pre-activation work schedules an initial microtask");
        bootstrapHost.runMicrotasks();
        check(bootstrapFlushes === 1 && bootstrapCoordinator.status === "idle", "pre-activation work flushes after activation");
        check(!value(bootstrapRuntime.observeWorkState(), "bootstrap post-flush state").hasPendingWork, "pre-activation work is quiescent after flush");
        value(bootstrapCoordinator.deactivate(), "bootstrap coordinator deactivates");
        value(bootstrapRuntime.disposeSignal(bootstrapSignal), "bootstrap signal disposes");
        value(bootstrapRuntime.disposeComputation(bootstrapComputation), "bootstrap computation disposes");
        value(bootstrapRuntime.dispose(), "bootstrap runtime disposes");

        value(root.dispose(), "primary root disposes");

        const mountFailureRuntime = value(await createReactiveCore(() => wasm), "mount-failure runtime initializes");
        const mountFailureSignal = value(mountFailureRuntime.createSignal(0), "mount-failure signal creates");
        const mountFailureContainer = document.createElement("section");
        document.body.appendChild(mountFailureContainer);
        const mountFailureRoot = value(createRootForTests(mountFailureContainer, mountFailureRuntime), "mount-failure automatic root creates");
        const mountFailure = mountFailureRoot.mount(viewFor([{
          id: "mount-failure",
          signal: mountFailureSignal,
          evaluations: 0,
          onEvaluate: () => ({
            ok: false,
            error: { kind: "internal", code: "mount_binding_failure", operation: "mount_binding", resource: "computation" },
          }),
        }]));
        expectError(mountFailure, "mount_binding_failure", "mount failure is returned without activation");
        check(mountFailureRoot.state === "unmounted", "mount failure performs synchronous cleanup");
        check(mountFailureRoot.executionStatus === "inactive", "mount failure never activates automatic scheduling");
        value(mountFailureRoot.dispose(), "mount-failure root disposes");
        value(mountFailureRuntime.dispose(), "mount-failure runtime disposes");

        const reentrantRuntime = value(await createReactiveCore(() => wasm), "reentrant lifecycle runtime initializes");
        const reentrantSignal = value(reentrantRuntime.createSignal(0), "reentrant lifecycle signal creates");
        const reentrantContainer = document.createElement("section");
        document.body.appendChild(reentrantContainer);
        let reentrantLifecycleRoot;
        let reentrantUnmount;
        let reentrantDispose;
        let reentrantStatus;
        const reentrantLifecycleBinding = {
          id: "reentrant-lifecycle",
          signal: reentrantSignal,
          evaluations: 0,
          onEvaluate: () => {
            if (reentrantLifecycleBinding.evaluations > 1) {
              reentrantStatus = reentrantLifecycleRoot.executionStatus;
              reentrantUnmount = reentrantLifecycleRoot.unmount();
              reentrantDispose = reentrantLifecycleRoot.dispose();
            }
            return undefined;
          },
        };
        reentrantLifecycleRoot = value(createRootForTests(reentrantContainer, reentrantRuntime), "reentrant lifecycle root creates");
        value(reentrantLifecycleRoot.mount(viewFor([reentrantLifecycleBinding])), "reentrant lifecycle root mounts");
        value(reentrantRuntime.set(reentrantSignal, 1), "reentrant lifecycle write succeeds");
        await microtask();
        check(reentrantStatus === "running", "execution status remains running during notification and binding delivery");
        expectError(reentrantUnmount, "root_busy", "reentrant unmount is rejected before lifecycle side effects");
        expectError(reentrantDispose, "root_busy", "reentrant dispose is rejected before lifecycle side effects");
        check(reentrantLifecycleRoot.state === "mounted", "reentrant lifecycle leaves root mounted");
        value(reentrantLifecycleRoot.dispose(), "reentrant lifecycle root disposes");
        value(reentrantRuntime.dispose(), "reentrant lifecycle runtime disposes");

        const manualNestedRuntime = value(await createReactiveCore(() => wasm), "manual nested-flush runtime initializes");
        const manualNestedSignal = value(manualNestedRuntime.createSignal(0), "manual nested-flush signal creates");
        const manualNestedContainer = document.createElement("section");
        document.body.appendChild(manualNestedContainer);
        let manualNestedRoot;
        let manualNestedFlush;
        let manualNestedDispose;
        const manualNestedBinding = {
          id: "manual-nested-flush",
          signal: manualNestedSignal,
          evaluations: 0,
          onEvaluate: () => {
            if (manualNestedBinding.evaluations > 1) {
              manualNestedFlush = manualNestedRoot.flush();
              manualNestedDispose = manualNestedRoot.dispose();
            }
          },
        };
        manualNestedRoot = value(createRoot(manualNestedContainer, manualNestedRuntime), "manual nested-flush root creates");
        value(manualNestedRoot.mount(viewFor([manualNestedBinding])), "manual nested-flush root mounts");
        value(manualNestedRuntime.set(manualNestedSignal, 1), "manual nested-flush write succeeds");
        const manualNestedOuter = manualNestedRoot.flush();
        value(manualNestedOuter, "manual outer flush succeeds after nested rejection");
        expectError(manualNestedFlush, "reentrant_flush", "manual nested flush is rejected");
        expectError(manualNestedDispose, "root_busy", "manual nested dispose is rejected");
        value(manualNestedRoot.dispose(), "manual nested-flush root disposes");
        value(manualNestedRuntime.dispose(), "manual nested-flush runtime disposes");
        document.body.removeChild(manualNestedContainer);

        const explicitNestedRuntime = value(await createReactiveCore(() => wasm), "explicit nested-flush runtime initializes");
        const explicitNestedSignal = value(explicitNestedRuntime.createSignal(0), "explicit nested-flush signal creates");
        const explicitNestedGenerated = value(explicitNestedRuntime.createSignal(0), "explicit nested-flush generated signal creates");
        const explicitNestedContainer = document.createElement("section");
        document.body.appendChild(explicitNestedContainer);
        let explicitNestedRoot;
        let explicitNestedFlush;
        let explicitNestedDispose;
        let explicitNestedRunning;
        const explicitNestedBindings = [
          {
            id: "explicit-nested-flush",
            signal: explicitNestedSignal,
            evaluations: 0,
            onEvaluate: (current, activeRuntime) => {
              if (explicitNestedBindings[0].evaluations > 1) {
                const generated = activeRuntime.set(explicitNestedGenerated, current);
                if (!generated.ok) return generated;
                explicitNestedRunning = explicitNestedRoot.executionStatus;
                explicitNestedFlush = explicitNestedRoot.flush();
                explicitNestedDispose = explicitNestedRoot.dispose();
              }
              return undefined;
            },
          },
          { id: "explicit-nested-generated", signal: explicitNestedGenerated, evaluations: 0 },
        ];
        explicitNestedRoot = value(createRootForTests(explicitNestedContainer, explicitNestedRuntime), "explicit nested-flush root creates");
        value(explicitNestedRoot.mount(viewFor(explicitNestedBindings)), "explicit nested-flush root mounts");
        value(explicitNestedRuntime.set(explicitNestedSignal, 1), "explicit nested-flush write succeeds");
        value(explicitNestedRoot.flush(), "explicit outer flush succeeds after nested rejection");
        check(explicitNestedRunning === "running", "explicit generated-work notification preserves running status");
        expectError(explicitNestedFlush, "reentrant_flush", "explicit nested flush is rejected");
        expectError(explicitNestedDispose, "root_busy", "explicit nested dispose is rejected");
        value(explicitNestedRoot.dispose(), "explicit nested-flush root disposes");
        value(explicitNestedRuntime.dispose(), "explicit nested-flush runtime disposes");
        document.body.removeChild(explicitNestedContainer);

        const automaticRunningRuntime = value(await createReactiveCore(() => wasm), "automatic running-state runtime initializes");
        const automaticRunningTrigger = value(automaticRunningRuntime.createSignal(0), "automatic running-state trigger creates");
        const automaticRunningGenerated = value(automaticRunningRuntime.createSignal(0), "automatic running-state generated signal creates");
        const automaticRunningContainer = document.createElement("section");
        document.body.appendChild(automaticRunningContainer);
        let automaticRunningRoot;
        let automaticRunningStatus;
        const automaticRunningBindings = [
          {
            id: "automatic-running-trigger",
            signal: automaticRunningTrigger,
            evaluations: 0,
            onEvaluate: (current, activeRuntime) => {
              const generated = activeRuntime.set(automaticRunningGenerated, current);
              if (!generated.ok) return generated;
              automaticRunningStatus = automaticRunningRoot.executionStatus;
              return undefined;
            },
          },
          { id: "automatic-running-generated", signal: automaticRunningGenerated, evaluations: 0 },
        ];
        automaticRunningRoot = value(createRootForTests(automaticRunningContainer, automaticRunningRuntime), "automatic running-state root creates");
        value(automaticRunningRoot.mount(viewFor(automaticRunningBindings)), "automatic running-state root mounts");
        value(automaticRunningRuntime.set(automaticRunningTrigger, 1), "automatic running-state write succeeds");
        await microtask();
        check(automaticRunningStatus === "running", "automatic generated-work notification preserves running status");
        await tick();
        value(automaticRunningRoot.dispose(), "automatic running-state root disposes");
        value(automaticRunningRuntime.dispose(), "automatic running-state runtime disposes");
        document.body.removeChild(automaticRunningContainer);

        const scenarioRuntime = value(await createReactiveCore(() => wasm), "scenario runtime initializes");
        const staleSignal = value(scenarioRuntime.createSignal(10), "stale callback signal creates");
        const staleBinding = { id: "stale", signal: staleSignal, evaluations: 0 };
        const staleContainer = document.createElement("section");
        document.body.appendChild(staleContainer);
        const staleRoot = value(createRootForTests(staleContainer, scenarioRuntime), "second automatic root creates");
        value(staleRoot.mount(viewFor([staleBinding])), "second automatic root mounts");
        value(scenarioRuntime.set(staleSignal, 11), "stale callback write succeeds");
        value(staleRoot.flush(), "explicit flush wins over scheduled callback");
        const staleEvaluations = staleBinding.evaluations;
        await microtask();
        check(staleBinding.evaluations === staleEvaluations, "stale microtask cannot duplicate explicit flush");
        value(staleRoot.dispose(), "stale root disposes");

        const generated = value(scenarioRuntime.createSignal(0), "generated signal creates");
        const trigger = value(scenarioRuntime.createSignal(0), "trigger signal creates");
        let generatedEnabled = false;
        const generatedBinding = { id: "generated", signal: generated, evaluations: 0 };
        const triggerBinding = {
          id: "trigger",
          signal: trigger,
          evaluations: 0,
          onEvaluate: (current, activeRuntime) => {
            if (!generatedEnabled) return undefined;
            return activeRuntime.set(generated, Number(current) + 10);
          },
        };
        const generatedContainer = document.createElement("section");
        document.body.appendChild(generatedContainer);
        const generatedRoot = value(createRootForTests(generatedContainer, scenarioRuntime), "generated-work root creates");
        value(generatedRoot.mount(viewFor([generatedBinding, triggerBinding])), "generated-work root mounts");
        generatedEnabled = true;
        value(scenarioRuntime.set(trigger, 1), "generated-work trigger succeeds");
        await microtask();
        check(generatedContainer.textContent === "01", "generated work is not recursively flushed");
        await tick();
        check(generatedContainer.textContent === "111", "generated work continues in a future host task");
        value(scenarioRuntime.beginBatch(), "generated async batch begins");
        value(scenarioRuntime.set(trigger, 2), "generated async batch write succeeds");
        await tick();
        check(generatedContainer.textContent === "111", "open async batch defers generated work");
        value(scenarioRuntime.endBatch(), "generated async batch ends");
        await microtask();
        check(generatedContainer.textContent === "112", "async outermost completion runs one snapshot");
        await tick();
        check(generatedContainer.textContent === "122", "async generated work continues at a future host task");
        value(generatedRoot.dispose(), "generated-work root disposes");

        const chainRuntime = value(await createReactiveCore(() => wasm), "quiescence-chain runtime initializes");
        const chainTrigger = value(chainRuntime.createSignal(0), "quiescence-chain trigger creates");
        const chainGenerated = value(chainRuntime.createSignal(0), "quiescence-chain generated signal creates");
        const chainTransient = value(chainRuntime.createSignal(0), "quiescence-chain unsubscribed signal creates");
        const chainNext = value(chainRuntime.createSignal(0), "quiescence-chain continuation signal creates");
        const chainDiagnostics = [];
        const chainContainer = document.createElement("section");
        document.body.appendChild(chainContainer);
        const chainBindings = [
          {
            id: "chain-trigger",
            signal: chainTrigger,
            evaluations: 0,
            onEvaluate: (current, activeRuntime) => activeRuntime.set(chainGenerated, Number(current)),
          },
          {
            id: "chain-generated",
            signal: chainGenerated,
            evaluations: 0,
            onEvaluate: (current, activeRuntime) => {
              const transient = activeRuntime.set(chainTransient, Number(current) + 1);
              if (!transient.ok) return transient;
              return activeRuntime.set(chainNext, Number(current) + 1);
            },
          },
          { id: "chain-next", signal: chainNext, evaluations: 0 },
        ];
        const chainRoot = value(createRootForTests(chainContainer, chainRuntime, {
          continuationBudget: 1,
          onDiagnostic: (diagnostic) => chainDiagnostics.push(diagnostic),
        }), "quiescence-chain root creates");
        value(chainRoot.mount(viewFor(chainBindings)), "quiescence-chain root mounts");
        value(chainRuntime.set(chainTrigger, 1), "quiescence-chain trigger writes");
        await microtask();
        await tick();
        await tick();
        check(chainBindings[1].evaluations >= 2, "binding executes during an automatic continuation");
        check(chainRoot.executionStatus === "paused", "unsubscribed changed write cannot bypass the continuation budget");
        check(chainDiagnostics.some((diagnostic) => diagnostic.code === "continuation_budget_exhausted"), "quiescence-chain budget exhaustion is diagnosed");
        check(value(chainRuntime.observeWorkState(), "quiescence-chain pending state").hasPendingWork, "quiescence-chain safety boundary preserves pending work");
        value(chainRoot.flush(), "paused root permits one explicit flush");
        check(chainRoot.executionStatus === "paused", "successful paused flush does not implicitly recover automatic execution");
        value(chainRoot.resume(), "paused root resumes only after explicit recovery");
        check(chainRoot.executionStatus === "idle", "paused root reaches idle after explicit recovery");
        value(chainRoot.dispose(), "quiescence-chain root disposes");
        value(chainRuntime.dispose(), "quiescence-chain runtime disposes");

        const explicitFailureRuntime = value(await createReactiveCore(() => wasm), "explicit-failure runtime initializes");
        const explicitTrigger = value(explicitFailureRuntime.createSignal(0), "explicit-failure trigger creates");
        const explicitGenerated = value(explicitFailureRuntime.createSignal(0), "explicit-failure generated signal creates");
        let explicitShouldFail = false;
        const explicitFailureContainer = document.createElement("section");
        document.body.appendChild(explicitFailureContainer);
        const explicitFailureRoot = value(createRootForTests(explicitFailureContainer, explicitFailureRuntime, {
          continuationBudget: 0,
        }), "explicit-failure root creates");
        const explicitFailureBindings = [
          { id: "explicit-trigger", signal: explicitTrigger, evaluations: 0, onEvaluate: (current, activeRuntime) => activeRuntime.set(explicitGenerated, Number(current) + 2) },
          { id: "explicit-generated", signal: explicitGenerated, evaluations: 0, onEvaluate: () => explicitShouldFail
            ? { ok: false, error: { kind: "internal", code: "explicit_binding_failure", operation: "execute_binding", resource: "computation" } }
            : undefined },
        ];
        value(explicitFailureRoot.mount(viewFor(explicitFailureBindings)), "explicit-failure root mounts");
        value(explicitFailureRuntime.set(explicitTrigger, 1), "explicit-failure trigger writes");
        await microtask();
        explicitShouldFail = true;
        await tick();
        check(explicitFailureRoot.executionStatus === "paused", "failed explicit flush starts from paused state (actual=" + explicitFailureRoot.executionStatus + ")");
        expectError(explicitFailureRoot.flush(), "explicit_binding_failure", "paused flush failure is returned");
        check(explicitFailureRoot.executionStatus === "faulted", "failed paused flush transitions to faulted");
        expectError(explicitFailureRoot.flush(), "faulted_root", "faulted root rejects further flush");
        expectError(explicitFailureRoot.resume(), "faulted_root", "faulted root rejects recovery");
        value(explicitFailureRoot.dispose(), "faulted root permits controlled teardown");
        value(explicitFailureRuntime.dispose(), "explicit-failure runtime disposes");

        const automaticFailureRuntime = value(await createReactiveCore(() => wasm), "automatic-failure runtime initializes");
        const automaticFailureSignal = value(automaticFailureRuntime.createSignal(0), "automatic-failure signal creates");
        let automaticShouldFail = false;
        let automaticFailureRoot;
        let automaticErrorStatus;
        let automaticErrorCalls = 0;
        const automaticFailureContainer = document.createElement("section");
        document.body.appendChild(automaticFailureContainer);
        automaticFailureRoot = value(createRoot(automaticFailureContainer, automaticFailureRuntime, {
          execution: "automatic",
          onExecutionError: () => {
            automaticErrorCalls += 1;
            automaticErrorStatus = automaticFailureRoot.executionStatus;
            throw new Error("error observer isolation probe");
          },
        }), "automatic-failure root creates");
        value(automaticFailureRoot.mount(viewFor([{
          id: "automatic-failure",
          signal: automaticFailureSignal,
          evaluations: 0,
          onEvaluate: () => automaticShouldFail
            ? { ok: false, error: { kind: "internal", code: "automatic_binding_failure", operation: "execute_binding", resource: "computation" } }
            : undefined,
        }])), "automatic-failure root mounts");
        automaticShouldFail = true;
        value(automaticFailureRuntime.set(automaticFailureSignal, 1), "automatic failure write commits");
        await microtask();
        check(automaticErrorCalls === 1 && automaticErrorStatus === "faulted", "automatic failure delivers after fault state is established");
        expectError(automaticFailureRoot.flush(), "faulted_root", "automatic failure rejects later explicit flush");
        expectError(automaticFailureRoot.resume(), "faulted_root", "automatic failure rejects later recovery");
        const faultOverflow = value(automaticFailureRuntime.onInvalidation(() => {
          const current = automaticFailureRuntime.get(automaticFailureSignal);
          if (current.ok) automaticFailureRuntime.set(automaticFailureSignal, Number(current.value) + 1);
        }), "faulted overflow observer registers");
        value(automaticFailureRuntime.set(automaticFailureSignal, 2), "faulted overflow write commits");
        check(automaticFailureRoot.executionStatus === "faulted", "notification overflow cannot downgrade a faulted root");
        value(faultOverflow.unsubscribe(), "faulted overflow observer removes");
        value(automaticFailureRoot.dispose(), "automatic-failure root disposes");
        value(automaticFailureRuntime.dispose(), "automatic-failure runtime disposes");

        const fallbackRuntime = value(await createReactiveCore(() => wasm), "host-error fallback runtime initializes");
        const fallbackSignal = value(fallbackRuntime.createSignal(0), "host-error fallback signal creates");
        let fallbackShouldFail = false;
        let reportedHostError;
        const previousReportError = globalThis.reportError;
        globalThis.reportError = (error) => { reportedHostError = error; };
        const fallbackContainer = document.createElement("section");
        document.body.appendChild(fallbackContainer);
        const fallbackRoot = value(createRoot(fallbackContainer, fallbackRuntime, { execution: "automatic" }), "host-error fallback root creates");
        value(fallbackRoot.mount(viewFor([{
          id: "host-error-fallback",
          signal: fallbackSignal,
          evaluations: 0,
          onEvaluate: () => fallbackShouldFail
            ? { ok: false, error: { kind: "internal", code: "fallback_binding_failure", operation: "execute_binding", resource: "computation" } }
            : undefined,
        }])), "host-error fallback root mounts");
        fallbackShouldFail = true;
        value(fallbackRuntime.set(fallbackSignal, 1), "host-error fallback write commits");
        await microtask();
        check(reportedHostError?.code === "fallback_binding_failure", "automatic failure uses the host reportError fallback");
        globalThis.reportError = previousReportError;
        value(fallbackRoot.dispose(), "host-error fallback root disposes");
        value(fallbackRuntime.dispose(), "host-error fallback runtime disposes");

        const manualFailureRuntime = value(await createReactiveCore(() => wasm), "manual-failure runtime initializes");
        const manualFailureSignal = value(manualFailureRuntime.createSignal(0), "manual-failure signal creates");
        let manualShouldFail = false;
        let manualErrorCalls = 0;
        const manualFailureContainer = document.createElement("section");
        document.body.appendChild(manualFailureContainer);
        const manualFailureRoot = value(createRoot(manualFailureContainer, manualFailureRuntime), "manual-failure root creates");
        value(manualFailureRoot.mount(viewFor([{
          id: "manual-failure",
          signal: manualFailureSignal,
          evaluations: 0,
          onEvaluate: () => manualShouldFail
            ? { ok: false, error: { kind: "internal", code: "manual_binding_failure", operation: "execute_binding", resource: "computation" } }
            : undefined,
        }])), "manual-failure root mounts");
        manualShouldFail = true;
        value(manualFailureRuntime.set(manualFailureSignal, 1), "manual failure write commits");
        expectError(manualFailureRoot.flush(), "manual_binding_failure", "manual failure returns structured result");
        check(manualErrorCalls === 0, "manual failure has no automatic error delivery");
        value(manualFailureRoot.dispose(), "manual-failure root disposes");
        value(manualFailureRuntime.dispose(), "manual-failure runtime disposes");

        const partialRuntime = value(await createReactiveCore(() => wasm), "partial-snapshot runtime initializes");
        const partialSignals = [
          value(partialRuntime.createSignal(0), "partial first signal creates"),
          value(partialRuntime.createSignal(0), "partial second signal creates"),
          value(partialRuntime.createSignal(0), "partial third signal creates"),
        ];
        let partialShouldFail = false;
        const partialEvaluations = [0, 0, 0];
        const partialContainer = document.createElement("section");
        document.body.appendChild(partialContainer);
        const partialRoot = value(createRoot(partialContainer, partialRuntime), "partial-snapshot root creates");
        value(partialRoot.mount(viewFor(partialSignals.map((signal, index) => ({
          id: "partial-" + index,
          signal,
          evaluations: partialEvaluations[index],
          onEvaluate: () => {
            partialEvaluations[index] += 1;
            return index === 1 && partialShouldFail
              ? {
                ok: false,
                error: {
                  kind: "internal",
                  code: "partial_snapshot_failure",
                  operation: "execute_binding",
                  resource: "computation",
                  failureMarker: "genuine-partial-binding-failure",
                },
              }
              : undefined;
          },
        })))), "partial-snapshot root mounts");
        partialShouldFail = true;
        for (const signal of partialSignals) value(partialRuntime.set(signal, 1), "partial snapshot write commits");
        const partialResult = partialRoot.flush();
        expectError(partialResult, "partial_snapshot_failure", "partial snapshot failure is returned");
        check(
          partialResult.error.pendingCount === 3 &&
          partialResult.error.processedCount === 1 &&
          partialResult.error.remainingCount === 1 &&
          partialResult.error.executedCount === 1 &&
          partialResult.error.skippedCount === 0,
          "partial snapshot reports exact consumed progress without replay claims",
        );
        check(partialEvaluations[0] === 2 && partialEvaluations[1] === 2 && partialEvaluations[2] === 1, "partial snapshot does not replay destructively consumed work");
        check(value(partialRoot.flush(), "partial snapshot follow-up flush").drainedCount === 0, "partial snapshot follow-up has no implicit retry");
        const genuinePartialFailureError = partialResult.error;
        correctiveCheck(
          genuinePartialFailureError.pendingCount === 3 &&
          genuinePartialFailureError.processedCount === 1 &&
          genuinePartialFailureError.remainingCount === 1 &&
          genuinePartialFailureError.executedCount === 1 &&
          genuinePartialFailureError.skippedCount === 0,
          "genuine partial failure retains its enriched binding progress",
        );
        value(partialRoot.dispose(), "partial-snapshot root disposes");
        value(partialRuntime.dispose(), "partial-snapshot runtime disposes");

        const reusedBoundaryBaseRuntime = value(await createReactiveCore(() => wasm), "reused-boundary runtime initializes");
        const reusedBoundaryRuntime = compatibleRuntimeWithDrainFailure(
          reusedBoundaryBaseRuntime,
          () => genuinePartialFailureError,
        );
        const reusedBoundarySignal = value(reusedBoundaryBaseRuntime.createSignal(0), "reused-boundary signal creates");
        const reusedBoundaryContainer = document.createElement("section");
        document.body.appendChild(reusedBoundaryContainer);
        const reusedBoundaryErrors = [];
        const reusedBoundaryReports = [];
        const reusedBoundaryRoot = value(createRoot(reusedBoundaryContainer, reusedBoundaryRuntime, {
          execution: "automatic",
          onExecutionError: (event) => reusedBoundaryErrors.push(event),
          onExecutionReport: (report) => reusedBoundaryReports.push(report),
        }), "reused-boundary root creates");
        value(reusedBoundaryRoot.mount(viewFor([{
          id: "reused-boundary",
          signal: reusedBoundarySignal,
          evaluations: 0,
        }])), "reused-boundary root mounts");
        value(reusedBoundaryBaseRuntime.set(reusedBoundarySignal, 1), "reused-boundary write succeeds");
        await microtask();
        const reusedBoundaryFailureReport = reusedBoundaryReports.find((report) => report.executionStatus === "faulted");
        correctiveCheck(
          reusedBoundaryErrors.length === 1 &&
          reusedBoundaryErrors[0]?.error?.code === genuinePartialFailureError.code &&
          reusedBoundaryErrors[0]?.error?.operation === genuinePartialFailureError.operation &&
          reusedBoundaryErrors[0]?.error?.failureMarker === "genuine-partial-binding-failure",
          "reused pre-snapshot failure remains structured after crossing roots",
        );
        correctiveCheck(
          reusedBoundaryFailureReport?.drainedCount === undefined &&
          reusedBoundaryFailureReport?.executedCount === undefined &&
          reusedBoundaryFailureReport?.skippedCount === undefined,
          "reused pre-snapshot failure does not inherit another root's binding metrics",
        );
        correctiveCheck(reusedBoundaryRoot.executionStatus === "faulted", "reused pre-snapshot failure faults the second root");
        const reusedBoundaryObservedStatus = reusedBoundaryRoot.executionStatus;
        const reusedBoundaryErrorCount = reusedBoundaryErrors.length;
        correctiveExpectError(reusedBoundaryRoot.flush(), "faulted_root", "reused faulted root rejects explicit flush");
        correctiveCheck(reusedBoundaryErrors.length === reusedBoundaryErrorCount, "reused faulted root does not duplicate automatic error delivery");
        value(reusedBoundaryRoot.dispose(), "reused-boundary root disposes");
        value(reusedBoundaryBaseRuntime.dispose(), "reused-boundary runtime disposes");
        document.body.removeChild(reusedBoundaryContainer);
        if (m55CorrectiveFailures.length !== 0) {
          throw new Error("M5.5 corrective F03 failures: " + m55CorrectiveFailures.join(", ") + "; observations=" + JSON.stringify({
            reusedBoundary: {
              reports: reusedBoundaryReports.map((report) => ({
                trigger: report.trigger,
                drainedCount: report.drainedCount,
                executedCount: report.executedCount,
                skippedCount: report.skippedCount,
                executionStatus: report.executionStatus,
              })),
              errors: reusedBoundaryErrors.map((event) => ({ code: event.error.code, operation: event.error.operation })),
              status: reusedBoundaryObservedStatus,
            },
          }));
        }

        const automaticPartialRuntime = value(await createReactiveCore(() => wasm), "automatic partial-snapshot runtime initializes");
        const automaticPartialSignals = [
          value(automaticPartialRuntime.createSignal(0), "automatic partial first signal creates"),
          value(automaticPartialRuntime.createSignal(0), "automatic partial second signal creates"),
          value(automaticPartialRuntime.createSignal(0), "automatic partial third signal creates"),
          value(automaticPartialRuntime.createSignal(0), "automatic partial generated signal creates"),
        ];
        let automaticPartialShouldFail = false;
        const automaticPartialEvaluations = [0, 0, 0, 0];
        let automaticPartialError;
        const automaticPartialReports = [];
        const automaticPartialContainer = document.createElement("section");
        document.body.appendChild(automaticPartialContainer);
        const automaticPartialRoot = value(createRoot(automaticPartialContainer, automaticPartialRuntime, {
          execution: "automatic",
          onExecutionError: (event) => { automaticPartialError = event.error; },
          onExecutionReport: (report) => automaticPartialReports.push(report),
        }), "automatic partial-snapshot root creates");
        const automaticPartialBindings = automaticPartialSignals.map((signal, index) => ({
          id: "automatic-partial-" + index,
          signal,
          evaluations: automaticPartialEvaluations[index],
          onEvaluate: (current, activeRuntime) => {
            automaticPartialEvaluations[index] += 1;
            if (index === 0 && automaticPartialShouldFail) {
              const generated = activeRuntime.set(automaticPartialSignals[3], 1);
              if (!generated.ok) return generated;
            }
            return index === 1 && automaticPartialShouldFail
              ? {
                ok: false,
                error: {
                  kind: "internal",
                  code: "automatic_partial_snapshot_failure",
                  // This error is returned after the snapshot was drained;
                  // the operation name is intentionally misleading.
                  operation: "drain_pending_bindings",
                  resource: "computation",
                  metadataOperation: "execute_binding",
                },
              }
              : undefined;
          },
        }));
        value(automaticPartialRoot.mount(viewFor(automaticPartialBindings)), "automatic partial-snapshot root mounts");
        automaticPartialShouldFail = true;
        for (const signal of automaticPartialSignals.slice(0, 3)) {
          value(automaticPartialRuntime.set(signal, 1), "automatic partial snapshot write commits");
        }
        await microtask();
        expectError({ ok: automaticPartialError === undefined, error: automaticPartialError }, "automatic_partial_snapshot_failure", "automatic partial snapshot failure is delivered");
        const partialFailureReport = automaticPartialReports.find((report) => report.executionStatus === "faulted");
        check(
          partialFailureReport?.drainedCount === 3 && partialFailureReport.executedCount === 1 && partialFailureReport.skippedCount === 0,
          "failed execution report preserves exact executed and unexecuted snapshot counts",
        );
        check(automaticPartialError?.operation === "drain_pending_bindings", "post-snapshot failure preserves the misleading operation");
        check(automaticPartialError?.metadataOperation === "execute_binding", "post-snapshot failure preserves its execution metadata while retaining its execution boundary");
        check(automaticPartialRoot.executionStatus === "faulted", "automatic partial snapshot enters faulted state");
        check(automaticPartialContainer.textContent === "1000", "successful earlier partial mutation remains committed");
        check(automaticPartialEvaluations[0] === 2 && automaticPartialEvaluations[1] === 2 && automaticPartialEvaluations[2] === 1 && automaticPartialEvaluations[3] === 1, "automatic partial snapshot does not replay or requeue unexecuted entries");
        check(value(automaticPartialRuntime.get(automaticPartialSignals[3]), "automatic partial generated value remains committed") === 1, "independently generated Rust work remains committed");
        check(value(automaticPartialRuntime.observeWorkState(), "automatic partial pending state").hasPendingWork, "independently generated Rust work remains pending");
        expectError(automaticPartialRoot.flush(), "faulted_root", "automatic partial fault rejects explicit flush");
        expectError(automaticPartialRoot.resume(), "faulted_root", "automatic partial fault rejects resume");
        value(automaticPartialRoot.dispose(), "automatic partial fault permits teardown");
        value(automaticPartialRuntime.dispose(), "automatic partial-snapshot runtime disposes");
        document.body.removeChild(automaticPartialContainer);

        const skippedBeforeFailureRuntime = value(await createReactiveCore(() => wasm), "skipped-before-failure runtime initializes");
        const skippedToggle = value(skippedBeforeFailureRuntime.createSignal(true), "skipped-before-failure toggle creates");
        const skippedBranchSignal = value(skippedBeforeFailureRuntime.createSignal(0), "skipped-before-failure branch signal creates");
        const skippedFailureSignal = value(skippedBeforeFailureRuntime.createSignal(0), "skipped-before-failure failure signal creates");
        const skippedTailSignal = value(skippedBeforeFailureRuntime.createSignal(0), "skipped-before-failure tail signal creates");
        let skippedShouldFail = false;
        let skippedBranchEvaluations = 0;
        let skippedFailureEvaluations = 0;
        let skippedTailEvaluations = 0;
        let skippedError;
        const skippedReports = [];
        const skippedContainer = document.createElement("section");
        document.body.appendChild(skippedContainer);
        const skippedTrueBranch = () => ({
          ok: true,
          value: {
            protocol: "ruseact.template",
            version: 1,
            templateId: "skipped-before-failure-branch",
            instantiate: () => ({
              nodes: [{ id: "skipped-branch-text", kind: "text", text: "" }],
              bindings: [{
                kind: "text",
                slot: "skipped-branch-binding",
                targetId: "skipped-branch-text",
                dependencies: [skippedBranchSignal],
                evaluate: ({ runtime: currentRuntime }) => {
                  const current = currentRuntime.get(skippedBranchSignal);
                  if (!current.ok) return current;
                  skippedBranchEvaluations += 1;
                  return { ok: true, value: String(current.value) };
                },
              }],
              listeners: [],
            }),
          },
        });
        const skippedFalseBranch = () => ({
          ok: true,
          value: {
            protocol: "ruseact.template",
            version: 1,
            templateId: "skipped-before-failure-empty",
            instantiate: () => ({ nodes: [], bindings: [], listeners: [] }),
          },
        });
        const skippedView = {
          protocol: "ruseact.template",
          version: 3,
          templateId: "skipped-before-failure-view",
          instantiate: () => ({
            nodes: [
              { id: "skipped-failure-text", kind: "text", text: "", order: 1 },
              { id: "skipped-tail-text", kind: "text", text: "", order: 2 },
            ],
            bindings: [
              {
                kind: "text",
                slot: "skipped-failure-binding",
                targetId: "skipped-failure-text",
                dependencies: [skippedFailureSignal],
                evaluate: ({ runtime: currentRuntime }) => {
                  const current = currentRuntime.get(skippedFailureSignal);
                  if (!current.ok) return current;
                  skippedFailureEvaluations += 1;
                  if (skippedShouldFail) {
                    return {
                      ok: false,
                      error: {
                        kind: "internal",
                        code: "skipped_before_failure",
                        operation: "execute_binding",
                        resource: "computation",
                      },
                    };
                  }
                  return { ok: true, value: String(current.value) };
                },
              },
              {
                kind: "text",
                slot: "skipped-tail-binding",
                targetId: "skipped-tail-text",
                dependencies: [skippedTailSignal],
                evaluate: ({ runtime: currentRuntime }) => {
                  const current = currentRuntime.get(skippedTailSignal);
                  if (!current.ok) return current;
                  skippedTailEvaluations += 1;
                  return { ok: true, value: String(current.value) };
                },
              },
            ],
            listeners: [],
            components: [],
            conditions: [{
              kind: "conditional",
              id: "skipped-condition",
              order: 0,
              dependencies: [skippedToggle],
              evaluate: ({ runtime: currentRuntime }) => currentRuntime.get(skippedToggle),
              whenTrue: skippedTrueBranch,
              whenFalse: skippedFalseBranch,
            }],
          }),
        };
        const skippedRoot = value(createRoot(skippedContainer, skippedBeforeFailureRuntime, {
          execution: "automatic",
          onExecutionError: (event) => { skippedError = event.error; },
          onExecutionReport: (report) => skippedReports.push(report),
        }), "skipped-before-failure root creates");
        value(skippedRoot.mount(skippedView), "skipped-before-failure root mounts");
        check(skippedBranchEvaluations === 1 && skippedFailureEvaluations === 1 && skippedTailEvaluations === 1, "skipped-before-failure entries execute once during mount");
        skippedShouldFail = true;
        value(skippedBeforeFailureRuntime.set(skippedToggle, false), "skipped-before-failure toggle write commits");
        value(skippedBeforeFailureRuntime.set(skippedBranchSignal, 1), "skipped-before-failure branch write commits");
        value(skippedBeforeFailureRuntime.set(skippedFailureSignal, 1), "skipped-before-failure failure write commits");
        value(skippedBeforeFailureRuntime.set(skippedTailSignal, 1), "skipped-before-failure tail write commits");
        await microtask();
        expectError({ ok: skippedError === undefined, error: skippedError }, "skipped_before_failure", "skipped-before-failure execution error is delivered");
        const skippedFailureReport = skippedReports.find((report) => report.executionStatus === "faulted");
        check(
          skippedFailureReport?.drainedCount === 4 && skippedFailureReport.executedCount === 1 && skippedFailureReport.skippedCount === 1,
          "failure report counts executed, renderer-skipped, failed, and unexecuted snapshot entries exactly",
        );
        check(skippedFailureReport?.executionStatus === "faulted" && skippedRoot.executionStatus === "faulted", "skipped-before-failure enters faulted state");
        check(skippedFailureEvaluations === 2 && skippedBranchEvaluations === 1 && skippedTailEvaluations === 1, "skipped and unexecuted entries are not replayed");
        check(skippedContainer.textContent === "00", "skipped-before-failure leaves failed and unexecuted DOM entries unchanged");
        expectError(skippedRoot.flush(), "faulted_root", "skipped-before-failure root rejects replay flush");
        value(skippedRoot.dispose(), "skipped-before-failure root disposes");
        value(skippedBeforeFailureRuntime.dispose(), "skipped-before-failure runtime disposes");
        document.body.removeChild(skippedContainer);

        const callbackSnapshotRuntime = value(await createReactiveCore(() => wasm), "callback snapshot runtime initializes");
        const callbackSnapshotSignal = value(callbackSnapshotRuntime.createSignal(0), "callback snapshot signal creates");
        const callbackSnapshotContainer = document.createElement("section");
        document.body.appendChild(callbackSnapshotContainer);
        let callbackSnapshotShouldFail = false;
        let capturedReportCallbacks = 0;
        let capturedErrorCallbacks = 0;
        let replacedReportCallbacks = 0;
        let replacedErrorCallbacks = 0;
        const callbackOptions = {
          execution: "automatic",
          onExecutionReport: () => { capturedReportCallbacks += 1; },
          onExecutionError: () => { capturedErrorCallbacks += 1; },
        };
        const callbackSnapshotRoot = value(createRoot(callbackSnapshotContainer, callbackSnapshotRuntime, callbackOptions), "callback snapshot root creates");
        callbackOptions.onExecutionReport = () => { replacedReportCallbacks += 1; };
        callbackOptions.onExecutionError = () => { replacedErrorCallbacks += 1; };
        value(callbackSnapshotRoot.mount(viewFor([{
          id: "callback-snapshot",
          signal: callbackSnapshotSignal,
          evaluations: 0,
          onEvaluate: () => callbackSnapshotShouldFail
            ? { ok: false, error: { kind: "internal", code: "callback_snapshot_failure", operation: "execute_binding", resource: "computation" } }
            : undefined,
        }])), "callback snapshot root mounts");
        callbackSnapshotShouldFail = true;
        value(callbackSnapshotRuntime.set(callbackSnapshotSignal, 1), "callback snapshot write commits");
        await microtask();
        check(capturedReportCallbacks === 1 && capturedErrorCallbacks === 1, "root snapshots validated execution callbacks at creation");
        check(replacedReportCallbacks === 0 && replacedErrorCallbacks === 0, "mutating original root options cannot replace captured callbacks");
        value(callbackSnapshotRoot.dispose(), "callback snapshot root disposes");
        value(callbackSnapshotRuntime.dispose(), "callback snapshot runtime disposes");
        document.body.removeChild(callbackSnapshotContainer);

        const obsoleteRuntime = value(await createReactiveCore(() => wasm), "obsolete-request runtime initializes");
        const obsoleteSignal = value(obsoleteRuntime.createSignal(0), "obsolete-request signal creates");
        const obsoleteComputation = value(obsoleteRuntime.createComputation(), "obsolete-request computation creates");
        value(obsoleteRuntime.subscribe(obsoleteSignal, obsoleteComputation), "obsolete-request computation subscribes");
        const obsoleteHost = new DeterministicHost();
        let obsoleteFlushes = 0;
        const obsoleteCoordinator = createRootExecutionCoordinator(
          obsoleteRuntime,
          () => {
            const drained = obsoleteRuntime.drainPendingComputations();
            if (!drained.ok) return drained;
            obsoleteFlushes += 1;
            if (obsoleteFlushes === 1) {
              const generated = obsoleteRuntime.set(obsoleteSignal, 2);
              if (!generated.ok) return generated;
            }
            return { ok: true, value: { drainedCount: drained.value.length, executedCount: drained.value.length, skippedCount: 0, pendingAfter: "not-inspected" } };
          },
          () => true,
          { host: obsoleteHost },
        );
        check(obsoleteCoordinator.status === "inactive", "obsolete-request coordinator creates");
        value(obsoleteRuntime.set(obsoleteSignal, 1), "obsolete-request initial write succeeds");
        value(obsoleteCoordinator.activate(), "obsolete-request coordinator activates");
        obsoleteHost.runMicrotasks();
        check(obsoleteHost.hostTasks.length === 1, "actual generated continuation is queued");
        value(obsoleteRuntime.disposeComputation(obsoleteComputation), "obsolete pending computation disposes");
        value(obsoleteRuntime.set(obsoleteSignal, 3), "obsolete-request quiescing write succeeds");
        check(obsoleteCoordinator.scheduledRequest === undefined, "actual quiescence invalidates the old host request");
        const freshComputation = value(obsoleteRuntime.createComputation(), "fresh computation creates");
        value(obsoleteRuntime.subscribe(obsoleteSignal, freshComputation), "fresh computation subscribes");
        value(obsoleteRuntime.set(obsoleteSignal, 4), "fresh external write succeeds");
        check(obsoleteCoordinator.scheduledRequest === "microtask", "fresh actual work uses initial microtask semantics");
        obsoleteHost.runMicrotasks();
        check(obsoleteFlushes === 2, "stale host callback cannot execute the fresh chain");
        obsoleteHost.runOneHostTask();
        check(obsoleteFlushes === 2, "stale actual host callback remains inert");
        value(obsoleteCoordinator.deactivate(), "obsolete-request coordinator deactivates");
        value(obsoleteRuntime.disposeComputation(freshComputation), "fresh computation disposes");
        value(obsoleteRuntime.disposeSignal(obsoleteSignal), "obsolete-request signal disposes");
        value(obsoleteRuntime.dispose(), "obsolete-request runtime disposes");

        const disposalRuntime = value(await createReactiveCore(() => wasm), "disposal runtime initializes");
        const disposalSignal = value(disposalRuntime.createSignal(0), "disposal signal creates");
        const disposalContainer = document.createElement("section");
        document.body.appendChild(disposalContainer);
        const disposalBinding = { id: "disposal", signal: disposalSignal, evaluations: 0 };
        const disposalRoot = value(createRoot(disposalContainer, disposalRuntime, { execution: "automatic" }), "disposal root creates");
        value(disposalRoot.mount(viewFor([disposalBinding])), "disposal root mounts");
        value(disposalRuntime.set(disposalSignal, 1), "disposal pending write succeeds");
        const disposalEvaluations = disposalBinding.evaluations;
        value(disposalRoot.dispose(), "disposal root disposes before scheduled work");
        await microtask();
        check(disposalBinding.evaluations === disposalEvaluations, "disposed root rejects pending scheduled callback");
        value(disposalRuntime.dispose(), "disposal runtime disposes");

        const cleanupFailureRuntime = value(await createReactiveCore(() => wasm), "cleanup-failure runtime initializes");
        const cleanupFailureSignal = value(cleanupFailureRuntime.createSignal(0), "cleanup-failure signal creates");
        const cleanupFailureContainer = document.createElement("section");
        document.body.appendChild(cleanupFailureContainer);
        const cleanupFailureBinding = { id: "cleanup-failure", signal: cleanupFailureSignal, evaluations: 0 };
        const cleanupFailureRoot = value(createRoot(cleanupFailureContainer, cleanupFailureRuntime, { execution: "automatic" }), "cleanup-failure root creates");
        value(cleanupFailureRoot.mount(viewFor([cleanupFailureBinding])), "cleanup-failure root mounts");
        value(cleanupFailureRuntime.set(cleanupFailureSignal, 1), "cleanup-failure pending write succeeds");
        const cleanupFailureEvaluations = cleanupFailureBinding.evaluations;
        const originalCleanupUnsubscribe = cleanupFailureRuntime.unsubscribe;
        cleanupFailureRuntime.unsubscribe = () => ({
          ok: false,
          error: { kind: "internal", code: "injected_cleanup_failure", operation: "unsubscribe", resource: "computation" },
        });
        const cleanupFailure = cleanupFailureRoot.dispose();
        expectError(cleanupFailure, "root_cleanup_failed", "cleanup failure is returned without suppression");
        check(cleanupFailure.error.cleanupCode === "binding_cleanup_failed", "genuine binding cleanup failure remains visible");
        check(cleanupFailureRoot.state === "cleanup_failed", "cleanup failure retains root cleanup_failed state");
        check(cleanupFailureRoot.executionStatus === "inactive", "cleanup failure cancels automatic coordination");
        cleanupFailureRuntime.unsubscribe = originalCleanupUnsubscribe;
        await microtask();
        check(cleanupFailureBinding.evaluations === cleanupFailureEvaluations, "cleanup failure invalidates stale scheduled callbacks");
        expectError(cleanupFailureRoot.dispose(), "root_cleanup_failed", "cleanup_failed root rejects unsafe reuse");
        expectError(createRoot(cleanupFailureContainer, cleanupFailureRuntime, { execution: "automatic" }), "duplicate_root", "cleanup_failed root retains container ownership");
        value(cleanupFailureRuntime.dispose(), "cleanup-failure runtime disposes");
        document.body.removeChild(cleanupFailureContainer);

        let looping = false;
        const loopSignal = value(scenarioRuntime.createSignal(0), "loop signal creates");
        const diagnostics = [];
        const loopBinding = {
          id: "loop",
          signal: loopSignal,
          evaluations: 0,
          onEvaluate: (current, activeRuntime) => {
            if (!looping) return undefined;
            return activeRuntime.set(loopSignal, Number(current) + 1);
          },
        };
        const loopContainer = document.createElement("section");
        document.body.appendChild(loopContainer);
        const loopRoot = value(createRootForTests(loopContainer, scenarioRuntime, {
          continuationBudget: 2,
          onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
        }), "bounded root creates");
        value(loopRoot.mount(viewFor([loopBinding])), "bounded root mounts");
        looping = true;
        value(scenarioRuntime.set(loopSignal, 1), "loop trigger succeeds");
        for (let index = 0; index < 5; index += 1) await tick();
        check(loopRoot.executionStatus === "paused", "continuation budget pauses automatic execution");
        check(diagnostics.some((diagnostic) => diagnostic.code === "continuation_budget_exhausted"), "budget exhaustion is diagnosed");
        check(value(scenarioRuntime.observeWorkState(), "paused work state").hasPendingWork, "paused execution preserves pending work");
        looping = false;
        value(loopRoot.resume(), "explicit coordinator resume succeeds after correction");
        await microtask();
        check(loopRoot.executionStatus === "idle", "explicit resume reaches quiescence");
        value(loopRoot.dispose(), "bounded root disposes");
        value(scenarioRuntime.dispose(), "scenario runtime disposes");

        const overflowRuntime = value(await createReactiveCore(() => wasm), "overflow runtime initializes");
        const overflowSignal = value(overflowRuntime.createSignal(0), "overflow signal creates");
        const runawaySubscription = value(overflowRuntime.onInvalidation(() => {
          const current = overflowRuntime.get(overflowSignal);
          if (current.ok) overflowRuntime.set(overflowSignal, Number(current.value) + 1);
        }), "overflow observer registers");
        value(overflowRuntime.set(overflowSignal, 1), "overflow trigger commits");
        check(value(overflowRuntime.observeNotificationStatus(), "overflow status").state === "overflowed", "pre-existing runtime overflow is observable");
        value(runawaySubscription.unsubscribe(), "overflow observer removes");
        const overflowDiagnostics = [];
        const overflowContainer = document.createElement("section");
        document.body.appendChild(overflowContainer);
        const overflowBinding = { id: "overflow", signal: overflowSignal, evaluations: 0 };
        const overflowRoot = value(createRoot(overflowContainer, overflowRuntime, { execution: "automatic" }), "overflow root creates");
        value(overflowRoot.mount(viewFor([overflowBinding])), "overflow root mounts");
        check(overflowRoot.executionStatus === "paused", "pre-existing notification overflow pauses the coordinator");
        check(overflowRoot.executionDiagnostics.some((diagnostic) => diagnostic.code === "notification_overflow"), "public root exposes notification overflow diagnostics");
        value(overflowRuntime.resumeNotificationDelivery(), "runtime notification recovery is explicit");
        value(overflowRoot.resume(), "coordinator recovery follows notification recovery");
        check(overflowRoot.executionStatus === "idle", "coordinator remains idle after recovered quiescence");
        value(overflowRoot.dispose(), "overflow root disposes");
        value(overflowRuntime.dispose(), "overflow runtime disposes");

        const otherRuntime = value(await createReactiveCore(() => wasm), "second runtime initializes");
        const otherSignal = value(otherRuntime.createSignal("other"), "second runtime signal creates");
        const otherContainer = document.createElement("section");
        document.body.appendChild(otherContainer);
        const otherBinding = { id: "other", signal: otherSignal, evaluations: 0 };
        const otherRoot = value(createRootForTests(otherContainer, otherRuntime), "independent root creates");
        value(otherRoot.mount(viewFor([otherBinding])), "independent root mounts");
        expectError(otherRuntime.get(signal), "foreign_instance", "cross-runtime signal access is rejected");
        check(value(otherRuntime.set(otherSignal, "other"), "independent runtime remains usable") === "unchanged", "unchanged write remains isolated");
        value(otherRoot.dispose(), "independent root disposes");

        const crossRuntimeA = value(await createReactiveCore(() => wasm), "cross-root source runtime initializes");
        const crossRuntimeB = value(await createReactiveCore(() => wasm), "cross-root target runtime initializes");
        const crossSource = value(crossRuntimeA.createSignal(0), "cross-root source signal creates");
        const crossTarget = value(crossRuntimeB.createSignal(0), "cross-root target signal creates");
        let crossEnabled = false;
        const crossTargetBinding = { id: "target", signal: crossTarget, evaluations: 0 };
        const crossSourceBinding = {
          id: "source",
          signal: crossSource,
          evaluations: 0,
          onEvaluate: (current) => crossEnabled ? crossRuntimeB.set(crossTarget, Number(current) + 100) : undefined,
        };
        const crossTargetContainer = document.createElement("section");
        const crossSourceContainer = document.createElement("section");
        document.body.append(crossTargetContainer, crossSourceContainer);
        const crossTargetRoot = value(createRootForTests(crossTargetContainer, crossRuntimeB), "cross-root target creates");
        const crossSourceRoot = value(createRootForTests(crossSourceContainer, crossRuntimeA), "cross-root source creates");
        value(crossTargetRoot.mount(viewFor([crossTargetBinding])), "cross-root target mounts");
        value(crossSourceRoot.mount(viewFor([crossSourceBinding])), "cross-root source mounts");
        crossEnabled = true;
        value(crossRuntimeA.set(crossSource, 1), "cross-root source write succeeds");
        await microtask();
        check(crossTargetContainer.textContent === "0", "cross-root generated work is deferred");
        await tick();
        check(crossTargetContainer.textContent === "101", "cross-root generated work uses a future host task");
        value(crossSourceRoot.dispose(), "cross-root source disposes");
        value(crossTargetRoot.dispose(), "cross-root target disposes");
        value(crossRuntimeA.dispose(), "cross-root source runtime disposes");
        value(crossRuntimeB.dispose(), "cross-root target runtime disposes");

        const manualCrossRuntimeA = value(await createReactiveCore(() => wasm), "manual cross-root source runtime initializes");
        const manualCrossRuntimeB = value(await createReactiveCore(() => wasm), "manual cross-root target runtime initializes");
        const manualCrossSource = value(manualCrossRuntimeA.createSignal(0), "manual cross-root source signal creates");
        const manualCrossTarget = value(manualCrossRuntimeB.createSignal(0), "manual cross-root target signal creates");
        let manualCrossEnabled = false;
        const manualCrossSourceBinding = {
          id: "manual-source",
          signal: manualCrossSource,
          evaluations: 0,
          onEvaluate: (current) => manualCrossEnabled
            ? manualCrossRuntimeB.set(manualCrossTarget, Number(current) + 200)
            : undefined,
        };
        const manualCrossTargetBinding = { id: "manual-target", signal: manualCrossTarget, evaluations: 0 };
        const manualCrossSourceContainer = document.createElement("section");
        const manualCrossTargetContainer = document.createElement("section");
        document.body.append(manualCrossSourceContainer, manualCrossTargetContainer);
        const manualCrossTargetRoot = value(createRootForTests(manualCrossTargetContainer, manualCrossRuntimeB), "manual cross-root target creates");
        const manualCrossSourceRoot = value(createRoot(manualCrossSourceContainer, manualCrossRuntimeA), "manual cross-root source creates");
        value(manualCrossTargetRoot.mount(viewFor([manualCrossTargetBinding])), "manual cross-root target mounts");
        value(manualCrossSourceRoot.mount(viewFor([manualCrossSourceBinding])), "manual cross-root source mounts");
        manualCrossEnabled = true;
        value(manualCrossRuntimeA.set(manualCrossSource, 1), "manual cross-root source write succeeds");
        value(manualCrossSourceRoot.flush(), "manual cross-root source flush succeeds");
        await microtask();
        check(manualCrossTargetContainer.textContent === "0", "manual cross-root generated work is not recursive");
        await tick();
        check(manualCrossTargetContainer.textContent === "201", "manual cross-root generated work uses a future host task");
        value(manualCrossSourceRoot.dispose(), "manual cross-root source disposes");
        value(manualCrossTargetRoot.dispose(), "manual cross-root target disposes");
        value(manualCrossRuntimeA.dispose(), "manual cross-root source runtime disposes");
        value(manualCrossRuntimeB.dispose(), "manual cross-root target runtime disposes");

        value(runtime.dispose(), "first runtime disposal succeeds");
        value(otherRuntime.dispose(), "second runtime disposal succeeds");
        window.__ruseactPublish({ ok: true, checks });
      } catch (error) {
        window.__ruseactPublish({ ok: false, checks, error: error instanceof Error ? error.message : String(error) });
      }
    </script>
  </body>
</html>`;
}

const browser = findBrowser();
const temporaryRoot = mkdtempSync(path.join(tmpdir(), "ruseact-m5.4-browser-"));
cpSync(bindingDirectory, path.join(temporaryRoot, "generated"), { recursive: true });
let server;
const requests = [];

try {
  execFileSync(process.execPath, [path.join(repositoryRoot, "scripts", "compile_browser_sources.mjs"), temporaryRoot], {
    cwd: repositoryRoot,
    stdio: "inherit",
  });
  writeFileSync(path.join(temporaryRoot, "index.html"), browserPage());
  server = createServer((request, response) => {
    try {
      const requestPath = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      requests.push(requestPath);
      const relativePath = decodeURIComponent(requestPath).replace(/^\/+/, "");
      const requestedFile = path.resolve(temporaryRoot, relativePath);
      const rootPrefix = temporaryRoot.endsWith(path.sep) ? temporaryRoot : `${temporaryRoot}${path.sep}`;
      if (requestedFile !== temporaryRoot && !requestedFile.startsWith(rootPrefix)) {
        response.writeHead(403);
        response.end("forbidden");
        return;
      }
      if (!existsSync(requestedFile)) {
        response.writeHead(404);
        response.end("not found");
        return;
      }
      response.writeHead(200, { "content-type": contentType(requestedFile) });
      createReadStream(requestedFile).pipe(response);
    } catch (error) {
      response.writeHead(500);
      response.end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address !== null && typeof address === "object");
  const result = await runBrowser(browser.command, [
    "--headless=new",
    "--no-sandbox",
    "--no-proxy-server",
    "--proxy-bypass-list=<-loopback>",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${path.join(temporaryRoot, "chromium-profile")}`,
    "--virtual-time-budget=30000",
    "--dump-dom",
    `http://127.0.0.1:${address.port}/index.html`,
  ]);
  if (result.error !== undefined || result.status !== 0) {
    throw new Error(`${browser.version} failed with status ${result.status} and signal ${result.signal}: ${result.error?.message ?? result.stderr}\nrequests: ${requests.join(", ")}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  }
  const encodedResult = result.stdout.match(/data-test-result="([^"]+)"/)?.[1];
  if (encodedResult === undefined) {
    throw new Error(`M5.3/M5.4 browser page did not publish a result; stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  }
  const testResult = JSON.parse(decodeURIComponent(encodedResult));
  if (!testResult.ok) throw new Error(`M5.3/M5.4 browser tests failed after ${testResult.checks.length} checks: ${testResult.error}`);
  console.log(`${browser.version} Ruseact M5.3/M5.4 coordinator lifecycle tests passed ${testResult.checks.length} checks`);
} finally {
  if (server !== undefined) await new Promise((resolve) => server.close(resolve));
  rmSync(temporaryRoot, { recursive: true, force: true });
}
