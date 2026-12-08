# Ruseact

**An experimental React-inspired runtime powered by Rust.**

Ruseact explores alternative approaches to building a reactive frontend
framework, with a Rust-based reactive core and a TypeScript/JSX-facing API.

The goal is to investigate reactivity, scheduling, and rendering architectures
without relying on React Fiber.

> **Experimental / Early development**
>
> Ruseact is a research-oriented engineering project, not a production-ready
> framework or a drop-in replacement for React.

**[Explore the live Ruseact alpha.1 applications](https://ruseact-example.vercel.app/)**

## Examples

The independently maintained consumer applications live in
[MaduroLabs/ruseact-example](https://github.com/MaduroLabs/ruseact-example) and
use independently installed Ruseact `0.1.0-alpha.1` packages:

- **Hello World** — mounts a static view after packaged WASM initialization.
- **Counter** — demonstrates scalar signals, native events, and explicit flushing.
- **Conditional Playground** — demonstrates lazy conditional regions and nested ownership.
- **Todo Application** — demonstrates keyed items, retained field updates, and filtering.
- **Reorderable List** — demonstrates keyed native movement and retained DOM/input state.

## Why Ruseact?

Modern frontend frameworks make different architectural trade-offs around
state management, scheduling, and rendering.

Ruseact explores a different separation of responsibilities:

- **Rust:** Reactive graph, signal identity, dependency management, and future
  scheduling.
- **TypeScript/JavaScript:** Component execution and browser-facing integration.
- **DOM adapter:** Native M3.2 host operations, M3.3 explicit bindings, the
  M3.4 root lifecycle, the approved M4.2 public renderer MVP, the narrow M4.3
  JSX/TSX compiler MVP, the approved M4.4.2 one-shot component subset, the
  approved M4.4.3 conditional-region subset, and the M4.4.4 keyed-list
  implementation are present. M4.5.1 and the M4.5.1.1 alpha.1 refresh add an
  installable experimental tarball pipeline without publishing packages.

The project is an architectural experiment. No performance advantage or React
API compatibility is claimed.

## M5.1 technical validation

M5.1 contains the canonical 120-entry architecture registry, an isolated
validation model, and a source-level audit for the proposed automatic
execution architecture. Human review has accepted the registry, M5-001 through
M5-004, REF-01 through REF-03, and findings F01–F10. The architecture design
is frozen and M5.1 is approved for closure.

M5.1 does not add automatic execution, a scheduler, a notification API, or a
new Rust/WASM contract. Production notification, non-destructive
pending-observation, authoritative batch-state exposure, and automatic
coordination remain unimplemented obligations for M5.2–M5.6; they must not be
read as completed features. M5.1-R3 adds model coverage for paused-state
preservation, safety-diagnostic recovery guards, caught-callback assertion
integrity, and manual-versus-automatic error delivery. It also runs a
temporary-copy experiment against the actual Rust core, WASM bridge, and
TypeScript runtime; this is feasibility evidence only and adds no production
API. A dedicated hosted CI job runs the registry, model, isolated proofs, and
real-stack probes. See
[the M5.1 validation record](docs/m5.1-technical-validation.md),
[the working registry](docs/M5_ARCHITECTURE_DECISIONS.md), and its
[evidence manifest](docs/m5.1-evidence-manifest.json).

## M5.2 runtime notification foundation

M5.2 adds the production prerequisite for a future root-owned execution
coordinator while keeping execution manual and explicit. Rust remains the
authoritative owner of the pending computation queue and nested batch state.
`ReactiveGraph::has_pending_work()` and `ReactiveGraph::batch_depth()` are
read-only observations: they do not consume work, clear dirty flags, reorder
the FIFO queue, or execute computations.

The WASM bridge exposes this state as a copied
`Uint32Array([hasPendingWork, batchDepth])`. The TypeScript runtime provides
`observeWorkState()`, `onInvalidation()`, `onBatchComplete()`, and
`onObserverError()` on the stronger runtime returned by `createReactiveCore()`.
Only successful changed writes emit invalidation hints; unchanged and failed
writes do not. Changed writes without subscribers may still emit a hint.
Successful completion of the outermost batch emits one batch-completion hint;
inner and invalid batch boundaries do not. Observers are instance-local,
explicitly removable, snapshot-delivered, and exception-isolated. Notification
delivery never drains the queue or synchronously executes the renderer.
Reentrant notification delivery is iterative and bounded to 1,024 events per
synchronous turn. M5.2-R3 uses separate coalesced invalidation and
batch-completion intent, enters an explicit `overflowed` notification state on
budget exhaustion, and reports a structured `notification_overflow`
diagnostic. Committed signal and batch operations remain successful. Callers
recover explicitly with `resumeNotificationDelivery()` after correcting or
removing the problematic observer; registration and later mutations do not
implicitly resume delivery. Recovery replays no historical writes, drains no
Rust work, and executes no renderer flush. Inactive subscriptions release their
owner and callback references and remain safe to release again. If work-state
observation fails after a committed `endBatch()`, the batch result remains
successful, the failure is reported through the observer-error boundary, and no
unverified completion hint is emitted.

The M5.2-R2 safety review remains historical evidence for the original backlog
limitation. Its approved R3 hybrid contract is documented in the
[M5.2-R2 overflow ADR](docs/M5.2-R2-NOTIFICATION-OVERFLOW-ADR.md) and covered
by the real-WASM `test:m5.2:r3` acceptance probe. This is not automatic
scheduling or a claim of global application convergence.

The final M5.2-R4 review also verifies post-commit observation diagnostics
during error delivery and real generated-WASM overflow evidence for exact
1,025- and 2,048-event finite chains, multi-write observer fanout, subscribed
pending work, and authoritative batch depth during overflow. An investigated
M3.5 benchmark artifact had one unrelated native-DOM calibration row unresolved
because timer-quantized samples exceeded the existing dispersion gate; no
benchmark thresholds or scenarios were weakened. The unchanged hosted rerun
passed the complete benchmark job on the R4 head. M5.3 now provides an
internal root-local coordinator for review; its public automatic-root API and
lifecycle recovery remain future work.

The DOM renderer continues to use the existing manual binding and retained
signal-write paths. Direct raw WASM mutation is outside the supported
automatic-execution contract. Old generated WASM modules fail closed with
`unsupported_abi` because the observation export is required; structural
manual `ReactiveCore` consumers remain compatible. The internal M5.3
coordinator requires the stronger notification source explicitly.

After generating matching Node bindings, run:

```bash
RUSEACT_WASM_BINDGEN_OUT=target/m5.2-node-bindgen \
  corepack pnpm test:m5.2:notifications
RUSEACT_WASM_BINDGEN_OUT=target/m5.2-node-bindgen \
  corepack pnpm test:m5.2:r3
RUSEACT_WASM_BINDGEN_OUT=target/m5.2-node-bindgen \
  corepack pnpm benchmark:m5.2:notifications
```

The benchmark uses checked, interleaved changed-write workloads with zero, one,
and two observers, plus a current direct-WASM boundary baseline. It has no
pass/fail threshold. It measures Rust/WASM/TypeScript runtime overhead only;
it is not automatic scheduler or browser performance evidence. No automatic
scheduling, root execution coordinator, priority, continuation, or new
renderer API is included in M5.2. See
[the M5.2 contract record](docs/m5.2-runtime-notification.md).

## Multi-agent engineering infrastructure

The repository records the approved D01–D20 governance system and exact
AG-01–AG-20 role registry in `docs/agent-infrastructure/`. Every specialized
and shared capability maps to a grouped skill with an executable procedure;
the validator also exercises negative cases for unauthorized spawning,
reviewer writes, malformed mappings, inconsistent review SHAs, and fail-closed
activation.

The installed Codex 0.160.0 environment has executed the native AG-01
delegation backend and exposes worktree support. The official project custom
agent format is `.codex/agents/*.toml`, but named project-agent dispatch was
blocked by the audited harness and subagents inherit parent permissions. The
generic fallback can execute explicit role-context child tasks, but it does
not provide native role ACLs or child worktree isolation. The current
activation mode is `disabled`: Main Codex owns execution directly, while the
approved role descriptors, grouped skills, typed packets, and canonical policy
records remain dormant. Sub-agents are opt-in only with explicit human
authorization. External ChatGPT review replaces the inactive mandatory
internal review gate; protected Git workflow and human merge approval remain
required. A later `process-enforced` or `native-verified` activation requires
explicit human approval and corresponding evidence. Run
`python3 scripts/validate_agent_infrastructure.py`,
`python3 scripts/test_agent_infrastructure.py`, and
`python3 scripts/evaluate_agent_workflow.py` for the infrastructure checks.

## Development status

| Milestone                  | Status          |
| -------------------------- | --------------- |
| M0 — Workspace foundation  | Complete        |
| M1.1 — Signal foundation   | Complete        |
| M1.2 — Dependency tracking | Complete        |
| M1.3 — Dirty propagation | Complete        |
| M1.4 — Batching            | Complete        |
| M1.5 — Core verification and benchmark baseline | Complete |
| M2.1 — WASM ABI design | Reviewed and approved |
| M2.2 — Rust WASM exports | Complete |
| M2.2.1 — Computation identity bridge | Complete |
| M2.3 — TypeScript runtime bridge | Complete |
| M2.4 — Browser and WASM integration testing | Complete; hosted CI verification passed |
| M2.5 — WASM bridge performance benchmark | Complete; hosted measurement integrity passed |
| M3.1 — DOM renderer architecture design | Complete; public renderer decisions remain deferred |
| M3.2 — DOM host operations | Complete; hosted Chromium validation passed |
| M3.3 — Reactive DOM bindings | Internal explicit binding prototype complete; no public renderer API |
| M3.4 — Root mount and lifecycle | Internal root lifecycle prototype complete; no public renderer API |
| M3.5 — End-to-end DOM integration and benchmark | Complete; hosted Chromium correctness and benchmark integrity passed |
| M3.5.1 — DOM benchmark calibration hardening | Complete; hosted calibration verification passed |
| M4.1 — Public renderer and compiler contract design | Complete; M4.2 subset approved |
| M4.2 — Public renderer MVP | Complete; hosted Chromium verification passed |
| M4.3 — JSX/TSX compiler MVP | Complete; hosted Chromium verification passed |
| M4.4.1 — Component and structural rendering contract | Complete; conditional and keyed contracts remain deferred |
| M4.4.2 — Function components and nested ownership | Complete; hosted Chromium verification passed |
| M4.4.3 — Conditional structural regions | Complete; hosted Chromium verification passed |
| M4.4.4 — Keyed lists and stable DOM identity | Complete; hosted Chromium and benchmark verification passed |
| M4.4.5 — Owner-scoped structural identity hardening | Complete; promoted to main |
| M4.5.1.1 — Alpha.1 distribution refresh | Complete; promoted to main |
| M5.1 — Technical validation and architecture freeze | Complete; architecture frozen and approved for closure; production execution remains unimplemented |
| M5.2 — Runtime notification foundation | Implemented; bounded coalesced notifications and explicit overflow recovery; scheduler not started |
| M5.3 — Root execution coordinator | Complete; internal root-local coordinator with preserved one-pass execution |
| M5.4 — Lifecycle and failure integration | Complete; fail-stop lifecycle, recovery guards, and cleanup failure boundaries |
| M5.5 — Public API and observability | Complete; merged to `main`; public automatic-root surface and installed-package evidence recorded |
| M5.6 — Performance and distribution validation | M56-V-EVIDENCE/v1 includes class-bound synthetic validation and candidate-bundle ingestion with frozen pairing, provenance, trial, summary, and VAL-08 checks; the [M56-05 harness contract](docs/m5.6-runtime-harness-contract.md) now has a separate injected-driver synthetic adapter and deterministic smoke test, while runtime evidence capture has not started |
| Scheduling and execution   | Not implemented |
| WASM integration           | M2.3 Node/WASM runtime and M2.4 hosted browser verification complete |
| DOM renderer               | M3.1 design, M3.2–M3.5 internal path, and M4.2 public static renderer complete |
| Compiler integration       | M4.3 intrinsic TSX, M4.4.2 component placement, M4.4.3 conditional transforms, and provisional M4.4.4 keyed syntax implemented |
| Manual-approval main-only workflow | Implemented; CI and protected rulesets remain enabled |

### Currently implemented

The Rust reactive core supports:

- Typed signals with graph-owned storage.
- Graph-scoped generational identities.
- Change detection using `PartialEq`.
- Explicit computation registration.
- Bidirectional signal-computation dependencies.
- Subscription, unsubscription, and dependency replacement.
- Dependency cleanup on disposal.
- Validation of stale and foreign handles.
- Changed-signal dirty propagation with deterministic, deduplicated pending
  computation IDs.
- Explicit pending-work draining without computation execution.
- Explicit nested batching that keeps pending work gated until the outermost
  batch ends.
- Deterministic reference-model stress coverage for dependency, queue,
  lifecycle, batching, graph-isolation, and generational-identity invariants.
- A dependency-free Rust-native benchmark baseline for core graph operations;
  these measurements are not browser, JavaScript, WASM-bridge, or rendering
  benchmarks.
- A first `wasm-bindgen` bridge in `crates/ruseact-wasm` with explicit graph
  disposal, opaque validated signal and computation handles, scalar signal
  operations, dependency metadata operations, nested batching, and copied
  pending-computation IDs. The bridge does not execute computations.
- A validated `WasmCore.computation_identity()` export that returns the copied
  `(slot, generation)` metadata for an existing live computation handle. The
  accessor is instance-bound and read-only; it does not construct handles from
  caller-provided numeric identities.
- A TypeScript runtime in `packages/ruseact` with opaque instance-owned signal
  and computation handles, explicit disposal, scalar validation, dependency
  operations, nested batching, structured `CoreResult` errors, and safe
  pending-computation identity resolution.
- An internal `packages/ruseact-dom` host context for owned HTML element and
  text creation, deterministic insertion/removal, safe text and attribute
  updates, narrow `value`/`checked`/`disabled` property writes, native event
  listener lifecycle, ownership validation, and explicit cleanup. The host
  context is not exported from the package entry point.
- An internal M3.3 binding context in `packages/ruseact-dom/src/bindings.ts`
  that creates legitimate runtime computations, registers explicit signal
  dependencies, performs initial JavaScript-owned updates, resolves pending
  computation handles in FIFO order, and performs one explicit flush pass.
  It borrows the runtime, signals, and host context; it does not add a second
  reactive graph or dispose borrowed resources.
- An internal M3.4 root context in `packages/ruseact-dom/src/root.ts` that
  claims one container, coordinates one host and one binding context while
  mounted, provides an imperative construction scope, performs explicit
  mount/flush/unmount/dispose transitions, and rolls back renderer-owned
  nodes, listeners, subscriptions, and computations on mount failure.
- A test-only M2.5 benchmark harness that separates direct generated WASM
  calls, public TypeScript runtime calls, and real Chromium execution. It
  records deterministic 16/64/256-signal workloads, raw samples, summaries,
  correctness checks, and structured artifacts without changing runtime APIs.
- An M3.5 test-only end-to-end harness that drives the real Rust/WASM runtime
  through the internal root and binding contexts into native Chromium DOM
  mutations. Its benchmark workloads measure explicit mount, signal update,
  binding flush, and teardown phases separately; it does not add scheduling or
  a public renderer API.

- An M4.2 public `ruseact-dom` façade with `createRoot(container, runtime)`;
  typed `RendererRoot` lifecycle operations; immutable static mount plans;
  stable local node IDs; scalar text, supported attribute/property, and native
  listener slots; explicit signal dependencies; structured renderer results;
  one-shot mount semantics; and delegation to the existing M3.2–M3.4
  ownership, binding, and cleanup pipeline.

- An internal M4.3/M4.4.2/M4.4.3/M4.4.4 compiler module in
  `packages/ruseact-compiler` that parses a deliberately limited TSX subset
  with the TypeScript Compiler API and emits executable ESM compatible with
  `ViewDescription` versions 1, 2, 3, and the provisional version-4 keyed-list
  subset. It generates deterministic static node, component, structural, and
  slot IDs, preserves
  JavaScript closures and event handlers, requires explicit compiler-only
  dependency markers, and reports source-located diagnostics for unsupported
  syntax. Component setup is supplied separately through `defineComponent`;
  the compiler does not add a component rerender engine or structural
  reconciliation.

- The M4.4.5 fix branch scopes conditional and keyed structural registration
  by the exact private owner object and local region ID, while retaining the
  structural kind in each record. Template-local IDs may therefore repeat
  across component and branch scopes without colliding, while duplicate IDs
  within one valid scope remain rejected. The
  existing Rust pending queue, computation identities, renderer protocols,
  and manual flush boundary are unchanged. A new matching distribution is
  required before the separate consumer can use this correction.

- An M4.4.1 design for component identity, hierarchical resource ownership,
  anchored conditional regions, keyed-only list identity, and their compiler
  and flush boundaries. M4.4.2 implements the approved one-shot component and
  nested-owner subset. M4.4.3 implements the approved conditional-region
  subset. M4.4.4 adds only the approved keyed-list subset; component
  rerendering, unkeyed lists, and scheduling remain deferred.

M4.1 defined the renderer/compiler contract and the project owner approved the
narrow M4.2 subset. M4.2 implements the public root façade over the internal
lifecycle, static mount plans, explicit binding slots, structured results, and
manual flush. M4.3 emits the intrinsic version-1 plan with provisional
`ruseact.bindText`, `bindAttribute`, and `bindProperty` compiler markers, not
public runtime APIs. M4.4.2 adds only the approved static version-2 component
placements and hierarchical ownership. M4.4.3 adds version-3 private comment
anchors, explicit boolean selector regions, branch-local ownership, and shared
scalar/structural one-pass dispatch. M4.4.4 adds version-4 keyed-only list
regions with SameValueZero keys, pre-mutation validation, JavaScript
collection publication through an explicit revision signal, stable item-owned
scalar signals, and deterministic native range movement. Keyed lists do not
add automatic dependency tracking, scheduling, unkeyed behavior, or component
rerendering.

The M4.4.1 proposal in
[docs/m4.4-component-structural-design.md](docs/m4.4-component-structural-design.md)
keeps those capabilities deferred while defining alternatives and approval
gates for M4.4.2–M4.4.4. Its recommended hybrid uses one-shot component setup,
explicit owner scopes, anchored conditionals, and keyed-only lists. No part of
that proposal changes the implemented M4.2/M4.3 protocol.

Rust computation execution, automatic dependency tracking, and scheduling are
not implemented. M3.3 and M3.4 execute explicitly registered JavaScript
updates only. The private compiler remains a narrow M4.3–M4.4.4 transform,
not a general JSX compatibility layer; browser bundler integration, worker
handle transfer, unkeyed lists, hooks, and component rerendering remain
deferred.

M3.1 documents a proposed DOM renderer architecture in
[docs/dom-renderer-design.md](docs/dom-renderer-design.md). The proposal
recommends a hybrid design with compiler-assisted static templates and
fine-grained JavaScript-owned DOM bindings, plus an explicit fallback while
compiler work is pending. It does not add renderer code, computation
execution, automatic dependency tracking, scheduling, or a public DOM API.

## Repository structure

- `crates/ruseact-core` — Platform-independent Rust reactive core.
- `crates/ruseact-wasm` — Rust-to-JavaScript WASM bridge for the approved M2.2
  scalar and reactive-identity ABI.
- `packages/ruseact` — TypeScript runtime bridge and shared scalar/handle
  types.
- `packages/ruseact-compiler` — private TypeScript Compiler API transform for
  the supported M4.3–M4.4.4 TSX subset; M4.5.1 can pack it as a build-time
  tarball, but it is not published.
- `packages/ruseact-dom` — Browser host adapter, explicit bindings, internal
  root lifecycle, the M4.2 public renderer façade, and the M4.4.4 keyed-list
  structural path.
- `docs` — Architecture decisions and technical documentation.

The [M2.1 WASM ABI design](docs/wasm-abi-design.md) records the reviewed
handle, value, ownership, error, and pending-work contract. M2.2 and M2.2.1
implement the Rust bridge; M2.3 adds the typed runtime wrapper without
duplicating the reactive engine.

Example applications are maintained in a separate repository.

The planned DOM renderer design and M3.2 implementation handoff are recorded
in [docs/dom-renderer-design.md](docs/dom-renderer-design.md). Example
applications, including a future Counter consumer, remain in the separate
`ruseact-example` repository and are not added here.

## M3.2 internal DOM host operations

M3.2 establishes the internal browser mutation layer in
`packages/ruseact-dom/src/host.ts`. A host context explicitly claims a future
root container and owns nodes it creates. A module-private ownership registry
rejects foreign-context and foreign-document mutations, while disposal
removes only safe, owned nodes and releases listener records. Unrelated
container children are preserved.

The implemented host supports HTML element and text creation, deterministic
`insertBefore`/append/remove operations, escaped text updates, string
attributes, the narrow `value`/`checked`/`disabled` property set, and native
event listeners with duplicate detection and exact cleanup. The HTML namespace
is the only supported namespace; SVG is intentionally rejected. Invalid,
foreign, detached, and disposed resources produce internal `DomHostError`
values. Raw HTML, arbitrary property assignment, synthetic events, a virtual
DOM, and a public root lifecycle are not implemented. M3.4 consumes this host
only through its internal root coordinator.

The browser test command is `corepack pnpm test:browser:dom`. It uses the
existing hosted Chromium job; the InstaBox environment is not treated as an
authoritative local browser environment because it cannot reliably reach its
own temporary HTTP server. Reactive bindings and root lifecycle execution
remain internal functionality; no public root/flush lifecycle is exported.

## M3.3 internal reactive DOM bindings

M3.3 adds `createBindingContext(host, runtime)` in the internal
`packages/ruseact-dom/src/bindings.ts` module. The package entry point remains
empty, so this is not a public renderer API. A binding creates one legitimate
`ComputationHandle`, replaces its explicit signal dependencies atomically,
executes its JavaScript-owned update function once, and stores the binding by
the opaque computation handle.

`flush()` calls the existing runtime drain exactly once, resolves the returned
handles through the private binding map, and executes live bindings in
Rust-provided FIFO order. It does not schedule work, infer dependencies, drain
again, or execute Rust callbacks. Signal writes performed during an update stay
pending for a later explicit flush. Reentrant flushes are rejected.

One active binding context is permitted per dedicated `ReactiveCore` instance.
The context borrows the runtime, signals, host context, and DOM nodes; it owns
only its computations and subscriptions. Binding and context disposal removes
subscriptions and computations without disposing the borrowed runtime or
signals. Unknown pending computations fail closed because the existing runtime
drain is global and destructive; shared-runtime renderer support remains
deferred.

The browser command is `corepack pnpm test:browser:bindings`. It builds the
real release WASM bindings and runs explicit text, attribute, property,
ordering, batching, reentrancy, disposal, foreign-instance, detached-target,
and unknown-pending checks in hosted Chromium. No public root, component,
compiler, scheduler, or automatic tracking behavior is added.

## M3.4 internal root mount and lifecycle

M3.4 adds `createRootContext(container, runtime)` in the internal
`packages/ruseact-dom/src/root.ts` module. The module is not re-exported from
`packages/ruseact-dom/src/index.ts`; it is an imperative construction boundary,
not a finalized public `createRoot()` contract.

An active root privately claims one Element or DocumentFragment and borrows
the container and ReactiveCore. A root creates one HostContext and, while
mounted, one BindingContext. The mount scope delegates element/text creation,
insertion, attributes, narrow properties, event listeners, and explicit
binding registration to those existing contexts. It does not duplicate DOM
ownership or reactive graph state.

The lifecycle is explicit: `created` → `mounting` → `mounted` →
`unmounting` → `unmounted` → `disposed`. A mount failure disposes successful
binding registrations and host resources, removes only renderer-created
nodes, preserves unrelated container children, and releases the container
claim when cleanup succeeds. Cleanup failures enter a fail-closed
`cleanup_failed` state and retain the root claim rather than pretending that
all resources were released.

`flush()` delegates to the M3.3 one-pass binding flush and is valid only while
mounted. There is no automatic scheduling, recursive drain, component
execution, or dependency inference. Unmount disposes renderer computations
and subscriptions before host listener/node cleanup; borrowed signals and the
ReactiveCore remain live. Container reuse requires a new root after successful
cleanup. Multiple active binding roots must use separate ReactiveCore
instances because the existing pending queue is global and destructive.

The hosted browser command is `corepack pnpm test:browser:root`. It exercises
real WASM, host operations, binding updates, explicit flush, event cleanup,
rollback, detachment, duplicate containers, runtime isolation, unmount, and
container reuse. This section describes the internal M3.4 boundary; the
package entry point now additionally exposes the approved M4.2 façade, while
component, compiler, scheduler, and structural renderer behavior remain future
work.

## M3.5 end-to-end DOM integration and benchmark

M3.5 validates the complete internal path:

```text
signal write → RustReactiveCore dirty propagation → WASM bridge →
TypeScript computation resolution → explicit binding execution → native DOM mutation
```

The real-browser correctness command is:

```bash
corepack pnpm test:browser:e2e
```

It initializes the actual generated WASM module, mounts a small imperative
counter fixture, dispatches native events, verifies explicit `root.flush()`
behavior, and checks cleanup, ownership, runtime isolation, and container
reuse. Updates are intentionally manual: M3.5 does not add a scheduler,
automatic dependency tracking, or a public `createRoot()` API.

The separate browser benchmark uses bounded workload sizes of 1, 10, 100, and
1000 bindings:

```bash
corepack pnpm benchmark:browser:dom
corepack pnpm benchmark:dom:validate -- target/m3.5-results/dom-results.json
```

Mount, unchanged write, changed write plus flush, multi-write flush, binding
fan-out, independent bindings, attribute/property updates, and root cleanup
are reported as separate phases. A small native DOM implementation runs the
same host mutation shapes as a reference for DOM host work only. It does not
include RustReactiveCore, WASM, binding dispatch, or renderer lifecycle work,
so it is not a framework comparison. The harness uses warmups, bounded
adaptive calibration, positive finite samples, actual operation counts, and
strict machine-readable integrity checks. Hosted Chromium is authoritative;
the InstaBox localhost browser limitation means local browser execution is
not reported as a pass. Numeric results are published as CI artifacts and
summarized in [the M3.5 benchmark report](docs/benchmarks/m3.5-dom-e2e-baseline.md).

M3.5.1 keeps the same strict integrity policy while adding three bounded,
workload-specific repetition floors for fast cases that repeatedly exhausted
the 64-batch calibration cap: size-1 shared fan-out uses 32 cycles, size-10
native attribute/property mutation uses 32 cycles, and size-100 native
lifecycle uses 4 cycles. These floors execute additional real operations and
are recorded in the result configuration; they do not widen dispersion gates,
filter samples, or convert unresolved rows into valid measurements. See the
[M3.5.1 calibration record](docs/benchmarks/m3.5.1-dom-calibration-hardening.md).

The native attribute/property size-1 row later exhausted the existing bounded
calibration cap twice under matching hosted Chrome/Linux metadata, with final
calibration samples of 1.64–1.72 ms. Its floor is therefore 640 cycles so the
same 2 ms target can be reached before the cap; operation semantics, two
warmups, ten measured trials, dispersion gates, and resource limits are
unchanged. The earlier 128-cycle artifacts remain historical and are not
pooled with the adjusted output.

## M4.1 public renderer and compiler contract design

M4.1 is documentation-only. The candidate public API is a façade resembling
`createRoot(container, runtime)` with explicit `mount`, `flush`, `unmount`,
and `dispose` operations. This is not exported or executable yet. The
recommended view direction is a hybrid whose primary path is compiler-assisted
static DOM templates with stable text/attribute/property binding slots and a
narrow imperative fallback.

The proposed compiler boundary uses a versioned template IR with stable local
node and binding IDs, explicit operation kinds, dependency metadata, source
locations, and future structural anchors. It must preserve JavaScript lexical
scope and evaluation order and must never construct WASM handles, store DOM
objects in Rust, or infer that arbitrary identifiers are signals.

The architecture design compares public API, view, component, dependency,
structural, and scheduling alternatives and proposes M4.2–M4.5 implementation
boundaries. The M4.2 subset of the façade, static mount plan, explicit
dependency model, one-shot lifecycle, structured results, and manual flush was
subsequently approved and implemented. Compiler, component, keyed-list, and
automatic scheduling choices remain deferred. See
[docs/m4-public-renderer-compiler-design.md](docs/m4-public-renderer-compiler-design.md).

## M4.2 public renderer MVP

M4.2 exports the first public DOM façade from `ruseact-dom`:

```ts
const rootResult = createRoot(container, runtime);
if (rootResult.ok) {
  const root = rootResult.value;
  root.mount(view);
  root.flush();
  root.unmount();
  root.dispose();
}
```

The public view is a one-shot immutable mount plan with stable node IDs,
explicit parent references, static HTML elements/text, supported attributes and
properties, native listeners, and scalar binding slots. Binding evaluators
receive the borrowed `ReactiveCore`; dependencies are supplied explicitly and
updates occur only during an explicit `root.flush()`.

`RendererResult<T>` preserves the existing structured `CoreResult` shape with
typed diagnostics. The root borrows the supplied runtime and container, owns
only renderer-created resources, never clears unrelated container children, and
requires a dedicated runtime for each active mounted root because pending
draining remains global and destructive. Mount is one-shot: there is no
`update(view)`, automatic scheduling, structural reconciliation, JSX compiler,
component runtime, or React API compatibility claim.

The hosted browser command is `corepack pnpm test:browser:public`. InstaBox
cannot reliably route Chromium to its temporary loopback server, so hosted
GitHub Chromium remains authoritative for public renderer correctness.

## M4.3 JSX/TSX compiler MVP

The internal compiler command is `corepack pnpm test:compiler`. It parses TSX
with TypeScript 5.9.3, emits ESM containing the existing `ruseact.template`
version-1 `ViewDescription`, and never uses regex parsing, `eval`, or
`Function`. Static HTML structure, text, supported properties, native event
closures, and explicit binding slots are supported. Dynamic JSX values must use
the provisional compiler-only `ruseact.bindText`, `bindAttribute`, or
`bindProperty` marker with an explicit signal list; arbitrary identifiers are
not inferred to be reactive.

The hosted browser command is `corepack pnpm test:browser:compiler`. It builds
the real Rust/WASM bindings, executes generated modules in Chromium through
the public renderer, and verifies compiled Hello World, Counter, and static
component/nested-owner fixtures. Uppercase statically named component
references emit version-2 placement metadata; the application supplies
`defineComponent` definitions and explicit props. Dynamic component tags,
component children, fragments, general conditional expressions, lists, spreads,
unsupported namespaces, implicit dependencies, hooks, and React-specific
syntax remain rejected. The narrow compiler-only
`ruseact.conditional([signal], evaluator, whenTrue, whenFalse)` marker emits
version-3 conditional metadata and is documented as provisional. See
[docs/m4-jsx-compiler.md](docs/m4-jsx-compiler.md) and
[docs/m4.4.2-function-components.md](docs/m4.4.2-function-components.md).
The M4.4.2 component implementation uses hierarchical ownership for nested
components and keeps cleanup within the existing renderer lifecycle.

## M4.4.3 conditional structural regions

M4.4.3 adds a narrow version-3 conditional contract to the existing renderer.
Each region owns two private comment anchors, one explicit boolean selector
dependency, and a lazily selected branch factory. Branch replacement is
cleanup-first: the old branch is disposed child-first before a fresh branch
activation is mounted between the stable anchors. A failed replacement rolls
back renderer-managed new resources and leaves a safely empty anchored region;
it does not reconstruct the old branch or retry automatically.

Scalar bindings and structural selectors share the existing RustReactiveCore,
BindingContext, FIFO pending snapshot, and manual `root.flush()` boundary.
Exactly disposed records from the current validated snapshot may be skipped and
are counted in `FlushReport.skippedCount`; unknown or unverified records still
fail closed. Version 1 and version 2 plans remain unchanged, and keyed lists,
automatic tracking, scheduling, and public comment manipulation remain out of
scope.

The unit command is `corepack pnpm test:compiler`; the real browser command is
`RUSEACT_BROWSER_BINDGEN_OUT=... corepack pnpm test:browser:conditional`. The
conditional harness covers real Rust/WASM execution, stable anchors, empty and
multi-node branches, nested components, same-snapshot disposal, rollback,
external DOM interference, and generated version-3 modules. Hosted Chromium is
authoritative when InstaBox cannot bind its temporary loopback server.
The focused contract is documented in
[docs/m4.4.3-conditional-regions.md](docs/m4.4.3-conditional-regions.md).

## M4.5.1.1 alpha.1 package distribution refresh

M4.5.1.1 produces matching private tarballs for the existing three package
boundaries at version `0.1.0-alpha.1`. The artifacts are ESM packages with
declarations and source maps; `ruseact` also contains the release WASM binary
and matching Node/web `wasm-bindgen` loaders. No npm publication, tag, or
GitHub Release is performed.

Build and verify the local artifact set with:

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm build:distribution
corepack pnpm pack:packages
corepack pnpm test:distribution:version
corepack pnpm validate:distribution
corepack pnpm test:packages
```

The tarballs and `target/distribution/distribution-manifest.json` are ignored
outputs. The manifest records the source revision, dirty-tree limitation,
package sizes, SHA-256 checksums, toolchains, WASM targets, and supported
template protocols. The test command installs those tarballs in a temporary
consumer outside the workspace, typechecks installed declarations, initializes
the real WASM runtime, compiles supported TSX, and runs the installed packages
through Node and Chromium. It also verifies a runtime-only consumer without
the compiler package.

Browser consumers initialize the packaged web WASM explicitly:

```ts
import initializeWasm, * as wasm from "ruseact/wasm/web";
import { createReactiveCore } from "ruseact";

await initializeWasm();
const result = await createReactiveCore(() => wasm);
if (!result.ok) throw new Error(result.error.code);
```

The supported package entry points, Node loading path, artifact manifest, and
isolation rules are documented in
[docs/m4.5-package-distribution.md](docs/m4.5-package-distribution.md).

The prior `0.1.0-alpha.0` measurements and checksums remain historical
records. Alpha.1 artifacts built on a dirty feature tree are development
artifacts only; the consumer handoff must use a newly generated matching set
from the verified promoted main revision.

## Development

Use the Rust toolchain pinned in `rust-toolchain.toml` and the Node.js version
specified in `.nvmrc`.

Run the project checks:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace --locked
python3 scripts/validate_skills.py
cargo bench -p ruseact-core --bench core_baseline --locked -- --nocapture
```

These commands verify the workspace and current Rust core; they are not a
consumer application quickstart.

## M2.4 browser and WASM integration

M2.4 adds a real Chromium harness for the existing TypeScript runtime. The
harness serves a temporary `wasm-bindgen --target web` module over HTTP, loads
it through `createReactiveCore(loadWasm)`, and checks scalar signals,
dependencies, batching, pending-computation identity mapping, instance
isolation, structured errors, and explicit disposal. It does not render DOM,
execute computations, or add scheduling behavior.

The reproducible local preparation is:

```bash
cargo build -p ruseact-wasm --target wasm32-unknown-unknown --release --locked
wasm-bindgen target/wasm32-unknown-unknown/release/ruseact_wasm.wasm \
  --target web --out-dir target/m2.4-browser-bindgen
RUSEACT_BROWSER_BINDGEN_OUT="$PWD/target/m2.4-browser-bindgen" \
  corepack pnpm test:browser
```

The browser job in `.github/workflows/agent-config-check.yml` repeats this
build on a GitHub-hosted `ubuntu-latest` runner using the pinned Node, pnpm,
Rust, and `wasm-bindgen` versions, then runs Chromium against the temporary
HTTP server. That hosted job is the authoritative browser verification
environment. The current InstaBox cannot route Chromium requests to a local
HTTP server, so an unsuccessful local browser launch is not reported as a
browser pass or a runtime failure. The repository currently claims only the
tested Chromium configuration; it does not claim broad cross-browser or
bundler compatibility.

The hosted verification run `44426020307` passed with Google Chrome
`157.0.8103.50` and 94 browser assertions. Repository administrators must add
the `Browser (chromium)` context to the protected-branch required-check lists
if browser verification is to gate merges; this PR does not modify rulesets.

After a successful browser CI run, the branch remains subject to normal manual
review and protected-branch workflow. M2.5 will define performance
measurements; M2.4 makes no rendering or WASM performance claims.

## M2.5 WASM bridge performance benchmark

M2.5 measures the existing runtime only. The benchmark covers scalar signal
operations, dependency metadata, dirty propagation, pending identity transfer,
explicit batching, initialization, and lifecycle work at 16, 64, and 256
signals. Direct WASM and public TypeScript rows remain separate because the
public layer performs handle validation, result normalization, and registry
work that direct calls do not. Browser runs use real Chromium with a DevTools
Protocol completion signal and real `performance.now()`; virtual-time and
`--dump-dom` completion are not used for performance measurements. Zero-median
or non-finite rows fail the benchmark integrity gate rather than being treated
as zero-cost operations. Short workloads first calibrate from their existing
operation counts against the measured browser timer resolution, using a
conservative minimum 2 ms target and bounded independent prepared states. If
an official trial still contains a zero or non-finite sample, the complete
warmup/trial attempt is discarded and retried with at least twice the batch
size, up to three attempts. Every attempt and resulting operation count is
recorded; the strict validator still rejects an unresolved final attempt. The
2 ms value is a calibration target, not an unconditional validity threshold:
when the batch ceiling is reached below that target, official samples may be
accepted only when they are finite and positive, their median clears the
timer-safety margin, and their central-50-percent interquartile range is no
more than four observed timer quanta plus a 1 ns rounding tolerance. This
quantization-aware dispersion gate applies to capped attempts; dispersion in a
target-reached attempt remains recorded as a diagnostic. The result records
whether a capped row was accepted as reliable or rejected as unresolved.

Run the manually reproducible Node benchmark after building matching bindings:

```bash
RUSEACT_WASM_BINDGEN_OUT="$PWD/target/m2.5-node-bindgen" \
corepack pnpm benchmark:node
```

Run the dependency-free deterministic calibration regression tests with:

```bash
corepack pnpm test:benchmark:calibration
```

The authoritative Node and real-Chromium run is the manually dispatched
`.github/workflows/m2.5-benchmark.yml`; it uploads JSON and Markdown results
and does not establish timing thresholds or a merge gate. See
[docs/benchmarks/m2.5-wasm-bridge-baseline.md](docs/benchmarks/m2.5-wasm-bridge-baseline.md)
for fixture accounting, methodology, results, limitations, and M3 handoff.

## M1.5 core verification and benchmark baseline

M1.5 verifies the M1.1–M1.4 RustReactiveCore contracts without adding runtime
features. The core tests cover signal and computation lifecycle cleanup,
bidirectional dependency consistency, atomic dependency replacement failures,
deterministic dirty ordering and deduplication, nested batch drain gating,
cross-graph isolation, stale-handle rejection, slot reuse, and generation
exhaustion. A bounded deterministic stress test runs 1,500 mixed operations
over 96 signals and 48 computations against an independent reference model;
the lifecycle churn test performs 256 allocation/disposal cycles.

Run the reproducible native baseline manually with:

```bash
cargo bench -p ruseact-core --bench core_baseline --locked -- --nocapture
```

The benchmark uses five warmed trials for small, medium, and large Rust graph
fixtures and reports median/p95 elapsed nanoseconds, nanoseconds per operation,
throughput, graph size, dependency edges, and affected computations. Results
and the measured environment are recorded in
[docs/benchmarks/m1.5-core-baseline.md](docs/benchmarks/m1.5-core-baseline.md).
They establish a reproducible Rust-native baseline only; they do not support
claims about React, Solid, Leptos, browser rendering, JavaScript execution,
WASM crossings, or end-to-end application performance.

## M2.2 Rust WASM bridge

The approved M2.2 bridge is implemented in `crates/ruseact-wasm` using
`wasm-bindgen` `0.2.130` and `js-sys` `0.3.107`. Each `WasmCore` owns one
RustReactiveCore graph and must be explicitly disposed. Handles are opaque
WASM objects; the bridge validates their instance, graph, resource kind, slot,
and generation before every operation. The bridge never exposes Rust pointers
or executes computation bodies.

The MVP accepts only booleans, finite `f64` numbers, and UTF-8 strings. Arrays,
objects, functions, symbols, `null`, `undefined`, `NaN`, and infinities are
rejected. Numeric equality follows Rust `f64` `PartialEq`, so `+0.0` and
`-0.0` are equal and an equal write does not create dirty work. Expected
operational failures are surfaced as generated JavaScript exceptions whose
value is a structured object containing a stable `code` and `operation` (and
resource identity fields where applicable).

Dependency lists are instance-bound and replace dependencies atomically. Batch
boundaries preserve M1.4 nested semantics. `drain_pending_computations()`
returns a copied `Uint32Array` containing FIFO `(slot, generation)` pairs;
`computation_identity()` returns the same pair format only after validating an
existing computation handle. The bridge does not transfer Rust references or
invoke JavaScript callbacks. Cross-worker handle transfer, automatic disposal,
computation execution, scheduling, and the public TypeScript wrapper remain
future work.

The identity accessor is the narrow M2.2.1 handoff for the future TypeScript
wrapper: on computation creation, the wrapper will retain the original opaque
handle in a per-instance registry keyed by the validated pair. Pending pairs
will be looked up in that registry after shape validation; they will never be
used to construct or forge a new `WasmHandle`. Unknown pairs are an internal
consistency failure, not an item to ignore or remap.

Build and run the bridge smoke test with a user-space `wasm-bindgen` CLI that
matches the crate version:

```bash
cargo build -p ruseact-wasm --target wasm32-unknown-unknown --release --locked
wasm-bindgen target/wasm32-unknown-unknown/release/ruseact_wasm.wasm \
  --target nodejs --out-dir /tmp/ruseact-m2.2-bindgen
RUSEACT_WASM_BINDGEN_OUT=/tmp/ruseact-m2.2-bindgen \
  node scripts/test_wasm_bridge.mjs
```

The generated bindings and WASM artifact are verification outputs and are not
committed. See [docs/wasm-abi-design.md](docs/wasm-abi-design.md) for the
boundary contract and [docs/work-progress.md](docs/work-progress.md) for the
verified command results and current M2.3 handoff.

## M2.3 TypeScript runtime bridge

`packages/ruseact` exposes `createReactiveCore(loadWasm)`, which asynchronously
loads a generated `wasm-bindgen` ES module and returns `Promise<CoreResult<ReactiveCore>>`.
The loader is explicit because generated WASM is not committed and browser
bundler initialization remains an M2.4 concern:

```ts
const result = await createReactiveCore(async () => import("./generated/ruseact_wasm.js"));
if (!result.ok) throw new Error(result.error.code);
const core = result.value;
```

After initialization, runtime operations are synchronous and return
`CoreResult<T>`. The public API includes `createSignal`, `get`, `set`,
`disposeSignal`, `createComputation`, `disposeComputation`, `subscribe`,
`unsubscribe`, `replaceDependencies`, `beginBatch`, `endBatch`,
`drainPendingComputations`, and `dispose`.

Only booleans, finite numbers, and strings are supported. `NaN`, infinities,
arrays, objects, functions, symbols, `null`, and `undefined` are rejected.
`set` reports `"changed"` or `"unchanged"`; Rust remains authoritative for
signal values and equality, including `+0.0 == -0.0`.

Signal and computation handles are opaque TypeScript objects backed by private
per-instance state. The runtime rejects forged, stale, disposed, and
cross-instance handles before calling the bridge. Computation creation calls
`computation_identity()` and stores the original WASM handle in a registry keyed
by the collision-free string `(slot:generation)`. Pending pairs are resolved
only to existing registered handles; unknown pairs return an internal failure
and are never constructed into WASM handles.

Dependency-list wrappers are temporary and explicitly freed after atomic
replacement. Runtime and resource disposal are explicit; no
`FinalizationRegistry` is used for correctness. Computations remain metadata
only: the runtime does not execute callbacks, schedule work, track dependencies
automatically, render DOM, or compile JSX.

Run the real Node/WASM runtime integration test with generated bindings:

```bash
cargo build -p ruseact-wasm --target wasm32-unknown-unknown --release --locked
wasm-bindgen target/wasm32-unknown-unknown/release/ruseact_wasm.wasm \
  --target nodejs --out-dir /tmp/ruseact-m2.3-bindgen
RUSEACT_WASM_BINDGEN_OUT=/tmp/ruseact-m2.3-bindgen \
  corepack pnpm test:runtime
```

This verifies the Node/WASM loading path and runtime behavior only. Browser
bundler compatibility and DOM integration are deferred to M2.4.

## M5.3 root execution coordinator

M5.3 added an internal, root-local automatic execution coordinator above the
M5.2 notification source. Its implementation record intentionally described a
manual-only public boundary; M5.5 now exposes the approved automatic-root
options and status surface through the same public `createRoot()` entry point.

The coordinator observes authoritative Rust work state before activation and
before every flush. It requests one initial microtask for eligible work and
uses a future host task for work generated during a binding snapshot. It
coalesces repeated hints, preserves deferred request kind across open batches,
invalidates stale callbacks when an explicit flush runs, respects the
authoritative outermost batch boundary, and never drains Rust work for
inspection or recursively flushes generated work. Each root owns its own
scheduling metadata and continuation budget; there is no global scheduler or
second reactive queue.

Every callback performs authoritative work-state preflight before continuation
budget accounting, so empty callbacks, open batches, and observation failures
do not consume the budget. When a continuation budget or work-state observation
safety boundary is hit, the coordinator settles the paused state before
delivering diagnostics and preserves authoritative pending work. Runtime
notification overflow is diagnosed separately and is never recovered
implicitly. PAUSED/FAULTED public lifecycle recovery, automatic-root overloads,
and error-reporting API details were deferred to M5.5. During an active
destructive binding snapshot, a temporarily empty Rust queue does not settle
the chain; the coordinator remains running until post-flush observation. A
confirmed closed-batch quiescence invalidates obsolete callbacks before new
external work starts a fresh initial-microtask chain.

The real generated-WASM browser proof is reproducible with:

```bash
cargo build -p ruseact-wasm --target wasm32-unknown-unknown --release --locked
wasm-bindgen target/wasm32-unknown-unknown/release/ruseact_wasm.wasm \
  --target web --out-dir target/m5.3-browser-bindgen
RUSEACT_BROWSER_BINDGEN_OUT="$PWD/target/m5.3-browser-bindgen" \
  corepack pnpm test:browser:coordinator
```

The latest coordinator proof passed 242 Chromium checks, including
pre-activation pending work, asynchronous batch gating, disposal invalidation,
active-snapshot writes through an unsubscribed signal, stale host-request
replacement, and deterministic host/diagnostic scheduling cases. Focused
post-change root, public-renderer, and end-to-end regressions passed 157, 110,
and 147 checks. The hosted Chromium job is the authoritative pinned-environment
result.

The hosted Chromium job is authoritative where InstaBox loopback binding is
restricted. This milestone adds no computation execution, priority system,
time slicing, DOM renderer redesign, public scheduler customization, or React
compatibility claim.

## M5.4 lifecycle and failure integration

M5.4 integrates the internal automatic-root coordinator with the existing root
lifecycle and one-pass DOM binding engine. Root execution is guarded across
manual and automatic flushes: recursive flush, unmount, and disposal are
rejected before lifecycle or cleanup side effects. Automatic coordination starts
only after a successful synchronous mount, and teardown invalidates scheduled
requests and removes notification subscriptions before renderer-owned cleanup.

Safety interruptions remain distinct from execution integrity failures. A
paused root preserves authoritative Rust work and permits an explicit one-pass
flush without implicitly resuming automatic execution. A failed paused flush,
or an automatic binding failure, enters fail-stop `faulted` state; later flush
and resume calls are rejected while controlled teardown remains available.
Destructively consumed binding snapshots are not replayed or rolled back, and
their progress metadata remains the failure evidence boundary. Automatic
errors are delivered after fault state and guard settlement, with a host error
fallback when no internal observer is supplied. At the M5.4 boundary the
public automatic-root API and final status/error surface were still deferred;
M5.5 records their approved implementation.

The generated-WASM Chromium lifecycle and coordinator proof is run by the
hosted browser job with:

```bash
RUSEACT_BROWSER_BINDGEN_OUT="$PWD/target/m5.4-browser-bindgen" \
  corepack pnpm test:browser:coordinator
```

InstaBox may reject the local loopback server with `listen EPERM`; hosted
Chromium is the authoritative browser result in that environment. See
[the M5.4 lifecycle record](docs/m5.4-lifecycle-failure-integration.md) and
[its evidence manifest](docs/m5.4-evidence-manifest.json). No scheduler,
priority system, time slicing, rollback, replay, or React compatibility claim
is added.

M5.4-R1 review hardening preserves `running` during synchronous generated-work
notifications and adds real generated-WASM coverage for nested explicit flush
rejection, automatic partial-snapshot failure, and cleanup failure injection.
The R1 browser proof checks committed partial progress, no snapshot replay,
pending Rust work preservation, terminal `faulted` behavior, stale callback
invalidation, fail-closed ownership retention, and genuine cleanup diagnostics.
The local Chromium proof passed 411 checks. A local Node and Chromium M2.5
rerun each produced 263 valid rows; the benchmark validator and dispersion
thresholds were not changed.

## M5.5 public root API and observability

M5.5 exposes the approved automatic execution contract through the existing
`createRoot()` entry point. Two-argument calls remain manual, and explicit
`{ execution: "manual" }` is equivalent. Automatic execution is opt-in and
requires the M5.2 notification-capable `ReactiveRuntime` at the TypeScript and
runtime boundaries:

```ts
const result = createRoot(container, runtime, {
  execution: "automatic",
  onExecutionError: (event) => console.error(event.error),
  onExecutionReport: (report) => console.log(report.executionStatus),
});
```

The returned `AutomaticRendererRoot` has immutable `execution: "automatic"`,
read-only `executionStatus`, bounded read-only `executionDiagnostics`, and
`resume()`. Manual roots retain synchronous one-snapshot `flush()` semantics;
automatic roots reject `flush()` and `resume()` after `faulted`, while an
eligible `paused` root can recover explicitly without synchronously draining
work. `FlushReport.pendingAfter` remains `"not-inspected"`.

`ExecutionReport` is separate from `FlushReport` and contains only root-local
execution counts, trigger, observed duration, continuation count, and the
resulting execution status. Counts are exact when the binding boundary has
progress evidence and are `undefined` when a failure occurs before that
boundary can establish a metric; processed indices are never presented as
executed counts. Automatic execution errors settle state and release the
execution guard before callback delivery. Report callbacks are bounded and
non-recursive: a synchronous nested flush commits normally, while its nested
report is suppressed and diagnosed. Callback exceptions are isolated; manual
flush failures remain structured return values and are not delivered a second
time through the automatic error callback. Timing is observational and safe
when the host clock is unavailable or throws. Notification overflow,
continuation-budget exhaustion, work-state observation failure, host scheduling
failure, and observer-delivery failure remain distinguishable diagnostic codes.

The final M5.5 correction also verifies a renderer-managed skipped computation
before a later failure (`drainedCount` 4, `executedCount` 1, `skippedCount` 1),
uses one consistent clock source per duration measurement, and snapshots public
error/report callbacks at root creation.

Additional corrective coverage verifies that same-root work generated by an
execution-report callback uses host-task continuations that retain and consume
the root continuation budget; when that budget is exhausted, the root pauses
safely with authoritative pending work preserved. A pre-snapshot drain failure
leaves unavailable progress metrics undefined and preserves structured automatic
error delivery even when progress metadata is hostile. Explicit flush failures
remain structured and are not delivered a second time through the automatic
error callback, while destructive partial snapshots retain committed progress
without replay. M5.6 remains out of scope for this milestone.

The public package façade exports the approved root options, root result types,
status/report/error types, and no host adapter, scheduler token, queue, budget
configuration, or test-only root helper. The generated-WASM Chromium proof and
isolated installed-package consumer cover manual compatibility, automatic
microtask execution, host-task continuation, pause/fault recovery boundaries,
public reports and diagnostics, callback isolation, observer-generated
cross-root work, and teardown. See
[the M5.5 public API record](docs/m5.5-public-api-observability.md) and
[the M5.5 evidence manifest](docs/m5.5-evidence-manifest.json).

For the M5.5 S1/S2 correction, the reviewed implementation evidence is anchored
to immutable revision `f5aecc06b19668a59989a86143d33c6783690998`. Any later
documentation commit, pull request, or CI metadata is separate final-record
provenance and does not redefine that reviewed implementation revision.

## M5.6 performance and distribution validation planning

The [M5.6 planning and methodology record](docs/m5.6-planning-methodology.md)
defines distinct runtime-result schemas for `timed_success` and runtime
`expected_failure`, plus separate validator/procedure schemas for
`validation_rejection`, `not_timed`, and `legacy_regression` rows. Runtime rows
use the complete runtime schema; the validator/procedure classes use their
class-specific fields and remain outside runtime result and summary eligibility.
The record also defines exact timing boundaries, descriptive ten-trial p95
reporting, unavailable-metric escalation, row-level provenance, and planned
D01–D20 governance evidence requirements. Existing validators and governance
commands are regression/procedure gates only and cannot establish M5.6
acceptance. `M56-V-EVIDENCE` now has an explicit candidate-bundle ingestion
mode that parses and binds complete supplied rows, summaries, authoritative
observations, artifacts, provenance, gates,
pairing, and VAL-08 assertions without using the synthetic fixture catalog.
Candidate pairing controls are checked against the frozen W10/W11 and W12/W13
workload controls, and gate argv separators cannot stand in for a result file.
The measurement harness and runtime evidence remain unstarted. See the
[candidate ingestion record](docs/m5.6-candidate-ingestion.md).

The [M56-05 runtime harness contract](docs/m5.6-runtime-harness-contract.md)
maps W01–W16 and all twelve S04 observations to the frozen boundaries,
assertions, interleaving, provenance, and candidate output fields. It is a
proposal for the next implementation stages. The synthetic adapter in
`scripts/m56_runtime_harness.mjs` emits only the distinct
`M56-SYNTHETIC-HARNESS/v1` shape through an injected driver and fake clock;
it records no runtime measurement or performance claim and cannot emit a real
candidate bundle. Its deterministic coverage is checked by
`scripts/test_m56_runtime_harness.mjs`.

The read-only M56-05 readiness preflight is available through
`scripts/m56_runtime_readiness.mjs`. It checks the repository pins, records
host executable and Chrome metadata, inspects generated browser bindings by
filesystem metadata only (including the macOS bundle `Info.plist`, without
launching Chrome), and maps all 16 workload rows plus 12 S04 tuples to their
prerequisites. It skips Corepack/Rustup symlink shims rather than risking a
download, reports unavailable or malformed prerequisites with stable exits,
blocks when pinned identity, architecture, or version proof is unavailable,
and emits no runtime qualification or candidate evidence. Each coverage entry
retains its frozen execution-mode, control/reset/triad, or S04 observation
obligations as explicitly unverified runtime requirements; host readiness never
promotes them to runtime qualification.

The exported toolchain proof validator accepts a separately supplied trust
anchor only when it matches the tool identity, pinned version, opaque host
identity, canonical assigned path, native binary SHA-256, and observation
freshness. It also requires caller-supplied anchor provenance and verifies the
current assigned regular binary before hashing; no launcher is invoked. The
`scripts/m56_runtime_readiness.mjs` CLI has no approved production trust
source, so its Rust, Cargo, and wasm-bindgen proof state remains blocked at
exit 3; `scripts/test_m56_runtime_readiness.mjs` exercises these diagnostics
and validation paths deterministically.
This runtime readiness preflight remains metadata-only and reports its
diagnostics without collecting real proof or runtime evidence.

The [independent toolchain proof design proposal](docs/m5.6-toolchain-proof-design.md)
keeps the shared `{anchorId, source}` value as a batch identifier rather than
proof or authorization. Its synthetic readiness coverage verifies distinct
Rust, Cargo, and wasm-bindgen paths, bytes, hashes, and pins, then isolates a
caller-provenance mismatch for one tool while preserving the other two
successes and a blocked aggregate result. A production trust provider and any
per-tool provenance API remain future decisions; the real CLI stays blocked at
exit 3 and never claims runtime qualification.

The synthetic [local anchor-store adapter](scripts/m56_toolchain_anchor_store.mjs)
requires an explicit verifier configuration and injected `readSnapshot` backend
with fixed authority, store, host, owner, pin, and binary-path assignments. The
snapshot binds store metadata to its bytes before records reach the existing
readiness verifier; its integration test covers boundary failures and the
three-tool fail-closed cases. No ambient or production filesystem/authority
backend is provided, and the CLI's exit-3 behavior is unchanged.

The [M56-05 Ubuntu provider contract design](docs/m5.6-toolchain-proof-design.md)
records the pending independent issuer policy, effective write access and ACLs
through parent directories, coherent snapshots, per-tool host/pin/path/hash/
freshness/batch bindings, and fail-closed outcomes. The current checkpoint and
its unresolved owner decisions are tracked in
[docs/work-progress.md](docs/work-progress.md); this remains documentation only,
so no production trust source is authorized.

The approved F07–F09 methodology fixes the candidate workload matrix before
measurement: existing scalable sizes `16/64/256`, automatic/manual paired
controls, batching, observer counts `0/1/2`, the
explicit per-size/state/batch-depth tuple IDs for the
`M56-S04`/`M56-AUTH-PENDING-DEPTH` observation row, no-op scheduling, failure
and PAUSED/FAULTED recovery, the VAL-08 A → B → A host-task path, and
installed-package distribution checks. Timed new M5.6 rows use two warmups and
exactly 10 valid trials with the existing bounded calibration and reset-based
interleaving. The future validator must verify those warmups, reset/order
records, F09 positive/negative acceptance mapping, same-tuple throughput
derivation, and full tuple isolation. W15/W16 runtime outcomes and W17
distribution outcomes select one frozen result class per concrete row; the
legacy keyed-list report remains separate with its unchanged 12-row matrix and
three samples per row. No measurement or performance claim is recorded by this
planning checkpoint. M56-02 now freezes W01–W17, all twelve authoritative
observation tuples, row classes, concrete timing-boundary references, the
VAL-08 A → B → A assertions, and row-level provenance requirements on the
synchronized PR #80 merge baseline. This remains measurement-only: no
benchmark, production, API, ABI, scheduler, or package work has started.

M56-03 specifies the `M56-V-EVIDENCE/v1` input and output contract, the
artifact-to-regression-gate mapping, the positive and negative fixture catalog,
and stable `accepted`, `validation_rejection`, `blocked`, and `validator_error`
handling. The validator now loads the frozen manifest and runs the synthetic
fixture contract; existing validators remain regression/procedure inputs only.
No benchmark, distribution, runtime, or governance result is claimed.

M56-04 materializes the nine positive and eleven negative F09 fixture inputs
under [`docs/m5.6-fixtures`](docs/m5.6-fixtures), plus an expected-outcome
index and auxiliary provenance/availability examples. The fixtures are
synthetic, isolate each negative mutation, preserve the frozen workload and
trial contracts, and are checked by
`node scripts/test_m56_evidence.mjs` with independent outcome/exit assertions.
The result is synthetic contract validation only; runtime evidence capture and
M5.6 acceptance remain unavailable.

The repository-scoped multi-agent infrastructure is currently disabled by
human decision: Main Codex directly owns this planning correction, sub-agents
are opt-in only, and mandatory internal orchestration/review gates are
inactive. D01–D20, the role records, skills, contracts, and historical evidence
remain preserved for explicit future activation. External review, protected
checks, and human merge remain required.

## Manual-approval main-only workflow

Ruseact uses a main-only, strictly manual and protected workflow for every
development task:

```text
Task → feature branch from main → implementation → README update →
validation → self-review → PR to main → required CI → human squash merge →
post-merge verification → synchronized main
```

Every new implementation task, milestone, and sub-milestone must update this
root README in the same branch and pull request. The CI documentation gate
rejects missing, empty, or whitespace-only updates; self-review must also
confirm that the changed documentation is relevant and factually consistent
with the implementation and tests.

The repository provides these workflow components:

- `Ruseact CI` runs Rust formatting, Clippy, workspace tests, WASM checks,
  TypeScript checks, skill validation, risk classification, and the README
  gate.
- Automatic merge and promotion workflows are removed from the repository.
  They have no event-driven merge or promotion authority.

Use `$ruseact-pr-publish` to validate and publish a feature branch. It commits,
pushes the feature branch, opens a PR targeting `main`, records the checked
SHA, and then stops. Codex must never merge that PR or enable auto-merge.

Use `$ruseact-post-merge` after a human has merged an implementation PR and
explicitly provides its PR number. The skill verifies the repository, `main`
target, exact squash commit, required CI and merge provenance, synchronizes
local `main`, and stops. It never creates another PR, cherry-picks, directly
pushes `main`, deletes branches, or enables auto-merge.

CI and branch protection remain enabled. The active `main` ruleset requires
review, squash merging, and the configured `Ruseact CI` contexts. Repository
native auto-merge is disabled. The archived `archive/legacy-main` branch
preserves the previous promotion history and must not be treated as the active
development base. Any future request to re-enable merge or promotion
automation requires a separate, explicitly approved security and repository-
settings change.

For a failure, preserve local and remote history and record the PR number,
source squash SHA, source and target branches, resulting main SHA if any,
failed operation, and whether a remote write completed. Resolve the cause,
rerun the exact manual verification, and never force-push, bypass protection,
or merge around a failed check.

## Multi-agent engineering infrastructure

The repository carries the approved D01–D20 engineering governance registry,
AG-01 through AG-20 role descriptors, task and review contracts, four-layer
knowledge procedure, and deterministic validation under
[`docs/agent-infrastructure`](docs/agent-infrastructure/README.md). The
current activation mode is `disabled`: Main Codex owns planning, execution,
validation, self-review, and GitHub operations directly. The agent records and
skills remain dormant, and sub-agents are opt-in only with explicit human
authorization. External ChatGPT review replaces the inactive mandatory
internal review gate; protected CI and human merge approval remain required.

The installed Codex 0.160.0 provides native sub-agent execution through the
`multi_agent_v1` tool surface, stable worktrees, and repository skills. It does
not provide supported repository custom-agent registration or role-specific
permission ACLs. The checked-in `.agents/agents/` files are validated role
descriptors and task context, with those limitations recorded explicitly.
Run the infrastructure checks with:

```bash
python3 scripts/validate_agent_infrastructure.py
python3 scripts/test_agent_infrastructure.py
```

## Architecture

See [Architecture Decisions](docs/architecture.md) for the design rationale,
ownership boundaries, reactive graph contracts, and implemented milestones.

## Contributing

Ruseact is in early development. Technical feedback, architecture discussions,
bug reports, and suggestions are welcome.

The public API and implementation may change substantially during development.

## License

MIT License.
