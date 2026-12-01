#!/usr/bin/env python3
"""Deterministic policy tests for the multi-agent engineering records."""
from __future__ import annotations

import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import validate_agent_infrastructure as validator  # noqa: E402


class AgentInfrastructureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.registry = json.loads(validator.REGISTRY_PATH.read_text(encoding="utf-8"))

    def test_exact_agent_registry(self) -> None:
        self.assertEqual(
            [agent["id"] for agent in self.registry["agents"]],
            validator.EXPECTED_IDS,
        )

    def test_orchestrator_is_pure_and_only_delegator(self) -> None:
        agents = {agent["id"]: agent for agent in self.registry["agents"]}
        self.assertTrue(agents["AG-01"]["can_spawn"])
        self.assertFalse(agents["AG-01"]["can_write"])
        for agent_id, agent in agents.items():
            if agent_id != "AG-01":
                self.assertFalse(agent["can_spawn"], agent_id)

    def test_reviewers_are_read_only(self) -> None:
        for agent in self.registry["agents"]:
            if agent["reviewer"]:
                self.assertFalse(agent["can_write"], agent["id"])

    def test_shared_skills_are_complete(self) -> None:
        self.assertEqual(set(self.registry["shared_skills"]), validator.EXPECTED_SHARED)

    def test_native_limitations_are_explicit(self) -> None:
        backend = self.registry["native_backend"]
        self.assertEqual(backend["custom_repository_agent_registration"], "unsupported")
        self.assertEqual(backend["permission_enforcement"], "mixed")

    def test_contract_examples_have_required_fields(self) -> None:
        for filename, required in validator.EXAMPLE_REQUIRED.items():
            value = json.loads(
                (ROOT / "docs/agent-infrastructure/examples" / filename).read_text(encoding="utf-8")
            )
            self.assertTrue(required.issubset(value), filename)

    def test_evaluation_manifest_is_complete_and_fail_closed(self) -> None:
        manifest = json.loads(
            (ROOT / "docs/agent-infrastructure/evaluation-manifest.json").read_text(encoding="utf-8")
        )
        self.assertEqual([case["id"] for case in manifest["cases"]], [f"E{index:02d}" for index in range(1, 21)])
        self.assertEqual(manifest["native_execution_claim"], "partial")
        self.assertIn("unverified", {case["status"] for case in manifest["cases"]})


if __name__ == "__main__":
    unittest.main()
