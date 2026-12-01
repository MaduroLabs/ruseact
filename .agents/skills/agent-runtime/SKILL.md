---
name: agent-runtime
description: Implement or review Rust, WASM, TypeScript, compiler, and scheduler-adjacent work while preserving layer ownership.
---
# Runtime implementation

## Required inputs

- Target layer and approved contract.
- Relevant domain skill: `ruseact-core`, `ruseact-wasm-bridge`, `ruseact-dom`, or `ruseact-compiler`.
- Regression tests and package/toolchain constraints.

## Procedure

1. Read the domain skill and inspect the owning implementation before editing.
2. Keep Rust core free of DOM/JS, WASM thin, and public TypeScript boundaries explicit.
3. Make the smallest scoped change and add deterministic cross-layer tests where needed.
4. Run formatting, type, package, WASM, and regression checks appropriate to the touched layer.
5. Record compatibility and consumer impact.

## Acceptance evidence

Provide changed symbols, tests, generated-artifact policy, toolchain, and a clean diff with no duplicate engine or unapproved API.

## Escalation

Escalate ABI changes, production scheduler changes, public compatibility breaks, or a request to weaken an invariant.
