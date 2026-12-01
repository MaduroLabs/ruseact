# Repository role descriptors

These descriptors are the version-controlled definitions for AG-01 through
AG-20. They are validated against `docs/agent-infrastructure/agent-registry.json`.
The official Codex documentation defines `.codex/agents/*.toml`, but the
audited 0.160.0 harness could not select a named project agent, so these
descriptors remain the validated fallback task context and governance records.
Native execution uses the installed `multi_agent_v1` backend. They do not
grant filesystem, Git, GitHub, or child-agent permissions.

Each delegation must include the descriptor, a task packet, a write-scope
authorization, and an evidence contract. Review descriptors are read-only.
