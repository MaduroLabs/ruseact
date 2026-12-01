import type {
  CoreError,
  CoreResult,
  ReactiveObserverError,
  ReactiveObserverSubscription,
  ReactiveNotificationStatus,
  ReactiveRuntime,
  ReactiveWorkState,
} from "ruseact";
import type { BindingFlushReport } from "./bindings.js";

export type CoordinatorExecutionState =
  | "inactive"
  | "idle"
  | "pending"
  | "running"
  | "paused"
  | "faulted";

export type CoordinatorRequestKind = "microtask" | "host-task";

export interface CoordinatorHost {
  queueMicrotask(callback: () => void): void;
  queueHostTask(callback: () => void): void;
}

export interface CoordinatorDiagnostic {
  readonly kind: "notification" | "observation" | "safety" | "execution" | "delivery";
  readonly code: string;
  readonly operation: string;
  readonly trigger?: CoordinatorRequestKind | "manual";
  readonly cause?: unknown;
  readonly pendingWork?: boolean;
  readonly batchDepth?: number;
  readonly continuationCount?: number;
}

export interface CoordinatorExecutionError {
  readonly code: string;
  readonly trigger: CoordinatorRequestKind;
  readonly error: CoreError;
}

export interface CoordinatorExecutionReport {
  readonly trigger: CoordinatorRequestKind | "manual";
  /** Undefined means the binding boundary could not establish this metric. */
  readonly drainedCount: number | undefined;
  readonly executedCount: number | undefined;
  readonly skippedCount: number | undefined;
  readonly durationMs: number;
  readonly continuationCount: number;
  readonly status: CoordinatorExecutionState;
}

export interface CoordinatorOptions {
  /** Internal test seam; the public renderer does not expose host scheduling. */
  readonly host?: CoordinatorHost;
  /** M5.1 validated model default; zero is useful for deterministic tests. */
  readonly continuationBudget?: number;
  readonly onDiagnostic?: (diagnostic: CoordinatorDiagnostic) => void;
  readonly onExecutionError?: (event: CoordinatorExecutionError) => void;
  readonly onExecutionReport?: (report: CoordinatorExecutionReport) => void;
}

export interface RootExecutionCoordinator {
  readonly status: CoordinatorExecutionState;
  readonly continuationCount: number;
  readonly scheduledRequest: CoordinatorRequestKind | undefined;
  readonly diagnostics: readonly CoordinatorDiagnostic[];
  activate(): CoreResult<void>;
  beforeManualFlush(): CoreResult<void>;
  afterManualFlush(result: CoreResult<BindingFlushReport>, durationMs?: number): void;
  deactivate(): CoreResult<void>;
  resume(): CoreResult<void>;
  isExecuting(): boolean;
}

const DEFAULT_CONTINUATION_BUDGET = 3;
const MAX_DIAGNOSTICS = 32;

const defaultHost: CoordinatorHost = {
  queueMicrotask: (callback) => queueMicrotask(callback),
  queueHostTask: (callback) => setTimeout(callback, 0),
};

// This is an execution context marker, not a scheduler or a work queue. It
// lets a notification caused by one root's binding update use a future host
// task when it targets another root, without creating global scheduling state.
const HOST_EXECUTION_CONTEXT: { depth: number } = { depth: 0 };

/**
 * Marks any binding execution path, including explicit manual flushes, as a
 * host-local execution turn. Notification observers use this marker to keep
 * synchronously generated cross-root work on a future host task.
 */
export function runInHostExecutionContext<T>(callback: () => T): T {
  HOST_EXECUTION_CONTEXT.depth += 1;
  try {
    return callback();
  } finally {
    HOST_EXECUTION_CONTEXT.depth -= 1;
  }
}

function success<T>(value: T): CoreResult<T> {
  return { ok: true, value };
}

function failure<T>(error: CoreError): CoreResult<T> {
  return { ok: false, error };
}

function coordinatorError(
  code: string,
  operation: string,
  message: string,
  fields: Record<string, unknown> = {},
): CoreError {
  return {
    kind: "internal",
    code,
    operation,
    resource: "root",
    message,
    ...fields,
  } as CoreError;
}

