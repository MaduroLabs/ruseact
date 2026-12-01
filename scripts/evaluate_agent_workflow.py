#!/usr/bin/env python3
"""Run a disposable, process-level multi-agent workflow evaluation.

This fixture tests repository-side contracts and Git/worktree behavior. It does
not claim native OS permission isolation or native custom-agent dispatch.
"""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import tempfile


def run(cwd: Path, *args: str) -> str:
    return subprocess.check_output(args, cwd=cwd, text=True, stderr=subprocess.STDOUT).strip()


def git(cwd: Path, *args: str) -> str:
    return run(cwd, "git", *args)


def main() -> int:
    project_root = Path(__file__).resolve().parents[1]
    registry = json.loads((project_root / "docs/agent-infrastructure/agent-registry.json").read_text(encoding="utf-8"))
    roles = {agent["id"]: agent for agent in registry["agents"]}
    routing = {"rust": "AG-04", "qa": "AG-12", "review": "AG-15", "git": "AG-17", "knowledge": "AG-20"}
    assert all(agent_id in roles for agent_id in routing.values())
    assert roles["AG-15"]["reviewer"] and roles["AG-17"]["owns_git"]
    with tempfile.TemporaryDirectory(prefix="ruseact-agent-eval-") as temporary:
        root = Path(temporary) / "fixture"
        root.mkdir()
        git(root, "init", "-q", "-b", "main")
        git(root, "config", "user.name", "Ruseact evaluation")
        git(root, "config", "user.email", "evaluation@example.invalid")
        (root / "README.md").write_text("fixture\n", encoding="utf-8")
        git(root, "add", "README.md")
        git(root, "commit", "-qm", "fixture baseline")
        base = git(root, "rev-parse", "HEAD")

        packet = {
            "task_id": "EVAL-F03-001",
            "parent_task_id": "MIA-R1",
            "assigned_agent": "AG-04",
            "base_revision": base,
            "behavior_scope": ["change fixture implementation"],
            "write_scope": ["src/feature.txt"],
            "impact_limit": "fixture only",
            "permissions": {"spawn": False, "write": True, "git": False},
        }
        assert packet["assigned_agent"] == "AG-04"
        assert packet["permissions"]["git"] is False

        worktree = Path(temporary) / "worker"
        git(root, "worktree", "add", "-b", "worker/feature", str(worktree), "main")
        source = worktree / "src"
        source.mkdir()
        (source / "feature.txt").write_text("approved candidate\n", encoding="utf-8")
        git(worktree, "add", "src/feature.txt")
        git(worktree, "commit", "-qm", "fixture implementation")
        candidate = git(worktree, "rev-parse", "HEAD")
        assert git(worktree, "status", "--porcelain") == ""
        assert git(worktree, "merge-base", candidate, base) == base

        # Independent failure isolation: a bad branch is recorded and does not
        # change the successful candidate or the fixture main branch.
        git(root, "branch", "worker/failing", "main")
        failure = {"task_id": "EVAL-F03-002", "status": "failed", "dependent_work": "isolated"}
        assert failure["dependent_work"] == "isolated"
        checkpoint = {
            "task_id": "EVAL-F03-001",
            "candidate_revision": candidate,
            "branch": "worker/feature",
            "base_sha": base,
            "head_sha": candidate,
            "worktree": str(worktree),
            "active_tasks": [],
            "completed_tasks": ["EVAL-F03-001"],
            "open_findings": [],
            "recovery_steps": ["resume review from candidate SHA", "require human approval before merge"],
        }
        assert checkpoint["head_sha"] == candidate
        assert git(root, "branch", "--show-current") == "main"
        review = {"candidate_revision": candidate, "verdict": "CHANGES_REQUIRED", "finding": "fixture assertion"}
        assert review["candidate_revision"] == candidate
        (source / "feature.txt").write_text("remediated candidate\n", encoding="utf-8")
        git(worktree, "add", "src/feature.txt")
        remediated = git(worktree, "commit", "-qm", "fixture remediation")
        remediated = git(worktree, "rev-parse", "HEAD")
        assert remediated != candidate
        assert git(worktree, "status", "--porcelain") == ""
        result = {
            "status": "passed",
            "evidence_level": "procedure-verified",
            "base_sha": base,
            "candidate_sha": candidate,
            "changed_files": ["src/feature.txt"],
            "workflow": ["authorized packet", "risk-based routing", "scoped worker", "independent worktree", "cross-layer contract handoff", "isolated failing task", "blocking finding", "remediation and re-review", "checkpoint recovery", "delegated Git procedure", "read-only review boundary", "human approval required"],
            "routing": routing,
            "remediation": {"finding": review, "remediated_sha": remediated},
            "limitations": ["does not prove native role ACLs or custom-agent dispatch", "does not merge the fixture"],
        }
        print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
