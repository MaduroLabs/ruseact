# Ruseact multi-agent engineering infrastructure

This directory records the approved repository-scoped engineering system for
Ruseact. The registry is versioned project policy. The native execution
backend is the installed Codex `multi_agent_v1` tool surface.

Codex 0.160.0 does not expose a supported repository configuration format for
custom agent registration or a CLI command that discovers role definitions.
The files under `.agents/agents/` are therefore validated role descriptors,
not claims of native Codex registration. Main Codex invokes the native
sub-agent backend and passes the selected role descriptor as task context.
This boundary is recorded in the capability audit and must be rechecked when
the installed Codex version changes.

## Records

- [`agent-registry.json`](agent-registry.json) contains D01, AG-01 through
  AG-20, the capability mapping, and the shared skill registry.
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

The validation entry point is:

```bash
python3 scripts/validate_agent_infrastructure.py
python3 scripts/test_agent_infrastructure.py
```

These checks validate repository records and deterministic policy behavior.
They cannot turn instruction-only boundaries into operating-system permissions.