function isObject(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

function isCoreResult(value: unknown): value is CoreResult<unknown> {
  if (!isObject(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  if (candidate.ok === true) {
    return "value" in candidate;
  }
  const error = candidate.error;
  return (
    candidate.ok === false &&
    isObject(error) &&
    typeof (error as Record<string, unknown>).code === "string" &&
    typeof (error as Record<string, unknown>).operation === "string"
  );
}

function resultFromThrown(error: unknown, operation: string): CoreResult<never> {
  if (isObject(error)) {
    const candidate = error as Record<string, unknown>;
    if (typeof candidate.code === "string" && typeof candidate.operation === "string") {
      return failure({
        kind: "operational",
        code: candidate.code,
        operation: candidate.operation,
        resource: "root",
        message: error instanceof Error ? error.message : "runtime operation failed",
      } as CoreError);
    }
  }
  return failure(coordinatorError(
    "coordinator_operation_failed",
    operation,
    error instanceof Error ? error.message : "coordinator operation threw",
  ));
}

function callResult<T>(operation: string, callback: () => CoreResult<T>): CoreResult<T> {
  try {
    const result: unknown = callback();
    if (!isCoreResult(result)) {
      return failure(coordinatorError("internal_invariant", operation, "runtime returned a malformed CoreResult"));
    }
    return result as CoreResult<T>;
  } catch (error) {
    return resultFromThrown(error, operation);
  }
}

function rootIsMounted(isMounted: () => boolean): boolean {
  try {
    return isMounted();
  } catch {
    return false;
  }
}

function validBudget(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000;
}

function validWorkState(value: unknown): value is ReactiveWorkState {
  if (!isObject(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.hasPendingWork === "boolean" &&
    typeof candidate.batchDepth === "number" &&
    Number.isSafeInteger(candidate.batchDepth) &&
    candidate.batchDepth >= 0
  );
}

function validNotificationStatus(value: unknown): value is ReactiveNotificationStatus {
  if (!isObject(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.state === "ready" || candidate.state === "overflowed") &&
    typeof candidate.hasPendingInvalidation === "boolean" &&
    typeof candidate.hasPendingBatchCompletion === "boolean" &&
    typeof candidate.hasPendingObserverError === "boolean"
  );
}

type ExecutionClock = "performance" | "date";

export interface ExecutionTimeSample {
  readonly clock: ExecutionClock;
  readonly value: number;
}

function readExecutionSample(clock?: ExecutionClock): ExecutionTimeSample | undefined {
  if (clock === undefined || clock === "performance") {
    try {
      const candidate = globalThis.performance;
      if (candidate !== undefined && typeof candidate.now === "function") {
        const value = candidate.now();
        if (typeof value === "number" && Number.isFinite(value)) {
          return { clock: "performance", value };
        }
      }
    } catch {
      // Timing is observational only. A host timing failure must not affect
      // execution guards or committed renderer results.
    }
    if (clock === "performance") {
      return undefined;
    }
  }
  try {
    const value = Date.now();
    return typeof value === "number" && Number.isFinite(value)
      ? { clock: "date", value }
      : undefined;
  } catch {
    return undefined;
  }
}

/** Reads a host time for diagnostics; each measurement uses its own clock sample. */
export function readExecutionTime(): number | undefined {
  return readExecutionSample()?.value;
}

/** Captures the clock source as well as the start value for one measurement. */
export function startExecutionMeasurement(): ExecutionTimeSample | undefined {
  return readExecutionSample();
}

/**
 * Measures only with the clock selected at start. If that clock fails,
 * becomes malformed, or moves backwards, the documented safe fallback is 0.
 */
export function measureExecutionDuration(startedAt: ExecutionTimeSample | undefined): number {
  if (startedAt === undefined) {
    return 0;
  }
  const finishedAt = readExecutionSample(startedAt.clock);
  if (
    finishedAt === undefined ||
    finishedAt.clock !== startedAt.clock ||
    finishedAt.value < startedAt.value
  ) {
    return 0;
  }
  return finishedAt.value - startedAt.value;
}

function numericField(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

function safeNumericField(
  record: Record<string, unknown>,
  field: string,
): number | undefined {
  try {
    return numericField(record[field]);
  } catch {
    return undefined;
  }
}

function safeErrorForDelivery(error: CoreError): CoreError {
  const copy: Record<string, unknown> = {};
  try {
    for (const field of Object.keys(error as object)) {
      try {
        copy[field] = (error as unknown as Record<string, unknown>)[field];
      } catch {
        // A hostile error field must not prevent structured error delivery.
      }
    }
  } catch {
    // Fall through to the minimum safe CoreError below.
  }
  copy.kind = copy.kind === "operational" ? "operational" : "internal";
  copy.code = typeof copy.code === "string" ? copy.code : "coordinator_execution_failed";
  copy.operation = typeof copy.operation === "string" ? copy.operation : "automatic_flush";
  return copy as unknown as CoreError;
}

interface ExecutionFailureProgress {
  readonly drainedCount: number;
  readonly executedCount: number;
  readonly skippedCount: number;
}

function failureProgress(error: CoreError): ExecutionFailureProgress | undefined {
  const candidate = error as CoreError & Record<string, unknown>;
  let operation: unknown;
  try {
    operation = candidate.operation;
  } catch {
    return undefined;
  }
  // A drain failure occurs before the binding context has established a
  // destructive snapshot. Runtime-provided fields with progress-like names
  // are therefore not execution metrics.
  if (operation === "drain_pending_bindings" || operation === "drain_pending_computations") {
    return undefined;
  }

  const pendingCount = safeNumericField(candidate, "pendingCount");
  const processedCount = safeNumericField(candidate, "processedCount");
  const remainingCount = safeNumericField(candidate, "remainingCount");
  const executedCount = safeNumericField(candidate, "executedCount");
  const skippedCount = safeNumericField(candidate, "skippedCount");
  if (
    pendingCount === undefined ||
    processedCount === undefined ||
    remainingCount === undefined ||
    executedCount === undefined ||
    skippedCount === undefined ||
    processedCount + remainingCount + 1 !== pendingCount ||
    executedCount + skippedCount !== processedCount
  ) {
    return undefined;
  }
  return { drainedCount: pendingCount, executedCount, skippedCount };
}

export function createRootExecutionCoordinator(
  runtime: ReactiveRuntime,
  flush: () => CoreResult<BindingFlushReport>,
  isMounted: () => boolean,
  options: CoordinatorOptions = {},
): RootExecutionCoordinator {
  const host = options.host ?? defaultHost;
  const continuationBudget = options.continuationBudget ?? DEFAULT_CONTINUATION_BUDGET;
  let lifecycleActive = false;
  let schedulingEnabled = false;
  let executing = false;
  let manualExecution = false;
  let deliveringExecutionError = false;
  let deliveringDiagnostics = false;
  let deliveringExecutionReport = false;
  let executionState: CoordinatorExecutionState = "inactive";
  let scheduled: { readonly id: number; readonly epoch: number; readonly kind: CoordinatorRequestKind } | undefined;
  let nextRequestId = 0;
  let requestEpoch = 0;
  let continuationCount = 0;
  let deferredRequestKind: CoordinatorRequestKind | undefined;
  let notificationOverflowed = false;
  let subscriptions: ReactiveObserverSubscription[] = [];
  const diagnosticLog: CoordinatorDiagnostic[] = [];
  let suppressedDiagnostics = 0;
  const onDiagnostic = options.onDiagnostic;
  const onExecutionError = options.onExecutionError;
  const onExecutionReport = options.onExecutionReport;

  function addDiagnostic(diagnostic: CoordinatorDiagnostic): void {
    if (diagnosticLog.length >= MAX_DIAGNOSTICS) {
      diagnosticLog.shift();
      suppressedDiagnostics += 1;
    }
    diagnosticLog.push(diagnostic);
    if (onDiagnostic === undefined) {
      return;
    }
    if (deliveringDiagnostics) {
      suppressedDiagnostics += 1;
      return;
    }
    deliveringDiagnostics = true;
    try {
      runInHostExecutionContext(() => onDiagnostic(diagnostic));
    } catch (error) {
      if (diagnosticLog.length >= MAX_DIAGNOSTICS) {
        diagnosticLog.shift();
      }
      diagnosticLog.push({
        kind: "delivery",
        code: "coordinator_diagnostic_observer_failed",
        operation: "deliver_coordinator_diagnostic",
        cause: error,
      });
    } finally {
      deliveringDiagnostics = false;
    }
  }

  function invalidateScheduled(): void {
    requestEpoch += 1;
    scheduled = undefined;
  }

  function stopScheduling(nextState: "paused" | "faulted"): void {
    schedulingEnabled = false;
    invalidateScheduled();
    // Execution integrity failure is terminal for this coordinator. Later
    // notification/observation diagnostics may be useful, but they must not
    // downgrade a faulted root into a recoverable paused state.
    executionState = executionState === "faulted" ? "faulted" : nextState;
  }

  function observeWorkState(operation: string): CoreResult<ReactiveWorkState> {
    const result = callResult(operation, () => runtime.observeWorkState());
    if (!result.ok) {
      return result;
    }
    return validWorkState(result.value)
      ? result
      : failure(coordinatorError("invalid_work_state", operation, "runtime returned malformed work-state data"));
  }

  function reportObservationFailure(
    result: CoreResult<unknown>,
    trigger: CoordinatorRequestKind | "manual",
  ): void {
    const error = result.ok
      ? coordinatorError("internal_invariant", "observe_work_state", "observation failed without an error")
      : result.error;
    // Settle coordinator state before invoking diagnostic observers. A
    // diagnostic callback must observe the paused boundary and cannot race a
    // stale scheduled request.
    stopScheduling("paused");
    addDiagnostic({
      kind: "observation",
      code: error.code,
      operation: error.operation,
      trigger,
      cause: error,
    });
    // A committed operation must not be reported as failed because a later
    // observation failed. Automatic execution pauses at this safety boundary;
    // Rust pending work remains untouched for a later explicit recovery path.
  }

  function observeNotificationStatus(operation: string): CoreResult<ReactiveNotificationStatus> {
    const result = callResult(operation, () => runtime.observeNotificationStatus());
    if (!result.ok) {
      reportObservationFailure(result, "manual");
      return result;
    }
    if (!validNotificationStatus(result.value)) {
      const malformed = failure<ReactiveNotificationStatus>(coordinatorError(
        "invalid_notification_status",
        operation,
        "runtime returned malformed notification status data",
      ));
      reportObservationFailure(malformed, "manual");
      return malformed;
    }
    if (result.value.state === "overflowed") {
      notificationOverflowed = true;
      stopScheduling("paused");
      addDiagnostic({
        kind: "notification",
        code: "notification_overflow",
        operation,
        cause: result.value.overflow,
      });
    } else {
      notificationOverflowed = false;
    }
    return success(result.value);
  }

  function validateNotificationSurface(): CoreResult<void> {
    const candidate = runtime as unknown as Record<string, unknown>;
    const required = [
      "observeWorkState",
      "observeNotificationStatus",
      "onInvalidation",
      "onBatchComplete",
      "onObserverError",
    ] as const;
    for (const method of required) {
      if (typeof candidate[method] !== "function") {
        return failure(coordinatorError(
          "unsupported_runtime",
          "activate_coordinator",
          `runtime does not provide the M5.2 ${method} contract`,
        ));
      }
    }
    return success(undefined);
  }

  function effectiveRequestKind(kind: CoordinatorRequestKind): CoordinatorRequestKind {
    return HOST_EXECUTION_CONTEXT.depth > 0 ? "host-task" : kind;
  }

  function rememberDeferredRequest(kind: CoordinatorRequestKind): void {
    const effective = effectiveRequestKind(kind);
    if (effective === "host-task" || deferredRequestKind === undefined) {
      deferredRequestKind = effective;
    }
  }

  function stateEligibility(
    state: ReactiveWorkState,
    requestedKind: CoordinatorRequestKind,
  ): { readonly eligible: boolean; readonly requestKind?: CoordinatorRequestKind } {
    if (state.batchDepth !== 0) {
      if (state.hasPendingWork) {
        rememberDeferredRequest(requestedKind);
      } else {
        deferredRequestKind = undefined;
      }
      if (
        state.hasPendingWork &&
        executionState !== "paused" &&
        executionState !== "faulted" &&
        executionState !== "running"
      ) {
        executionState = "pending";
      }
      return { eligible: false };
    }
    if (!state.hasPendingWork) {
      // During a binding snapshot the authoritative queue can be empty after
      // the destructive snapshot drain even though the execution chain is
      // still alive. Preserve any deferred continuation intent until the
      // post-flush boundary decides whether the chain actually quiesced.
      if (!executing) {
        deferredRequestKind = undefined;
      }
      return { eligible: false };
    }
    const requestKind = deferredRequestKind ?? effectiveRequestKind(requestedKind);
    deferredRequestKind = undefined;
    return { eligible: true, requestKind };
  }

  function settleAuthoritativeQuiescence(state: ReactiveWorkState): void {
    if (state.hasPendingWork || executing) {
      return;
    }
    if (state.batchDepth !== 0) {
      // An open batch is not an execution-chain boundary. Keep any existing
      // continuation accounting until authoritative quiescence is observed
      // after the outermost batch closes.
      if (executionState !== "paused" && executionState !== "faulted") {
        executionState = "idle";
      }
      return;
    }
    // A callback for the completed chain may still be sitting in a host task
    // queue. Invalidate it before a later external write can start a fresh
    // chain with initial-microtask semantics.
    invalidateScheduled();
    deferredRequestKind = undefined;
    if (executionState !== "paused" && executionState !== "faulted") {
      continuationCount = 0;
      executionState = "idle";
    }
  }

  function request(kind: CoordinatorRequestKind): CoreResult<void> {
    const requestKind = effectiveRequestKind(kind);
    if (
      !lifecycleActive ||
      !schedulingEnabled ||
      executing ||
      executionState === "paused" ||
      executionState === "faulted" ||
      (scheduled !== undefined &&
        !(requestKind === "host-task" && scheduled.kind === "microtask"))
    ) {
      return success(undefined);
    }
    if (scheduled !== undefined) {
      // Do not downgrade a host-local generated continuation to an existing
      // initial microtask. Replace it with a new epoch while retaining one
      // valid outstanding request.
      invalidateScheduled();
    }
    const current = {
      id: ++nextRequestId,
      epoch: requestEpoch,
      kind: requestKind,
    } as const;
    scheduled = current;
    const callback = (): void => {
      const isCurrentRequest = scheduled?.id === current.id;
      if (isCurrentRequest) {
        scheduled = undefined;
      }
      if (
        !isCurrentRequest ||
        current.epoch !== requestEpoch ||
        !lifecycleActive ||
        !schedulingEnabled ||
        !rootIsMounted(isMounted)
      ) {
        return;
      }
      runScheduled(current);
    };
    try {
      if (requestKind === "microtask") {
        host.queueMicrotask(callback);
      } else {
        host.queueHostTask(callback);
      }
    } catch (error) {
      scheduled = undefined;
      stopScheduling("paused");
      addDiagnostic({
        kind: "delivery",
        code: "coordinator_schedule_failed",
        operation: requestKind === "microtask" ? "queue_microtask" : "queue_host_task",
        cause: error,
      });
      return failure(coordinatorError(
        "coordinator_schedule_failed",
        requestKind === "microtask" ? "queue_microtask" : "queue_host_task",
        error instanceof Error ? error.message : "host scheduling failed",
        { trigger: requestKind },
      ));
    }
    return success(undefined);
  }

  function requestFromAuthoritativeState(kind: CoordinatorRequestKind): CoreResult<void> {
    if (!lifecycleActive || !schedulingEnabled || !rootIsMounted(isMounted)) {
      return success(undefined);
    }
    const state = observeWorkState("coordinator_observe_work_state");
    if (!state.ok) {
      reportObservationFailure(state, "manual");
      return failure(state.error);
    }
    const eligibility = stateEligibility(state.value, kind);
    if (!eligibility.eligible) {
      settleAuthoritativeQuiescence(state.value);
      return success(undefined);
    }
    if (
      executionState !== "paused" &&
      executionState !== "faulted" &&
      executionState !== "running"
    ) {
      executionState = "pending";
      return request(eligibility.requestKind ?? kind);
    }
    return success(undefined);
  }

  function reportNotificationFailure(event: ReactiveObserverError): void {
    const candidate = isObject(event.error) ? event.error as Record<string, unknown> : undefined;
    if (event.phase === "notification-overflow") {
      notificationOverflowed = true;
      // Establish the safety boundary before invoking diagnostics. The
      // diagnostic observer must see a paused coordinator and no live request.
      stopScheduling("paused");
    }
    addDiagnostic({
      kind: "notification",
      code: typeof candidate?.code === "string" ? candidate.code : event.phase,
      operation: typeof candidate?.operation === "string" ? candidate.operation : "notification_observer",
      cause: event.error,
    });
    if (event.phase === "notification-overflow") {
      return;
    }
    // Never recover the notification layer implicitly. Re-observation is safe
    // and lets the coordinator avoid stranding authoritative pending work.
    requestFromAuthoritativeState("microtask");
  }

  function executionReport(
    trigger: CoordinatorRequestKind | "manual",
    result: CoreResult<BindingFlushReport>,
    durationMs: number,
  ): CoordinatorExecutionReport {
    if (result.ok) {
      return {
        trigger,
        drainedCount: result.value.drainedCount,
        executedCount: result.value.executedCount,
        skippedCount: result.value.skippedCount,
        durationMs: Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0,
        continuationCount,
        status: executionState,
      };
    }
    const progress = failureProgress(result.error);
    return {
      trigger,
      drainedCount: progress?.drainedCount,
      executedCount: progress?.executedCount,
      skippedCount: progress?.skippedCount,
      durationMs: Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0,
      continuationCount,
      status: executionState,
    };
  }

  function deliverExecutionReport(report: CoordinatorExecutionReport): void {
    if (onExecutionReport === undefined) {
      return;
    }
    if (deliveringExecutionReport) {
      // A report callback may synchronously call flush(), including an empty
      // flush that would otherwise produce another report. Suppress only the
      // nested report: the committed operation still completes normally and
      // no unbounded report backlog is retained.
      addDiagnostic({
        kind: "delivery",
        code: "execution_report_reentrant",
        operation: "deliver_execution_report",
        trigger: report.trigger === "manual" ? "manual" : report.trigger,
      });
      return;
    }
    deliveringExecutionReport = true;
    try {
      runInHostExecutionContext(() => onExecutionReport(report));
    } catch (error) {
      addDiagnostic({
        kind: "delivery",
        code: "execution_report_observer_failed",
        operation: "deliver_execution_report",
        trigger: report.trigger === "manual" ? "manual" : report.trigger,
        cause: error,
      });
    } finally {
      deliveringExecutionReport = false;
    }
  }

  function finishExecutionReportDelivery(deferredQuiescence: boolean): void {
    if (!deferredQuiescence || deliveringExecutionReport) {
      return;
    }
    // Report callbacks run in the same host-local execution turn as the
    // completed snapshot. Let any callback-generated write become a host-task
    // continuation before resetting the chain's safety accounting.
    requestFromAuthoritativeState("host-task");
  }

  function runScheduled(current: { readonly id: number; readonly epoch: number; readonly kind: CoordinatorRequestKind }): void {
    // Preflight is authoritative and precedes budget accounting. Empty
    // callbacks, open batches, and observation failures consume nothing. The
    // host-local marker is applied only to work generated by the callback,
    // not to the kind of the callback being evaluated.
    const before = observeWorkState("automatic_flush_preflight");
    if (!before.ok) {
      runInHostExecutionContext(() => reportObservationFailure(before, current.kind));
      return;
    }
    const eligibility = stateEligibility(before.value, current.kind);
    if (!eligibility.eligible) {
      settleAuthoritativeQuiescence(before.value);
      return;
    }

    if (eligibility.requestKind === "host-task") {
      if (continuationCount >= continuationBudget) {
        runInHostExecutionContext(() => {
          stopScheduling("paused");
          addDiagnostic({
            kind: "safety",
            code: "continuation_budget_exhausted",
            operation: "automatic_flush",
            trigger: current.kind,
            pendingWork: before.value.hasPendingWork,
            batchDepth: before.value.batchDepth,
            continuationCount,
          });
        });
        return;
      }
      continuationCount += 1;
    }

    executionState = "running";
    executing = true;
    const startedAt = startExecutionMeasurement();
    let result: CoreResult<BindingFlushReport>;
    let durationMs = 0;
    try {
      result = runInHostExecutionContext(() => callResult("automatic_flush", flush));
    } finally {
      // Capture the end timestamp at the binding boundary. Coordination and
      // observer delivery are intentionally excluded from execution time.
      durationMs = measureExecutionDuration(startedAt);
      executing = false;
    }

    if (!result.ok) {
      runInHostExecutionContext(() => {
        const deliveryError = safeErrorForDelivery(result.error);
        stopScheduling("faulted");
        deliverExecutionReport(executionReport(current.kind, result, durationMs));
        addDiagnostic({
          kind: "execution",
          code: deliveryError.code,
          operation: deliveryError.operation,
          trigger: current.kind,
          cause: deliveryError,
        });
        deliverExecutionError({
          code: deliveryError.code,
          trigger: current.kind,
          error: deliveryError,
        });
      });
      return;
    }
    const deferredQuiescence = onExecutionReport !== undefined;
    runInHostExecutionContext(() => coordinateAfterFlush(current.kind, false, deferredQuiescence));
    deliverExecutionReport(executionReport(current.kind, result, durationMs));
    finishExecutionReportDelivery(deferredQuiescence);
  }

  function deliverExecutionError(event: CoordinatorExecutionError): void {
    if (deliveringExecutionError) {
      return;
    }
    deliveringExecutionError = true;
    try {
      runInHostExecutionContext(() => {
        if (onExecutionError !== undefined) {
          onExecutionError(event);
          return;
        }
        // M5.4 keeps the public error callback surface deferred, but an
        // automatic failure must still reach the host by default. Prefer the
        // standard reportError hook when available and use console.error as
        // the non-throwing fallback so delivery cannot create a second
        // uncaught failure or recursive execution turn.
        const hostGlobal = globalThis as typeof globalThis & {
          reportError?: (error: unknown) => void;
        };
        if (typeof hostGlobal.reportError === "function") {
          hostGlobal.reportError(event.error);
        } else if (typeof hostGlobal.console?.error === "function") {
          hostGlobal.console.error("Ruseact automatic execution failed", event);
        }
      });
    } catch (error) {
      addDiagnostic({
        kind: "delivery",
        code: "execution_error_observer_failed",
        operation: "deliver_execution_error",
        trigger: event.trigger,
        cause: error,
      });
    } finally {
      deliveringExecutionError = false;
    }
  }

  function coordinateAfterFlush(
    trigger: CoordinatorRequestKind | "manual",
    preservePaused: boolean,
    deferQuiescence = false,
  ): void {
    const after = observeWorkState("automatic_flush_postflight");
    if (!after.ok) {
      reportObservationFailure(after, trigger);
      return;
    }
    if (after.value.hasPendingWork) {
      if (after.value.batchDepth !== 0) {
        rememberDeferredRequest(trigger === "manual" ? "host-task" : trigger);
        if (!preservePaused && executionState !== "paused" && executionState !== "faulted") {
          executionState = "pending";
        }
        return;
      }
      if (preservePaused || executionState === "paused") {
        executionState = "paused";
        return;
      }
      executionState = "pending";
      request("host-task");
      return;
    }
    if (preservePaused || executionState === "paused") {
      executionState = "paused";
      return;
    }
    if (deferQuiescence && executionState !== "faulted") {
      executionState = "idle";
      return;
    }
    settleAuthoritativeQuiescence(after.value);
  }

  function onInvalidation(): void {
    requestFromAuthoritativeState("microtask");
  }

  function onBatchComplete(): void {
    requestFromAuthoritativeState("microtask");
  }

  function cleanupSubscriptions(): CoreResult<void> {
    let firstError: CoreError | undefined;
    for (const subscription of subscriptions.splice(0)) {
      const result = callResult("unsubscribe_coordinator", () => subscription.unsubscribe());
      if (!result.ok && firstError === undefined) {
        firstError = result.error;
      }
    }
    return firstError === undefined ? success(undefined) : failure(firstError);
  }

  function activate(): CoreResult<void> {
    if (lifecycleActive) {
      return failure(coordinatorError("coordinator_active", "activate_coordinator", "coordinator is already active"));
    }
    if (!validBudget(continuationBudget)) {
      return failure(coordinatorError("invalid_coordinator_option", "activate_coordinator", "continuation budget is invalid"));
    }
    if (!rootIsMounted(isMounted)) {
      return failure(coordinatorError("invalid_root_state", "activate_coordinator", "root is not mounted"));
    }
    const compatible = validateNotificationSurface();
    if (!compatible.ok) {
      return compatible;
    }

    const registered: ReactiveObserverSubscription[] = [];
    const invalidation = callResult("on_invalidation", () => runtime.onInvalidation(onInvalidation));
    if (!invalidation.ok) return invalidation;
    registered.push(invalidation.value);
    const batch = callResult("on_batch_complete", () => runtime.onBatchComplete(onBatchComplete));
    if (!batch.ok) {
      cleanupSubscriptionsFor(registered);
      return batch;
    }
    registered.push(batch.value);
    const errors = callResult("on_observer_error", () => runtime.onObserverError(reportNotificationFailure));
    if (!errors.ok) {
      cleanupSubscriptionsFor(registered);
      return errors;
    }
    registered.push(errors.value);

    subscriptions = registered;
    lifecycleActive = true;
    schedulingEnabled = true;
    executionState = "idle";
    const status = observeNotificationStatus("activate_notification_status");
    if (!status.ok) {
      lifecycleActive = false;
      schedulingEnabled = false;
      cleanupSubscriptions();
      executionState = "inactive";
      return status;
    }
    const state = observeWorkState("activate_work_state");
    if (!state.ok) {
      lifecycleActive = false;
      schedulingEnabled = false;
      cleanupSubscriptions();
      executionState = "inactive";
      return state;
    }
    if (state.value.hasPendingWork && !notificationOverflowed) {
      executionState = "pending";
      if (state.value.batchDepth === 0) {
        request("microtask");
      } else {
        rememberDeferredRequest("microtask");
      }
    }
    return success(undefined);
  }

  function cleanupSubscriptionsFor(items: readonly ReactiveObserverSubscription[]): void {
    for (const subscription of items) {
      try {
        subscription.unsubscribe();
      } catch {
        // Activation is already failing; preserve the original failure.
      }
    }
  }

  function beforeManualFlush(): CoreResult<void> {
    if (!lifecycleActive) {
      return success(undefined);
    }
    if (executing) {
      return failure(coordinatorError(
        "reentrant_flush",
        "flush",
        "flush cannot be called reentrantly",
      ));
    }
    if (executionState === "faulted") {
      return failure(coordinatorError(
        "faulted_root",
        "flush",
        "faulted roots reject further explicit flushes",
      ));
    }
    invalidateScheduled();
    manualExecution = true;
    executing = true;
    if (executionState !== "paused") {
      executionState = "running";
    }
    return success(undefined);
  }

  function afterManualFlush(result: CoreResult<BindingFlushReport>, durationMs = 0): void {
    if (!manualExecution) {
      return;
    }
    manualExecution = false;
    executing = false;
    if (!lifecycleActive) return;
    if (!result.ok) {
      stopScheduling("faulted");
      deliverExecutionReport(executionReport("manual", result, durationMs));
      return;
    }
    const deferredQuiescence = onExecutionReport !== undefined;
    coordinateAfterFlush("manual", executionState === "paused", deferredQuiescence);
    deliverExecutionReport(executionReport("manual", result, durationMs));
    finishExecutionReportDelivery(deferredQuiescence);
  }

  function deactivate(): CoreResult<void> {
    if (executing) {
      return failure(coordinatorError(
        "coordinator_busy",
        "deactivate_coordinator",
        "coordinator cannot deactivate during execution",
      ));
    }
    if (!lifecycleActive) {
      executionState = "inactive";
      return success(undefined);
    }
    lifecycleActive = false;
    schedulingEnabled = false;
    invalidateScheduled();
    const cleaned = cleanupSubscriptions();
    executionState = "inactive";
    deferredRequestKind = undefined;
    return cleaned;
  }

  function resume(): CoreResult<void> {
    if (!lifecycleActive) {
      return failure(coordinatorError("coordinator_inactive", "resume_coordinator", "coordinator is inactive"));
    }
    if (executionState === "faulted") {
      return failure(coordinatorError("faulted_root", "resume_coordinator", "faulted roots cannot resume"));
    }
    if (executionState !== "paused") {
      return failure(coordinatorError("resume_not_allowed", "resume_coordinator", "coordinator is not paused"));
    }
    if (executing || deliveringExecutionError || deliveringDiagnostics) {
      return failure(coordinatorError("resume_reentrant", "resume_coordinator", "recovery is reentrant"));
    }
    const status = observeNotificationStatus("resume_notification_status");
    if (!status.ok) {
      return failure(status.error);
    }
    if (status.value.state === "overflowed") {
      return failure(coordinatorError(
        "notification_overflow",
        "resume_coordinator",
        "runtime notification delivery remains overflowed; recover it explicitly first",
      ));
    }
    continuationCount = 0;
    schedulingEnabled = true;
    executionState = "pending";
    return requestFromAuthoritativeState("microtask");
  }

  return {
    get status(): CoordinatorExecutionState {
      return executionState;
    },
    get continuationCount(): number {
      return continuationCount;
    },
    get scheduledRequest(): CoordinatorRequestKind | undefined {
      return scheduled?.kind;
    },
    get diagnostics(): readonly CoordinatorDiagnostic[] {
      return diagnosticLog.slice();
    },
    activate,
    beforeManualFlush,
    afterManualFlush,
    deactivate,
    resume,
    isExecuting: () => executing,
  };
}
