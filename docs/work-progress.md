# Work progress (branch-local)

## Current checkpoint — M56-05 Ubuntu provider contract design

- [x] Added a documentation-only Ubuntu provider contract describing
  independent issuer and verifier policy provenance outside the candidate
  checkout, effective write access through parent directories and ACLs,
  coherent snapshots, per-tool host/architecture/pin/version/path/hash/
  freshness/batch bindings, and fail-closed outcomes.
- [x] Kept the production readiness CLI at exit 3 with
  `runtimeQualified: false`; no provider, host proof, toolchain observation,
  permission change, runtime, browser, benchmark, or candidate evidence was
  collected or implemented.
- [ ] Owner decisions remain required for issuer authentication, policy and
  credential storage, host identity, ACL interpretation, snapshot coherence,
  version observation, freshness/replay, canonical paths, privilege limits,
  and authority failure escalation.

## Branch and baseline

- Branch: `feature/m5.6-ubuntu-toolchain-provider-contract`
- Framework commit/version consumed by examples: not applicable; examples stay in the separate repository
- Baseline: `origin/main` at `5ea9bbf89165cca2ce01985805138acf02f42993`
- Last verified on: 2026-12-08 for the Ubuntu provider contract design;
  runtime evidence remains unproduced, and tracked records have no containing
  documentation SHA

## Current checkpoint — M56-05 readiness preflight

- [x] Added `scripts/m56_runtime_readiness.mjs` to validate frozen manifest
  coverage, repository pins, host tool versions, Chrome metadata, and existing
  generated browser binding paths without importing or executing WASM.
- [x] Added `scripts/test_m56_runtime_readiness.mjs` with injected fake
  filesystem/process cases for ready, missing, version-mismatch, malformed,
  incomplete-coverage, and supported-platform outcomes across all 28 frozen
  workload and S04 tuples.
- [x] The observed Mac has Node `24.22.3` available through the pinned
  executable, pnpm `12.16.1`, Rust/Cargo `1.99.0`, wasm-bindgen `0.2.130`,
  Chrome `158.0.8127.108`, and existing generated browser binding files; the
  preflight records these as metadata only. The current PATH resolves pnpm and
  rustc/cargo through Corepack and Rustup symlink shims, so the no-download
  preflight never invokes those launchers: it verifies pnpm from the pinned
  Corepack cache package metadata and Rust/Cargo from the pinned toolchain
  binaries directly. The current preflight therefore blocks on missing
  trustworthy observed identity/version/architecture proof for Rust, Cargo,
  and wasm-bindgen; runtime obligations remain unverified.
- [ ] Browser/WASM driver implementation, runtime capture, benchmark execution,
  and candidate evidence collection require separate approval.
- [x] Added the read-only toolchain proof validator. Synthetic tests use an
  independently declared fixture anchor plus caller-supplied opaque host and
  provenance for identity, version, canonical assigned path, native binary,
  SHA-256, observation freshness, replay, wrapper, wrong-local-binary, and
  missing-proof cases; the real CLI receives no production trust anchor and
  remains blocked at exit 3.

## Current checkpoint — M56-05 independent toolchain proof design

- [x] Added `docs/m5.6-toolchain-proof-design.md`, defining independent source
  authorization, the batch-only meaning of shared `{anchorId, source}`, and
  separate per-tool binding to identity, pin, opaque host, native OS/arch,
  assigned canonical path, SHA-256, and freshness.
- [x] Extended `scripts/test_m56_runtime_readiness.mjs` with injected fake files
  for distinct Rust, Cargo, and wasm-bindgen proofs under one synthetic batch,
  plus a one-tool caller-provenance mismatch that preserves two verified tools
  and blocks the aggregate result.
- [x] Preserved the production CLI's exit-3 and `runtimeQualified: false`
  behavior; no provider, per-tool provenance API, runtime, benchmark, browser,
  WASM, or candidate-evidence collection was added.
- [ ] A real independently authorized proof source and any per-tool provenance
  API remain separate future decisions requiring explicit approval.

## Current checkpoint — M56-05 local anchor-store adapter

- [x] Added `scripts/m56_toolchain_anchor_store.mjs` as a synthetic-only adapter
  requiring explicit verifier configuration and an injected `readSnapshot`
  backend that binds store metadata to bytes for fixed authority, store, batch,
  host, owner, pins, and canonical tool paths.
- [x] Added `scripts/test_m56_toolchain_anchor_store.mjs` with injected store
  metadata and `runReadiness` integration for authorized three-tool loading,
  ownership/writability/type/link failures, authority and binding mismatches,
  malformed metadata, hashes, freshness, provenance, launcher-free behavior,
  and production exit 3.
- [x] Kept production filesystem/authority provisioning, CLI selection,
  per-tool provenance API, replay consumption, version observations, runtime,
  browser/WASM, benchmark, and candidate-evidence work outside this checkpoint.
- [ ] Owner-controlled production authority and any bounded version-observation
  mechanism require separate approval.

## Current checkpoint — M56-V-EVIDENCE synthetic validation

- [x] Implemented `scripts/validate_m56_evidence.mjs` as a manifest-bound
  validator with stable accepted, rejection, blocked, and validator-error
  exits. It derives frozen workload, tuple, pairing, trial, provenance, and
  outcome constraints from the M5.6 manifest, applies isolated negative
  mutations to constructed candidates, and does not consume fixture expected
  outcomes, fixture labels, or mutation paths for production decisions.
- [x] Added `scripts/test_m56_evidence.mjs`, independently asserting all 20
  approved F09 fixtures plus both auxiliary cases against the validator's
  actual outcomes and exit codes, including direct-CLI exit handling and
  regressions for omitted required groups, wrong warmups/workloads, self-SHA,
  repaired inputs, benign annotations, malformed optional objects, failed
  gates, safe local artifact paths, and content hashes.
- [x] Hardened class composition so timed evidence always validates its
  workload/observation identity and exact trial policy before optional
  assertions; malformed provenance, null groups, unsafe paths, and mismatched
  local hashes return typed exit-2 rejections. Synthetic symbolic provenance is
  explicitly scoped to the synthetic validator mode and cannot claim candidate
  evidence.
- [x] Hardened the W08/W09 pairing boundary against repeated members and
  mismatched frozen comparison-group, fixture-tuple, reset, or odd/even order
  metadata; the focused regression keeps the correct pair accepted without
  requiring W14-W16 triad metadata.
- [x] Updated the root README, fixture README, manifest status, and fixture
  index to record synthetic validation only. No candidate runtime, benchmark,
  distribution, scheduler, API, ABI, CI, or package execution was added.
- [ ] M56-05 runtime evidence capture remains unstarted and requires a separate
  human-approved candidate-bound run.

## Current checkpoint — M56-05 candidate ingestion prerequisite

- [x] Added explicit `--candidate` ingestion to
  `scripts/validate_m56_evidence.mjs`. Candidate mode loads the frozen manifest
  without reading the synthetic fixture catalog and validates source identity,
  pinned toolchain, scoped regular files and SHA-256 hashes, raw-row links,
  exact warmups/trials, tuple classes, summaries, pairing, VAL-08, gate output,
  and explicit unavailable observations.
- [x] Added `scripts/test_m56_candidate_ingestion.mjs` with a disposable
  candidate-shape bundle, a catalog-independence acceptance case, malformed
  provenance/trial/class/summary/pairing/VAL-08 cases, and blocked artifact and
  unavailable-clock cases. It produces no tracked or runtime evidence.
- [x] Added isolated candidate-ingestion regressions for W12/W13 trial-2
  comparable-control provenance, W10/W11 frozen no-pending control, and a bare
  gate `--` argv separator. The validator now binds those controls to the
  frozen matrix and requires an actual gate result path; old valid candidate
  and synthetic fixture cases remain accepted.
- [x] Ran the candidate-ingestion and synthetic fixture tests under Node
  `24.22.3`; no runtime evidence, benchmark, or measurement harness ran.
- [ ] The browser/WASM W01–W16 measurement drivers still need separate review;
  no benchmark command or candidate runtime evidence has run.

## Current checkpoint — M56-05 runtime harness contract proposal

- [x] Added `docs/m5.6-runtime-harness-contract.md`, mapping every frozen
  W01–W16 row and all twelve S04 authoritative observation tuples to proposed
  harness operations, boundaries, assertions, resets/interleaving, output
  fields, provenance, cleanup, and failure classification.
- [x] Preserved the exact two-warmup/ten-measured-trial policy, same-row p95
  rule, VAL-08 A → B → A evidence, legacy 12-row × 3-sample separation,
  no-self-SHA provenance, and exit-2 malformed-versus-exit-3 unavailable
  evidence distinction. Missing required observations remain `BLOCKED`.
- [x] Documented pinned environment/browser metadata, reusable existing
  benchmark slices versus new adapter work, candidate versus synthetic
  validation, and proposed commands. Proposed harness commands are not
  delivered or run; no runtime capture or benchmark was performed.
- [x] Human approval started the separate injected-driver adapter checkpoint;
  the contract remains the authority for later browser/WASM implementation.
- [ ] Human approval is still required before browser/WASM drivers, runtime
  capture, or M56-05 evidence collection.

## Current checkpoint — M56-05 synthetic harness adapter

- [x] Added `scripts/m56_runtime_harness.mjs`, a manifest-driven adapter with
  an injected driver and deterministic fake clock. It expands all W01–W16
  workload tuples, all declared array controls, and the twelve S04 tuples;
  records two warmups, exactly ten measured trials, pair/triad reset order and
  final cleanup evidence, same-row summaries, synthetic artifact links/hashes,
  and explicit synthetic result outcomes.
- [x] Added `scripts/test_m56_runtime_harness.mjs` covering positive output,
  exact coverage, variant controls, W08/W09 and W14/W15/W16 reset traces,
  malformed supplied records (exit 2), unavailable required observations
  (exit 3), per-instance recovery classes, deterministic artifacts, forbidden
  `--candidate` use, and rejection by the real candidate validator.
- [ ] Browser/WASM drivers, real runtime capture, benchmark execution, and
  candidate evidence collection require a separate approval. W17 and M56-06
  remain outside this checkpoint.

## Main-only GitHub Flow configuration

- [x] Verified the remote branch migration: `origin/main` now points to the
  former `develop` implementation history at `3aadab60fc5e9178af506a5ff98e0c721bf318b1`.
- [x] Verified `origin/archive/legacy-main` preserves the former promoted main
  tip `f8b6b8d9ad9f1c7a2bc87aba7b6926afa5883319`; remote `develop` no longer
  exists.
- [x] Preserved the old local `main` pointer at
  `archive/local-main-before-rename` (`2a0ab7781b6c56fde643bf6bc8ed3f550097209c`)
  and configured local `main` to track `origin/main`.
- [x] Updated active instructions, skills, CI policy, and validation tests to
  use main-only GitHub Flow; historical promotion records below remain
  provenance and are not active workflow requirements.

## Completed

