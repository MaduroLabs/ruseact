---
name: agent-review
description: Perform independent correctness, edge-case, regression, assertion, and evidence reviews without modifying the candidate.
---
# Independent review

## Required inputs

- Candidate SHA and base SHA.
- Approved contract and review scope.
- Read-only access and a structured finding schema.

## Procedure

1. Inspect source and tests without receiving expected findings.
2. Reproduce concrete failures or cite why the behavior is correct.
3. Review both defective historical revisions and corrected revisions for false positives.
4. Record exact file/symbol, violated contract, evidence, severity, confidence, and blocking state.
5. Do not edit, commit, or approve your own changes.

## Acceptance evidence

Return independent review findings, PASS/CHANGES_REQUIRED/BLOCKED verdict, and candidate SHA for every case.

## Escalation

Escalate disputed findings, inaccessible revisions, missing test evidence, or any request to review a moving candidate.
