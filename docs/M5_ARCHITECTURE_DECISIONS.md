# M5 architecture decisions

Status: **architecture design frozen; M5.1 approved for closure.** Production
automatic execution implementation has not started and remains assigned to
the separately gated M5.2–M5.7 milestones.

This file records the 120 decisions supplied for M5.1-R1: G1–G6 contain 110
architecture decisions and G7 contains 10 governance and implementation
process decisions. The registry is complete only when every ID below remains
unique and present.

## Provenance

- G1 descriptions and ID mappings remain **normalized reconstructions from the
  previous design discussion**, not a verified verbatim transcript. Their
  historical reconstruction provenance is preserved while the supplied
  substance is accepted as the canonical baseline going forward.
- G7 was initially a **working process adopted by the M5.1-R1 prompt**. It is
  now formally approved as the governance baseline; its original provenance
  remains recorded here.
- The M5.1-R1 prompt supplied the registry reconstruction. The explicit human
  approval recorded below accepts G1–G7, the four ADRs, and the three
  refinements for the M5 architecture baseline. It does not mark future
  production APIs or scheduler behavior as implemented.

## Formal approval record

On 2026-11-29, following the successful M5.1-R3 review of PR #72, human
architecture approval accepted this registry as the canonical M5 baseline.
The approval reviewed head was
`ccff68f5539c0af64803848cb8525d5694e7642e`; PR #72 was subsequently merged
into `main` as `6a7267816ff7cb12dbb9456e2398a808af214e70`.

- All 120 G1–G7 decision IDs are approved and remain stable.
- INV-01 through INV-15 remain mandatory.
- M5.1 technical feasibility and findings F01–F10 are accepted as resolved
  within the technical-validation scope.
- Architecture status is **FROZEN**; M5.1 is **APPROVED FOR CLOSURE**.
- Production notification, observation, batch-state, and scheduling features
  remain unimplemented and are obligations for later approved milestones.

## Accepted ADRs

| ADR | Accepted direction |
| --- | --- |
| M5-001 | Runtime-level notification observer using successful changed-write hints. |
| M5-002 | Authoritative, non-destructive Rust/WASM work-state observation. |
| M5-003 | Rust-authoritative batch state with runtime notification after successful outermost batch completion. |
| M5-004 | Recoverable PAUSED state and fail-stop FAULTED state; no automatic snapshot replay, retry, or rollback. |

These ADRs approve the architecture direction and validation boundary. They do
not claim that the production APIs or scheduler described by them already
exist.

## Accepted architecture refinements

The following refinements are recorded separately from G1–G7 and do not change
the existing decision IDs:

- **REF-01:** Direct raw WASM writes are outside the supported automatic
  execution contract.
- **REF-02:** Minimal Rust/WASM ABI extensions are permitted for authoritative,
  non-destructive work-state observation.
- **REF-03:** Synchronous `resume()` during safety-diagnostic delivery must be
  rejected; explicit recovery after delivery remains supported.

## G1 — Execution Model & Scheduling Philosophy

| ID | Decision |
| --- | --- |
| G1.1 | Manual execution is the default. |
| G1.2 | Automatic execution is explicitly opt-in. |
| G1.3 | Signal mutation remains synchronous. |
| G1.4 | Preserve existing reactive invalidation semantics. |
| G1.5 | Manual and automatic execution share one execution engine. |
| G1.6 | Preserve one-pass snapshot flush semantics. |
| G1.7 | Explicit flush is allowed in automatic mode. |
| G1.8 | Execution mode is selected at root level. |
| G1.9 | Execution mode is immutable during a root's lifecycle. |
| G1.10 | Leave open the possibility of automatic execution becoming the default in a future release. |

## G2 — Scheduler Placement & Invalidation Architecture

