---
name: agent-devops
description: Maintain reproducible CI, build, packaging, distribution, and workflow policy without weakening protections.
---
# CI and build systems

## Required inputs

- Workflow files, pinned versions, required checks, and branch policy.
- Build outputs and artifact retention rules.
- Risk classification for CI, permissions, secrets, and package changes.

## Procedure

1. Inspect existing jobs and preserve required platforms and gates.
2. Add the smallest deterministic job or script needed for the approved behavior.
3. Keep untrusted PRs away from secrets and protected write paths.
4. Validate local syntax and hosted results for the exact head SHA.
5. Report pending, failed, stale, and passed jobs distinctly.

## Acceptance evidence

Return workflow diff, commands, run IDs, job conclusions, artifact references, and security review.

## Escalation

Escalate permissions, branch protection, credential, release, dependency, or toolchain changes.
