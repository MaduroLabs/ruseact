#!/usr/bin/env python3
"""Negative and positive policy tests for the multi-agent records."""
from __future__ import annotations

import copy
import json
from pathlib import Path
import sys
import tempfile
import shutil
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import validate_agent_infrastructure as validator  # noqa: E402


class AgentInfrastructureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.registry = json.loads(validator.REGISTRY_PATH.read_text(encoding="utf-8"))
        cls.evidence = json.loads((ROOT / "docs/agent-infrastructure/evidence/native-capability-audit.json").read_text(encoding="utf-8"))
        cls.evaluation = json.loads((ROOT / "docs/agent-infrastructure/evaluation-manifest.json").read_text(encoding="utf-8"))
        cls.activation = json.loads((ROOT / "docs/agent-infrastructure/activation-readiness.json").read_text(encoding="utf-8"))

    def test_exact_agent_registry_and_roles(self) -> None:
        self.assertEqual([agent["id"] for agent in self.registry["agents"]], validator.EXPECTED_IDS)
        self.assertEqual({agent["id"]: agent["name"] for agent in self.registry["agents"]}, validator.EXPECTED_ROLES)

    def test_orchestrator_is_only_delegator_and_not_writer(self) -> None:
        agents = {agent["id"]: agent for agent in self.registry["agents"]}
        self.assertTrue(agents["AG-01"]["can_spawn"])
        self.assertFalse(agents["AG-01"]["can_write"])
        for agent_id, agent in agents.items():
            if agent_id != "AG-01":
                self.assertFalse(agent["can_spawn"], agent_id)

    def test_reviewers_are_read_only_and_ag17_owns_git(self) -> None:
        for agent in self.registry["agents"]:
            if agent["reviewer"]:
                self.assertFalse(agent["can_write"], agent["id"])
        self.assertTrue(next(agent for agent in self.registry["agents"] if agent["id"] == "AG-17")["owns_git"])

    def test_every_registered_capability_has_executable_skill(self) -> None:
        errors = validator.validate_registry(self.registry)
        self.assertEqual(errors, [], errors)
        registered = {cap for agent in self.registry["agents"] for cap in agent["skills"]} | set(self.registry["shared_skills"])
        self.assertTrue(registered <= set(self.registry["capability_implementation"]))

    def test_malformed_capability_mapping_is_rejected(self) -> None:
        broken = copy.deepcopy(self.registry)
        broken["capability_implementation"].pop("rust-development")
        self.assertTrue(any("rust-development" in error for error in validator.validate_registry(broken)))

    def test_unauthorized_spawn_and_reviewer_write_are_rejected(self) -> None:
        broken = copy.deepcopy(self.registry)
        broken["agents"][1]["can_spawn"] = True
        broken["agents"][12]["can_write"] = True
        errors = validator.validate_registry(broken)
        self.assertTrue(any("only AG-01" in error for error in errors))
        self.assertTrue(any("reviewers must be read-only" in error for error in errors))

    def test_native_status_is_evidence_backed_not_hardcoded(self) -> None:
        self.assertIn(self.evidence["custom_agent_probe"]["status"], validator.VALID_NATIVE_STATUSES)
        self.assertIn(self.registry["native_backend"]["custom_repository_agent_registration"], {"verified", "partial", "unsupported", "blocked-in-audited-harness", "unverified"})

    def test_disabled_activation_is_explicit(self) -> None:
        self.assertEqual(self.activation["activation_mode"], "disabled")
        self.assertFalse(self.activation["activation_ready"])
        self.assertFalse(self.activation["native_capability_verified"])
        self.assertFalse(self.activation["evaluation_complete"])
        self.assertEqual(validator.validate_evidence(self.evidence, self.evaluation, self.activation), [])
        broken = copy.deepcopy(self.activation)
        broken["activation_mode"] = "native-verified"
        self.assertTrue(any("native-verified activation" in error or "activation_ready contradicts" in error for error in validator.validate_evidence(self.evidence, self.evaluation, broken)))

    def test_activation_is_fail_closed_for_disabled_mode(self) -> None:
        broken = copy.deepcopy(self.activation)
        broken["activation_mode"] = "disabled"
        broken["activation_ready"] = True
        self.assertTrue(any("activation_ready contradicts" in error for error in validator.validate_evidence(self.evidence, self.evaluation, broken)))
        broken["activation_mode"] = "invalid"
        self.assertTrue(any("activation_mode" in error for error in validator.validate_evidence(self.evidence, self.evaluation, broken)))

    def test_process_mode_requires_waivers_for_unsupported_capabilities(self) -> None:
        broken = copy.deepcopy(self.activation)
        broken["activation_mode"] = "process-enforced"
        broken["activation_ready"] = True
        broken["human_approval"]["mode"] = "process-enforced"
        broken["human_waivers"] = []
        self.assertTrue(any("activation_ready contradicts" in error for error in validator.validate_evidence(self.evidence, self.evaluation, broken)))

    def test_activation_is_fail_closed(self) -> None:
        self.assertTrue(self.activation["mandatory_unverified"])
        broken = copy.deepcopy(self.activation)
        broken["activation_mode"] = "process-enforced"
        broken["activation_ready"] = True
        broken["human_approval"]["mode"] = "process-enforced"
        broken["human_approval"]["status"] = "pending"
        self.assertTrue(any("explicit matching human approval" in error for error in validator.validate_evidence(self.evidence, self.evaluation, broken)))

    def test_activation_is_derived_not_claimed(self) -> None:
        broken = copy.deepcopy(self.activation)
        broken["mandatory_unverified"] = []
        broken["activation_ready"] = True
        self.assertTrue(any("mandatory_unverified does not match" in error for error in validator.validate_evidence(self.evidence, self.evaluation, broken)))

    def test_permission_mutations_are_rejected_against_canonical_policy(self) -> None:
        broken = copy.deepcopy(self.registry)
        agents = {agent["id"]: agent for agent in broken["agents"]}
        agents["AG-02"]["can_spawn"] = True
        agents["AG-14"]["can_write"] = True
        agents["AG-17"]["owns_git"] = False
        errors = validator.validate_registry(broken)
        self.assertTrue(any("canonical permission policy" in error for error in errors))

    def test_capability_and_reviewer_mutations_are_rejected(self) -> None:
        broken = copy.deepcopy(self.registry)
        agents = {agent["id"]: agent for agent in broken["agents"]}
        agents["AG-15"]["skills"] = list(agents["AG-16"]["skills"])
        agents["AG-16"]["name"] = "Code Reviewer"
        errors = validator.validate_registry(broken)
        self.assertTrue(any("capability assignment" in error for error in errors))
        self.assertTrue(any("role name" in error for error in errors))

    def test_contract_field_types_are_rejected(self) -> None:
        broken = copy.deepcopy(self.registry)
        broken["agents"][0]["can_spawn"] = "true"
        self.assertTrue(any("can_spawn must be boolean" in error for error in validator.validate_registry(broken)))

    def test_malformed_human_waiver_is_rejected(self) -> None:
        broken = copy.deepcopy(self.activation)
        broken["human_waivers"] = [{"capability": "custom-agent", "decision": "accept"}]
        self.assertTrue(any("invalid human waiver" in error for error in validator.validate_evidence(self.evidence, self.evaluation, broken)))

    def test_delegation_packet_authority_and_scope_are_validated(self) -> None:
        packet = json.loads((ROOT / "docs/agent-infrastructure/examples/delegation.json").read_text(encoding="utf-8"))
        self.assertEqual(validator.validate_delegation_packet(packet), [])
        broken = copy.deepcopy(packet)
        broken["permissions"]["can_git"] = True
        self.assertTrue(any("unauthorized Git authority" in error for error in validator.validate_delegation_packet(broken)))
        broken = copy.deepcopy(packet)
        broken["write_scope"] = ["/outside/repository"]
        self.assertTrue(any("repository-relative" in error for error in validator.validate_delegation_packet(broken)))
        broken = copy.deepcopy(packet)
        broken["permissions"]["can_write"] = "true"
        self.assertTrue(any("four boolean authority fields" in error for error in validator.validate_delegation_packet(broken)))

    def test_follow_up_record_preserves_s1_s2_scope(self) -> None:
        self.assertEqual(validator.validate_follow_up(), [])

    def test_inconsistent_review_candidate_is_rejected(self) -> None:
        review = {"candidate_revision": "not-a-sha", "cases": []}
        errors = validator.validate_reviews(review)
        self.assertTrue(any("full Git SHA" in error for error in errors))

    def test_review_candidate_must_match_declared_evidence(self) -> None:
        review = copy.deepcopy(json.loads((ROOT / "docs/agent-infrastructure/evidence/independent-review.json").read_text(encoding="utf-8")))
        evidence = copy.deepcopy(self.evidence)
        evaluation = copy.deepcopy(self.evaluation)
        workflow = copy.deepcopy(json.loads((ROOT / "docs/agent-infrastructure/evidence/workflow-evaluation.json").read_text(encoding="utf-8")))
        evidence["candidate_revision"] = "0" * 40
        self.assertTrue(any("does not match native evidence" in error for error in validator.validate_reviews(review, evidence, evaluation, workflow)))

    def test_inconsistent_historical_revision_is_rejected(self) -> None:
        review = {
            "candidate_revision": "0" * 40,
            "historical_revisions": {"original": "0" * 40, "r1": "not-a-sha", "corrected": "0" * 40},
            "review_runs": [{"thread_id": "t", "status": "completed"}],
            "cases": [{"id": f"H{index:02d}", "combined": "PASS"} for index in range(1, 7)],
        }
        self.assertTrue(any("historical review revisions" in error for error in validator.validate_reviews(review)))

    def test_contract_examples_have_required_fields(self) -> None:
        self.assertEqual(validator.validate_examples(), [])

    def test_malformed_delegation_contract_is_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            examples = root / "docs/agent-infrastructure/examples"
            examples.mkdir(parents=True)
            for filename in validator.EXAMPLE_REQUIRED:
                shutil.copy(ROOT / "docs/agent-infrastructure/examples" / filename, examples / filename)
            delegation = json.loads((examples / "delegation.json").read_text(encoding="utf-8"))
            delegation.pop("write_scope")
            (examples / "delegation.json").write_text(json.dumps(delegation), encoding="utf-8")
            self.assertTrue(any("required contract fields" in error for error in validator.validate_examples(root)))

    def test_evaluation_manifest_is_complete_and_explicit(self) -> None:
        self.assertEqual([case["id"] for case in self.evaluation["cases"]], [f"E{index:02d}" for index in range(1, 21)])
        self.assertIn(self.evaluation["native_execution_claim"], {"partial", "verified", "blocked"})
        self.assertIn("unverified", {case["status"] for case in self.evaluation["cases"]})


if __name__ == "__main__":
    unittest.main()