- [x] Created the Cargo workspace for `ruseact-core` and `ruseact-wasm`.
- [x] Created the pnpm workspace for `ruseact` and `ruseact-dom`.
- [x] Added pinned workspace metadata for Rust, Node, pnpm, and TypeScript.
- [x] Added minimal crate and package entry points without compiler, DOM renderer, or scheduler behavior.
- [x] Added cross-platform CI for Rust, TypeScript, and skill validation.
- [x] Documented the M0 architecture boundaries and decisions.
- [x] Implemented M1.1 signal storage with typed handles, graph-scoped generational node IDs, equality-aware writes, and explicit disposal.
- [x] Added deterministic Rust unit tests for initialization, create/read/write, unchanged values, stale handles, cross-graph misuse, type mismatch, slot reuse, and generation exhaustion.
- [x] Documented M1.1 ownership, equality, graph identity, generation exhaustion, and lifecycle decisions in `docs/architecture.md`.
- [x] Implemented M1.2 graph-scoped generational computation IDs with explicit bidirectional dependency metadata.
- [x] Added idempotent subscribe/unsubscribe, duplicate-free dependency replacement, signal/computation disposal cleanup, and stale/cross-graph validation.
- [x] Documented M1.2 dependency ownership and compiler-assisted tracking boundary in `docs/architecture.md`.
- [x] Implemented M1.3 changed-signal dirty propagation with deterministic first-dirtied ordering, queue deduplication, explicit draining, and computation disposal cleanup.
- [x] Added deterministic M1.3 tests for propagation, unchanged writes, repeated changes, drain boundaries, dependency changes while pending, signal disposal, graph isolation, invalid handles, and generational computation reuse.
- [x] Documented M1.3 queue ownership, ordering, disposal, and deferred execution/batching decisions in `docs/architecture.md` and `README.md`.
- [x] Implemented M1.4 explicit nested batching with checked depth, gated draining, preserved queue ordering, and safe boundary errors.
- [x] Added deterministic M1.4 tests for single and nested batches, active-batch drains, deduplication, unchanged writes, disposal, invalid boundaries, consecutive batches, and post-batch updates.
- [x] Documented M1.4 lifecycle, nested semantics, drain behavior, error handling, and deferred execution responsibilities in `docs/architecture.md` and `README.md`.
- [x] Added M1.5 invariant checks for bidirectional dependency edges, live pending IDs, dirty flags, active-slot counts, and generation validity.
- [x] Added M1.5 atomic dependency-replacement failure coverage, a 1,500-operation deterministic reference-model stress test, and 256-cycle lifecycle/identity churn coverage.
- [x] Added the dependency-free `core_baseline` Cargo benchmark for signal, dependency, dirty-queue, batching, and cleanup operations at 16-, 64-, and 256-signal sizes.
- [x] Documented M1.5 verification coverage, measured native benchmark results, architecture findings, and limitations.
- [x] Added mandatory README maintenance, lifecycle states, conservative risk classification, and fail-closed recovery rules.
- [x] Added README, risk, manual API verification, idempotency, and protected promotion checks.
- [x] Disabled remote automatic merge and promotion workflows and removed their repository definitions.
- [x] Reconfigured publication and promotion skills for explicit human approval only.
- [x] Audited the M1 RustReactiveCore APIs and the currently empty WASM and TypeScript package boundaries for M2.1.
- [x] Added the documentation-only M2.1 WASM ABI proposal covering handles, values, ownership, errors, pending-ID transfer, validation, and performance measurement.
- [x] Recorded M2.1 alternatives and decisions requiring human architecture approval; no runtime code or dependency was added.
- [x] Implemented the approved M2.2 `wasm-bindgen` bridge with explicit graph
  ownership, opaque validated handles, scalar signals, metadata computations,
  dependency operations, nested batching, structured errors, and copied
  pending-ID transfer.
- [x] Added native bridge tests and a real generated Node/WASM smoke test for
  scalar round trips, equality, isolation, lifecycle, dependencies, batching,
  stale handles, and pending FIFO behavior.
- [x] Updated the README and architecture documents with the implemented ABI,
  build commands, limitations, and the M2.3 handoff.
- [x] Added the approved M2.2.1 `WasmCore.computation_identity()` export,
  reusing live computation validation and returning copied `(slot, generation)`
  metadata without constructing handles.
- [x] Added native identity, stale-generation, foreign-instance, wrong-resource,
  disposal, queue-preservation, and slot-reuse coverage plus real WASM smoke
  assertions for the new export.
- [x] Documented the M2.3 per-instance handle-registry handoff and the
  prohibition on numeric handle construction.
- [x] Implemented the M2.3 TypeScript runtime bridge with explicit generated
  WASM-module loading, opaque instance-owned handles, scalar operations,
  dependency management, batching, normalized errors, and deterministic
  pending-computation registry resolution.
- [x] Added a real Node/WASM integration harness covering initialization,
  multiple instances, scalar validation/equality, dependencies, nested
  batching, FIFO identity mapping, disposal, generation reuse, and fail-closed
  unknown pending identities.
- [x] Updated the README, architecture decision, ABI design, and this progress
  record with the M2.3 public contract and M2.4 browser handoff.
- [x] Preserved the M2.4 browser harness at
  `scripts/test_browser_runtime.mjs`; it serves generated web bindings, waits
  for a dynamic HTTP port, and runs bounded real-Chromium assertions.
- [x] Added the `test:browser` package command and a GitHub-hosted Ubuntu
  browser job that builds matching web bindings and runs the harness with
  pinned Node, pnpm, Rust, and `wasm-bindgen` versions.
- [x] Documented the browser loading path, CI authority, and the InstaBox
  localhost networking limitation without weakening browser verification.
- [x] Added the M2.5 test-only direct-WASM and public-TypeScript benchmark
  workload harness for 16-, 64-, and 256-signal fixtures, including signal,
  dependency, dirty propagation, batching, pending transfer, initialization,
  and lifecycle measurements.
- [x] Added structured JSON/Markdown result export, independent correctness
  checks, result-format validation, and a manually dispatched Ubuntu Chromium
  benchmark workflow with artifact upload.
- [x] Corrected M2.5 Chromium completion and timing measurement: removed
  virtual-time/DOM-dump completion, added real-time DevTools Protocol polling,
  browser timer-resolution metadata, calibrated short workloads, and fail-closed
  result-integrity checks for unresolved rows.
- [x] Added bounded adaptive per-workload calibration: prepared independent
  states are measured before official trials toward a conservative
  `max(2 ms, 16 * timer_resolution)` target, with 64 prepared states and a
  50 ms calibration-sample bound. Official zero/non-finite samples trigger a
  complete warmup/trial retry at least twice as large, capped at three
  attempts; discarded attempts and operation counts remain in diagnostics.
- [x] Added dependency-free deterministic calibration regression tests for
  quantized timers, intermittent zero samples, bounded retries, limit
  exhaustion, operation-count reporting, and reproducibility.
- [x] Stabilized intermittent Chromium benchmark samples with a conservative
  2 ms timer target and bounded whole-attempt recalibration; no benchmark
  operation definitions or runtime semantics changed.
- [x] Separated the preferred M2.5 calibration floor from measurement validity;
  capped rows are accepted only when official samples clear timer safety and
  the quantization-aware four-timer-quantum IQR gate, while unreliable capped
  rows remain unresolved with explicit metadata and validator checks.
- [x] Verified the bounded calibration-cap policy in final hosted workflow
  `44688529334`: Node and Chromium each produced 263/263 valid benchmark rows
  with no unresolved or zero-sample measurements; Chromium exercised two
  `capped_reliable` rows; artifact `14608145275`.
- [x] Inspected the implemented M2 RustReactiveCore, WASM bridge, TypeScript
  runtime, browser harness, and empty DOM package boundary for M3.1.
- [x] Drafted the documentation-only M3.1 DOM renderer architecture covering
  ownership, rendering alternatives, explicit reactive bindings, lifecycle,
  host operations, compiler/component boundaries, tests, performance, and the
  separate examples-repository handoff.
- [x] Implemented the internal M3.2 DOM host context with owned HTML/text
  creation, deterministic insertion/removal, safe text/attribute mutation,
  narrow native properties, native event lifecycle, ownership validation, and
  explicit cleanup without a public renderer API.
- [x] Added the real Chromium M3.2 host test command and preserved the existing
  M2 browser/WASM integration command in the hosted CI job.
- [x] Implemented the internal M3.3 binding context with explicit dependency
  registration, legitimate computation-handle mapping, initial JavaScript
  updates, one-pass FIFO flush, reentrancy rejection, and deterministic
  binding/context cleanup.
- [x] Added the real-WASM Chromium binding harness for text, attribute,
  property, batching, ordering, write-during-flush, disposal, foreign-instance,
  detached-target, and unknown-pending behavior.
- [x] Implemented the internal M3.4 root context with private container
  ownership, imperative mount scope, explicit flush delegation, deterministic
  unmount/disposal, borrowed runtime preservation, and fail-closed rollback.
- [x] Added the real-WASM Chromium root lifecycle harness covering static and
  reactive mount, batching, FIFO ordering, reentrancy, event cleanup, duplicate
  containers, runtime isolation, rollback, detached targets, disposal, and
  container reuse.
- [x] Added the M3.5 real-WASM Chromium end-to-end harness covering the
  imperative counter interaction, explicit flush boundaries, batching,
  ordering, stable DOM identity, event cleanup, rollback, runtime isolation,
  ownership failures, and container reuse.
- [x] Added the M3.5 browser benchmark harness for separate mount, write,
  flush, binding-dispatch, native-host, and teardown phases at 1/10/100/1000
  bindings, with bounded calibration, operation counts, integrity metadata,
  JSON output, and Markdown summaries.
- [x] Added bounded M3.5 repetition floors for the fastest browser workloads
  and made the result validator accept the conventional pnpm `--` separator;
  measured operation counts remain explicit and strict integrity validation is
  unchanged.
- [x] Completed M3.5 through PR #44 into `develop` and promotion PR #45 into
  `main`; hosted Chromium correctness and M2.5/M3.5 benchmark integrity passed.
- [x] Audited the verified M3 runtime and documented the M4.1 candidate public
  renderer façade, view representation, compiler IR, component model,
  dependency strategy, structural regions, scheduling boundary, ownership
  restrictions, open decisions, and M4.2–M4.5 roadmap.
- [x] Implemented the approved M4.2 public `ruseact-dom` renderer façade with
  structured `RendererResult` diagnostics, one-shot `RendererRoot` lifecycle,
  immutable versioned static mount plans, stable node IDs, explicit binding
  slots, supported attributes/properties, and native listener instructions.
- [x] Delegated public mounting, flushing, unmounting, and disposal to the
  existing M3.2 host, M3.3 binding, and M3.4 root contexts without adding a
  second lifecycle engine, reactive graph, scheduler, or ownership registry.
- [x] Added the real-WASM Chromium public renderer harness covering Hello
  World, reactive counter behavior, explicit flush, plan validation, rollback,
  listener cleanup, one-shot mount, borrowed-resource survival, and container
  reuse. Hosted Chromium remains authoritative because InstaBox cannot route
  Chromium to its temporary loopback server.
- [x] Implemented the private M4.3 TypeScript Compiler API transform for the
  supported TSX subset. It emits deterministic M4.2 `ViewDescription` v1
  plans, explicit compiler-only binding markers, JavaScript event closures,
  and source-located diagnostics without a JSX runtime, evaluator inference,
  structural reconciliation, or public compiler export.
- [x] Added compiler unit/snapshot-style tests and a real-WASM Chromium
  compiled Hello World and Counter fixture. Hosted browser verification remains
  the authoritative final check for this branch.
- [x] Audited the verified M4.2 public renderer and M4.3 compiler contracts for
  component and structural rendering boundaries without changing production
  code.
- [x] Documented the proposed M4.4 component identity, hierarchical ownership,
  anchored conditional, keyed-list, structural computation, error/rollback,
  compiler compatibility, testing, benchmark, decision, and roadmap contracts.

## In progress / next

- [x] Specify the Rust-to-JavaScript ABI before adding WASM exports.
- [x] Obtain explicit approval for the M2.1 MVP decisions.
- [x] Implement and test the approved WASM bridge in M2.2.
- [x] Add the narrowly scoped M2.2.1 computation identity bridge needed for
  safe pending-computation handle mapping.
- [x] Build the M2.3 public TypeScript wrapper; preserve the M2.2 opaque-handle
  and structured-error contract.
- [x] Validate browser bundler loading and host integration in M2.4; the
  authoritative GitHub-hosted Chromium job passed for this feature revision.
- [x] Complete the corrected authoritative M2.5 Node 24 and Chromium benchmark
  workflow; run `44460980319` passed the Benchmark and Browser jobs with
  263/263 valid workload rows in each report. Artifact `14499858517` was
  created; per-workload numeric values remain artifact-only because its ZIP
  endpoint was unavailable from this InstaBox session.
- [x] Obtain human approval for the M3.1 hybrid renderer direction and open
  decisions before starting M3.2 implementation.
- [x] Implement the approved internal M3.3 explicit reactive-binding prototype
  without finalizing public view, root, or lifecycle APIs; do not add automatic
  tracking or a scheduler.
- [x] Define and implement the approved internal M3.4 root/lifecycle boundary;
  the public renderer/view lifecycle remains deferred and shared-runtime
  binding managers remain unsupported.
- [x] Define the candidate public renderer/view lifecycle and compiler
  integration contract in M4.1; the narrow M4.2 subset was then approved for
  implementation.
- [x] Obtain approval for the M4.2 façade, static mount plan, dependency,
  one-shot lifecycle, structured-result, and manual-flush subset; compiler,
  component, structural, and scheduling extensions remain deferred.
- [x] Run hosted Chromium public-renderer verification and promote the M4.2
  implementation through PR #48 into `develop` and PR #49 into `main`.
- [x] Complete the M4.3 compiler implementation through PR #50 into `develop`
  and promotion PR #51 into `main`; hosted Chromium verification passed.
