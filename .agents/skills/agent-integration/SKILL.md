---
name: agent-integration
description: Validate contracts and debug behavior across Rust core, WASM bridge, TypeScript runtime, renderer, packages, and CI.
---
# Cross-layer integration

## Required inputs

- Baseline and candidate revisions.
- Contract/schema at each boundary.
- Reproduction command and expected evidence.

## Procedure

1. Trace the complete call and data path across layers.
2. Test success, malformed input, lifecycle failure, and isolation boundaries.
3. Compare source, generated bindings, installed package, and real browser behavior when relevant.
4. Attribute failures to the narrowest layer and preserve upstream evidence.
5. Report environment limitations separately from implementation defects.

## Acceptance evidence

Return a layer-by-layer compatibility matrix, commands, outputs, changed files, and unresolved boundary risks.

## Escalation

Escalate when a contract cannot be reconciled without changing an approved ABI or ownership boundary.
