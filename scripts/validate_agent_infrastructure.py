#!/usr/bin/env python3
"""Validate the repository-scoped multi-agent records and examples."""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
REGISTRY_PATH = ROOT / "docs/agent-infrastructure/agent-registry.json"

EXPECTED_IDS = [f"AG-{index:02d}" for index in range(1, 21)]
EXPECTED_DECISIONS = [f"D{index:02d}" for index in range(1, 21)]
EXPECTED_SHARED = {
    "repository-navigation", "impact-analysis", "task-handoff", "structured-reporting",
    "error-investigation", "risk-classification", "evidence-collection",
    "context-retrieval", "instruction-compliance", "scope-escalation",
}
EXAMPLE_REQUIRED = {
    "delegation.json": {
        "task_id", "parent_task_id", "assigned_agent", "objective", "base_revision",
        "dependency_status", "behavior_scope", "write_scope", "impact_limit",
        "acceptance_criteria", "mandatory_context", "validation_requirements",
        "resource_constraints", "expected_deliverables", "escalation_conditions", "permissions",
    },
    "review-finding.json": {
        "task_id", "candidate_revision", "assigned_agent", "finding_id", "severity",
        "confidence", "file", "line_or_symbol", "violated_contract", "failure_scenario",
        "evidence", "reproduction", "expected_behavior", "blocking", "verdict",
    },
    "checkpoint.json": {
        "task_id", "candidate_revision", "branch", "base_sha", "head_sha", "worktree",
        "active_tasks", "completed_tasks", "open_findings", "recovery_steps",
    },
}
VALID_EVIDENCE_STATUSES = {
    "repository-verified", "real-stack-integration-verified", "model-verified",
    "prompt-process-enforced", "procedure-verified", "repository-procedure-verified",
    "unverified", "blocked", "failed-experiment",
}


def fail(errors: list[str]) -> None:
    if errors:
        print("\n".join(errors), file=sys.stderr)
        raise SystemExit(1)


def load_json(path: Path) -> object:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"{path}: invalid JSON: {error}") from error


