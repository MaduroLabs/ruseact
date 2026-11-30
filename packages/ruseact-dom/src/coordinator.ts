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

export interface CoordinatorOptions {
  /** Internal test seam; the public renderer does not expose host scheduling. */
  readonly host?: CoordinatorHost;
  /** M5.1 validated model default; zero is useful for deterministic tests. */
  readonly continuationBudget?: number;
  readonly onDiagnostic?: (diagnostic: CoordinatorDiagnostic) => void;
  readonly onExecutionError?: (event: CoordinatorExecutionError) => void;
}

export interface RootExecutionCoordinator {
  readonly status: CoordinatorExecutionState;
  readonly continuationCount: number;
  readonly scheduledRequest: CoordinatorRequestKind | undefined;
  readonly diagnostics: readonly CoordinatorDiagnostic[];
  activate(): CoreResult<void>;
  beforeManualFlush(): void;
  afterManualFlush(result: CoreResult<BindingFlushReport>): void;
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
  let deliveringExecutionError = false;
  let deliveringDiagnostics = false;
  let executionState: CoordinatorExecutionState = "inactive";
  let scheduled: { readonly id: number; readonly epoch: number; readonly kind: CoordinatorRequestKind } | undefined;
  let nextRequestId = 0;
  let requestEpoch = 0;
  let continuationCount = 0;
  let deferredEligibility = false;
  let notificationOverflowed = false;
  let subscriptions: ReactiveObserverSubscription[] = [];
  const diagnosticLog: CoordinatorDiagnostic[] = [];
  let suppressedDiagnostics = 0;

