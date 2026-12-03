# Permission and enforcement matrix

| Boundary | Repository record | Native enforcement evidence | Status |
| --- | --- | --- | --- |
| Main Codex invokes AG-01 | D02, role descriptors | `multi_agent_v1__spawn_agent` executed | verified for this evaluation |
| AG-01 generic role-context delegation | D03, D19, task packets | AG-02, AG-12, AG-15, and AG-17 child completion observed | native child execution; role ACLs remain unavailable |
| Only AG-01 delegates | D03, role descriptors, task packets | AG-01 delegated two bounded tasks | prompt/process enforced |
| AG-01 is pure | D05, AG-01 descriptor | read-only evaluation report | prompt/process enforced |
| Task-scoped writes | D06, packet fields | no native per-agent write ACL exposed | prompt/process enforced |
| Reviewer read-only | D11, reviewer descriptors | no native reviewer permission mode exposed | prompt/process enforced |
| Worktree isolation | D07 | Codex feature `worktrees` is stable | native capability available |
| AG-17 Git ownership | D17, descriptor, workflow skill | no role-specific Git ACL exposed | prompt/process enforced |
| Manual merge | AGENTS.md, workflow, rulesets | repository protected workflow and existing tests | repository-enforced gate |
| Skills | `.agents/skills/**` | `validate_skills.py` and native skill loading convention | repository/native skill path |
| Context persistence | L1–L4 records and checkpoints | repository files and task reports | repository-enforced procedure |
| Project custom-agent dispatch | official `.codex/agents/*.toml` contract | 0.160.0 named-agent probe did not dispatch | blocked in audited harness |

No row marked prompt/process enforced may be described as a sandbox or
operating-system permission. A future Codex capability audit must update this
matrix if named-agent dispatch or native enforcement becomes available. A TOML
instruction is never treated as a separate sandbox or ACL.

The current activation mode is `disabled`, so the role-context path is not
mandatory and Main Codex owns the task directly. The matrix records preserved
capabilities and historical evidence; it does not authorize sub-agent use.
With explicit human opt-in, the generic role-context path may be used under
typed packets, canonical validation, and protected Git workflow, but it does
not provide native ACLs or qualify as `native-verified` activation. External
ChatGPT review and human approval remain required.
