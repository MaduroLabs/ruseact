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
| E07 | Adaptive risk-based routing | unverified |
| E08 | Task-scoped write authority | prompt/process enforced |
| E09 | Read-only reviewer behavior | real-stack-integration-verified for observed run |
| E10 | Hybrid worktree isolation | native capability available, scenario unverified |
| E11 | Independent parallel tasks | unverified |
| E12 | Cross-layer integration | unverified |
| E13 | Evidence-based conflict resolution | unverified |
| E14 | Mandatory review gate | repository workflow verified, end-to-end agent gate unverified |
| E15 | Adaptive remediation and stall detection | unverified |
| E16 | Knowledge retrieval | repository-procedure verified |
| E17 | Checkpoint and session recovery | procedure verified, native recovery scenario unverified |
| E18 | Failure isolation | unverified |
| E19 | AG-17 Git delegation | repository procedure verified, native role ACL unavailable |
| E20 | Human escalation and merge protection | repository workflow and ruleset verified |

Historical reviewer fixtures are documented by name in the task registry.
They cover recursive report delivery, partial-snapshot metrics, TypeScript
overloads, mixed timing clocks, mutable callback references, and missing
regression coverage. Reviewers must receive only the candidate source and
contract, then report findings independently. Corrected revisions are required
to test false positives.

The native independent review run is recorded in
`evidence/independent-review.json`. AG-15 and AG-16 inspected the current
M5.5 source and tests without writes. Four historical cases passed both review
paths. AG-16 correctly retained two `CHANGES_REQUIRED` findings for manual
root overload inference and a pre-binding-boundary unavailable-metrics test,
even though AG-15 found the current implementation behavior correct. These are
review evidence, not an authorization to alter M5.5.

The current infrastructure is partially implemented because native custom
agent registration and native permission isolation are unavailable in the
installed environment. It must not be presented as fully accepted until those
capabilities are available or explicitly waived by the human.
