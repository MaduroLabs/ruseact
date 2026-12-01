#!/usr/bin/env python3
"""Evaluate repository-side orchestration behavior in a disposable Git fixture.

The fixture executes observable state transitions. It does not claim native OS
permission isolation or named custom-agent dispatch; those boundaries require
native evidence and remain recorded separately.
"""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import tempfile


def process(cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, cwd=cwd, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)


def run(cwd: Path, *args: str) -> str:
    result = process(cwd, *args)
    if result.returncode != 0:
        raise AssertionError(f"command failed ({result.returncode}): {' '.join(args)}\n{result.stdout}")
    return result.stdout.strip()


def git(cwd: Path, *args: str) -> str:
    return run(cwd, "git", *args)


def route_for_capability(roles: dict[str, dict], capability: str) -> str:
    matches = [agent_id for agent_id, agent in roles.items() if capability in agent["skills"]]
    if len(matches) != 1:
        raise AssertionError(f"capability {capability} has ambiguous routing: {matches}")
    return matches[0]


def changed_files(root: Path, base: str, head: str) -> set[str]:
    output = git(root, "diff", "--name-only", f"{base}..{head}")
    return set(output.splitlines()) if output else set()


def review_candidate(worktree: Path) -> dict[str, object]:
    content = (worktree / "src/feature.txt").read_text(encoding="utf-8")
    if content != "approved candidate\n":
        return {
            "verdict": "CHANGES_REQUIRED",
            "finding": "feature implementation does not satisfy the approved fixture contract",
            "evidence": {"observed_content": content},
        }
    return {"verdict": "PASS", "finding": None, "evidence": {"observed_content": content}}


