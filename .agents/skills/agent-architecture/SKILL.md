---
name: agent-architecture
description: Draft and review architecture decisions against Ruseact contracts, invariants, and evidence.
---
# Architecture and ADR work

## Required inputs

- Canonical architecture decisions and invariants.
- Source references and the candidate revision.
- Alternatives, risks, and required human decision.

## Procedure

1. Trace the proposed behavior to ownership boundaries and existing contracts.
2. Separate verified facts, inference, experiment results, and assumptions.
3. Compare alternatives without silently changing approved decisions.
4. Draft an ADR with consequences, validation, and rollback boundaries.
5. Review the candidate independently before calling it ready.

## Acceptance evidence

Return source locations, invariant mapping, risk treatment, executable validation, and an explicit approval state.

## Escalation

Escalate any new public API, ABI, scheduler, lifecycle, security, or compatibility decision.