- [x] Obtain approval for the M4.4.1 component/structural contract and the
  M4.4.2 component subset; M4.4.3 conditional decisions are now approved.
- [x] Verified active required checks, squash-only rulesets, and disabled native auto-merge.
- [x] Reviewed and merged the manual-approval workflow configuration PR; its protected rulesets remain active.
- [ ] Add consumer applications in `ruseact-example` in a later consumer
  milestone; M4.5.1 keeps that repository out of scope.

- [x] Implement M4.4.3 private comment anchors, version-3 conditional plans,
  explicit boolean selector dependencies, cleanup-first branch replacement,
  child-first branch ownership, and shared scalar/structural dispatch.
- [x] Add exact same-snapshot disposal handling: only renderer-authorized,
  successfully disposed records from the validated snapshot are skipped and
  counted in `FlushReport.skippedCount`; unknown records remain fail-closed.
- [x] Extend the private compiler marker with lazy conditional branch factories
  and deterministic version-3 region metadata while retaining version-1 and
  version-2 output for unaffected templates.
- [x] Add the real-WASM Chromium conditional harness covering anchor safety,
  branch switching, empty/multi-node branches, nested components, rollback,
  external DOM interference, deferred generated work, and resource bounds.
- [x] Complete M4.4.4 keyed-list implementation and promotion; hosted browser
  and benchmark verification passed before this distribution branch.
- [x] Add synchronized private `0.1.0-alpha.0` package metadata for
  `ruseact`, `ruseact-dom`, and `ruseact-compiler`, preserving the three
  package boundaries and canonical installed runtime identity.
- [x] Add locked release WASM packaging for matching Node and web
  `wasm-bindgen` outputs, with explicit package loader subpaths and no
  import-time runtime initialization.
- [x] Add ESM/declaration/source-map distribution builds, tarball creation,
  checksum/provenance manifest generation, and artifact validation.
- [x] Add isolated consumer verification outside the workspace covering
  installed declarations, Node runtime/compiler smoke tests, runtime-only
  package separation, and real Chromium protocol 1–4 fixtures.
- [x] Completed hosted CI distribution verification for the original alpha.0
  package PR; npm publication and M4.5.2 remained deferred.

### Historical M4.5.1 alpha.0 package distribution verification

- `corepack pnpm install --frozen-lockfile` — PASS with approved execution
  access; the unprivileged InstaBox process cannot open pnpm's store operation
  lock, while the lockfile itself is current and passes supply-chain policy.
- `corepack pnpm build:distribution` — PASS; release `wasm32-unknown-unknown`
  build and matching Node/web `wasm-bindgen` assets generated.
- `corepack pnpm pack:packages` — PASS; generated three synchronized private
  `0.1.0-alpha.0` tarballs and `target/distribution/distribution-manifest.json`.
- `corepack pnpm validate:distribution` — PASS; packed metadata, entry points,
  declarations, source maps, WASM files, workspace dependency removal, nested
  Node loader boundary, and checksums validated.
- `corepack pnpm test:packages` — PASS with approved execution; installed
  package declarations typechecked, installed Node/WASM/compiler smoke passed,
  38 isolated Chromium checks passed, and the runtime-only consumer passed.
- `corepack pnpm benchmark:browser:dom` followed by
  `corepack pnpm benchmark:dom:validate` — PASS; 56 valid rows and 0
  unresolved rows after the canonical package-import compiler fix.
- Local host limitation: Node is `22.23.3`; the repository-pinned CI runtime is
  Node `24.22.3` from `.nvmrc`. No pinned toolchain was changed.

## Commands verified

- `cargo fmt --all -- --check` — PASS (Linux; Rust `1.99.0`).
- `cargo clippy --workspace --all-targets --locked -- -D warnings` — PASS (Linux; Rust `1.99.0`).
- `cargo test -p ruseact-core --locked` — PASS; 15 core unit tests, 0 doc tests (Linux; Rust `1.99.0`).
- `cargo test --workspace --locked` — PASS; 15 core tests, 0 WASM tests, 0 doc tests (Linux; Rust `1.99.0`).
- `cargo check --workspace --target wasm32-unknown-unknown --locked` — PASS (Linux; Rust `1.99.0`).

- `pnpm install --lockfile-only` — PASS (macOS Apple Silicon; pnpm `12.16.1`).
- `pnpm install --frozen-lockfile` — PASS (macOS Apple Silicon; pnpm `12.16.1`).
- `pnpm typecheck` — PASS (macOS Apple Silicon; host Node `22.23.2`; CI uses `.nvmrc` Node `24.22.3`).
- `python3 scripts/validate_skills.py` — PASS; 8 skills validated.
- `python3 scripts/test_workflow_policy.py` — PASS; 7 policy tests.
- `python3 -m py_compile scripts/workflow_policy.py scripts/validate_readme_update.py scripts/classify_changed_files.py scripts/automation_gate.py scripts/test_workflow_policy.py` — PASS.
- `git diff --check` — PASS.

- `git fetch origin --prune` — PASS; `origin/develop` verified at `e4310e8a554a2cc28130bbd33862c11a19b08f2f`.
- `git switch -c feature/m2.1-wasm-abi-design origin/develop` — PASS; clean documentation-only feature branch created.

- `cargo fmt --all -- --check` — PASS (Linux; Rust `1.99.0`, M1.3 v2).
- `cargo clippy --workspace --all-targets --locked -- -D warnings` — PASS (Linux; Rust `1.99.0`, M1.3 v2).
- `cargo test -p ruseact-core --locked` — PASS; 22 core unit tests, 0 doc tests (Linux; Rust `1.99.0`, M1.3 v2).
- `cargo test --workspace --locked` — PASS; 22 core tests, 0 WASM tests, 0 doc tests (Linux; Rust `1.99.0`, M1.3 v2).
- `cargo check --workspace --target wasm32-unknown-unknown --locked` — PASS (Linux; Rust `1.99.0`, M1.3 v2).

- `cargo fmt --all -- --check` — PASS (Linux; Rust `1.99.0`, M1.4).
- `cargo clippy --workspace --all-targets --locked -- -D warnings` — PASS (Linux; Rust `1.99.0`, M1.4).
- `cargo test -p ruseact-core --locked` — PASS; 32 core unit tests, 0 doc tests (Linux; Rust `1.99.0`, M1.4).
- `cargo test --workspace --locked` — PASS; 32 core tests, 0 WASM tests, 0 doc tests (Linux; Rust `1.99.0`, M1.4).
- `cargo check --workspace --target wasm32-unknown-unknown --locked` — PASS (Linux; Rust `1.99.0`, M1.4).

- `cargo fmt --all -- --check` — PASS (Linux; Rust `1.99.0`, M1.5).
- `cargo clippy --workspace --all-targets --locked -- -D warnings` — PASS (Linux; Rust `1.99.0`, M1.5).
- `cargo test -p ruseact-core --locked` — PASS; 35 core tests, 0 doc tests (Linux; Rust `1.99.0`, M1.5).
- `cargo test --workspace --locked` — PASS; 35 core tests, 0 WASM tests, 0 doc tests (Linux; Rust `1.99.0`, M1.5).
- `cargo check --workspace --target wasm32-unknown-unknown --locked` — PASS (Linux; Rust `1.99.0`, M1.5).
- `cargo bench -p ruseact-core --bench core_baseline --locked -- --nocapture` — PASS; five measured trials after two warmups for each of 33 operation/size cases. Results: `docs/benchmarks/m1.5-core-baseline.md`.

- M2.1 documentation-only validation — PASS: `cargo fmt --all -- --check`,
  `cargo clippy --workspace --all-targets --locked -- -D warnings`,
  `cargo test --workspace --locked` (35 core tests; 0 WASM tests; 0 doc
  tests), `cargo check --workspace --target wasm32-unknown-unknown --locked`,
  `pnpm typecheck` (host Node `22.23.3`), `git diff --check`,
  `python3 scripts/validate_skills.py`, `python3 scripts/test_workflow_policy.py`,
  and `python3 scripts/test_automation_gate.py`.

- M2.2 validation — PASS: `cargo fmt --all -- --check`, `cargo clippy
  --workspace --all-targets --locked -- -D warnings`, `cargo test
  --workspace --locked` (35 core tests and 6 bridge tests; 41 total; 0 doc
  tests), `cargo check --workspace --target wasm32-unknown-unknown --locked`,
  `pnpm typecheck` (host Node `22.23.3`), and `git diff --check`.
- M2.2 real bridge verification — PASS: `cargo build -p ruseact-wasm
  --target wasm32-unknown-unknown --release --locked`, `wasm-bindgen-cli
  0.2.130` generation for the Node target, and
  `RUSEACT_WASM_BINDGEN_OUT=/tmp/ruseact-m2.2-bindgen node
  scripts/test_wasm_bridge.mjs`. The smoke test invoked generated WASM and
  passed scalar, dependency, batch, pending-transfer, isolation, stale-handle,
  and disposal scenarios.
- M2.2 policy validation — PASS: repository skill, workflow, automation, README,
  and risk checks were run against the final feature diff; generated WASM
  outputs remained outside the repository.
- M2.2.1 validation — PASS: `cargo fmt --all -- --check`, `cargo clippy
  --workspace --all-targets --locked -- -D warnings`, `cargo test
  --workspace --locked` (35 core tests and 10 bridge tests; 45 total; 0 doc
  tests), `cargo check --workspace --target wasm32-unknown-unknown --locked`,
  `pnpm typecheck` (host Node `22.23.3`), and `git diff --check`.
- M2.2.1 real bridge verification — PASS: release `ruseact-wasm` build for
  `wasm32-unknown-unknown`, `wasm-bindgen-cli 0.2.130` generation for the Node
  target, generated declaration inspection, and
  `RUSEACT_WASM_BINDGEN_OUT=/tmp/ruseact-m2.2.1-bindgen node
  scripts/test_wasm_bridge.mjs`. The smoke test passed identity retrieval,
  pair-format compatibility, wrong-kind, foreign-instance, stale-handle, and
  post-disposal rejection scenarios without changing pending FIFO behavior.
- M2.3 TypeScript validation — PASS: pinned `corepack pnpm install
  --frozen-lockfile`, `corepack pnpm typecheck`, and
  `RUSEACT_WASM_BINDGEN_OUT=/tmp/ruseact-m2.3-baseline-bindgen corepack pnpm
  test:runtime`. The real generated Node/WASM integration test passed runtime
  initialization, scalar and equality behavior, dependency atomicity, nested
  batching, FIFO registry mapping, disposal, generation reuse, cross-instance
  rejection, and unknown-identity fail-closed behavior.
- M2.4 local-supported validation — browser execution is intentionally not
  claimed here: the InstaBox Chromium process cannot connect to the harness's
  loopback HTTP server and the server receives no browser requests. The
  browser harness syntax, web-bindings preparation, Rust checks, TypeScript
  checks, Node/WASM regression path, and policy checks are run locally; real
  browser assertions are authoritative only on the GitHub-hosted Ubuntu job.
- M2.4 hosted browser validation — PASS: GitHub Actions run `44426020307`,
  `Browser (chromium)`, used Google Chrome `157.0.8103.50` on Ubuntu 26.04.1,
  generated `wasm-bindgen --target web` bindings, loaded the actual WASM
  module through `createReactiveCore(loadWasm)`, and passed 94 assertions.
- M2.5 local Node benchmark diagnostic — PASS on InstaBox with Node `22.23.3`:
  263/263 structured result rows across direct WASM and TypeScript layers after
  adaptive calibration; zero unresolved, zero-median, zero-sample,
  non-finite, and calibration-limit rows; the integrity and result-format
  validators passed. The
  authoritative pinned Node 24 and hosted Chromium results are recorded after
  the corrected pull-request benchmark workflow completes.
- M2.5 hosted benchmark validation — PASS: run `44460980319`, Benchmark and
  Browser jobs passed; Node and Chromium each produced 263/263 valid rows with
  no unresolved, zero-median, zero-sample, non-finite, or calibration-limit
  rows. Artifact `14499858517` was uploaded.
- M3.1 design-only validation — PASS on Linux x86_64: Rust formatting, Clippy,
  workspace tests (35 core and 10 WASM tests), the wasm32 workspace check,
  TypeScript typecheck, diff checks, skill validation, workflow policy, and
  automation-gate checks. The optimized WASM build, matching
  `wasm-bindgen-cli 0.2.130` Node bindings, and existing real Node/WASM
  TypeScript integration test also passed. No local Chromium result is claimed;
  the existing hosted Ubuntu browser job remains authoritative.
