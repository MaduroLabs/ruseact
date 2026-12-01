#!/usr/bin/env python3
"""Validate the Ruseact multi-agent registry, skills, contracts, and evidence."""
from __future__ import annotations

import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
REGISTRY_PATH = ROOT / "docs/agent-infrastructure/agent-registry.json"
CANONICAL_POLICY_PATH = ROOT / "docs/agent-infrastructure/canonical-policy.json"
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
ACTIVATION_MODES = {"disabled", "process-enforced", "native-verified"}
INCOMPLETE_EVALUATION_STATUSES = {
    "model-verified", "prompt-process-enforced", "procedure-verified",
    "repository-procedure-verified", "unverified", "blocked", "failed-experiment",
}
ROLE_FIELDS = {"id", "name", "descriptor", "skills", "can_spawn", "can_write", "owns_git", "reviewer"}
DELEGATION_LIST_FIELDS = {"behavior_scope", "write_scope", "acceptance_criteria", "mandatory_context", "validation_requirements", "expected_deliverables", "escalation_conditions"}
DELEGATION_STRING_FIELDS = {"task_id", "parent_task_id", "objective", "base_revision", "dependency_status", "impact_limit"}
PERMISSION_FIELDS = {"can_spawn", "can_write", "can_git", "can_github"}


def load_canonical_policy(root: Path = ROOT) -> object:
    return load_json(root / "docs/agent-infrastructure/canonical-policy.json")


def load_json(path: Path) -> object:
    return json.loads(path.read_text(encoding="utf-8"))


def full_sha(value: object) -> bool:
    return isinstance(value, str) and bool(re.fullmatch(r"[0-9a-f]{40}", value))


def validate_registry(registry: object, root: Path = ROOT, canonical: object | None = None) -> list[str]:
    errors: list[str] = []
    if canonical is None:
        try:
            canonical = load_canonical_policy()
        except (OSError, json.JSONDecodeError) as error:
            return [f"canonical policy is invalid: {error}"]
    if not isinstance(canonical, dict):
        return ["canonical policy must be an object"]
    canonical_permissions = canonical.get("role_permissions")
    canonical_capabilities = canonical.get("role_capabilities")
    if not isinstance(canonical_permissions, dict) or not isinstance(canonical_capabilities, dict):
        return ["canonical policy must contain role_permissions and role_capabilities"]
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
        if set(agent) != ROLE_FIELDS:
            errors.append(f"{agent_id}: role fields do not match the approved policy")
        if EXPECTED_ROLES.get(agent_id) != agent.get("name"):
            errors.append(f"{agent_id}: role name is not the approved name")
        if agent_id not in canonical_permissions or agent_id not in canonical_capabilities:
            errors.append(f"{agent_id}: missing independent canonical policy entry")
            continue
        expected_permissions = canonical_permissions[agent_id]
        for field in ("can_spawn", "can_write", "owns_git", "reviewer"):
            if not isinstance(agent.get(field), bool):
                errors.append(f"{agent_id}: {field} must be boolean")
            elif agent.get(field) != expected_permissions.get(field):
                errors.append(f"{agent_id}: {field} violates the canonical permission policy")
        descriptor = root / str(agent.get("descriptor", ""))
        if not descriptor.is_file():
            errors.append(f"missing role descriptor: {descriptor}")
        skills = agent.get("skills")
        if not isinstance(skills, list) or not skills or any(not isinstance(skill, str) for skill in skills):
            errors.append(f"{agent_id}: skills must be non-empty")
        else:
            all_caps.update(skills)
            if skills != canonical_capabilities[agent_id]:
                errors.append(f"{agent_id}: capability assignment violates the canonical policy")
        if agent_id != canonical.get("only_delegator") and agent.get("can_spawn"):
            errors.append(f"{agent_id}: only AG-01 may spawn")
        if agent_id == "AG-01" and agent.get("can_write"):
            errors.append("AG-01 must not have write authority")
        if agent.get("reviewer") and agent.get("can_write"):
            errors.append(f"{agent_id}: reviewers must be read-only")
        if agent_id == canonical.get("git_owner") and not agent.get("owns_git"):
            errors.append("AG-17 must own delegated Git workflow operations")
    shared = set(registry.get("shared_skills", []))
    if shared != set(canonical.get("shared_skills", [])) or shared != EXPECTED_SHARED:
        errors.append("shared skill registry does not match the approved ten skills")
    all_caps.update(shared)
    implementations = registry.get("capability_implementation")
    if not isinstance(implementations, dict):
        errors.append("capability_implementation must be an object")
    else:
        if any(not isinstance(key, str) or not isinstance(value, str) for key, value in implementations.items()):
            errors.append("capability_implementation keys and paths must be strings")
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
    if registry.get("role_descriptor_directory") != ".agents/agents":
        errors.append("role_descriptor_directory is not the approved path")
    if registry.get("native_backend", {}).get("permission_enforcement") not in {"mixed", "native"}:
        errors.append("native permission enforcement mode must be explicit")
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
        if filename == "delegation.json":
            errors.extend(f"{path}: {error}" for error in validate_delegation_packet(value))
    return errors