| ID | Decision |
| --- | --- |
| G2.1 | Scheduler ownership is root-local. |
| G2.2 | Hybrid architecture: Runtime Notification + Root Coordinator. |
| G2.3 | Rust Core is the authoritative reactive source of truth. |
| G2.4 | Rust Core owns the pending computation queue. |
| G2.5 | Only the existing binding execution engine consumes pending work. |
| G2.6 | Prefer write-based invalidation hints; validate coverage. |
| G2.7 | Pending observation must be non-destructive. |
| G2.8 | No global scheduler. |
| G2.9 | Each automatic root has an independent coordinator. |
| G2.10 | Respect the outermost batch boundary. |
| G2.11 | Preserve Rust/WASM ABI unless evidence establishes a need for modification. |
| G2.12 | Host scheduling is separate from the reactive runtime. |
| G2.13 | Do not miss eligible pending work. |
| G2.14 | Handle pending work created before coordinator activation. |
| G2.15 | No recursive flush. |
| G2.16 | Preserve deferred scheduling intent. |
| G2.17 | Stale callbacks cannot execute after disposal. |

## G3 — Timing, Batching & Coalescing

| ID | Decision |
| --- | --- |
| G3.1 | Initial automatic execution uses microtasks. |
| G3.2 | Generated work continuation uses future host tasks. |
| G3.3 | Preserve synchronous explicit flush and manual execution. |
| G3.4 | Animation-frame scheduling is not the default M5 policy. |
| G3.5 | At most one valid outstanding scheduling request per root. |
| G3.6 | Signal mutation remains synchronous. |
| G3.7 | Preserve existing invalidation semantics. |
| G3.8 | Automatic execution is allowed only when the outermost batch is closed. |
| G3.9 | The reactive layer owns authoritative nested batch state. |
| G3.10 | No guarantee of automatic coalescing across await boundaries. |
| G3.11 | Explicit flush coordinates with and invalidates stale scheduling requests. |
| G3.12 | Logical cancellation is required where host callbacks cannot be canceled. |
| G3.13 | Support inter-flush yielding. |
| G3.14 | Intra-flush time slicing is deferred. |
| G3.15 | Internal host scheduling adapter must be replaceable and testable. |
| G3.16 | Public scheduling customization is deferred. |

## G4 — Execution Priority, Budget & Starvation Control

| ID | Decision |
| --- | --- |
| G4.1 | Single-priority execution. |
| G4.2 | Preserve existing computation ordering. |
| G4.3 | Priority lanes are deferred. |
| G4.4 | Do not add priority metadata to Rust Core. |
| G4.5 | Public priority API is deferred. |
| G4.6 | Time budget is observational and non-preemptive. |
| G4.7 | Do not split pending snapshots in M5. |
| G4.8 | Measure flush duration. |
| G4.9 | Automatic continuation requires a safety limit. |
| G4.10 | Convergence guard is root-owned. |
| G4.11 | Budget exhaustion does not prove a dependency cycle. |
| G4.12 | Budget exhaustion pauses automatic execution and reports a diagnostic. |
| G4.13 | Preserve pending work during safety interruptions. |
| G4.14 | Reset the convergence guard only when the execution chain ends or explicit recovery occurs. |
| G4.15 | Synchronous cross-root generated work uses task-based continuation. |
| G4.16 | Use host-local execution context, not a global scheduler. |
| G4.17 | Cooperative fairness; no hard latency guarantee. |
| G4.18 | Determine budget thresholds through technical validation. |

## G5 — Execution Lifecycle, Error Handling & Recovery

