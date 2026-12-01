# Repository role descriptors

These descriptors are the version-controlled definitions for AG-01 through
AG-20. They are validated against `docs/agent-infrastructure/agent-registry.json`.
Codex 0.160.0 has no supported repository custom-agent registration format,
so the descriptors are task context and governance records. Native execution
uses the installed `multi_agent_v1` backend. They do not grant filesystem,
Git, GitHub, or child-agent permissions.

Each delegation must include the descriptor, a task packet, a write-scope
authorization, and an evidence contract. Review descriptors are read-only.
