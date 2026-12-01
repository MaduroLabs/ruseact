#!/usr/bin/env python3
"""Validate the Ruseact multi-agent registry, skills, contracts, and evidence."""
from __future__ import annotations

import json
from pathlib import Path
import re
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
EXPECTED_ROLES = {
    "AG-01":"Orchestrator", "AG-02":"Task Planner", "AG-03":"Solution Architect",
    "AG-04":"Rust Engineer", "AG-05":"WASM Engineer", "AG-06":"TypeScript Engineer",
    "AG-07":"Compiler Engineer", "AG-08":"Integration Engineer", "AG-09":"Performance Engineer",
    "AG-10":"DX Engineer", "AG-11":"DevOps Engineer", "AG-12":"QA Engineer",
    "AG-13":"Security Reviewer", "AG-14":"Architecture Reviewer", "AG-15":"Code Reviewer",
    "AG-16":"Test Reviewer", "AG-17":"GitHub Workflow Manager", "AG-18":"Technical Writer",
    "AG-19":"Researcher", "AG-20":"Knowledge Manager",
}
EXAMPLE_REQUIRED = {
    "delegation.json": {"task_id", "parent_task_id", "assigned_agent", "objective", "base_revision", "dependency_status", "behavior_scope", "write_scope", "impact_limit", "acceptance_criteria", "mandatory_context", "validation_requirements", "resource_constraints", "expected_deliverables", "escalation_conditions", "permissions"},
    "review-finding.json": {"task_id", "candidate_revision", "assigned_agent", "finding_id", "severity", "confidence", "file", "line_or_symbol", "violated_contract", "failure_scenario", "evidence", "reproduction", "expected_behavior", "blocking", "verdict"},
    "checkpoint.json": {"task_id", "candidate_revision", "branch", "base_sha", "head_sha", "worktree", "active_tasks", "completed_tasks", "open_findings", "recovery_steps"},
}
VALID_EVIDENCE_STATUSES = {"repository-verified", "real-stack-integration-verified", "model-verified", "prompt-process-enforced", "procedure-verified", "repository-procedure-verified", "unverified", "blocked", "failed-experiment"}
VALID_NATIVE_STATUSES = {"verified", "partial", "unsupported", "blocked", "unverified"}


def load_json(path: Path) -> object:
    return json.loads(path.read_text(encoding="utf-8"))


def full_sha(value: object) -> bool:
    return isinstance(value, str) and bool(re.fullmatch(r"[0-9a-f]{40}", value))


def validate_registry(registry: object, root: Path = ROOT) -> list[str]:
    errors: list[str] = []
    if not isinstance(registry, dict):
        return ["registry must be an object"]
    if registry.get("governance_decisions") != EXPECTED_DECISIONS:
        errors.append("governance decisions must contain D01 through D20 in order")
    agents = registry.get("agents")
    if not isinstance(agents, list):
        return errors + ["agents must be a list"]
    ids = [agent.get("id") for agent in agents if isinstance(agent, dict)]
    if ids != EXPECTED_IDS or len(set(ids)) != len(ids):
        errors.append("agent registry must contain exactly unique AG-01 through AG-20 in order")
    all_caps: set[str] = set()
    for agent in agents:
        if not isinstance(agent, dict):
            errors.append("agent entries must be objects")
            continue
        agent_id = agent.get("id")
        if EXPECTED_ROLES.get(agent_id) != agent.get("name"):
            errors.append(f"{agent_id}: role name is not the approved name")
        descriptor = root / str(agent.get("descriptor", ""))
        if not descriptor.is_file():
            errors.append(f"missing role descriptor: {descriptor}")
        skills = agent.get("skills")
        if not isinstance(skills, list) or not skills:
            errors.append(f"{agent_id}: skills must be non-empty")
        else:
            all_caps.update(skills)
        if agent_id != "AG-01" and agent.get("can_spawn"):
            errors.append(f"{agent_id}: only AG-01 may spawn")
        if agent_id == "AG-01" and agent.get("can_write"):
            errors.append("AG-01 must not have write authority")
        if agent.get("reviewer") and agent.get("can_write"):
            errors.append(f"{agent_id}: reviewers must be read-only")
        if agent_id == "AG-17" and not agent.get("owns_git"):
            errors.append("AG-17 must own delegated Git workflow operations")
    shared = set(registry.get("shared_skills", []))
    if shared != EXPECTED_SHARED:
        errors.append("shared skill registry does not match the approved ten skills")
    all_caps.update(shared)
    implementations = registry.get("capability_implementation")
    if not isinstance(implementations, dict):
        errors.append("capability_implementation must be an object")
    else:
        for capability in sorted(all_caps):
            path = root / str(implementations.get(capability, ""))
            if capability not in implementations:
                errors.append(f"missing executable implementation mapping: {capability}")
            elif not (path / "SKILL.md").is_file():
                errors.append(f"{capability}: mapped skill is missing: {path / 'SKILL.md'}")
            else:
                content = (path / "SKILL.md").read_text(encoding="utf-8")
                for marker in ("## Required inputs", "## Procedure", "## Acceptance evidence", "## Escalation"):
                    if marker not in content:
                        errors.append(f"{capability}: skill lacks {marker}")
    backend = registry.get("native_backend")
    if not isinstance(backend, dict) or backend.get("custom_repository_agent_registration") not in {"verified", "partial", "unsupported", "blocked-in-audited-harness", "unverified"}:
        errors.append("native custom-agent status must be evidence-backed and dynamic")
    if not (root / str(registry.get("shared_skill_implementation", ""))).is_file():
        errors.append("shared skill implementation is missing")
    return errors