| ID | Decision |
| --- | --- |
| G5.1 | Preserve structured result/error handling. |
| G5.2 | Execution integrity failure uses fail-stop semantics. |
| G5.3 | Do not automatically continue a partially failed snapshot. |
| G5.4 | No automatic snapshot replay or retry. |
| G5.5 | No rollback in M5. |
| G5.6 | Fault containment is root-local. |
| G5.7 | Lifecycle state and execution state are independent. |
| G5.8 | PAUSED represents a recoverable safety interruption. |
| G5.9 | FAULTED represents execution integrity failure. |
| G5.10 | Initial mount remains synchronous. |
| G5.11 | Activate the coordinator only after successful mount. |
| G5.12 | Mount failure disables the coordinator. |
| G5.13 | Reject root lifecycle reentrancy before lifecycle mutation or cleanup side effects. |
| G5.14 | Preserve existing renderer-managed child disposal behavior. |
| G5.15 | Invalidate scheduled callbacks before teardown. |
| G5.16 | Cleanup failure must not reactivate the coordinator. |
| G5.17 | Explicit flush failures return structured results. |
| G5.18 | Automatic failures use root-level error delivery. |
| G5.19 | Default error delivery uses host error reporting. |
| G5.20 | Error handler failure must not cause recursive error delivery. |
| G5.21 | Allow eligible explicit one-pass flush while PAUSED. |
| G5.22 | Recovery from PAUSED requires explicit action. |
| G5.23 | FAULTED roots cannot resume or flush under the new fail-stop contract. |
| G5.24 | Resource reuse requires verified ownership and successful cleanup. |

## G6 — Public API, Developer Experience & Observability

| ID | Decision |
| --- | --- |
| G6.1 | Preserve `createRoot()` as the public entry point. |
| G6.2 | Add an optional third argument for root options. |
| G6.3 | Manual execution remains the default. |
| G6.4 | Root execution mode is immutable. |
| G6.5 | Use discriminated union options. |
| G6.6 | Validate options through TypeScript and runtime validation. |
| G6.7 | Preserve existing required `RendererRoot` members. |
| G6.8 | Introduce `AutomaticRendererRoot` as a subtype of `RendererRoot`. |
| G6.9 | Use TypeScript overloads for return-type inference. |
| G6.10 | Expose read-only execution status snapshots. |
| G6.11 | Do not directly expose internal coordinator states. |
| G6.12 | Preserve synchronous `flush()` signature. |
| G6.13 | Defer `nextTick()`, `whenIdle()`, `whenSettled()`, and asynchronous synchronization APIs. |
| G6.14 | Explicit recovery API is `resume()`. |
| G6.15 | Recovery returns `RendererResult<void>`. |
| G6.16 | Automatic error callback receives a structured root-level event. |
| G6.17 | Optional structured execution-report callback. |
| G6.18 | Preserve the existing `FlushReport` contract. |
| G6.19 | Introduce a separate `ExecutionReport` type. |
| G6.20 | Metrics ownership is root-local. |
| G6.21 | Observer failure does not invalidate successful execution. |
| G6.22 | Observer-generated work follows scheduling and yielding contracts. |
| G6.23 | Instrumentation must be lightweight and benchmarked. |
| G6.24 | Public scheduler customization is deferred. |
| G6.25 | Additive API compatibility, with documented correctness-related behavioral exceptions. |

## G7 — Architecture Consolidation & Implementation Planning

G7 originated as the working governance process supplied for M5.1-R1. Its
historical provenance is preserved, and its ten decisions are now formally
approved as the governance baseline.

| ID | Decision |
| --- | --- |
| G7.1 | G1–G6 constitute the architecture baseline. |
| G7.2 | Technical validation is mandatory before production implementation. |
| G7.3 | Preserve architectural invariants INV-01 through INV-15. |
| G7.4 | Maintain stable risk IDs and supporting evidence. |
| G7.5 | Follow implementation milestones M5.1 through M5.7. |
| G7.6 | Architecture freeze requires M5.1 review. |
| G7.7 | Architecture decision changes require explicit human approval. |
| G7.8 | Performance validation must be reproducible and compare equivalent workloads. |
| G7.9 | Feature branch → pull request → main. |
| G7.10 | Stop at every milestone review checkpoint; no automatic progression. |

## Target architecture and ownership

The architecture preserves these boundaries:

- **Rust Reactive Core:** signal storage, dependency graph, dirty propagation,
  authoritative pending queue, and authoritative batch state.
- **TypeScript Reactive Runtime:** public reactive API, handle management,
  WASM bridge, runtime notification boundary, and non-destructive work
  observation when validated and approved.
- **TypeScript DOM Renderer:** public renderer API, root lifecycle and
  ownership, root execution coordinator, host scheduling adapter, shared
  binding execution engine, and execution diagnostics.