def main() -> int:
    errors: list[str] = []
    try:
        registry = load_json(REGISTRY_PATH)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    if not isinstance(registry, dict):
        print("registry must be an object", file=sys.stderr)
        return 1

    if registry.get("governance_decisions") != EXPECTED_DECISIONS:
        errors.append("governance decisions must contain D01 through D20 in order")
    agents = registry.get("agents")
    if not isinstance(agents, list):
        errors.append("agents must be a list")
        agents = []
    ids = [agent.get("id") for agent in agents if isinstance(agent, dict)]
    if ids != EXPECTED_IDS:
        errors.append("agent registry must contain exactly AG-01 through AG-20 in order")
    if len(set(ids)) != len(ids):
        errors.append("agent IDs must be unique")

    for agent in agents:
        if not isinstance(agent, dict):
            errors.append("agent entries must be objects")
            continue
        descriptor = ROOT / str(agent.get("descriptor", ""))
        if not descriptor.is_file():
            errors.append(f"missing role descriptor: {descriptor}")
        skills = agent.get("skills")
        if not isinstance(skills, list) or not skills:
            errors.append(f"{agent.get('id')}: skills must be non-empty")
        if agent.get("id") != "AG-01" and agent.get("can_spawn"):
            errors.append(f"{agent.get('id')}: only AG-01 may spawn")
        if agent.get("id") == "AG-01" and agent.get("can_write"):
            errors.append("AG-01 must not have write authority")
        if agent.get("reviewer") and agent.get("can_write"):
            errors.append(f"{agent.get('id')}: reviewers must be read-only")
        if agent.get("id") == "AG-17" and not agent.get("owns_git"):
            errors.append("AG-17 must own delegated Git workflow operations")

    if set(registry.get("shared_skills", [])) != EXPECTED_SHARED:
        errors.append("shared skill registry does not match the approved ten skills")
    if registry.get("native_backend", {}).get("custom_repository_agent_registration") != "unsupported":
        errors.append("unsupported native custom-agent registration must remain explicit")
    if not (ROOT / str(registry.get("shared_skill_implementation", ""))).is_file():
        errors.append("shared skill implementation is missing")

    for filename, required in EXAMPLE_REQUIRED.items():
        path = ROOT / "docs/agent-infrastructure/examples" / filename
        try:
            value = load_json(path)
        except ValueError as error:
            errors.append(str(error))
            continue
        if not isinstance(value, dict):
            errors.append(f"{path}: example must be an object")
        else:
            missing = sorted(required - set(value))
            if missing:
                errors.append(f"{path}: missing fields {', '.join(missing)}")

    evidence_path = ROOT / "docs/agent-infrastructure/evidence/native-capability-audit.json"
    evidence = load_json(evidence_path)
    if not isinstance(evidence, dict):
        errors.append("native evidence must be an object")
    else:
        for key in ("task_id", "candidate_revision", "backend", "evidence_level", "status", "unsupported_capabilities"):
            if key not in evidence:
                errors.append(f"native evidence missing {key}")
        if evidence.get("backend") != "multi_agent_v1":
            errors.append("native evidence backend must be multi_agent_v1")

    evaluation_path = ROOT / "docs/agent-infrastructure/evaluation-manifest.json"
    evaluation = load_json(evaluation_path)
    if not isinstance(evaluation, dict):
        errors.append("evaluation manifest must be an object")
    else:
        cases = evaluation.get("cases")
        case_ids = [case.get("id") for case in cases if isinstance(case, dict)] if isinstance(cases, list) else []
        if case_ids != [f"E{index:02d}" for index in range(1, 21)]:
            errors.append("evaluation manifest must contain exactly E01 through E20 in order")
        for case in cases if isinstance(cases, list) else []:
            if not isinstance(case, dict) or case.get("status") not in VALID_EVIDENCE_STATUSES:
                errors.append(f"invalid evaluation evidence status: {case}")
        if evaluation.get("native_execution_claim") not in {"partial", "verified"}:
            errors.append("evaluation native_execution_claim must be explicit")

    review_path = ROOT / "docs/agent-infrastructure/evidence/independent-review.json"
    review = load_json(review_path)
    if not isinstance(review, dict):
        errors.append("independent review evidence must be an object")
    else:
        review_cases = review.get("cases")
        if not isinstance(review_cases, list) or [case.get("id") for case in review_cases if isinstance(case, dict)] != [f"H{index:02d}" for index in range(1, 7)]:
            errors.append("independent review evidence must contain H01 through H06 in order")
        for case in review_cases if isinstance(review_cases, list) else []:
            if not isinstance(case, dict) or case.get("combined") not in {"PASS", "CHANGES_REQUIRED", "BLOCKED"}:
                errors.append(f"invalid independent review verdict: {case}")

    try:
        current_sha = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, check=True,
            capture_output=True, text=True,
        ).stdout.strip()
        evidence_sha = evidence.get("candidate_revision")
        if evidence_sha not in {current_sha, "candidate-sha"}:
            ancestor = subprocess.run(
                ["git", "merge-base", "--is-ancestor", str(evidence_sha), current_sha],
                cwd=ROOT,
            )
            if ancestor.returncode != 0:
                errors.append("native evidence candidate revision is not this checkout or its ancestor")
    except (OSError, subprocess.CalledProcessError) as error:
        errors.append(f"unable to inspect candidate revision: {error}")

    for required_doc in (
        "README.md", "AGENTS.md", "docs/agent-infrastructure/governance.md",
        "docs/agent-infrastructure/contracts.md", "docs/agent-infrastructure/knowledge.md",
        "docs/agent-infrastructure/permission-matrix.md", "docs/agent-infrastructure/evaluation.md",
    ):
        if not (ROOT / required_doc).is_file():
            errors.append(f"missing required infrastructure document: {required_doc}")

    fail(errors)
    print(f"OK: {len(agents)} role descriptors, {len(EXPECTED_DECISIONS)} governance decisions, and contract examples validated")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
