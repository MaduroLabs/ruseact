---
name: agent-planning
description: Turn approved engineering requirements into dependency-aware plans and testable acceptance criteria.
---
# Task planning

## Required inputs

- Human-approved objective and scope boundary.
- Repository baseline, relevant architecture records, and risk IDs.
- Available agents and their declared capabilities.

## Procedure

1. Extract observable behavior and explicit exclusions.
2. Identify prerequisites, parallel-safe work, integration points, and review gates.
3. Write acceptance criteria as executable checks with evidence levels.
4. Assign work only to registered roles and record unresolved questions.
5. Produce a checkpoint that can resume without conversation history.

## Acceptance evidence

The plan lists task IDs, dependencies, owners, validation commands, deliverables, and escalation conditions; no unverified case is marked passed.

## Escalation

Escalate missing decisions, conflicting requirements, unavailable tools, or a dependency that would require unapproved scope.
