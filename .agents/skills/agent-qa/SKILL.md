---
name: agent-qa
description: Design deterministic tests, regression fixtures, fault injection, and executable bug reproductions.
---
# QA and regression testing

## Required inputs

- Expected behavior and failure contract.
- Candidate revision and reproducible environment.
- Assertion-integrity and isolation requirements.

## Procedure

1. Create focused fixtures for each accepted scenario and negative case.
2. Keep callback assertions outside intentionally caught isolation boundaries.
3. Test lifecycle, malformed input, cross-instance, repeated, and cleanup paths.
4. Capture exact commands and distinguish blocked from passing tests.
5. Preserve historical reproductions when a production contract changes.

## Acceptance evidence

Return test names, counts, command output, failure reproduction, and coverage gaps.

## Escalation

Escalate nondeterminism, unbounded tests, missing observability, or a failure that needs a production contract change.
