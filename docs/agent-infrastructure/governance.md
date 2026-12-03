# Multi-agent governance registry

This record preserves the human-approved D01–D20 governance registry for the
Ruseact engineering system. The architecture registry in
`docs/M5_ARCHITECTURE_DECISIONS.md` remains authoritative for M5 behavior. The
records here govern engineering work around that architecture.

## Decisions

- **D01 — Specialized agent registry.** Maintain exactly AG-01 through AG-20
  and invoke roles according to task requirements.
- **D02 — Dedicated orchestrator.** The hierarchy is Human → Main Codex →
  AG-01 → specialized agents. AG-01 is a dedicated sub-agent.
- **D03 — Centralized orchestration.** Only AG-01 delegates within the team.
  Support requests route through AG-01.
- **D04 — Adaptive orchestration.** AG-01 can change order, dependencies,
  assignments, parallelism, and in-scope tasks without changing approved
  architecture or human-authorized boundaries.
- **D05 — Pure orchestrator.** AG-01 may inspect and validate but cannot write,
  commit, push, or create PRs.
- **D06 — Task-scoped write authority.** Every delegation identifies behavior,
  write scope, impact limit, acceptance criteria, and escalation conditions.
- **D07 — Hybrid isolation.** Research uses shared read-only revisions. Isolated
  worktrees are used for independent writes. AG-08 integrates and AG-17 owns
  Git/worktree operations.
- **D08 — Evidence-based conflict resolution.** Resolve disagreements with
  source evidence, reproducible behavior, tests, and approved contracts.
- **D09 — Adaptive context.** Supply mandatory and relevant context per task.
  AG-20 curates context and agents may retrieve more when needed.
- **D10 — Hybrid knowledge persistence.** L1 canonical, L2 project, L3 task,
  and L4 working knowledge have distinct promotion and retention rules.
- **D11 — Mandatory review gate.** Implementers cannot approve their own work.
  Blocking findings require resolution and independent re-review.
- **D12 — Adaptive remediation limit.** Remediation follows actual progress and
  resource limits. Stalled or unbounded retry loops escalate.
- **D13 — Risk-based delegation.** Select roles from specialization, task
  complexity, dependencies, and repository risk.
- **D14 — Adaptive model selection.** Use supported model and reasoning options
  appropriate to the task without hardcoded unverified aliases.
- **D15 — Resource management.** AG-01 manages concurrency, budgets, active
  agents, and controlled degradation or escalation.
- **D16 — Pause and resume.** Persist checkpoints and support interruption,
  urgent insertion, and recovery without losing scope or findings.
- **D17 — Git governance.** AG-17 exclusively owns delegated Git and GitHub
  operations. Human merge and branch protection remain mandatory.
- **D18 — Failure isolation.** Isolate failed tasks and dependents while safe
  independent work continues.
- **D19 — Structured communication.** Delegation, reports, handoffs, findings,
  checkpoints, conflicts, remediation, escalation, and acceptance use stable
  fields and evidence levels.
- **D20 — Executable validation.** Validate native discovery, invocation,
  delegation, skills, permissions, isolation, review, and recovery with actual
  execution. Configuration alone is insufficient.

## Provenance and implementation status

The D01–D20 text is the human-approved task registry supplied for this
milestone. Repository role descriptors and the registry are implementation
records. The official Codex custom-agent TOML contract is recorded in the
capability audit, but named-agent dispatch was blocked in the audited 0.160.0
harness. That evidence-backed status must not be generalized to future CLI
versions or represented by an invented configuration field.

The provenance boundary for the M5.5 S1/S2 correction is explicit: the
immutable reviewed implementation revision is
`f5aecc06b19668a59989a86143d33c6783690998`. Tracked governance records may
cite that revision and preserve older historical revisions, but they must not
require or predict the SHA of the commit that later contains the records. A
final documentation-candidate SHA belongs in the external review report, PR
metadata, and hosted CI provenance after that candidate exists; it is not a
canonical claim made by the records themselves. Prior AG-15 and AG-16
implementation review evidence records PASS for S1, S2, and assertion
integrity at the immutable reviewed revision.

## Activation decision

The human-approved current activation mode is **disabled**. Main Codex owns
planning, implementation, validation, self-review, and GitHub operations
directly. Sub-agents are opt-in only and require explicit human authorization;
mandatory AG-01 orchestration and mandatory internal independent-review gates
are disabled. External ChatGPT review, protected checks, and human merge remain
required.

D01–D20, the role registry, grouped skills, structured contracts, knowledge
layers, and historical evidence remain preserved as dormant infrastructure.
If a future human decision activates `process-enforced` or `native-verified`,
its delegation and review requirements resume under the existing records. The
current Codex harness still provides no native role ACLs or sandbox isolation,
and no process record may be represented as native enforcement.
