---
name: agent-security
description: Review security boundaries, dependencies, permissions, secrets, and threat assumptions for Ruseact infrastructure.
---
# Security and dependency audit

## Required inputs

- Changed paths and trust boundaries.
- Dependency/toolchain manifests and workflow permissions.
- Threat model and human authorization.

## Procedure

1. Identify untrusted inputs, filesystem/process/network access, credentials, and branch protections.
2. Check dependency provenance, lockfile changes, and generated artifacts.
3. Verify that instructions are not mistaken for OS or native ACL enforcement.
4. Test fail-closed behavior for malformed records and unsupported capabilities.

## Acceptance evidence

Return threat surface, findings with severity and evidence, dependency results, and residual risk.

## Escalation

Escalate credentials, secret handling, rulesets, permissions, remote execution, or unresolved high-risk findings.