def validate_delegation_packet(packet: object, registry: object | None = None) -> list[str]:
    """Validate types and authority bounds for one delegation packet."""
    errors: list[str] = []
    if not isinstance(packet, dict):
        return ["delegation packet must be an object"]
    missing = EXAMPLE_REQUIRED["delegation.json"] - set(packet)
    if missing:
        errors.append(f"delegation packet missing fields: {sorted(missing)}")
    for field in DELEGATION_STRING_FIELDS:
        if field in packet and (not isinstance(packet[field], str) or not packet[field].strip()):
            errors.append(f"delegation packet {field} must be a non-empty string")
    for field in DELEGATION_LIST_FIELDS:
        if field in packet and (not isinstance(packet[field], list) or any(not isinstance(item, str) or not item.strip() for item in packet[field])):
            errors.append(f"delegation packet {field} must be a list of non-empty strings")
    resources = packet.get("resource_constraints")
    if not isinstance(resources, dict):
        errors.append("delegation packet resource_constraints must be an object")
    else:
        if "parallelism" in resources and (not isinstance(resources["parallelism"], int) or isinstance(resources["parallelism"], bool) or resources["parallelism"] < 1):
            errors.append("delegation packet parallelism must be a positive integer")
        if "timeout_seconds" in resources and (not isinstance(resources["timeout_seconds"], (int, float)) or isinstance(resources["timeout_seconds"], bool) or resources["timeout_seconds"] <= 0):
            errors.append("delegation packet timeout_seconds must be positive")
    permissions = packet.get("permissions")
    if not isinstance(permissions, dict) or set(permissions) != PERMISSION_FIELDS or any(not isinstance(permissions.get(field), bool) for field in PERMISSION_FIELDS):
        errors.append("delegation packet permissions must contain four boolean authority fields")
        permissions = {}
    write_scope = packet.get("write_scope")
    if isinstance(write_scope, list) and any(item.startswith("/") or ".." in item.split("/") for item in write_scope if isinstance(item, str)):
        errors.append("delegation packet write_scope must contain repository-relative paths")
    if registry is None:
        try:
            registry = load_json(REGISTRY_PATH)
        except (OSError, json.JSONDecodeError):
            registry = None
    roles = {agent["id"]: agent for agent in registry.get("agents", [])} if isinstance(registry, dict) and isinstance(registry.get("agents"), list) else {}
    assigned = packet.get("assigned_agent")
    role = roles.get(assigned)
    if not isinstance(assigned, str) or role is None:
        errors.append("delegation packet assigned_agent must identify a registered role")
    elif permissions:
        if permissions["can_spawn"] and not role.get("can_spawn"):
            errors.append(f"{assigned}: packet requests unauthorized child-agent spawning")
        if permissions["can_write"] and not role.get("can_write"):
            errors.append(f"{assigned}: packet requests unauthorized write authority")
        if permissions["can_git"] and not role.get("owns_git"):
            errors.append(f"{assigned}: packet requests unauthorized Git authority")
        if permissions["can_github"] and not role.get("owns_git"):
            errors.append(f"{assigned}: packet requests unauthorized GitHub authority")
        if role.get("reviewer") and permissions["can_write"]:
            errors.append(f"{assigned}: reviewer packet cannot request write authority")
        if not permissions["can_write"] and isinstance(write_scope, list) and write_scope:
            errors.append(f"{assigned}: write_scope is non-empty without write authority")
    return errors


