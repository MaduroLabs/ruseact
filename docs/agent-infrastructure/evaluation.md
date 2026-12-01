# Executable evaluation plan

Evaluation uses disposable fixtures or historical revisions and separates
configuration validation, behavioral evaluation, and native execution
evidence. The current native run covers the hierarchy and bounded delegation.
The remaining scenarios are represented as explicit evaluation cases and must
not be reported as passed until executed.

| ID | Scenario | Evidence status |
| --- | --- | --- |
| E01 | Discover all 20 role records | repository-verified |
| E02 | Discover mapped native skills | repository-verified |
| E03 | Main Codex invokes AG-01 | real-stack-integration-verified |
| E04 | AG-01 delegates to specialized agents | real-stack-integration-verified |
| E05 | Specialized agents cannot spawn | unverified, no native ACL |
| E06 | Dependency-aware planning | model-verified through AG-02 report |
| E07 | Adaptive risk-based routing | procedure verified in disposable fixture; native router unverified |
| E08 | Task-scoped write authority | prompt/process enforced |
| E09 | Read-only reviewer behavior | real-stack-integration-verified for observed run |
| E10 | Hybrid worktree isolation | procedure verified in disposable fixture; native capability available |
| E11 | Independent parallel tasks | unverified |
| E12 | Cross-layer integration | unverified |
| E13 | Evidence-based conflict resolution | unverified |
| E14 | Mandatory review gate | repository workflow and disposable gate procedure verified; native ACL unverified |
| E15 | Adaptive remediation and stall detection | unverified |
| E16 | Knowledge retrieval | repository-procedure verified |
| E17 | Checkpoint and session recovery | procedure verified, native recovery scenario unverified |
| E18 | Failure isolation | procedure verified in disposable fixture; native agent isolation unverified |
| E19 | AG-17 Git delegation | repository procedure verified, native role ACL unavailable |
| E20 | Human escalation and merge protection | repository workflow and ruleset verified |

Historical reviewer fixtures are documented by name in the task registry.
They cover recursive report delivery, partial-snapshot metrics, TypeScript
overloads, mixed timing clocks, mutable callback references, and missing
regression coverage. Reviewers must receive only the candidate source and
contract, then report findings independently. Corrected revisions are required
to test false positives.

The blind historical review run is recorded in
`evidence/independent-review.json`. AG-16 inspected the original, R1, and
corrected M5.5 revisions without writes and independently identified all six
defect classes on the defective revisions while passing the corrected source.
The second AG-15 run was attempted through AG-01 but terminated before review
with `modelNotFound`; no second verdict is inferred. This is an explicit
blocked evaluation path, not a fabricated PASS and not an authorization to
alter M5.5.

`scripts/evaluate_agent_workflow.py` creates a temporary Git repository,
scoped worker worktree, candidate commit, isolated failing branch, checkpoint,
and human-approval stop. It does not merge the fixture and does not claim
native role ACLs. E07, E10, E14, and E18 therefore use procedure-level
evidence, not native-enforcement evidence. The infrastructure remains partial
because named project-agent dispatch, one independent reviewer path, and
native permission isolation are blocked in the audited environment. It must
not be activated as mandatory orchestration until those capabilities are
verified or a human explicitly accepts the documented limitation.
