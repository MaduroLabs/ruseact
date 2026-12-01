---
name: agent-orchestration
description: Coordinate Ruseact work through bounded delegation, explicit authority, and recoverable execution state.
---
# Agent orchestration

Use for AG-01 coordination and for reviewing whether a task packet respects D02–D06, D12, D15, D18, and D19.

## Required inputs

- Approved objective, base revision, and acceptance criteria.
- Agent registry, permission matrix, and current checkpoint.
- Dependencies, risk classification, and resource limit.

## Procedure

1. Decompose only the approved behavior into disjoint work units.
2. Assign one owner per unit and record write scope, impact limit, and escalation conditions.
3. Keep AG-01 as the only delegator; route Git work to AG-17 and reviews to read-only agents.
4. Track facts, hypotheses, failures, and blocked dependencies separately.
5. Stop or reassign when progress stalls; never retry indefinitely.

## Acceptance evidence

Return a delegation packet, dependency-aware plan, execution report, checkpoint, and handoff with candidate SHAs and changed files.

## Escalation

Escalate architecture changes, missing native enforcement, ambiguous ownership, repeated failure, or any request to bypass human merge approval.