def validate_examples(root: Path = ROOT) -> list[str]:
    errors: list[str] = []
    for filename, required in EXAMPLE_REQUIRED.items():
        path = root / "docs/agent-infrastructure/examples" / filename
        try:
            value = load_json(path)
        except (OSError, json.JSONDecodeError) as error:
            errors.append(f"{path}: {error}")
            continue
        if not isinstance(value, dict) or not required.issubset(value):
            errors.append(f"{path}: required contract fields are missing")
    return errors


def validate_evidence(evidence: object, evaluation: object, activation: object) -> list[str]:
    errors: list[str] = []
    if not isinstance(evidence, dict):
        errors.append("native evidence must be an object")
    else:
        for key in ("task_id", "candidate_revision", "backend", "evidence_level", "status", "unsupported_capabilities", "custom_agent_probe"):
            if key not in evidence:
                errors.append(f"native evidence missing {key}")
        if evidence.get("backend") != "multi_agent_v1":
            errors.append("native evidence backend must be multi_agent_v1")
        if evidence.get("status") not in VALID_NATIVE_STATUSES:
            errors.append("native evidence status is invalid")
        if not full_sha(evidence.get("candidate_revision")) or not full_sha(evidence.get("native_evaluation_revision")):
            errors.append("native evidence revisions must be full Git SHAs")
        probe = evidence.get("custom_agent_probe")
        if not isinstance(probe, dict) or probe.get("status") not in VALID_NATIVE_STATUSES:
            errors.append("custom-agent probe must record an evidence-backed status")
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
        if evaluation.get("native_execution_claim") not in {"partial", "verified", "blocked"}:
            errors.append("evaluation native_execution_claim must be explicit")
    if not isinstance(activation, dict):
        errors.append("activation readiness must be an object")
    else:
        for key in ("infrastructure_exists", "implementation_complete", "native_capability_verified", "activation_ready"):
            if not isinstance(activation.get(key), bool):
                errors.append(f"activation readiness field {key} must be boolean")
        if activation.get("activation_ready") and activation.get("mandatory_unverified"):
            errors.append("activation cannot be ready while mandatory evaluations are unverified")
    return errors


def validate_reviews(review: object) -> list[str]:
    errors: list[str] = []
    if not isinstance(review, dict):
        return ["independent review evidence must be an object"]
    if not full_sha(review.get("candidate_revision")):
        errors.append("review candidate revision must be a full Git SHA")
    revisions = review.get("historical_revisions")
    if not isinstance(revisions, dict) or any(not full_sha(revisions.get(name)) for name in ("original", "r1", "corrected")):
        errors.append("historical review revisions must be full Git SHAs")
    runs = review.get("review_runs")
    if not isinstance(runs, list) or not runs:
        errors.append("review runs must be recorded")
    else:
        for run in runs:
            if not isinstance(run, dict) or not run.get("thread_id") or run.get("status") not in {"completed", "system_error", "blocked"}:
                errors.append(f"invalid review run record: {run}")
            elif not isinstance(run.get("candidate_revisions"), list) or any(not full_sha(value) for value in run["candidate_revisions"]):
                errors.append(f"review run candidate revisions are malformed: {run}")
    cases = review.get("cases")
    if not isinstance(cases, list) or [case.get("id") for case in cases if isinstance(case, dict)] != [f"H{index:02d}" for index in range(1, 7)]:
        errors.append("independent review evidence must contain H01 through H06 in order")
    for case in cases if isinstance(cases, list) else []:
        if not isinstance(case, dict) or case.get("combined") not in {"PASS", "CHANGES_REQUIRED", "BLOCKED"}:
            errors.append(f"invalid independent review verdict: {case}")
    return errors


def main() -> int:
    errors: list[str] = []
    try:
        registry = load_json(REGISTRY_PATH)
        evidence = load_json(ROOT / "docs/agent-infrastructure/evidence/native-capability-audit.json")
        evaluation = load_json(ROOT / "docs/agent-infrastructure/evaluation-manifest.json")
        activation = load_json(ROOT / "docs/agent-infrastructure/activation-readiness.json")
        review = load_json(ROOT / "docs/agent-infrastructure/evidence/independent-review.json")
    except (OSError, json.JSONDecodeError, ValueError) as error:
        print(f"invalid infrastructure record: {error}", file=sys.stderr)
        return 1
    errors.extend(validate_registry(registry))
    errors.extend(validate_examples())
    errors.extend(validate_evidence(evidence, evaluation, activation))
    errors.extend(validate_reviews(review))
    for required_doc in ("README.md", "AGENTS.md", "docs/agent-infrastructure/governance.md", "docs/agent-infrastructure/contracts.md", "docs/agent-infrastructure/knowledge.md", "docs/agent-infrastructure/permission-matrix.md", "docs/agent-infrastructure/evaluation.md"):
        if not (ROOT / required_doc).is_file():
            errors.append(f"missing required infrastructure document: {required_doc}")
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    registry = registry if isinstance(registry, dict) else {}
    print(f"OK: {len(registry.get('agents', []))} roles, {len(EXPECTED_DECISIONS)} decisions, {len(registry.get('capability_implementation', {}))} capability mappings, and fail-closed activation evidence validated")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