- M3.2 local validation — PASS for Rust formatting, Clippy, workspace tests,
  wasm32 workspace check, TypeScript typecheck, strict host-module compilation,
  browser-test script syntax, skill validation, workflow policy, automation
  gate, and the existing optimized Node/WASM runtime integration test. The
  required frozen pnpm install was attempted twice but the InstaBox pnpm store
  operation lock is on a read-only filesystem; no dependency or lockfile
  change was made. The new real Chromium DOM test remains authoritative in
  hosted CI.
- M3.3 local validation — PASS for Rust formatting, Clippy, workspace tests,
  wasm32 workspace check, TypeScript typecheck, binding/browser-harness strict
  compilation and syntax, synthetic binding lifecycle sanity, optimized
  release WASM build, matching `wasm-bindgen-cli 0.2.130`, existing Node/WASM
  bridge and runtime tests, README validation, skill validation, workflow
  policy, automation gate, and risk classification. The required frozen pnpm
  install was blocked by the known read-only InstaBox pnpm store lock; no
  dependency or lockfile change was made. Hosted Chromium binding validation
  is authoritative and pending the feature PR workflow.
- M3.4 local validation — TypeScript typecheck, root harness syntax, release
  WASM build, matching `wasm-bindgen-cli 0.2.130` generation, and diff checks
  pass on Linux x86_64. The local Chromium harness cannot bind its temporary
  loopback server in this InstaBox (`listen EPERM`); hosted GitHub Chromium is
  authoritative. Full Rust, package, policy, and hosted browser results are
  recorded after the feature PR workflow completes.
- M4.1 design-only validation — PASS on Linux x86_64: `cargo fmt --all --
  --check`, workspace Clippy, workspace tests (35 core and 10 WASM tests), the
  wasm32 workspace check, `corepack pnpm typecheck`, `git diff --check`, README
  validation, skill validation, workflow policy, automation-gate, and LOW risk
  classification. No runtime, compiler, package-export, WASM, or browser test
  changes were made. The repository pin is Node `24.22.3`; this box's active
  Node is `22.23.3`, while the TypeScript check completed successfully.
- M4.2 local validation — TypeScript typecheck, public browser harness syntax,
  release WASM build, matching `wasm-bindgen-cli 0.2.130` generation, and
  `git diff --check` pass on Linux x86_64. The public Chromium harness reached
  the known InstaBox `listen EPERM` loopback restriction; no local browser pass
  is claimed and hosted GitHub Chromium remains authoritative.
- M4.4.2 implementation — the public renderer now has a narrow version-2
  component-placement contract and `defineComponent` façade. Function setup is
  one-shot, props are shallow immutable snapshots, identities are scoped by
  parent owner/static slot/component type, and nested owners share the root's
  existing BindingContext and ReactiveCore. Binding resources are disposed
  child-first in reverse registration order before root host cleanup; borrowed
  runtimes and application signals remain alive. M4.3 emits version-2 plans
  for statically named uppercase component references while retaining version-1
  intrinsic output. Conditional regions, anchors, keyed lists, rerendering,
  scheduling, and hooks remain deferred.
- M4.4.2 local validation — PASS for TypeScript typecheck, compiler unit
  tests, browser harness syntax, release WASM build, and matching
  `wasm-bindgen-cli 0.2.130` generation. One escalated local Chromium run
  passed 76 M4.3/M4.4.2 checks after the normal sandbox was blocked by
  `listen EPERM` on the temporary loopback server. Hosted Chromium remains
  authoritative for the pull request.
- M4.4.3 local validation — PASS for TypeScript typecheck, compiler tests,
  browser harness syntax, release WASM build, matching
  `wasm-bindgen-cli 0.2.130` generation, and the escalated real Chromium
  conditional harness (103 checks). Existing public renderer, compiler,
  bindings, and root browser suites also passed locally (110, 76, 128, and
  157 checks respectively). Normal InstaBox loopback execution remains
  blocked by `listen EPERM`; hosted Chromium is authoritative.

## Blockers / decisions

- M0 intentionally has no runtime API, compiler, DOM renderer, or complex scheduler.
- No files are added to the separate `ruseact-example` repository.
- The committed `.nvmrc` and CI configuration pin Node `24.22.3` for reproducible CI.
- M1.4 exposes batch boundaries only; it does not execute computations or define scheduling priority, compiler tracking, DOM behavior, or a WASM ABI.
- M1.5 found no correctness defect in the established M1.1–M1.4 APIs. The benchmark records Rust-native microbehavior only; dependency replacement and disposal retain `Vec`-scan complexity and were not speculatively optimized.
- GitHub native auto-merge is disabled; the active `develop` and `main` rulesets enforce required reviews, required CI contexts, and squash merging.
- Automatic merge and promotion workflow records are disabled in GitHub Actions and their workflow files are removed from the repository. Future promotion requires explicit user invocation and manual merging of the protected promotion PR.
- Linux verification used the repository-pinned Rust `1.99.0` toolchain and a user-space Ubuntu linker/sysroot because the host did not provide a global `cc` linker; no global packages or repository-generated toolchain files were added.
- M2.1 was design-only; its graph-disposal boundary, handle layout,
  value/equality policy, error surface, binding technology, and worker-transfer
  policy were explicitly approved before M2.2 implementation. The public
  TypeScript wrapper and worker transfer remain future work.
- M2.2 is limited to the Rust/WASM adapter. It does not provide the M2.3
  TypeScript wrapper, computation execution, scheduling, DOM/compiler
  integration, arbitrary JavaScript object storage, or worker handle transfer.
- The generated bindings used for verification require a matching user-space
  `wasm-bindgen-cli 0.2.130`; the CLI was installed under `/data/tmp` and no
  generated artifact is committed. Browser and cross-worker execution remain
  future integration work.
- M2.2.1 intentionally does not change `ruseact-core` or implement the M2.3
  TypeScript registry. The existing bridge drain checks its registry after the
  core has consumed pending work; a theoretical registry mismatch could lose
  work, so transfer atomicity remains a separate follow-up decision rather than
  being silently changed here.
- M2.3 uses an explicit generated-module loader because no WASM artifact is
  committed and browser bundler initialization is deferred to M2.4. The host
  Node is `22.23.3`; the repository pin remains Node `24.22.3`, while
  `corepack pnpm` provided the pinned pnpm `12.16.1` for verification.
- The TypeScript wrapper fails closed on malformed or unknown pending pairs, but
  the underlying M2.2 drain remains destructive before its bridge-registry
  consistency check. No unapproved rollback or acknowledgement protocol was
  introduced in M2.3.
- M2.4 local browser execution remains unavailable because this InstaBox
  Chromium cannot reach local HTTP servers. The hosted Ubuntu job is therefore
  the authoritative execution environment. The `Browser (chromium)` context
  currently passes but is not yet listed in the active develop or main
  required-check rulesets; repository administrators must add it if browser
  verification is intended to gate merges.
- M2.5 benchmark timing has no performance pass/fail threshold, but its
  integrity gate rejects missing, non-finite, zero-sample, all-zero,
  zero-median, or unreliable rows. A calibration-cap row is valid only when
  its official samples clear the timer-safety median and quantization-aware
  four-quantum IQR gate; target-reached dispersion remains diagnostic, and the
  cap decision and quality metadata remain machine-readable.
  Browser completion uses real-time DevTools Protocol polling rather than
  Chromium virtual time or `--dump-dom`. The hosted benchmark workflow uploads
  results as artifacts; local Node diagnostics use host Node `22.23.3` when the
  pinned Node `24.22.3` binary is unavailable. No memory metric or
  cross-machine speed claim is made.
- M3.1 is design-only. The proposed hybrid DOM architecture requires human
  approval before M3.2. No runtime source, WASM ABI, public TypeScript API,
  compiler, scheduler, DOM operation, or example application is added by this
  milestone.
- M3.2 deliberately keeps host operations internal. The public root lifecycle,
  component identity, view descriptors, and public flush lifecycle remain
  deferred. M3.3 adds only the approved internal explicit binding context.
- M3.3 requires one dedicated ReactiveCore per active binding context because
  the existing pending drain is global and destructive. Unknown pending
  computations fail closed, but the current ABI cannot restore a consumed
  snapshot; scoped draining and rollback remain future decisions.
- M3.4 keeps the public root/view lifecycle unresolved. Its internal root
  context borrows the ReactiveCore and container, owns only renderer-created
  resources, and requires a dedicated runtime per active binding context. A
  cleanup failure enters a fail-closed state and retains the container claim;
  no recovery protocol or new ABI was added.
- M3.5 adds real-WASM Chromium end-to-end correctness and performance
  harnesses. The browser path is authoritative only in hosted CI because the
  InstaBox loopback browser limitation prevents claiming local Chromium
  execution. Numeric benchmark results remain CI artifacts until the hosted
  workflow completes; no values are fabricated in this progress record.

## M4.4.4 keyed-list implementation status

- [x] Verified PR #56 is merged into `develop` and PR #57 is merged into
  `main`; created this branch directly from the verified `origin/develop`
  baseline.
- [x] Added version-4 keyed-list plan types with explicit revision
  dependency, JavaScript collection snapshot, SameValueZero structural keys,
  lazy item factory, and stable item scalar-field schema.
- [x] Reused the existing host, ownership, binding, root, and structural
  dispatch infrastructure for private list/item anchors, retained item
  ownership, scalar signal updates, right-to-left range movement, and exact
  same-snapshot disposal.
- [x] Added the provisional compiler-only `ruseact.keyed` marker and
  deterministic version-4 output while preserving versions 1–3.
- [x] Added real-WASM Chromium keyed-list coverage and a bounded keyed-list
  benchmark/integrity validator. Escalated local Chromium passed 91 keyed
  checks; hosted CI remains authoritative for the PR.
- [x] Existing DOM, binding, root, public renderer, compiler, conditional, and
  M3.5 end-to-end Chromium suites passed in the escalated local harness after
  preserving fail-closed external-detachment behavior.

The InstaBox default sandbox cannot bind the browser fixture's temporary
localhost server (`listen EPERM`); no local browser result is claimed without
the supported escalated harness. M4.5 consumer integration, unkeyed lists,
implicit tracking, scheduling, and new Rust/WASM ABI remain deferred.

## M4.4.5 structural identity hardening

- [x] Reproduced the consumer failure before the fix: the installed
  `0.1.0-alpha.0` packages failed when an outer conditional mounted a component
  containing a nested conditional with the same local ID `r0`.
- [x] Confirmed the cause: conditional registration used one root-scoped
  string set while the compiler emits local IDs per plan; keyed registration
  used a separate diagnostic-owner string encoding.
- [x] Scoped conditional and keyed structural registration by the exact
  private owner object, local ID, and structural kind without changing public
  plan protocols or the Rust/WASM ABI.
- [x] Reserved scoped identities before initial structural evaluation and
  retained failed cleanup records and scope reservations for fail-closed
  behavior.
- [x] Expanded the real Rust/WASM Chromium conditional suite to 217 checks for
  nested/repeated scopes, mixed conditional/keyed composition, same-snapshot
  disposal, repeated activation, and same-scope duplicate rejection.
- [x] Existing compiler and keyed-list Chromium suites passed (91 keyed
  checks); the fix was promoted through PR #66.

The consumer worktree remains unchanged and its vendored `0.1.0-alpha.0`
artifacts must not be replaced by this framework branch. After merge and
promotion, rebuild and publish a new matching experimental distribution,
preferably `0.1.0-alpha.1`, before resuming the consumer Conditional
Playground.

## M3.5.1 DOM benchmark calibration hardening

- [x] Retrieved and inspected the latest failed M3.5 artifact `15088440571`
  and previous artifact `15085983459` from workflow `45752119618`. Both
  showed bounded cap/attempt exhaustion with capped official samples rejected
  by the existing quantization-aware IQR gate; no zero, non-finite, or
  correctness rows were involved.
- [x] Reproduced the same measurement-quality class locally before editing:
  56 rows, 55 valid, and one unresolved fast Ruseact fan-out row. The
  unresolved workload shifted from the hosted native rows, supporting runner
  timing variability rather than a deterministic DOM correctness failure.
- [x] Added bounded, workload-specific real-operation floors: shared fan-out
  size 1 from 16 to 32 cycles, native attribute/property size 10 from 16 to
  32 cycles, and native lifecycle size 100 from 2 to 4 operations.
- [x] Added deterministic floor assertions to the existing calibration
  regression suite without changing the shared 64-batch/3-attempt limits or
  any statistical acceptance gate.