def validate_follow_up(root: Path = ROOT) -> list[str]:
    path = root / "docs/agent-infrastructure/follow-ups/m5.5-s1-s2.json"
    errors: list[str] = []
    try:
        record = load_json(path)
    except (OSError, json.JSONDecodeError) as error:
        return [f"follow-up task record is invalid: {error}"]
    required = {"task_id", "status", "source_revision", "findings", "reproduction_requirements", "acceptance_criteria", "scope_boundary"}
    if not isinstance(record, dict) or not required.issubset(record):
        return ["follow-up task record is missing required fields"]
    if record.get("status") != "open" or not full_sha(record.get("source_revision")):
        errors.append("follow-up task must remain open and reference a full source revision")
    findings = record.get("findings")
    if not isinstance(findings, list) or {item.get("id") for item in findings if isinstance(item, dict)} != {"S1", "S2"}:
        errors.append("follow-up task must contain S1 and S2 findings")
    for finding in findings if isinstance(findings, list) else []:
        if not isinstance(finding, dict) or not {"id", "file", "line_or_symbol", "violated_contract", "reproduction", "acceptance_criteria"}.issubset(finding):
            errors.append(f"follow-up finding is incomplete: {finding}")
    if not isinstance(record.get("reproduction_requirements"), list) or not isinstance(record.get("acceptance_criteria"), list):
        errors.append("follow-up reproduction and acceptance criteria must be lists")
    if record.get("scope_boundary") != "Do not modify production M5.5 code in this infrastructure PR.":
        errors.append("follow-up scope boundary must preserve the no-production-fix requirement")
    return errors


def _waived_capabilities(activation: object) -> set[str]:
    if not isinstance(activation, dict) or not isinstance(activation.get("human_waivers"), list):
        return set()
    result: set[str] = set()
    for waiver in activation["human_waivers"]:
        if isinstance(waiver, dict) and isinstance(waiver.get("capability"), str):
            result.add(waiver["capability"])
    return result


def incomplete_evaluation_cases(evaluation: object) -> list[str]:
    if not isinstance(evaluation, dict) or not isinstance(evaluation.get("cases"), list):
        return []
    return [
        case.get("id", "unknown") for case in evaluation["cases"]
        if not isinstance(case, dict) or case.get("status") in INCOMPLETE_EVALUATION_STATUSES
    ]


def derive_activation_gaps(evidence: object, evaluation: object, activation: object) -> list[str]:
    gaps: list[str] = []
    probe_status = evidence.get("custom_agent_probe", {}).get("status") if isinstance(evidence, dict) else None
    evidence_status = evidence.get("status") if isinstance(evidence, dict) else None
    unsupported = set(evidence.get("unsupported_capabilities", [])) if isinstance(evidence, dict) else set()
    if probe_status != "verified":
        gaps.append("project-scoped custom-agent selection")
    if evidence_status != "verified":
        gaps.append("native capability verification")
    if not isinstance(evaluation, dict) or evaluation.get("native_execution_claim") != "verified" or incomplete_evaluation_cases(evaluation):
        gaps.append("complete native evaluation evidence")
    if unsupported - _waived_capabilities(activation):
        gaps.append("explicit human waivers for unsupported native capabilities")
    return gaps