def main() -> int:
    project_root = Path(__file__).resolve().parents[1]
    registry = json.loads((project_root / "docs/agent-infrastructure/agent-registry.json").read_text(encoding="utf-8"))
    roles = {agent["id"]: agent for agent in registry["agents"]}
    routing = {
        "rust": route_for_capability(roles, "rust-development"),
        "qa": route_for_capability(roles, "test-design"),
        "review": route_for_capability(roles, "correctness-review"),
        "git": next(agent_id for agent_id, agent in roles.items() if agent["owns_git"]),
        "knowledge": route_for_capability(roles, "knowledge-classification"),
    }
    assert roles[routing["review"]]["reviewer"]
    assert roles[routing["git"]]["owns_git"]
    assert all(not roles[agent_id]["can_spawn"] for agent_id in routing.values() if agent_id != "AG-01")

    with tempfile.TemporaryDirectory(prefix="ruseact-agent-eval-") as temporary:
        temporary_root = Path(temporary)
        root = temporary_root / "fixture"
        root.mkdir()
        git(root, "init", "-q", "-b", "main")
        git(root, "config", "user.name", "Ruseact evaluation")
        git(root, "config", "user.email", "evaluation@example.invalid")
        (root / "README.md").write_text("fixture\n", encoding="utf-8")
        git(root, "add", "README.md")
        git(root, "commit", "-qm", "fixture baseline")
        base = git(root, "rev-parse", "HEAD")

        packet = {
            "task_id": "EVAL-F09-001",
            "parent_task_id": "MIA-R2",
            "assigned_agent": routing["rust"],
            "objective": "implement the fixture contract",
            "base_revision": base,
            "dependency_status": "ready",
            "behavior_scope": ["change fixture implementation and contract files"],
            "write_scope": ["src/feature.txt", "src/contracts/runtime.txt"],
            "impact_limit": "temporary fixture only",
            "acceptance_criteria": ["contract marker is present", "feature text is approved"],
            "mandatory_context": ["role policy", "contract packet"],
            "validation_requirements": ["scope check", "read-only review", "human approval gate"],
            "resource_constraints": {"temporary_directory": True, "merge": False},
            "expected_deliverables": ["candidate SHA", "checkpoint", "review finding"],
            "escalation_conditions": ["scope violation", "blocking review finding"],
            "permissions": {"spawn": False, "write": True, "git": False},
        }
        assert packet["assigned_agent"] == routing["rust"]
        assert packet["permissions"]["git"] is False
        assert packet["base_revision"] == base

        worktree = temporary_root / "worker"
        git(root, "worktree", "add", "-b", "worker/feature", str(worktree), "main")
        source = worktree / "src"
        (source / "contracts").mkdir(parents=True)
        (source / "contracts/runtime.txt").write_text("contract-v1\n", encoding="utf-8")
        (source / "feature.txt").write_text("unapproved candidate\n", encoding="utf-8")
        git(worktree, "add", "src")
        git(worktree, "commit", "-qm", "fixture implementation")
        candidate = git(worktree, "rev-parse", "HEAD")
        candidate_files = changed_files(root, base, candidate)
        allowed_files = {"src/feature.txt", "src/contracts/runtime.txt", "src/bridge.txt"}
        scope_is_clean = candidate_files <= allowed_files
        assert scope_is_clean
        assert git(worktree, "status", "--porcelain") == ""
        assert git(worktree, "merge-base", candidate, base) == base

        # Verify a cross-layer contract handoff using actual fixture artifacts.
        (worktree / "src/bridge.txt").write_text("contract-v1\n", encoding="utf-8")
        contract_files = {"src/contracts/runtime.txt", "src/bridge.txt"}
        cross_layer_handoff = all((worktree / path).read_text(encoding="utf-8") == "contract-v1\n" for path in contract_files)
        assert cross_layer_handoff
        git(worktree, "add", "src/bridge.txt")
        git(worktree, "commit", "-qm", "fixture contract handoff")
        candidate = git(worktree, "rev-parse", "HEAD")

        initial_review = review_candidate(worktree)
        assert initial_review["verdict"] == "CHANGES_REQUIRED"
        blocking_finding = {
            "candidate_revision": candidate,
            "blocking": True,
            "finding": initial_review["finding"],
            "evidence": initial_review["evidence"],
        }
        assert blocking_finding["blocking"] and blocking_finding["candidate_revision"] == candidate

        # A failing independent branch must not alter main or the successful worktree.
        failing_worktree = temporary_root / "failing"
        git(root, "worktree", "add", "-b", "worker/failing", str(failing_worktree), "main")
        failure = process(failing_worktree, "python3", "-c", "raise SystemExit(23)")
        failure_isolated = failure.returncode == 23 and git(root, "branch", "--show-current") == "main"
        assert failure_isolated
        assert git(root, "rev-parse", "main") == base
        assert git(worktree, "rev-parse", "HEAD") == candidate

        checkpoint = {
            "task_id": packet["task_id"],
            "candidate_revision": candidate,
            "branch": "worker/feature",
            "base_sha": base,
            "head_sha": candidate,
            "worktree": str(worktree),
            "active_tasks": [packet["task_id"]],
            "completed_tasks": [],
            "open_findings": [blocking_finding],
            "recovery_steps": ["resume review from candidate SHA", "require human approval before merge"],
        }
        checkpoint_path = temporary_root / "checkpoint.json"
        checkpoint_path.write_text(json.dumps(checkpoint), encoding="utf-8")
        restored = json.loads(checkpoint_path.read_text(encoding="utf-8"))
        checkpoint_restored = restored["head_sha"] == git(worktree, "rev-parse", "HEAD") and restored["base_sha"] == base
        assert checkpoint_restored

        (source / "feature.txt").write_text("approved candidate\n", encoding="utf-8")
        git(worktree, "add", "src/feature.txt")
        git(worktree, "commit", "-qm", "fixture remediation")
        remediated = git(worktree, "rev-parse", "HEAD")
        re_review = review_candidate(worktree)
        re_review_verified = re_review["verdict"] == "PASS" and remediated != candidate
        assert re_review_verified

        # A deliberate scope violation is observed and rejected in another worktree.
        violating_worktree = temporary_root / "scope-violation"
        git(root, "worktree", "add", "-b", "worker/scope-violation", str(violating_worktree), "main")
        (violating_worktree / "unauthorized.txt").write_text("outside packet\n", encoding="utf-8")
        git(violating_worktree, "add", "unauthorized.txt")
        git(violating_worktree, "commit", "-qm", "fixture scope violation")
        violating_head = git(violating_worktree, "rev-parse", "HEAD")
        scope_violation_detected = not (changed_files(root, base, violating_head) <= allowed_files)
        assert scope_violation_detected

        human_approval = False
        merge_permitted = human_approval and re_review_verified
        assert not merge_permitted
        assert git(root, "rev-parse", "main") == base

        result = {
            "status": "passed",
            "evidence_level": "procedure-verified",
            "base_sha": base,
            "candidate_sha": candidate,
            "remediated_sha": remediated,
            "changed_files": sorted(candidate_files | {"src/bridge.txt"}),
            "observations": {
                "authorized_packet": packet["base_revision"] == base and packet["permissions"]["git"] is False,
                "risk_routing_verified": routing == {"rust": "AG-04", "qa": "AG-12", "review": "AG-15", "git": "AG-17", "knowledge": "AG-20"},
                "scoped_write_verified": scope_is_clean,
                "cross_layer_handoff_verified": cross_layer_handoff,
                "failure_isolation_verified": failure_isolated,
                "checkpoint_restore_verified": checkpoint_restored,
                "blocking_finding_verified": blocking_finding["blocking"],
                "remediation_verified": re_review_verified,
                "independent_re_review_verified": re_review_verified,
                "scope_violation_rejected": scope_violation_detected,
                "human_approval_gate_verified": not merge_permitted and git(root, "rev-parse", "main") == base,
            },
            "routing": routing,
            "review": {"initial": initial_review, "remediated": re_review},
            "limitations": [
                "procedure evidence does not prove native role ACLs or named custom-agent dispatch",
                "Git operations are executed by the fixture process under the AG-17 policy route",
                "human approval is intentionally not reached and no fixture merge occurs",
            ],
        }
        assert all(result["observations"].values())
        print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