- [x] Three independently recorded post-change Chromium runs each produced
  56 valid rows and zero unresolved rows; the canonical result also passed
  `benchmark:dom:validate`.
- [x] M2.5 artifacts validated at 263 Node and 263 Chromium rows; the keyed
  benchmark validated at 12 rows.

The local environment used Node `22.23.3` because the pinned Node `24.22.3`
binary was unavailable; pnpm `12.16.1`, Rust `1.99.0`, TypeScript `5.9.3`,
wasm-bindgen `0.2.130`, and Chromium `154.0.8037.57` were recorded. Hosted CI
remains authoritative. PR #63 and the consumer repository remain untouched.

## M3.5.1 native DOM size-1 calibration follow-up

- [x] Compared the two hosted PR #88 artifacts with the passing PR #87 and
  prior PR #88 control artifacts. The same native attribute/property size-1
  row was unresolved twice after three attempts at the 64-batch cap; no
  correctness row or framework code changed.
- [x] Raised only `nativeAttributePropertyCycles(1)` from 128 to 640 cycles
  and recorded the floor in the result configuration. Attribute/property
  operation semantics, sizes, warmups, ten measured trials, 2 ms target, 64
  batch cap, three attempts, timer and dispersion gates, resource limits, and
  validator thresholds remain unchanged.
- [x] Added a deterministic assertion for the targeted floor while preserving
  the existing size-10, size-100, and size-1000 floor assertions. Earlier
  128-cycle artifacts remain historical and are not pooled with new output.
- [ ] Hosted CI must verify the adjusted row before any benchmark result is
  treated as valid; no local browser benchmark was run for this change.

## M4.5.1.1 alpha.1 distribution refresh

- [x] Verified PRs #62, #64, #65, and #66 and confirmed PR #63 closed without
  merging. The current `origin/develop` contains M4.4.5 structural identity
  hardening and M3.5.1 benchmark calibration hardening; current `origin/main`
  contains the promoted changes.
- [x] Preserved the dirty consumer worktree and did not modify its vendored
  `0.1.0-alpha.0` artifacts.
- [x] Synchronized all three package manifests to private version
  `0.1.0-alpha.1` and updated the exact DOM workspace dependency and lockfile
  specifier.
- [x] Centralized active package/version resolution in
  `scripts/distribution_metadata.mjs`; added strict version, filename, packed
  dependency, and private-package regression coverage.
- [x] Added the existing repository MIT `LICENSE` and copyright notice to all
  staged package artifacts and validated exact license contents in each
  tarball.
- [x] Built, packed, and validated the development alpha.1 set. The generated
  tarballs were 78,819, 76,434, and 22,832 bytes for runtime, DOM, and
  compiler respectively; checksums are recorded in the distribution design
  document and manifest.
- [x] Installed-package verification passed with real WASM, declaration
  checks, runtime/compiler smoke tests, all 53 Chromium checks including the
  duplicate-local-ID nested conditional regression, and the runtime-only
  consumer.

The alpha.1 files above are dirty feature-branch development artifacts, not
the final promoted-main consumer handoff. After review, merge, and promotion,
rebuild the matching set from clean main, validate its manifest and checksums,
and only then update `MaduroLabs/ruseact-example`.

## M5.1 technical validation and architecture freeze

- [x] Audited the existing Rust core, WASM bridge, TypeScript runtime, and DOM
  renderer pending-work and lifecycle paths without changing production code.
- [x] Added a dependency-free validation-only PoC covering bootstrap
  microtasks, generated host-task continuations, quiescence, nested and
  asynchronous batches, stale callbacks, cross-root isolation, partial
  snapshot failure, lifecycle reentrancy, and cleanup failure.
- [x] Recorded the invalidation-source inventory, validation matrix,
  performance methodology, risks, proposed ADRs, and evidence manifest in
  [docs/m5.1-technical-validation.md](m5.1-technical-validation.md).
- [x] Recorded the supplied M5 architecture registry in
  [docs/M5_ARCHITECTURE_DECISIONS.md](M5_ARCHITECTURE_DECISIONS.md); the
  completeness validator confirms 120 unique decision IDs and INV-01 through
  INV-15. G1 remains a normalized historical reconstruction and G7 retains
  its working-process provenance; both are now formally accepted as the
  canonical architecture baseline.
- [x] Hardened the validation model for paused manual steps, guarded error
  delivery, post-guard teardown, structured continuation-budget diagnostics,
  and bounded handler-triggered recovery loops.
- [x] Added the isolated Rust/WASM/TypeScript-shaped contract proof at
  [scripts/test_m5_1_experimental_contract.mjs](../scripts/test_m5_1_experimental_contract.mjs)
  and a dedicated hosted `M5.1 architecture validation` job. The proof is
  experimental only; it does not validate or modify the production ABI.
- [x] Hardened the validation model for synchronous safety-diagnostic recovery
  rejection, caught-callback assertion integrity, and distinct manual versus
  automatic error delivery paths.
- [x] Added the actual-source contract experiment at
  [scripts/test_m5_1_actual_contract.mjs](../scripts/test_m5_1_actual_contract.mjs).
  It builds a temporary copy of the real Rust core, WASM bridge, and
  TypeScript runtime with test-only observation and notification extensions;
  the temporary changes are deleted after the run and are not production API
  or ABI changes.
- [x] Added the actual-source experiment to the hosted M5.1 validation job.
- [x] Human architecture approval accepted all 120 G1–G7 decisions,
  INV-01 through INV-15, ADRs M5-001 through M5-004, refinements REF-01
  through REF-03, and findings F01–F10 within the M5.1 validation scope.
- [x] Architecture design is frozen and M5.1 is approved for closure. The
  production notification, observation, batch-state, and automatic execution
  surfaces remain unimplemented obligations for M5.2–M5.6.
- [x] M5.2 added read-only authoritative `has_pending_work()` and
  `batch_depth()` observations to RustReactiveCore without duplicating the
  pending queue or changing destructive drain behavior.
- [x] Exposed the checked WASM `observe_work_state()` contract as copied
  `[hasPendingWork, batchDepth]` data; disposed instances and unrepresentable
  batch depths fail with structured errors.
- [x] Added the TypeScript `ReactiveRuntime` observation contract,
  changed-write invalidation hints, outermost batch-completion hints, explicit
  observer subscriptions, snapshot delivery, and observer-error isolation.
- [x] Hardened M5.2 notification delivery with bounded iterative reentrancy,
  preserved queued intent, inactive-subscription reference release, committed
  batch-result handling when observation fails, and callback-assertion tests.
- [x] Added real generated Node/WASM production contract scenarios for
  observation, deduplication, nested/asynchronous batches, lifecycle,
  malformed responses, unknown identities, bounded reentrancy, and independent
  instances. The TypeScript regression suite also covers legacy ABI rejection
  and malformed observation cleanup.
- [x] Migrated the M5.1 actual-source experiment to the historical M5.1
  merge baseline `6a7267816ff7cb12dbb9456e2398a808af214e70`; its test-only
  evidence remains reproducible and is not presented as production evidence.
- [x] Added the M5.2 notification-overhead benchmark with interleaved observer
  counts, checked successful operations, a current direct-WASM boundary
  baseline, and no performance threshold; the production contract is covered
  by hosted CI.
- [x] M5.2-R3 implemented the approved bounded coalesced notification contract:
  separate invalidation and batch-completion intent, explicit overflow state,
  structured diagnostics, bounded retained observer errors, and explicit
  `resumeNotificationDelivery()` recovery. The real generated WASM acceptance
  probe covers 1,025- and 2,048-event chains, fanout, repeated overflow,
  mixed-source diagnostics, observer correction, disposal, and Rust pending
  work preservation. The original R2 limitation evidence remains historical.
- [x] M5.2-R4 resolved the final notification review findings: post-commit
  observation failures remain reportable during error delivery, and the real
  generated-WASM acceptance evidence separately verifies exact 1,025/2,048
  finite completion, multi-write fanout, subscribed pending work, and open
  authoritative batch depth. The M3.5 benchmark artifact investigation found
  one unrelated native-DOM timer-calibration variance; its integrity gate and
  thresholds were not changed, and the unchanged hosted rerun passed on the
  R4 head.
- [x] M5.3 added an internal root-local execution coordinator above the M5.2
  notification source without changing the public manual `createRoot()` API.
  Automatic activation observes pre-existing authoritative work, uses one
  initial microtask, defers generated work to future host tasks, respects the
  Rust-owned outermost batch boundary, and invalidates stale callbacks after an
  explicit flush.
- [x] M5.3 preserves one-pass binding execution and Rust queue ownership. It
  adds a root-local continuation budget and structured safety diagnostics while
  keeping notification overflow separate from coordinator exhaustion. No
  scheduler, priority system, time slicing, computation execution, rollback,
  or public automatic-root recovery API was added.
- [x] M5.3-R1 preserves deferred request kind across open batches, performs
  authoritative work-state preflight before continuation accounting, keeps
  manual flushes in the host-local execution context, and settles paused state
  before diagnostic delivery. The deterministic `CoordinatorHost` coverage
  includes stale callbacks, host/observation failures, nested and asynchronous
  batch gating, centralized quiescence reset, budget preservation, overflow
  state, diagnostic cross-root host-task delivery, and manual-to-automatic
  cross-root generated work.
- [x] Added the real generated-WASM Chromium coordinator harness at
  [scripts/test_browser_coordinator.mjs](../scripts/test_browser_coordinator.mjs)
  and the hosted browser CI step. The harness covers bootstrap, coalescing,
  batch gating, explicit-flush cancellation, generated host-task continuation,
  pause/resume, pre-existing notification overflow recovery, independent
  runtimes, cross-runtime isolation, cross-root generated work, active snapshot
  writes through unsubscribed signals, and stale host-request replacement. The
  latest real Chromium run passed 242 coordinator checks; callback assertion
  failures are collected outside intentionally isolated observer callbacks.
- [x] M5.3-R3 preserves `running` state while a destructive binding snapshot is
  active, so a temporarily empty Rust queue cannot reset the continuation guard
  before post-flush observation. Confirmed closed-batch quiescence invalidates
  obsolete host callbacks before a new external write receives initial
  microtask semantics. Focused post-change Chromium root/public/e2e suites
  passed 157/110/147 checks.
- [x] M5.3 validation passed for strict TypeScript compilation, Rust formatting,
  Clippy, 36 core tests, 13 WASM tests, the wasm32 check, generated web and
  Node bindings, the real Node/WASM runtime suite, the M5.2 production
  notification suite, and the installed alpha.1 package consumer. Real
  Chromium passed 195 new coordinator checks and the existing browser regression
  suite passed 1,099 reported checks. The host used Node 22.23.3 while the
  repository pin is Node 24.22.3; the pinned hosted job remains authoritative.
- [x] Recorded M5.3 commands, evidence, risk treatment, and limitations in
  [docs/m5.3-evidence-manifest.json](m5.3-evidence-manifest.json) and
  [docs/m5.3-root-execution-coordinator.md](m5.3-root-execution-coordinator.md).
- [x] M5.4 lifecycle/failure integration is complete on the synchronized main
  baseline; its fail-stop, recovery, and cleanup evidence remains historical
  input to M5.5.

## M5.4 implementation checkpoint

- [x] Created `feature/m5.4-lifecycle-failure-integration` from merged M5.3
  main at `c8a102ea15d08a7ad2c0d74d6e27c3ebe9b70e63`.
- [x] Added independent root and coordinator execution guards. Recursive
  flush, unmount, and disposal are rejected before lifecycle or cleanup side
  effects; automatic activation remains after successful synchronous mount.
- [x] Preserved PAUSED explicit one-pass flush semantics and made failed
  paused flushes and automatic binding failures terminal `faulted` states.
  Later notification/observation diagnostics cannot downgrade a faulted root.
- [x] Added automatic error delivery after guard release, with observer
  isolation and a host `reportError`/console fallback; manual failures remain
  structured results without automatic duplicate delivery.
- [x] Extended the generated-WASM Chromium coordinator harness with M5.4
  lifecycle, reentrancy, paused/faulted, overflow, and destructive snapshot
  failure scenarios. Hosted Chromium remains authoritative because InstaBox
  may reject local loopback binding with `listen EPERM`.
- [x] M5.4-R1 preserves `running` during synchronous generated-work
  notifications in both coordinator eligibility paths. Added real generated-
  WASM regressions for manual and explicit nested flush rejection, automatic
  partial-snapshot failure/no-replay behavior, independently generated Rust
  pending work, terminal fault handling, and cleanup failure injection with
  retained ownership and stale-callback cancellation.
