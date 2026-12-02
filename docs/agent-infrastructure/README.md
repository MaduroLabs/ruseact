# Ruseact multi-agent engineering infrastructure

This directory records the approved repository-scoped engineering system for
Ruseact. The registry is versioned project policy. The native execution
backend is the installed Codex `multi_agent_v1` tool surface.

The official Codex contract documents project-scoped custom agents under
`.codex/agents/*.toml`. The audited Codex 0.160.0 execution harness exposes no
named-agent dispatch path: the direct CLI probe failed in this sandbox and the
native spawn tool has no agent-name field. The repository therefore records
the documented contract, the concrete blocked probe, and the fallback role
descriptors separately. This is a version/harness limitation, not a claim
that the official format is universally unsupported. Re-run the probe after a
Codex upgrade before treating native custom-agent activation as verified.

## Records

- [`agent-registry.json`](agent-registry.json) contains D01, AG-01 through
  AG-20, the capability mapping, and the shared skill registry.
- [`canonical-policy.json`](canonical-policy.json) is the independent exact
  role-permission, role-capability, and shared-skill policy checked against
  the registry.
- [`contracts.md`](contracts.md) defines delegation, reports, handoffs,
  findings, checkpoints, and escalation packets.
- [`permission-matrix.md`](permission-matrix.md) records authority boundaries
  and which boundaries are instruction-enforced.
- [`knowledge.md`](knowledge.md) defines L1 through L4 persistence.
- [`capability-audit.md`](capability-audit.md) records installed Codex
  capability evidence and unsupported native features.
- [`evaluation.md`](evaluation.md) describes the disposable evaluation
  fixtures and evidence levels.
- [`evidence/native-capability-audit.json`](evidence/native-capability-audit.json)
  records executable native delegation evidence without claiming unsupported
  repository-agent registration.
- [`evidence/workflow-evaluation.json`](evidence/workflow-evaluation.json)
  records the latest disposable Git/worktree workflow run and the separate
  generic-native AG-01 attempt.
- [`follow-ups/m5.5-s1-s2.json`](follow-ups/m5.5-s1-s2.json) preserves the
  unresolved AG-15 S1/S2 corrective task without modifying M5.5 production
  code in this PR.
- [`activation-readiness.json`](activation-readiness.json) separates
  infrastructure existence, implementation completeness, native verification,
  and activation readiness. The current human-approved mode is `disabled`:
  Main Codex owns tasks directly, sub-agents are opt-in only, and mandatory
  internal orchestration/review gates are inactive. D01–D20 and the records
  remain preserved for a future explicitly authorized activation.

The validation entry point is:

```bash
python3 scripts/validate_agent_infrastructure.py
python3 scripts/test_agent_infrastructure.py
```

These checks validate repository records, executable grouped skill procedures,
negative policy behavior, and activation evidence. They cannot turn
instruction-only boundaries into operating-system permissions.
