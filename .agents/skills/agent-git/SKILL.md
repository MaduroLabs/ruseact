---
name: agent-git
description: Execute delegated Git, worktree, pull-request, and CI monitoring operations under protected-branch policy.
---
# GitHub workflow operations

## Required inputs

- Task packet authorizing Git scope and target branch.
- Clean-worktree evidence, base SHA, candidate SHA, and PR target.
- Required checks and manual approval boundary.

## Procedure

1. Inspect status and refs before switching; never reset, force-push, or discard work.
2. Create worktrees/branches from the recorded base and keep independent work isolated.
3. Commit explicit paths, push only feature branches, and create or inspect the PR.
4. Monitor exact-head CI and report stale or pending checks.
5. Stop at manual approval; never merge or enable auto-merge.

## Acceptance evidence

Return commands, branch/worktree state, commit and PR SHAs, CI run IDs, and lifecycle state.

## Escalation

Escalate diverged history, ambiguous PR identity, protected-branch operations, conflicts, or missing permissions.
