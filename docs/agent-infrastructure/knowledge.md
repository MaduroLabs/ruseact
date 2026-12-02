# Knowledge layers and recovery

## L1 — Canonical knowledge

Approved decisions, ADRs, invariants, ABI contracts, and governance decisions
are permanent and version-controlled. Current canonical sources include
`docs/M5_ARCHITECTURE_DECISIONS.md`, `docs/architecture.md`,
`docs/wasm-abi-design.md`, `docs/agent-infrastructure/governance.md`, and the
approved workflow instructions. A claim enters L1 only after human approval or
an explicitly approved registry update.

## L2 — Project knowledge

Verified conventions, tool versions, known pitfalls, implementation history,
and stable test commands belong in architecture records, workflow records,
and milestone evidence manifests. L2 claims require source or executable
evidence and a maintainer review before promotion.

## L3 — Task knowledge

Plans, delegation packets, checkpoints, findings, remediation status, and
handoffs are recoverable task records. They identify the branch and, when
implementation evidence is the subject, the immutable reviewed candidate SHA;
they remain in the PR until the task is complete. A documentation-only record
must not require or predict the SHA of its own future containing commit. The
final documentation-candidate SHA belongs in external review reports, PR
metadata, or hosted CI. `docs/work-progress.md` is the branch-level index.

## L4 — Working context

Scratch exploration, temporary logs, model reasoning, and disposable fixture
state are not canonical. Keep them outside tracked paths or under ignored
temporary directories. Promote a result only through a verified L3 report.
Credentials, generated binaries, `target`, `node_modules`, and machine-local
paths never belong in any knowledge layer.

## Recovery

A recovery starts by reading the current branch, `docs/work-progress.md`, the
latest checkpoint, and the immutable reviewed implementation revision or
external candidate SHA named by that checkpoint. Revalidate dependencies
before resuming. Do not infer missing state from conversation history alone.
Preserve open findings and do not restart completed work without evidence of
divergence.
