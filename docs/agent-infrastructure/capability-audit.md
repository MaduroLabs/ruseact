# Native capability audit

Audit date: 2026-12-01. Repository candidate: the current
`chore/multi-agent-engineering-infrastructure` branch at the implementation
candidate SHA recorded in the evidence file. The native delegation run was
performed against the synchronized pre-change baseline recorded as
`native_evaluation_revision`, because role descriptors were created by this
task.

## Verified

- `codex --version` reports 0.160.0.
- `codex features list` reports stable `multi_agent` and `worktrees` support.
- `codex exec --help` exposes model, reasoning, sandbox, approval, worktree,
  structured output, resume, and fork controls.
- Native sub-agent lifecycle through `multi_agent_v1` was executed. Main Codex
  spawned AG-01. AG-01 delegated exactly two independent read-only tasks to
  AG-02 and AG-14. The subagents reported no writes or Git operations.
- Existing `.agents/skills/**/SKILL.md` files are discoverable by the local
  skill validator and use the repository's frontmatter convention.
- Worktree support is available as a Codex feature and remains subject to the
  repository's Git policy.

## Unsupported or instruction-only

- The `codex agents` command is a session browser. It does not register or
  discover repository role definitions.
- No supported repository-scoped custom-agent registration format was found in
  the installed CLI or configuration. `.agents/agents/` is consequently a
  validated role-record directory, not native registration.
- The native sub-agent tool did not expose role-specific filesystem ACLs,
  reviewer read-only ACLs, no-child-agent ACLs, or AG-17-only Git ACLs.
  Those boundaries are enforced by task packets, role descriptors, review
  procedures, and repository protections.
- `codex doctor --json` reported provider reachability failure in this sandbox.
  The native sub-agent evaluation still completed through the available
  execution service. This environment does not prove hosted CI behavior.

## Reproducible commands

```bash
codex --version
codex features list
codex exec --help
codex agents --help
python3 scripts/validate_agent_infrastructure.py
python3 scripts/test_agent_infrastructure.py
```

The native delegation record is in
`evidence/native-capability-audit.json`. It contains no credentials or
machine-local paths.
