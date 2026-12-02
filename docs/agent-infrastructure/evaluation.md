# Executable evaluation plan

Evaluation uses disposable fixtures or historical revisions and separates
configuration validation, behavioral evaluation, and native execution
evidence. The current native run covers generic AG-01 delegation and bounded
child execution; role ACLs remain unavailable. The procedure fixture now
executes and checks Git/worktree state transitions rather than assigning
status strings: routing, scoped writes, cross-layer handoff, failure
isolation, checkpoint restore, blocking review, remediation, re-review, scope
rejection, and the no-merge human gate.

| ID | Scenario | Evidence status |
| --- | --- | --- |
| E01 | Discover all 20 role records | repository-verified |
| E02 | Discover mapped native skills | repository-verified |
| E03 | Main Codex invokes AG-01 | real-stack-integration-verified |
| E04 | AG-01 delegates to specialized agents | real-stack-integration-verified |
| E05 | Specialized agents cannot spawn | unverified, no native ACL |
| E06 | Dependency-aware planning | model-verified through AG-02 report |
| E07 | Adaptive risk-based routing | procedure verified from canonical capability routing; native router unverified |
| E08 | Task-scoped write authority | prompt/process enforced |
| E09 | Read-only reviewer behavior | real-stack-integration-verified for observed run |
| E10 | Hybrid worktree isolation | procedure verified with worker, failure, and scope-violation worktrees; native isolation unverified |
| E11 | Independent parallel tasks | unverified |
| E12 | Cross-layer integration | procedure verified with an actual fixture contract handoff |
| E13 | Evidence-based conflict resolution | unverified |
| E14 | Mandatory review gate | repository workflow and disposable gate procedure verified; native ACL unverified |
| E15 | Adaptive remediation and re-review | procedure verified; adaptive stall detection remains unverified |
| E16 | Knowledge retrieval | repository-procedure verified |
| E17 | Checkpoint and session recovery | procedure checkpoint serialization/restoration verified; native recovery unverified |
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
corrected M5.5 revisions without writes and identified the six approved defect
classes. A retry using supported `gpt-6.2-sol` completed AG-15's independent
review and recorded structured O1-O6, R1, and S1-S4 findings. S1/S2 are
preserved as historical findings from the earlier corrected revision. The
human-approved provenance record separately anchors the reviewed corrective
implementation at immutable revision
`f5aecc06b19668a59989a86143d33c6783690998`; prior AG-15 and AG-16
implementation evidence reports PASS for S1, S2, and assertion integrity at
that revision. This documentation correction does not claim a new runtime
review or hosted CI result, and its eventual documentation-candidate SHA is
external provenance rather than a value tracked in these records.

`scripts/evaluate_agent_workflow.py` creates a temporary Git repository,
scoped worker worktree, candidate commit, isolated failing branch, checkpoint,
blocking finding, remediation commit, independent re-review, scope-violation
branch, and human-approval stop. It does not merge the fixture and does not
claim native role ACLs. E07, E10, E12, E14, E15, E17, and E18 therefore use
procedure-level evidence, not native-enforcement evidence. A separate generic
native AG-01 attempt spawned AG-02, AG-12, AG-15, and AG-17; it verified child
completion and read-only outcomes but exposed no native role ACL or isolated
worktree. The infrastructure is currently in the human-approved `disabled`
mode. Historical execution evidence remains evidence of what was tested, but
does not activate mandatory orchestration or internal review gates. Main Codex
owns current tasks directly; sub-agents require explicit human opt-in. A
future `process-enforced` or `native-verified` mode requires a fresh activation
decision and evidence review. None of these records provide native ACLs or
sandbox isolation.