  function addDiagnostic(diagnostic: CoordinatorDiagnostic): void {
    if (diagnosticLog.length >= MAX_DIAGNOSTICS) {
      diagnosticLog.shift();
      suppressedDiagnostics += 1;
    }
    diagnosticLog.push(diagnostic);
    if (options.onDiagnostic === undefined) {
      return;
    }
    if (deliveringDiagnostics) {
      suppressedDiagnostics += 1;
      return;
    }
    deliveringDiagnostics = true;
    try {
      options.onDiagnostic(diagnostic);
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
    executionState = nextState;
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
    stopScheduling("paused");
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
      addDiagnostic({
        kind: "notification",
        code: "notification_overflow",
        operation,
        cause: result.value.overflow,
      });
      stopScheduling("paused");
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

  function stateIsEligible(state: ReactiveWorkState): boolean {
    if (state.batchDepth !== 0) {
      deferredEligibility = state.hasPendingWork;
      if (state.hasPendingWork && executionState !== "paused" && executionState !== "faulted") {
        executionState = "pending";
      }
      return false;
    }
    deferredEligibility = false;
    return state.hasPendingWork;
  }

  function request(kind: CoordinatorRequestKind): void {
    if (
      !lifecycleActive ||
      !schedulingEnabled ||
      executing ||
      executionState === "paused" ||
      executionState === "faulted" ||
      scheduled !== undefined
    ) {
      return;
    }
    const requestKind = HOST_EXECUTION_CONTEXT.depth > 0 ? "host-task" : kind;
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
      addDiagnostic({
        kind: "delivery",
        code: "coordinator_schedule_failed",
        operation: requestKind === "microtask" ? "queue_microtask" : "queue_host_task",
        cause: error,
      });
      stopScheduling("paused");
    }
  }

  function requestFromAuthoritativeState(kind: CoordinatorRequestKind): void {
    if (!lifecycleActive || !schedulingEnabled || !rootIsMounted(isMounted)) {
      return;
    }
    const state = observeWorkState("coordinator_observe_work_state");
    if (!state.ok) {
      reportObservationFailure(state, "manual");
      return;
    }
    if (!stateIsEligible(state.value)) {
      if (!state.value.hasPendingWork && executionState !== "paused" && executionState !== "faulted") {
        executionState = "idle";
      }
      return;
    }
    if (executionState !== "paused" && executionState !== "faulted") {
      executionState = "pending";
      request(kind);
    }
  }

  function reportNotificationFailure(event: ReactiveObserverError): void {
    const candidate = isObject(event.error) ? event.error as Record<string, unknown> : undefined;
    addDiagnostic({
      kind: "notification",
      code: typeof candidate?.code === "string" ? candidate.code : event.phase,
      operation: typeof candidate?.operation === "string" ? candidate.operation : "notification_observer",
      cause: event.error,
    });
    if (event.phase === "notification-overflow") {
      notificationOverflowed = true;
      stopScheduling("paused");
      return;
    }
    // Never recover the notification layer implicitly. Re-observation is safe
    // and lets the coordinator avoid stranding authoritative pending work.
    requestFromAuthoritativeState("microtask");
  }

  function runScheduled(current: { readonly id: number; readonly epoch: number; readonly kind: CoordinatorRequestKind }): void {
    if (current.kind === "host-task") {
      if (continuationCount >= continuationBudget) {
        addDiagnostic({
          kind: "safety",
          code: "continuation_budget_exhausted",
          operation: "automatic_flush",
          trigger: current.kind,
          pendingWork: true,
          continuationCount,
        });
        stopScheduling("paused");
        return;
      }
      continuationCount += 1;
    }

    const before = observeWorkState("automatic_flush_preflight");
    if (!before.ok) {
      reportObservationFailure(before, current.kind);
      return;
    }
    if (!stateIsEligible(before.value)) {
      if (!before.value.hasPendingWork && executionState !== "paused") {
        executionState = "idle";
      }
      return;
    }

    executionState = "running";
    executing = true;
    let result: CoreResult<BindingFlushReport>;
    HOST_EXECUTION_CONTEXT.depth += 1;
    try {
      result = callResult("automatic_flush", flush);
    } finally {
      HOST_EXECUTION_CONTEXT.depth -= 1;
      executing = false;
    }

    if (!result.ok) {
      stopScheduling("faulted");
      addDiagnostic({
        kind: "execution",
        code: result.error.code,
        operation: result.error.operation,
        trigger: current.kind,
        cause: result.error,
      });
      deliverExecutionError({
        code: result.error.code,
        trigger: current.kind,
        error: result.error,
      });
      return;
    }
    coordinateAfterFlush(current.kind, false);
  }

  function deliverExecutionError(event: CoordinatorExecutionError): void {
    if (deliveringExecutionError || options.onExecutionError === undefined) {
      return;
    }
    deliveringExecutionError = true;
    try {
      options.onExecutionError(event);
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
  ): void {
    const after = observeWorkState("automatic_flush_postflight");
    if (!after.ok) {
      reportObservationFailure(after, trigger);
      return;
    }
    if (after.value.hasPendingWork) {
      if (after.value.batchDepth !== 0) {
        deferredEligibility = true;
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
    deferredEligibility = false;
    continuationCount = 0;
    executionState = "idle";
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
        deferredEligibility = true;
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

  function beforeManualFlush(): void {
    if (!lifecycleActive || executing) {
      return;
    }
    invalidateScheduled();
    if (executionState !== "paused" && executionState !== "faulted") {
      continuationCount = 0;
    }
  }

  function afterManualFlush(result: CoreResult<BindingFlushReport>): void {
    if (!lifecycleActive || executing) {
      return;
    }
    if (!result.ok) {
      if (executionState !== "paused") {
        stopScheduling("faulted");
      }
      return;
    }
    coordinateAfterFlush("manual", executionState === "paused");
  }

  function deactivate(): CoreResult<void> {
    if (!lifecycleActive) {
      executionState = "inactive";
      return success(undefined);
    }
    lifecycleActive = false;
    schedulingEnabled = false;
    invalidateScheduled();
    const cleaned = cleanupSubscriptions();
    executionState = "inactive";
    deferredEligibility = false;
    return cleaned;
  }

  function resume(): CoreResult<void> {
    if (!lifecycleActive) {
      return failure(coordinatorError("coordinator_inactive", "resume_coordinator", "coordinator is inactive"));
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
    requestFromAuthoritativeState("microtask");
    return success(undefined);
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