- [x] M2.5 investigation isolated the hosted failure to
  `typescript-runtime/stale_handle_validation/256`: direct WASM remained
  valid, while the TypeScript row exhausted its unchanged calibration limit
  with quantized samples. Local Node and Chromium reruns each passed 263/263
  rows with the existing validator and thresholds unchanged.
- [x] Local validation passed Rust formatting, Clippy, 36 core tests, 13 WASM
  tests, wasm32 checking, TypeScript checking, Node/WASM runtime and M5.2
  notification suites, Chromium coordinator/lifecycle 411 checks, existing
  Chromium regressions, and installed alpha.1 package consumers. The frozen
  pnpm install was blocked by the read-only store lock; the preinstalled
  dependency set was used for the passing checks.
- [x] Hosted Chromium, current-head CI, and the final M5.4 PR checkpoint passed
  in the accepted M5.4 hosted run; local Rust, package, generated-WASM, browser,
  and consumer checks are complete.

## M5.5 public API and observability checkpoint

- [x] Added the approved `createRoot(container, runtime, options)` overloads:
  two-argument and explicit manual roots remain backward compatible, while
  automatic roots are opt-in and require the M5.2 notification-capable runtime.
- [x] Added immutable manual/automatic root execution typing, read-only
  execution status, bounded read-only diagnostics, explicit `resume()`, and
  structured execution reports without changing `FlushReport`.
- [x] Added root-level automatic error/report callbacks with state and guard
  settlement before error delivery, isolated observer exceptions, preserved
  manual structured failures, and retained default host error reporting.
- [x] Corrected public report delivery and metrics: synchronous report
  reentrancy is bounded without an unbounded report queue; binding progress
  carries executed/skipped counts through partial failures; unavailable
  metrics remain `undefined`; report mapping no longer leaks coordinator-only
  fields; and malformed or throwing timing sources cannot strand execution
  guards.
- [x] Moved normal coordinator integration coverage to the public automatic
  root entry point. The deterministic host/budget adapter remains test-only and
  is not exported by the package façade.
- [x] TypeScript overload compilation, fresh generated-WASM Chromium
  coordinator/public-renderer coverage, and installed alpha.1 package tests
  passed. The fresh coordinator proof passed 459 checks; the public renderer
  proof passed 117 checks; the installed consumer passed 63 Chromium checks.
- [x] M5.5-R2 added generated-WASM coverage for a successfully executed
  snapshot entry, a renderer-managed skipped entry, a later failed entry, and
  an unexecuted consumed entry. The final coordinator proof passed 495 checks
  with exact drained/executed/skipped metrics, FAULTED no-replay behavior,
  single-clock timing fallbacks, and callback-option mutation protection.
- [x] Hosted review-correction validation run `46564766862` passed all 11
  jobs at the previous correction head. M5.5-R2 hosted run `46571951849`
  passed all 11 jobs at the final implementation head; no thresholds or
  scenarios were changed. The earlier benchmark rerun `46565303322`, attempt
  2, also passed all 11 jobs after attempt 1 stopped before result validation
  with the benchmark harness CDP error `Cannot find default execution context`;
  M5.6
  performance and distribution validation and M5.7 release readiness remain
  out of scope.

## Historical M5.5-CORRECTION-S1-S2 pre-merge task checkpoint

- Checkpoint state: the reviewed corrective implementation is anchored to
  immutable revision `f5aecc06b19668a59989a86143d33c6783690998`. Prior AG-15
  and AG-16 implementation evidence records PASS for S1, S2, and assertion
  integrity at that revision. This documentation correction has no
  self-referential containing-commit SHA; no push, PR, or CI run has been
  performed for it.
- Branch and provenance: `feature/m5.5-corrective-s1-s2`, based on
  `origin/main` at `2068a4ae13d64fc7040d42b997e4906212ce7499`. The candidate
  chain is `aae5fb3757a476d8b56307a3b5ad0764ff097ae3`, then
  `45542aa5d26aad359b007fccf202fe069bf35340`, then
  `b1792bf33be6eb75f55a2bfe18f53575a8a26181`, then
  `269c35c1029873d27a324307be2c92b6401f96ab`, then the reviewed
  implementation revision `f5aecc06b19668a59989a86143d33c6783690998`.
  The final documentation-candidate SHA is intentionally not recorded here;
  it belongs only in external review, PR, and hosted-CI provenance.
- Historical review provenance: AG-15's terminal blind review was
  `CHANGES_REQUIRED` for O1–O6, R1, and S1–S4. AG-16's terminal review
  retained `CHANGES_REQUIRED` findings for the pre-correction candidate's
  historical defect classes and supplied corrected-path PASS evidence for the
  resolved classes. S1 and S2 were the remaining corrected-revision findings
  requiring reconciliation; the supplied corrective-candidate evidence records
  both S1 and S2 as PASS.
- Historical supplied S1 evidence covers same-root report-callback writes
  becoming host-task continuations, consumption of the root safety budget,
  pause at exhaustion, diagnostic delivery, and preservation of authoritative
  pending work. Historical supplied S2 evidence covers unavailable
  pre-snapshot progress remaining undefined, structured automatic error
  delivery despite hostile progress metadata, explicit structured failure
  without duplicate automatic delivery, and safe handling of throwing progress
  accessors.
- Reviewed implementation provenance: AG-15 and AG-16 independently supplied
  PASS findings for S1, S2, and assertion integrity on
  `f5aecc06b19668a59989a86143d33c6783690998`. The earlier disputed S1/S2
  findings remain preserved as historical evidence for the older revisions.
- Supplied validation, not rerun by this documentation correction: TypeScript
  typecheck PASS; browser-harness syntax and diff checks PASS; elevated
  Chromium `154.0.8037.57` passed `544` checks, including corrective S1/S2
  coverage. This remains supplied evidence; hosted CI and human approval are
  still required.
- M5.5 F01/F02 corrective evidence is separately recorded as a pending
  candidate. F01 covers same-root observer-generated writes becoming bounded
  host-task continuations, consuming the root continuation budget, pausing at
  exhaustion, and preserving authoritative pending work. F02 covers deriving
  progress only from binding-owned post-snapshot provenance: pre-snapshot
  failures retain unavailable metrics, while post-snapshot failures retain
  exact consumed progress. AG-12 recorded structured QA PASS for F01/F02 and
  assertion integrity PASS.
- The supplied elevated generated-WASM Chromium coordinator suite passed `566`
  checks for the F01/F02 candidate. This result was not rerun by the
  documentation update. The frozen pnpm install remains blocked by the
  read-only InstaBox pnpm store operation lock, and the default sandbox cannot
  bind the temporary loopback server (`listen EPERM`); supported elevation was
  required for the browser result.
- The F01/F02 candidate remains pending until AG-17 commits it and reviewers
  inspect the committed diff. The containing documentation candidate SHA is
  intentionally not recorded in tracked docs. M5.6 performance/distribution
  validation and M5.7 release readiness remain out of scope.
- The earlier F01/F02 record and its supplied 566-check result remain
  historical evidence. The follow-up F01/F03 candidate adds exact real-runtime
  coverage for an empty `beginBatch()`/`endBatch()` with no pending work before
  a same-root `onExecutionReport` write, and records F03's reproduced reused-
  error identity failure plus the result-local provenance fix. The fix keeps
  progress attached to the fresh flush result, preventing stale counts from
  crossing flushes or roots while preserving the original structured error.
- Final supplied evidence used `RUSEACT_BROWSER_BINDGEN_OUT=target/m5.5-s1-s2-browser-bindgen node scripts/test_browser_coordinator.mjs`; Chromium `154.0.8037.57` passed `584` checks with exit code `0` and no failures. This command was not rerun by the documentation update. TypeScript typecheck was not rerun because the frozen pnpm install remains blocked by the read-only InstaBox store operation lock; no dependency or lockfile change is implied.
- The F01/F03 follow-up remains pending until its candidate is committed and
  reviewers inspect the complete diff. No future containing commit SHA is
  recorded in tracked docs. M5.6 performance/distribution validation and M5.7
  release readiness remain out of scope.
- Executed checkpoint evidence: a read-only worktree check immediately before
  this edit observed the candidate checkout clean apart from the pre-existing
  user README change. This edit is limited to the six allowlisted governance,
  contract, evaluation, knowledge, evidence, and progress records; no
  production files, tests, GitHub state, push, PR, or CI state were changed.
- Owners: the current feature branch owns the M5.5 corrective implementation;
  AG-15 and AG-16 own independent review/reconciliation; AG-20 owns this
  checkpoint; a human reviewer owns final approval and merge. M5.6 remains out
  of scope.
- Limitations and recovery: this checkpoint does not modify child-agent
  records, the open follow-up, the sibling example repository, production
  code, tests, or validation artifacts. Review the complete documentation diff
  against the immutable implementation revision, preserve the historical
  findings above, and place any final documentation-candidate SHA only in
  external review, PR, or hosted-CI provenance. Any failed check returns the
  task to validation; do not bypass review, branch protection, or the M5.6
  scope boundary.

## Multi-agent engineering infrastructure checkpoint

- [x] Verified PR #76 merged into `main` at
  `df719d07039a1f7bc3e1ff6d7ae37c968b63d0fe` and created
  `chore/multi-agent-engineering-infrastructure` from synchronized `main`.
- [x] Recorded the approved D01–D20 governance registry, AG-01 through AG-20
  descriptors, capability mappings, shared-skill procedure, structured task
  contracts, L1–L4 knowledge layers, permission matrix, evaluation plan, and
  native capability audit.
- [x] Executed the native hierarchy evaluation through `multi_agent_v1`.
  Main Codex invoked AG-01, which delegated bounded read-only planning and
  architecture-review tasks to AG-02 and AG-14. No delegated writes or Git
  operations were reported.
- [x] Re-audited the official `.codex/agents/*.toml` contract against Codex
  0.160.0. A temporary `ruseact_probe` definition was tested and removed;
  direct CLI dispatch failed in the restricted app-server harness and the
  native `multi_agent_v1` spawn interface could not select the named project
  agent. The evidence is version- and harness-specific, not a universal
  unsupported claim.
- [x] Added grouped executable skills for every specialized and shared
  capability, a machine-checked capability map, negative policy tests, and a
  disposable Git/worktree workflow fixture.
- [x] Native custom-agent dispatch and role-specific permission ACLs remain
  unverified in the audited harness. Human approval selected the explicit
  `process-enforced` activation mode; role descriptors, typed task packets,
  canonical policy validation, read-only review procedures, and protected Git
  workflow are active without being represented as native ACLs.
- [x] R2 strengthened activation derivation against native evidence and all
  evaluation records, added an independent canonical permission/capability
  policy, and added mutation-based negative tests.
- [x] The disposable workflow fixture now verifies observable routing, scoped
  writes, cross-layer handoff, failure isolation, checkpoint restoration,
  blocking remediation/re-review, scope rejection, and the human merge gate.
- [x] A generic native AG-01 evaluation spawned explicit AG-02, AG-12, AG-15,
  and AG-17 role-context children. Child completion was observed, but native
  ACL and isolated-worktree enforcement remain unavailable.
- [x] AG-15 blind historical review was retried with `gpt-6.2-sol`; structured
  findings and disputed corrected-revision findings are preserved without
  changing M5.5.
- [x] R3 records the human-approved `process-enforced` activation mode with
  explicit safeguards, waivers, limitations, and outstanding native-evidence
  gaps. `native_capability_verified` remains false; native-verified activation
  is deferred.
- [x] Open follow-up `M5.5-CORRECTION-S1-S2` preserves AG-15's disputed
  corrected-revision findings without modifying M5.5 production code.