Rust determines what is dirty. The scheduler determines when to execute. The
renderer determines how to update.

## Architectural invariants

| ID | Invariant |
| --- | --- |
| INV-01 | Rust is the authoritative reactive source of truth. |
| INV-02 | Scheduler must not duplicate the dependency graph. |
| INV-03 | Scheduler must never destructively drain the queue to inspect pending work. |
| INV-04 | Both execution modes share one execution engine. |
| INV-05 | One flush executes one snapshot. |
| INV-06 | Mutation and invalidation remain synchronous. |
| INV-07 | One valid outstanding scheduling request per automatic root, across both microtask and task scheduling. |
| INV-08 | Automatic execution respects the outermost batch boundary. |
| INV-09 | No recursive flush. |
| INV-10 | Generated continuations yield through future host tasks. |
| INV-11 | Stale callbacks cannot execute or invalidate newer requests. |
| INV-12 | Teardown disables scheduling before cleanup. |
| INV-13 | No automatic recovery from execution integrity failure. |
| INV-14 | Safety interruption preserves pending work. |
| INV-15 | Observability must not change execution correctness. |

The M5.1 validation report maps these invariants to source, model, and
real-stack evidence. It does not treat the proposed public API or any future
ABI extension as implemented.

## Public API reference for later milestones

The intended direction is additive and remains design-only in M5.1; approval
of the architecture does not implement these APIs:

```typescript
interface ManualRootOptions {
  readonly execution?: "manual";
}

interface AutomaticRootOptions {
  readonly execution: "automatic";
  readonly onExecutionError?: (event: ExecutionErrorEvent) => void;
  readonly onExecutionReport?: (report: ExecutionReport) => void;
}

type RootOptions = ManualRootOptions | AutomaticRootOptions;

interface AutomaticRendererRoot extends RendererRoot {
  readonly execution: "automatic";
  readonly executionStatus: ExecutionStatus;
  resume(): RendererResult<void>;
}
```

Manual execution remains the default. Public status vocabulary is `inactive`,
`idle`, `pending`, `running`, `paused`, and `faulted`; it describes coordinator
state and is not proof of reactive graph quiescence. Explicit `flush()` remains
synchronous. `nextTick()`, `whenIdle()`, `whenSettled()`, public scheduling
customization, and other asynchronous synchronization APIs remain deferred.

## M5.2-R3 approved notification refinements

These refinements amend the implementation treatment of the approved M5
architecture without renumbering or changing the 120 G1–G7 registry entries:

| ID | Refinement |
| --- | --- |
| N1 | Notification delivery is iterative and non-recursive. |
| N2 | Reentrant invalidation hints are coalesced. |
| N3 | Batch-completion intent is retained separately from invalidation intent. |
| N4 | The runtime does not maintain an unbounded per-write notification backlog. |
| N5 | Synchronous notification delivery rounds are bounded. |
| N6 | Exhaustion enters an explicit notification-overflow state. |
| N7 | Overflow emits a distinct structured diagnostic. |
| N8 | Committed signal and batch operation results remain successful. |
| N9 | Notification delivery recovery is explicit. |
| N10 | Recovery is rejected during notification or diagnostic delivery. |
| N11 | Recovery delivers coalesced hints, not historical per-write replay. |
| N12 | Future coordinators re-observe authoritative Rust work state. |

The approved hybrid is recorded in
[ADR M5.2-R2-001](M5.2-R2-NOTIFICATION-OVERFLOW-ADR.md) and implemented only
in the TypeScript runtime notification boundary. It does not add a root
coordinator, scheduler, renderer execution, or a duplicate Rust queue.

## M5.1 implementation boundary

M5.1-R1 may add evidence, validation-only models, and documentation. It must
not add the automatic scheduler, public scheduling API, priority lanes,
concurrency, time slicing, snapshot rollback/replay, automatic retry, or a
Rust/WASM ABI change merely for convenience. M5.2–M5.7 remain gated by the
review checkpoints defined by G7.
