# Native capability audit

Audit date: 2026-12-01. Audited CLI: `codex-cli 0.160.0`. Candidate role
records are the reviewed PR #77 head `11fd59abb77400292290eb90b519137adde1138f`;
the native hierarchy run used the synchronized M5.5 baseline recorded in the
evidence JSON.

## Source-verified capability

The official [Codex subagent documentation](https://developers.openai.com/codex/subagents)
documents project-scoped standalone TOML agents under `.codex/agents/*.toml`.
Each file requires `name`, `description`, and `developer_instructions`. It also
states that subagents inherit the parent permissions, provider, and MCP servers;
custom-agent instructions cannot create a separate read-only sandbox. The same
documentation describes `[agents]` concurrency settings.

## Audited installed environment

Verified locally:

```text
codex --version                         -> codex-cli 0.160.0
codex features list                    -> multi_agent stable, worktrees stable
codex agents --help                    -> session browser only
codex exec --help                      -> no --agent or named-agent option
codex doctor --json                     -> project trusted; provider reachability failed
```

The active user configuration trusts `/data/home/ruseact`, contains no
`[agents]` defaults, and exposes no named-agent dispatch override. Strict
configuration validation was available; no invented registration key was
added.

A temporary `.codex/agents/ruseact_probe.toml` containing the documented
required fields was created and removed after the probe. The direct `codex exec`
probe failed to initialize its in-process app-server in this restricted sandbox.
The native `multi_agent_v1` spawn tool was then invoked with the same named
agent request; it completed as a general agent and reported that
`ruseact_probe` was not selected and no project-scoped custom-agent dispatch was
available. This establishes a blocked capability in this installed harness,
not a universal claim that Codex custom agents are unsupported.

## Native execution evidence

The available `multi_agent_v1` backend was exercised independently of the
custom-agent probe: Main Codex spawned AG-01, and AG-01 delegated bounded
read-only work to AG-02 and AG-14. Worktree support is exposed as a stable
feature. Lifecycle waiting and closure were exercised. No native role-specific
write ACL, reviewer read-only ACL, no-child-agent ACL, or AG-17-only Git ACL was
observed. Those boundaries remain process/instruction enforced and protected by
the repository workflow.

## Reproduction record

The complete commands and observed output are recorded in
[`evidence/native-capability-audit.json`](evidence/native-capability-audit.json).
The capability status is evidence-driven (`verified`, `partial`, `blocked`,
`unsupported`, or `unverified`) rather than a permanent validator invariant.
Repeat the probe after a Codex upgrade or when a named-agent dispatch interface
is available. Do not activate mandatory orchestration based solely on the
Markdown role records.