- [x] M56-02 freezes the approved W01-W17 contract and all twelve authoritative
  observation tuples in synchronized main commit
  `a48b8d667281fe2099d6ae38713319aa0ef2b80c` (PR #80). It records no benchmark,
  production, API, ABI, scheduler, or package execution; M5.6 remains
  measurement-only.
- [x] M56-03 specifies the planned `M56-V-EVIDENCE/v1` input and output
  contract, artifact-to-existing-gate mapping, positive and negative fixture
  catalog references, and stable `accepted`, `validation_rejection`,
  `blocked`, and `validator_error` semantics. The validator and fixture files
  remain unimplemented and no evidence or benchmark was run.
- [x] M56-04 materializes nine positive and eleven negative synthetic F09
  fixtures under `docs/m5.6-fixtures`, with one isolated mutation per negative
  case, an expected-outcome index, explicit synthetic provenance, and a
  separate exit-3 unavailable-evidence example. The future validator remains
  absent; no validator result, runtime evidence, or benchmark was run.

## M5.6 M56-00 planning/checkpoint remediation

- Checkpoint state: planning-only and suspended. The baseline is synchronized
  `main` at merged commit `bd6d6c099c0afdc954950bd7f95901a503cbeccc` from PR
  #78; no M5.6 production, test, benchmark, API, ABI, scheduler, CI, Git, or
  M5.7 work is included.
- M5.5 merge provenance: PR #78 used base
  `2068a4ae13d64fc7040d42b997e4906212ce7499`, published candidate
  `86bb36ef3bace70ed79fe3d85ee1faf96f11952e`, and was squash-merged at
  `2026-12-02T08:13:32Z`. Post-merge hosted `Ruseact CI` run `46839348042`
  completed successfully with six successful jobs and five conditional jobs
  skipped; skipped jobs are not counted as executed passes.
- Immutable M5.5 provenance remains unchanged: historical review revisions are
  `36c22685ad369d190a7fd96a950cebe3f80a843e`,
  `8c1427c16e6e43a9be24c92feaa6dba88a338ea7`, and
  `df719d07039a1f7bc3e1ff6d7ae37c968b63d0fe`; the reviewed implementation is
  `f5aecc06b19668a59989a86143d33c6783690998`, and the published candidate is
  `86bb36ef3bace70ed79fe3d85ee1faf96f11952e`.
- The new manifest [`docs/m5.6-evidence-manifest.json`](m5.6-evidence-manifest.json)
  defines distinct `timed_success`, runtime `expected_failure`, validator
  `validation_rejection`, and `not_timed` row classes, supplies the runtime
  templates and validator commands from existing repository scripts, and uses
  explicit available, unavailable, not-applicable, and not-collected metric
  states. It records no M5.6 measurement or distribution result.
- D01-D20 remain planned revalidation requirements, not a claim that this
  documentation checkpoint completed governance execution. The manifest now
  records the strongest current evidence per row: repository records, the
  observed native hierarchy, model evidence, or procedure evidence. D04, D08,
  D10, D12, D14, and D15 are explicitly not executable-validated; they retain
  model/procedure or unverified classifications, and D20 remains unverified
  beyond the partial native observation already recorded by the infrastructure
  evaluation.
- Each M5.6 runtime evidence row (`timed_success` or runtime
  `expected_failure`) now carries the complete runtime schema: the applicable
  schema class, metric and scenario identifiers, source/candidate provenance,
  environment and fixture fields, timing or explicit not-applicable timing,
  expected/observed outcome fields, field-level assertions, validator
  input/output boundary, cleanup, limitation, and escalation state.
  `validation_rejection` and `not_timed` rows use their separate
  class-specific schemas and remain outside runtime result and summary
  eligibility; `legacy_regression` remains a separate non-M5.6 runtime
  classification. Runtime `timed_success` rows remain planned acceptance
  shapes with no observed measurements.
- The D01-D20 mapping distinguishes record validators, the disposable workflow
  procedure, model/process records, bounded native observations, and
  unverified behavior. `evaluate_agent_workflow.py` is recorded as the
  disposable procedure evaluator with historical `procedure-verified` evidence;
  `validate_skills.py` is recorded as a skill-structure validator with no
  candidate-bound result. `validate_agent_infrastructure.py` is explicitly
  limited to the fixed infrastructure records and does not load the M5.6
  manifest.
- The planned governance command bundle is `python3
  scripts/validate_agent_infrastructure.py`, `python3
  scripts/test_agent_infrastructure.py`, `python3
  scripts/evaluate_agent_workflow.py`, `python3 scripts/validate_skills.py`,
  and `python3 scripts/test_workflow_policy.py`. M56-00 does not claim that
  this bundle ran; the workflow-policy command is listed as an applicable
  validator and any result requires candidate-bound review or CI evidence.
- The keyed-list evidence row is classified as `legacy_regression`, is outside
  M5.6 runtime result files and summaries, and preserves the existing
  `V-KEYED-BENCH` gate: a complete 12-row matrix with exactly three positive
  `samples_ns` values per row. A future M5.6 keyed-list artifact remains a
  separate candidate-bound record with exactly 10 measured trials; this
  checkpoint does not merge or reinterpret the legacy report.
- Recovery: start any future M5.6 implementation from this merged baseline,
  preserve the historical M5.5 records, run the cited validators against
  candidate artifacts, and record each row's result and metric availability.
  Do not infer a timing or release result from the M5.5 hosted CI run.
- Provenance boundary: this planning record intentionally does not record its
  own future containing commit SHA; external PR and hosted-CI records must
  identify that candidate after it exists.

## M5.6 M56-02 candidate contract freeze

- The M56-02 contract was prepared from the PR #79 squash baseline
  `fd883eab643fe095229097f3e3997e477b4c299d` and is now frozen in the PR #80
  squash merge at `a48b8d667281fe2099d6ae38713319aa0ef2b80c`; the earlier
  M56-00 baseline remains historical provenance and is not rewritten.
- The manifest's `m56F02ContractFreeze` freezes W01-W17, the twelve
  `M56-S04` / `M56-AUTH-PENDING-DEPTH` tuple IDs, concrete row classes,
  metric-boundary references, VAL-08 assertions, and row-level provenance
  requirements. The existing matrix remains the single source of detail; this
  checkpoint does not duplicate or execute it.
- W01-W11 are `timed_success`; W12-W14 are runtime `expected_failure`;
  W15/W16 select one declared per-instance success or expected-failure class;
  W17 is `not_timed` or `validation_rejection`. Numeric pending queue depth
  remains unavailable under the approved contract.
- M56-02 is documentation-only. Existing validators remain regression or
  procedure gates, and no measurement execution is included.

## M5.6 M56-03 candidate validator contract

- The M56-03 docs-only checkpoint is based on synchronized `main` at
  `a48b8d667281fe2099d6ae38713319aa0ef2b80c`, the PR #80 squash merge that
  contains the frozen M56-02 contract. The containing documentation SHA is
  intentionally omitted; external PR and hosted-CI provenance identify this
  candidate after review.
- The future `M56-V-EVIDENCE/v1` command consumes the schema-versioned
  manifest, candidate evidence directory, applicable existing-gate outputs,
  and a candidate identity/provenance record. It validates the frozen W01-W17
  IDs, all twelve S04 tuples, row classes, exact-ten trial policy, VAL-08
  assertions, legacy separation, distribution `not_timed` boundary, and
  no-self-SHA provenance before deciding summary eligibility.
- Stable planned outcomes are exit `0` `accepted`, exit `2`
  `validation_rejection`, exit `3` `blocked`, and exit `4` `validator_error`.
  A supplied readable artifact with missing or invalid required fields,
  including hashes or provenance, is a deterministic rejection with an
  `M56-E-*` code; blocked rows are reserved for separately required evidence
  that was not produced or cannot be retrieved and carry an `M56-B-*`
  escalation ID and smallest safe remediation. Neither outcome can enter a
  runtime result or summary, and existing-gate passes never establish M5.6
  acceptance.
- The manifest's positive and negative test arrays are the fixture catalog for
  M56-04. Positive inputs specify accepted outcomes and their declared class;
  negative inputs specify deterministic rejection codes for malformed trials,
  gate-only claims, legacy relabeling, runtime-summary contamination, missing
  provenance, missing VAL-08 assertions, pooled tuples, and invented pending
  depth. No fixture file or executable validator was created here.
- M56-03 scope exclusions remain active: no runtime, benchmark, API, ABI,
  scheduler, threshold, workflow, package, dependency, measurement, or M56-04
  work was included in that checkpoint.
  External ChatGPT review and explicit human approval are required before
  implementation or evidence collection.

## M5.6 M56-04 synthetic fixture materialization

- The fixture-only checkpoint is based on synchronized `main` at
  `7a020f739c9eef62fa9da55df8af2a8fe0c5663b`, the merged M56-03 contract.
  The containing documentation SHA remains omitted under the no-self-SHA rule.
- `docs/m5.6-fixtures/expected-outcomes.json` indexes all nine positive and
  eleven negative F09 IDs exactly once. Positive fixtures preserve the frozen
  exact-ten, VAL-08, legacy, distribution, tuple, provenance, and S04 shapes;
  each negative fixture records one isolated mutation and expects exit `2`
  with its declared `M56-E-*` code.
- `auxiliary/provenance-missing-hash.json` isolates a missing hash on a
  supplied artifact and expects exit `2` with `M56-E-PROVENANCE`.
  `auxiliary/blocked-unavailable-artifact.json` separately models a required
  artifact that was not produced or retrievable and expects exit `3` with
  `M56-B-ARTIFACT`. Neither auxiliary case is an F09 malformed-artifact case.
- Every fixture marks synthetic provenance, uses symbolic-only hashes, records
  `validatorStatus: not-run`, and omits a containing documentation SHA. The
  validator is absent, so no expected outcome is an observed result and no
  runtime, benchmark, distribution, or M56-05 work was run.
- Validation is limited to fixture JSON structure, coverage, frozen-contract
  comparison, documentation checks, and repository governance checks.

## M5.6 post-M56-00 dependency-aware roadmap and F09 correction

- Historical M56-00 documentation candidate context supplied by the parent
  task: reviewed head `117245bbe6e715cd6176753c8a1175fb6fe2a447`, PR `#79`.
  Human-approved
  dependencies are `M56-F07`, `M56-F08`, and `M56-F09`. Main Codex owns the
  current documentation handoff directly; the historical AG-18 reference is
  retained only as provenance. This is review provenance, not a replacement
  for the merged M5.5 baseline, not the active M56-03 candidate, and not a
  containing documentation SHA. The no-self-SHA rule remains in force.
- F09 correction: `V-BENCH`, `V-DOM-BENCH`, `V-KEYED-BENCH`, `V-DIST`,
  `V-INFRA`, `V-INFRA-TEST`, `V-WORKFLOW-EVAL`, `V-SKILLS`, and `V-WORKFLOW`
  are existing validators used as regression/procedure gates only. Their successful output is
  attached as evidence within its declared boundary; it does not establish
  M5.6 acceptance. The future candidate-bound mechanism is
  `M56-V-EVIDENCE`, owned by Main Codex for the current disabled activation
  mode. AG-12/AG-20 remain dormant role references only.
- The future mechanism must positively accept exact-ten-trial runtime rows,
  the bounded VAL-08 Root A → Root B → Root A production-validation evidence,
  separately classified legacy keyed-list evidence, and distribution artifacts
  with provenance. It must negatively reject malformed trial sets,
  validator-pass-only claims, padding or pooling the legacy 12-row/three-
  sample matrix, validation rejections in runtime summaries, missing or
  self-referential provenance, and VAL-08 rows without their required
  host-task, callback, progress, and no-duplicate assertions. The detailed
  artifact-to-validator mapping is in
  [`docs/m5.6-evidence-manifest.json`](m5.6-evidence-manifest.json).
- All roadmap entries below are planned and not run. Each entry’s complete
  objective, dependencies, deliverables, scope, acceptance, commands, and
  human checkpoint is persisted in the manifest’s `postM56Roadmap.sequence`.

| Sub-milestone | Owner and dependencies | Objective / deliverables | Scope and acceptance | Planned commands | Human checkpoint |
| --- | --- | --- | --- | --- | --- |
| M56-02 candidate contract freeze | Main Codex; M56-00 + F07–F09 approval; historical AG-02/AG-20/AG-18 references are dormant | Freeze scenario matrix, row classes, metric boundaries, VAL-08 assertions, and recovery checkpoint. | Docs/evidence planning only; preserve exact 10-trial versus legacy 12-row/three-sample rules and no-self-SHA provenance. | `jq empty docs/m5.6-evidence-manifest.json`; existing benchmark validators as regression gates. | Approve the frozen candidate contract. |
| M56-03 candidate validator mechanism | Main Codex; M56-02; historical AG-12/AG-20/AG-16 references are dormant | Specify and implement `M56-V-EVIDENCE/v1`, positive/negative fixture catalog, artifact mapping, and stable outcome/rejection/escalation semantics. | Synthetic validator implementation is complete; only the candidate-bound mechanism may establish M5.6 acceptance. | `node scripts/test_m56_evidence.mjs`; existing gates remain separate. | External review and human approval before candidate evidence collection. |
| M56-04 validator fixtures | Main Codex; M56-03; historical AG-20/AG-16 references are dormant | Materialize and validate nine positive and eleven negative synthetic F09 fixtures, isolated mutations, expected outcomes, and the unavailable-evidence example. | Fixture inputs and synthetic validator assertions only; no production or benchmark execution is included. | `node scripts/test_m56_evidence.mjs` independently asserts 22 cases. | External ChatGPT reviews fixtures; human approves candidate-bound evidence before collection. |
| M56-05 runtime evidence capture | Main Codex; M56-04; historical AG-09/AG-08/AG-12 references are dormant | Produce raw rows, ten-trial summaries, expected-failure records, VAL-08 evidence, and environment provenance. | Future candidate measurement only; no threshold, scheduler, API, ABI, or legacy-report reinterpretation. | Candidate-declared runtime harness; future validator; existing benchmark validators as regression gates. | Human approves candidate-bound runtime evidence after external ChatGPT review. |
| M56-06 distribution evidence capture | Main Codex; M56-03; parallel-safe with M56-05; historical AG-11/AG-08/AG-20 references are dormant | Produce distribution manifest, package hashes, installed-consumer report, and gate output. | Validate the approved package surface only; classify as `not_timed`, not runtime or scheduler evidence. | `corepack pnpm typecheck`, `build:distribution`, `pack:packages`, `validate:distribution`, `test:packages`. | Human reviews artifact hashes and consumer provenance separately. |
| M56-07 governance reconciliation | Main Codex; M56-04/05/06; historical AG-20/AG-12/AG-17 references are dormant | Reconcile D01–D20, regression/procedure output, evidence levels, and recovery actions. | Existing commands remain declared-boundary gates; native gaps stay unverified and no policy/CI changes occur. | The five existing governance commands plus the future validator. | Human decides whether the candidate may proceed to external ChatGPT review. |
| M56-08 evidence review | Main Codex; M56-07; historical AG-14/AG-15/AG-16 references are dormant | Review architecture, correctness, edge cases, assertions, artifacts, and provenance through the external review path. | Read-only external review; no self-approval, merge, auto-merge, or new benchmark. | Future validator and manifest parse checks. | Human approval follows an external ChatGPT PASS. |
| M56-09 evidence handoff and closure decision | Main Codex; M56-08; historical AG-20/AG-17/AG-18 references are dormant | Produce final evidence index, external provenance references, limitations, recovery handoff, and human decision record. | Documentation reconciliation only; no protected-branch mutation or publication. | Manifest parse and future validator command. | Human records approval, rejection, or blocked status in external provenance; tracked docs retain no self-SHA. |

- Recovery: resume from M56-00 and the merged M5.5 baseline, then follow the
  sequence and dependency fields in the manifest. A missing future validator,
  missing artifact hash, validator-only claim, unresolved VAL-08 assertion, or
  ambiguous candidate identity stops progression and returns the task to
  human review. This documentation update ran no benchmark, implementation,
  CI, package, API, ABI, or scheduler work.

## M56-F07 exact W01-W17 matrix and M56-V-EVIDENCE requirements

- The manifest now persists the exact 17-row JSON matrix at
  [`docs/m5.6-evidence-manifest.json`](m5.6-evidence-manifest.json) under
  `m56F07WorkloadMatrix`. Every row has a stable `M56-F07-W01` through
  `M56-F07-W17` ID, short W01–W17 ID, domain, layer, fixture, size/control
  values, execution mode, pair identity, timing boundary, result class,
  correctness assertions, acceptance rules, and roadmap mapping.
- The matrix is planning-only and has no measured result. Its shared contract
  is two warmups followed by exactly ten valid trials per measured tuple,
  nearest-rank descriptive p95 over those same ten rows, explicit interleaving
  with rotated starts for W01/W02, W03/W04, W05/W06, W08/W09, W10/W11, and
  W12/W13, plus the W14-first exception `W14 → W15 → W16` / `W14 → W16 → W15`,
  same-trial throughput derivation, full tuple isolation, complete
  artifact/source provenance, and explicit unavailable metrics. Existing
  validators remain regression/procedure gates only; the planned
  `M56-V-EVIDENCE` mechanism is the only future M5.6 acceptance validator.
- `M56-S04` / `M56-AUTH-PENDING-DEPTH` is a standalone non-destructive
  observation row in the matrix. It has 12 explicit size/state/depth tuple IDs,
  each with expected before/after `hasPendingWork` and `batchDepth` values;
  numeric `pending_queue_depth` remains explicitly `unavailable`. It prohibits
  inferred counts, work consumption, ABI/API additions, or scheduler changes.
  A malformed observation is explicitly diagnosed and cannot support a
  quiescence or queue-depth claim.

| ID | Domain / layer | Mode | Sizes or controls | Pairing | Boundary / class | Roadmap |
| --- | --- | --- | --- | --- | --- | --- |
| W01 | changed-write latency / automatic notification-to-binding | automatic | 16, 64, 256 | W02 | Separate `M56-NOTIFY-FLUSH`, `M56-BINDING-EXEC`, and `M56-WRITE-DOM-E2E` durations / `timed_success` | M56-02/03/04/05/07/08/09 |
| W02 | changed-write latency / manual control-to-binding | manual | 16, 64, 256 | W01 | Same three metric concepts with an explicit flush after the same write; keep automatic/manual samples separate / `timed_success` | M56-02/03/04/05/07/08/09 |
| W03 | changed-write throughput / automatic notification-to-binding | automatic | 16, 64, 256 | W04 | Completed operations divided by same-trial binding or write-to-DOM duration; notification-to-flush is never a denominator / `timed_success` | M56-02/03/04/05/07/08/09 |
| W04 | changed-write throughput / manual control-to-binding | manual | 16, 64, 256 | W03 | Same throughput formula and boundaries as W03, with explicit-flush control kept separate / `timed_success` | M56-02/03/04/05/07/08/09 |
| W05 | batched writes / automatic outermost-batch notification | automatic | 16, 64, 256; batch width 1, 16, 64 | W06 | Separate outermost notification-to-flush, binding-execution, and write-to-DOM durations / `timed_success` | M56-02/03/04/05/07/08/09 |
| W06 | batched writes / manual batch control | manual | 16, 64, 256; batch width 1, 16, 64 | W05 | Equivalent manual boundaries and separate summaries; do not treat trigger latency as execution duration / `timed_success` | M56-02/03/04/05/07/08/09 |
| W07 | observer overhead / notification observer path | automatic | 16, 64, 256; observer count 0, 1, 2 | within-row 0↔1/2 | Record the same three metrics per observer-count tuple; no manual pooling / `timed_success` | M56-02/03/04/05/07/08/09 |
| W08 | VAL-08 cross-root yielding / host-task continuation | automatic | 16, 64, 256 generated writes per root | W09 | Keep notification-to-flush, binding-execution, and write-to-DOM metrics separate; host-task transitions are separate evidence / `timed_success` | M56-02/03/04/05/07/08/09 |
| W09 | VAL-08 control / single-root continuation | automatic | 16, 64, 256 generated writes | W08 | Same three metric boundaries as W08 without claiming host-task yielding / `timed_success` | M56-02/03/04/05/07/08/09 |
| W10 | no-op scheduling / automatic decision | automatic | no-work size 0 | W11 | no-op hint/decision → no-flush completion / `timed_success` | M56-02/03/04/05/07/08/09 |
| W11 | no-op scheduling / manual decision | manual | no-work size 0 | W10 | one explicit flush drains an empty snapshot; `drained_count=0`, `executed_count=0`, `skipped_count=0` / `timed_success` | M56-02/03/04/05/07/08/09 |
| W12 | partial-binding fail-stop / automatic execution-to-FAULTED | automatic | 16, 64, 256; failing position; `rootMode=automatic`, `trigger=automatic execution` | W13 | failure start → FAULTED/error delivery / `expected_failure` | M56-02/03/04/05/07/08/09 |
| W13 | partial-binding failure / manual structured error | manual | 16, 64, 256; same failing position; `rootMode=manual`, `trigger=explicit flush` | W12 | failing flush → structured error and committed progress; no automatic coordinator or FAULTED status / `expected_failure` | M56-02/03/04/05/07/08/09 |
| W14 | paused establishment / work-state safety | automatic | pending-work 16, 64, 256; trigger | W15/W16 | trigger → settled PAUSED/diagnostic / `expected_failure` when timed | M56-02/03/04/05/07/08/09 |
| W15 | paused recovery admission / resume-to-scheduling | automatic | pending-work 16, 64, 256 | W14/W16 | `resume()` → accepted scheduling request; explicit `...-ACCEPT` or `...-REJECT` instance ID | M56-02/03/04/05/07/08/09 |
| W16 | paused recovery end-to-end / resume-to-idle | automatic | pending-work 16, 64, 256 | W14/W15 | `resume()` → idle after recovery chain; explicit `...-ACCEPT` or `...-REJECT` instance ID | M56-02/03/04/05/07/08/09 |
| W17 | distribution / package artifact-to-installed consumer | not-applicable | distribution artifact set | same source revision | distribution validation boundary; explicit `DIST-NOT-TIMED` or `DIST-REJECTION` instance ID | M56-02/03/04/06/07/08/09 |

- Future `M56-V-EVIDENCE` positive requirements now cover warmups and exact
  ten trials, explicit interleaving orders including the W14-first exception,
  same-trial throughput derivation, full tuple isolation, artifact/source
  provenance, and pending-depth handling.
  Negative requirements reject omitted or discarded warmups, malformed trial
  sets, missing/pooled interleaving, cross-row throughput, pooled tuples,
  missing or self-referential provenance, invented queue depth, destructive
  observation, and unsupported quiescence claims. These are fixture
  requirements only; the validator implementation and synthetic execution are
  recorded in the current checkpoint above.
- The unchanged keyed-list regression contract remains outside this matrix:
  `V-KEYED-BENCH` still requires the complete 12-row matrix with exactly three
  positive `samples_ns` values per row. It is `legacy_regression`, never an
  M5.6 runtime row, and never an input to the exact-ten-trial p95.
- Explicit `comparison_group`, `fixture_tuple`, and reset interleaving metadata
  applies to both the identical W08/W09 pair and W14-W16. W14-W16 additionally
  carry the shared `triad` checkpoint and rotated recovery order; W08/W09 do
  not require triad metadata. Other paired rows keep separate pair identities
  and summaries without importing this triad metadata.
- W15/W16 use one explicit result-class instance ID per concrete size/outcome
  branch (`timed_success` or runtime `expected_failure`), and W17 uses one
  explicit distribution instance ID per outcome (`not_timed` or
  `validation_rejection`). A candidate selects exactly one class per concrete
  instance and never mixes classes in one tuple.
- F09's minimum-two applicable existing-gate floor is regression/procedure
  input completeness only. It is not M5.6 evidence or acceptance: the manifest
  maps the positive floor inputs to `M56-F09-P01`, `P02`, `P05`, and `P06`, and
  maps `M56-F09-N02` to the negative case that rejects any gate-pass-only bundle
  without `M56-V-EVIDENCE`.

## M56-F07-F09 remediation validation checkpoint

- Changed paths are limited to [`docs/m5.6-evidence-manifest.json`](m5.6-evidence-manifest.json)
  and [`docs/work-progress.md`](work-progress.md) for this delegated handoff.
  The existing README/methodology changes and untracked `scripts/__pycache__/`
  state were preserved and not rewritten by this task.
- Passed `jq empty` for the M5.6 manifest and canonical infrastructure JSON;
  `python3 -m json.tool` passed; the manifest contract passed with 17 ordered
  matrix rows, 12 explicit S04 tuples, 14 singular W15/W16/W17 result-class
  instances, and the explicit F09 floor negative mapping; and `git diff
  --check` passed for both changed documents.
- Passed `python3 scripts/classify_changed_files.py` for the two delegated
  paths with `risk=LOW`, `python3 scripts/validate_agent_infrastructure.py`,
  `python3 scripts/test_agent_infrastructure.py` (24 tests), and
  `python3 scripts/test_workflow_policy.py` (10 tests), plus
  `python3 scripts/validate_skills.py` (25 skills).
- No benchmark, package, production runtime, CI, API, ABI, scheduler, M56-01,
  M5.7, or generated-artifact work was run in that remediation checkpoint;
  synthetic validator work is recorded in the current checkpoint above.
  The candidate-bound `M56-V-EVIDENCE` run remains pending approval, so no
  runtime, throughput, p95, distribution, or acceptance result is claimed.
