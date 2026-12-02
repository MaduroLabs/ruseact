# Structured execution contracts

Every packet carries a `schema_version`, `task_id`, `parent_task_id`,
`candidate_revision`, and `evidence_level`. `candidate_revision` identifies
the immutable revision whose implementation or evidence is being reviewed; it
does not require a tracked documentation record to know the SHA of its own
future containing commit. Valid evidence levels are
`source-verified`, `model-verified`, `real-stack-integration-verified`,
`inferred`, `failed-experiment`, `unverified`, and `blocked`.

## Delegation packet

Required fields are `task_id`, `parent_task_id`, `assigned_agent`, `objective`,
`base_revision`, `dependency_status`, `behavior_scope`, `write_scope`,
`impact_limit`, `acceptance_criteria`, `mandatory_context`,
`validation_requirements`, `resource_constraints`, `expected_deliverables`,
and `escalation_conditions`. A packet must explicitly say whether delegation,
writing, Git, GitHub, and child-agent spawning are permitted.

## Execution report

Required fields are `task_id`, `candidate_revision`, `assigned_agent`,
`status`, `facts`, `hypotheses`, `failed_experiments`, `commands`, `changed_files`,
`tests`, `limitations`, `blockers`, and `handoff`. Reports do not turn a
successful command into proof of an unexecuted behavior.

## Handoff and checkpoint

A handoff records `completed_scope`, `remaining_scope`, `ownership`,
`validation`, `known_risks`, `next_action`, and `escalation_conditions`. A
checkpoint additionally records `branch`, `base_sha`, `head_sha`, `worktree`,
`active_tasks`, `completed_tasks`, `open_findings`, and `recovery_steps` when
those external checkpoint facts exist. For a tracked documentation-only
correction, the reviewed implementation revision and evidence state may be
recorded without a self-referential documentation `head_sha`.

## Review finding

Required fields are `finding_id`, `severity`, `confidence`, `candidate_revision`,
`file`, `line_or_symbol`, `violated_contract`, `failure_scenario`, `evidence`,
`reproduction`, `expected_behavior`, and `blocking`. Reviewers return
`PASS`, `CHANGES_REQUIRED`, or `BLOCKED` and do not modify the candidate.

## Escalation and acceptance

Escalations state the unresolved decision, evidence, smallest safe alternatives,
recommended resolution, and exact human approval required. External final
acceptance reports include the candidate SHA, reviewed SHA, validation
commands, CI state, known limitations, and manual approval state. The final
documentation-candidate SHA is recorded only in such external review reports,
PR metadata, or hosted CI; tracked documentation must not fabricate or require
that SHA before the documentation candidate is committed.

The machine-checkable examples and required-field checks are maintained by
`scripts/validate_agent_infrastructure.py`.

## Capability and activation contract

Every capability named by an agent or the shared registry must map to a
grouped `.agents/skills/*/SKILL.md` through `capability_implementation`. The
mapped skill must contain required inputs, procedure, acceptance evidence, and
escalation sections. This is checked positively and through malformed-mapping
and malformed-contract tests.

Activation is separate from existence and completeness. The
`activation-readiness.json` record has three modes: `disabled`,
`process-enforced`, and `native-verified`. The current human-approved
`disabled` mode makes the infrastructure dormant: Main Codex owns tasks
directly, sub-agents require explicit human opt-in, and mandatory internal
orchestration/review gates are inactive. External review, protected workflow,
and human merge remain required. A future `process-enforced` mode activates
typed task packets, canonical policy validation, independent review, and
protected Git workflow while keeping `native_capability_verified` false;
`native-verified` requires new evidence and approval. Contradictory mode,
readiness, native-verification, incomplete-evaluation, waiver, or
mandatory-gap claims fail validation. A procedure-level fixture or a
prompt-enforced boundary must not be reported as native ACL enforcement.

## Native custom-agent probe

When Codex documents `.codex/agents/*.toml`, the execution environment must be
probed with a temporary file containing `name`, `description`, and
`developer_instructions`. Record the installed version, dispatch interface,
observed selection, errors, and cleanup. Remove the temporary definition after
the probe unless native project configuration is verified and intentionally
approved. Do not invent a registration command or claim permission isolation;
official documentation says custom agents inherit parent permissions.
