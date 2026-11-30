import type { ComputationHandle, SignalHandle } from "./handles.js";

export type SupportedScalar = boolean | number | string;

export type SignalUpdate = "changed" | "unchanged";

export type CoreErrorKind = "operational" | "internal";

export interface CoreError {
  readonly kind: CoreErrorKind;
  readonly code: string;
  readonly operation: string;
  readonly resource?: string;
  readonly index?: number;
  readonly generation?: number;
}

export type CoreResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: CoreError };

export interface ReactiveWorkState {
  readonly hasPendingWork: boolean;
  readonly batchDepth: number;
}

export interface ReactiveInvalidationEvent {
  readonly kind: "changed-write";
}

export interface ReactiveBatchCompletionEvent {
  readonly kind: "outermost-batch-completed";
}

export type ReactiveObserverPhase =
  | "invalidation"
  | "batch-completion"
  | "notification-overflow";

export type ReactiveNotificationOrigin =
  | "invalidation"
  | "batch-completion"
  | "mixed";

export interface ReactiveNotificationOverflow {
  readonly code: "notification_overflow";
  readonly source: ReactiveNotificationOrigin;
  readonly deliveryBudget: number;
  readonly retainedInvalidation: boolean;
  readonly retainedBatchCompletion: boolean;
  readonly suppressedObserverErrors: number;
}

export type ReactiveNotificationState = "ready" | "overflowed";

export interface ReactiveNotificationStatus {
  readonly state: ReactiveNotificationState;
  readonly hasPendingInvalidation: boolean;
  readonly hasPendingBatchCompletion: boolean;
  readonly hasPendingObserverError: boolean;
  readonly overflow?: ReactiveNotificationOverflow;
}

export interface ReactiveObserverError {
  readonly phase: ReactiveObserverPhase;
  readonly error: unknown;
  readonly suppressedCount?: number;
}

export interface ReactiveObserverSubscription {
  unsubscribe(): CoreResult<void>;
}

export type ReactiveInvalidationObserver = (
  event: ReactiveInvalidationEvent,
) => void;

export type ReactiveBatchCompletionObserver = (
  event: ReactiveBatchCompletionEvent,
) => void;

export type ReactiveObserverErrorObserver = (
  event: ReactiveObserverError,
) => void;

export interface ReactiveNotificationSource {
  observeWorkState(): CoreResult<ReactiveWorkState>;
  observeNotificationStatus(): CoreResult<ReactiveNotificationStatus>;
  resumeNotificationDelivery(): CoreResult<void>;
  onInvalidation(
    observer: ReactiveInvalidationObserver,
  ): CoreResult<ReactiveObserverSubscription>;
  onBatchComplete(
    observer: ReactiveBatchCompletionObserver,
  ): CoreResult<ReactiveObserverSubscription>;
  onObserverError(
    observer: ReactiveObserverErrorObserver,
  ): CoreResult<ReactiveObserverSubscription>;
}

/**
 * The loading boundary deliberately accepts the generated module without
 * exposing its raw classes through the ReactiveCore API. Node, bundler, and
 * future browser loaders can each supply their own ES-module integration.
 */
export interface WasmModule {
  readonly WasmCore: new () => object;
}

export type WasmModuleLoader =
  () => WasmModule | Promise<WasmModule>;

export interface ReactiveCore {
  createSignal<T extends SupportedScalar>(
    initial: T,
  ): CoreResult<SignalHandle<T>>;

  get<T extends SupportedScalar>(
    signal: SignalHandle<T>,
  ): CoreResult<T>;

  set<T extends SupportedScalar>(
    signal: SignalHandle<T>,
    value: T,
  ): CoreResult<SignalUpdate>;

  disposeSignal<T extends SupportedScalar>(
    signal: SignalHandle<T>,
  ): CoreResult<void>;

  createComputation(): CoreResult<ComputationHandle>;

  disposeComputation(computation: ComputationHandle): CoreResult<void>;

  subscribe<T extends SupportedScalar>(
    signal: SignalHandle<T>,
    computation: ComputationHandle,
  ): CoreResult<boolean>;

  unsubscribe<T extends SupportedScalar>(
    signal: SignalHandle<T>,
    computation: ComputationHandle,
  ): CoreResult<boolean>;

  replaceDependencies(
    computation: ComputationHandle,
    dependencies: readonly SignalHandle<SupportedScalar>[],
  ): CoreResult<void>;

  beginBatch(): CoreResult<void>;
  endBatch(): CoreResult<void>;

  drainPendingComputations(): CoreResult<readonly ComputationHandle[]>;

  /** Optional for structural compatibility with pre-M5.2 manual consumers. */
  readonly observeWorkState?: ReactiveNotificationSource["observeWorkState"];
  readonly observeNotificationStatus?: ReactiveNotificationSource["observeNotificationStatus"];
  readonly resumeNotificationDelivery?: ReactiveNotificationSource["resumeNotificationDelivery"];
  readonly onInvalidation?: ReactiveNotificationSource["onInvalidation"];
  readonly onBatchComplete?: ReactiveNotificationSource["onBatchComplete"];
  readonly onObserverError?: ReactiveNotificationSource["onObserverError"];

  dispose(): CoreResult<void>;
}

export type ReactiveRuntime = ReactiveCore & ReactiveNotificationSource;