def validate_evidence(evidence: object, evaluation: object, activation: object) -> list[str]:
    errors: list[str] = []
    if not isinstance(evidence, dict):
        errors.append("native evidence must be an object")
    else:
        for key in ("task_id", "candidate_revision", "native_evaluation_revision", "backend", "evidence_level", "status", "unsupported_capabilities", "verified_capabilities", "custom_agent_probe"):
            if key not in evidence:
                errors.append(f"native evidence missing {key}")
        if evidence.get("backend") != "multi_agent_v1":
            errors.append("native evidence backend must be multi_agent_v1")
        if evidence.get("status") not in VALID_NATIVE_STATUSES:
            errors.append("native evidence status is invalid")
        if not full_sha(evidence.get("candidate_revision")) or not full_sha(evidence.get("native_evaluation_revision")):
            errors.append("native evidence revisions must be full Git SHAs")
        for field in ("unsupported_capabilities", "unsupported_or_unverified_capabilities", "verified_capabilities"):
            if field in evidence and (not isinstance(evidence[field], list) or any(not isinstance(item, str) for item in evidence[field])):
                errors.append(f"native evidence {field} must be a list of strings")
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
        if activation.get("activation_mode") not in ACTIVATION_MODES:
            errors.append("activation_mode must be disabled, process-enforced, or native-verified")
        for key in ("infrastructure_exists", "implementation_complete", "native_capability_verified", "evaluation_complete", "activation_ready"):
            if not isinstance(activation.get(key), bool):
                errors.append(f"activation readiness field {key} must be boolean")
        if not isinstance(activation.get("mandatory_unverified"), list) or any(not isinstance(item, str) for item in activation.get("mandatory_unverified", [])):
            errors.append("activation mandatory_unverified must be a list of strings")
        if not isinstance(activation.get("evaluation_incomplete_cases"), list):
            errors.append("activation evaluation_incomplete_cases must be a list")
        if not isinstance(activation.get("human_waivers"), list):
            errors.append("activation human_waivers must be a list")
        else:
            for waiver in activation["human_waivers"]:
                if not isinstance(waiver, dict) or set(waiver) != {"capability", "decision", "approver", "scope"} or any(not isinstance(waiver.get(field), str) or not waiver.get(field) for field in ("capability", "decision", "approver", "scope")):
                    errors.append(f"invalid human waiver record: {waiver}")
        for field in ("approved_scope", "mandatory_safeguards", "limitations", "outstanding_evaluation_gaps"):
            if not isinstance(activation.get(field), list) or any(not isinstance(item, str) or not item.strip() for item in activation.get(field, [])):
                errors.append(f"activation {field} must be a list of non-empty strings")
        approval = activation.get("human_approval")
        approval_valid = isinstance(approval, dict) and approval.get("status") == "approved" and approval.get("mode") == activation.get("activation_mode") and isinstance(approval.get("approver"), str) and bool(approval.get("approver")) and isinstance(approval.get("decision"), str) and bool(approval.get("decision"))
        if activation.get("activation_mode") == "process-enforced" and not approval_valid:
            errors.append("process-enforced activation requires explicit matching human approval")
        if activation.get("activation_mode") == "native-verified" and not approval_valid:
            errors.append("native-verified activation requires explicit matching human approval")
        gaps = derive_activation_gaps(evidence, evaluation, activation)
        unsupported_capabilities = set(evidence.get("unsupported_capabilities", [])) if isinstance(evidence, dict) else set()
        expected_native = isinstance(evidence, dict) and evidence.get("status") == "verified" and evidence.get("custom_agent_probe", {}).get("status") == "verified" and not (unsupported_capabilities - _waived_capabilities(activation))
        expected_evaluation = isinstance(evaluation, dict) and evaluation.get("native_execution_claim") == "verified" and not incomplete_evaluation_cases(evaluation)
        mode = activation.get("activation_mode")
        if mode == "disabled":
            expected_ready = False
        elif mode == "process-enforced":
            expected_ready = bool(activation.get("infrastructure_exists") and activation.get("implementation_complete") and approval_valid and not (unsupported_capabilities - _waived_capabilities(activation)))
            if activation.get("native_capability_verified"):
                errors.append("process-enforced mode must not claim native capability verification")
        else:
            expected_ready = bool(activation.get("infrastructure_exists") and activation.get("implementation_complete") and approval_valid and expected_native and expected_evaluation and not gaps)
        if activation.get("mandatory_unverified") != gaps:
            errors.append("activation mandatory_unverified does not match derived evidence gaps")
        if activation.get("evaluation_incomplete_cases") != incomplete_evaluation_cases(evaluation):
            errors.append("activation evaluation_incomplete_cases does not match the evaluation manifest")
        if activation.get("native_capability_verified") != expected_native:
            errors.append("activation native_capability_verified contradicts native evidence")
        if activation.get("evaluation_complete") != expected_evaluation:
            errors.append("activation evaluation_complete contradicts evaluation evidence")
        if activation.get("activation_ready") != expected_ready:
            errors.append("activation_ready contradicts derived capability and evaluation evidence")
    return errors


