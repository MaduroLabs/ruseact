# Structured execution contracts

Every packet carries a `schema_version`, `task_id`, `parent_task_id`,
`candidate_revision`, and `evidence_level`. Valid evidence levels are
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
`active_tasks`, `completed_tasks`, `open_findings`, and `recovery_steps`.

## Review finding

Required fields are `finding_id`, `severity`, `confidence`, `candidate_revision`,
`file`, `line_or_symbol`, `violated_contract`, `failure_scenario`, `evidence`,
`reproduction`, `expected_behavior`, and `blocking`. Reviewers return
`PASS`, `CHANGES_REQUIRED`, or `BLOCKED` and do not modify the candidate.

## Escalation and acceptance

Escalations state the unresolved decision, evidence, smallest safe alternatives,
recommended resolution, and exact human approval required. Final acceptance
reports include the candidate SHA, reviewed SHA, validation commands, CI state,
known limitations, and manual approval state.

The machine-checkable examples and required-field checks are maintained by
`scripts/validate_agent_infrastructure.py`.
