---
name: agent-infrastructure
description: Apply Ruseact's approved multi-agent governance, task contracts, knowledge layers, review gates, and evidence procedures. Use for repository-scoped agent coordination or infrastructure validation, never as permission to merge or bypass protected workflow.
---

# Ruseact multi-agent engineering

Use this skill when a task explicitly involves the Ruseact multi-agent
engineering system. Read the relevant role descriptor under `.agents/agents/`
and the task packet before acting.

## Procedure

1. Read the current `AGENTS.md`, `docs/development-workflow.md`, the
   applicable architecture records, and `docs/agent-infrastructure/README.md`.
2. Validate the registry and contracts with
   `python3 scripts/validate_agent_infrastructure.py`.
3. Classify the work as research, implementation, review, GitHub workflow, or
   knowledge maintenance. Select only the necessary role descriptors.
4. Create a delegation packet with objective, base revision, dependency state,
   behavior scope, write scope, impact limit, acceptance criteria, context,
   validation, resources, deliverables, and escalation conditions.
5. Audit the installed Codex version and official project-agent contract. If
   `.codex/agents/*.toml` is documented, test a disposable named-agent probe
   through the actual installed dispatch interface before claiming support.
   Use the native `multi_agent_v1` backend when available. Pass role records as
   context when named dispatch is unavailable, and label that fallback
   explicitly rather than claiming descriptors are native registrations.
6. Read the activation mode before invoking any sub-agent. In `disabled` mode,
   do not spawn or delegate; Main Codex owns the task directly. In an
   explicitly human-authorized active mode, keep AG-01 as the only engineering
   delegator and keep reviewers read-only; reviewers cannot modify the
   candidate revision they inspect.
7. Record facts, hypotheses, failed experiments, and blocked capabilities
   separately in the execution report.
8. Promote task knowledge to project or canonical knowledge only after source
   verification and independent review.
9. Use the existing feature-branch, PR, CI, and human-merge workflow. AG-17
   owns delegated GitHub operations and never merges or enables auto-merge.
10. Read the activation mode from `activation-readiness.json`: `disabled`,
    `process-enforced`, or `native-verified`.
11. In `disabled` mode, treat the registry and skills as preserved reference
    infrastructure only; do not require internal orchestration or independent
    reviewer gates. External review, protected Git workflow, and human
    approval remain required. In `process-enforced` mode, enforce typed
    packets, canonical policy, independent review, protected Git workflow,
    and human approval without claiming native ACLs. `native-verified`
    requires new evidence and approval.

## Scope and permission boundary

This skill describes governance. It does not grant filesystem, process, Git,
GitHub, model, or child-agent permissions. Native permission behavior is
reported in `docs/agent-infrastructure/permission-matrix.md`.

## Acceptance evidence

A valid run includes a task ID, candidate revision, selected role, delegation
packet, execution report, changed-file list, commands and outcomes, review
verdict, and unresolved limitations. Use the schemas and examples in
`docs/agent-infrastructure/contracts.md`.