def validate_reviews(review: object, evidence: object | None = None, evaluation: object | None = None, workflow: object | None = None) -> list[str]:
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
            elif set(run["candidate_revisions"]) != set(revisions.values() if isinstance(revisions, dict) else []):
                errors.append(f"review run revisions do not match the declared historical revisions: {run}")
    cases = review.get("cases")
    if not isinstance(cases, list) or [case.get("id") for case in cases if isinstance(case, dict)] != [f"H{index:02d}" for index in range(1, 7)]:
        errors.append("independent review evidence must contain H01 through H06 in order")
    for case in cases if isinstance(cases, list) else []:
        if not isinstance(case, dict) or case.get("combined") not in {"PASS", "CHANGES_REQUIRED", "BLOCKED"}:
            errors.append(f"invalid independent review verdict: {case}")
    if isinstance(evidence, dict) and evidence.get("candidate_revision") != review.get("candidate_revision"):
        errors.append("review candidate revision does not match native evidence candidate revision")
    if isinstance(evaluation, dict) and evaluation.get("candidate_revision") != review.get("candidate_revision"):
        errors.append("review candidate revision does not match evaluation candidate revision")
    if isinstance(workflow, dict) and workflow.get("candidate_revision") != review.get("candidate_revision"):
        errors.append("review candidate revision does not match workflow candidate revision")
    return errors


def main() -> int:
    errors: list[str] = []
    try:
        registry = load_json(REGISTRY_PATH)
        evidence = load_json(ROOT / "docs/agent-infrastructure/evidence/native-capability-audit.json")
        evaluation = load_json(ROOT / "docs/agent-infrastructure/evaluation-manifest.json")
        activation = load_json(ROOT / "docs/agent-infrastructure/activation-readiness.json")
        review = load_json(ROOT / "docs/agent-infrastructure/evidence/independent-review.json")
        workflow = load_json(ROOT / "docs/agent-infrastructure/evidence/workflow-evaluation.json")
    except (OSError, json.JSONDecodeError, ValueError) as error:
        print(f"invalid infrastructure record: {error}", file=sys.stderr)
        return 1
    errors.extend(validate_registry(registry))
    errors.extend(validate_examples())
    errors.extend(validate_follow_up())
    errors.extend(validate_evidence(evidence, evaluation, activation))
    errors.extend(validate_reviews(review, evidence, evaluation, workflow))
    for required_doc in ("README.md", "AGENTS.md", "docs/agent-infrastructure/governance.md", "docs/agent-infrastructure/contracts.md", "docs/agent-infrastructure/knowledge.md", "docs/agent-infrastructure/permission-matrix.md", "docs/agent-infrastructure/evaluation.md"):
        if not (ROOT / required_doc).is_file():
            errors.append(f"missing required infrastructure document: {required_doc}")
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    registry = registry if isinstance(registry, dict) else {}
    print(f"OK: {len(registry.get('agents', []))} roles, {len(EXPECTED_DECISIONS)} decisions, {len(registry.get('capability_implementation', {}))} capability mappings, and derived activation evidence validated")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
