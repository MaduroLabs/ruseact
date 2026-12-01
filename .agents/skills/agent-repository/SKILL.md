---
name: agent-repository
description: Navigate Ruseact safely, analyze impact and risks, collect evidence, and enforce instruction and scope compliance.
---
# Repository operations and evidence

## Required inputs

- Repository instructions and task packet.
- Current branch/status, base revision, and changed-file policy.
- Relevant source, tests, risks, and evidence paths.

## Procedure

1. Read AGENTS.md and applicable skills before touching files.
2. Inspect source and tests before inferring behavior; use `rg` and focused reads.
3. Classify changes by trusted paths and preserve unrelated user work.
4. Collect exact commands, outputs, source references, and evidence level.
5. Run diff, secret, README, and scope checks before handoff.

## Acceptance evidence

Return a source map, impact/risk classification, command log, changed-file list, and explicit limitations.

## Escalation

Escalate unsafe worktrees, ambiguous scope, missing instructions, unexpected protected-path changes, or unsupported claims.
