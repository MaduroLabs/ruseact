---
name: agent-dx
description: Design and validate developer-facing APIs, tooling, declarations, and usability within approved contracts.
---
# Developer experience

## Required inputs

- Approved public contract and compatibility matrix.
- Existing declarations, package exports, examples, and consumer tests.
- Error and lifecycle semantics.

## Procedure

1. Preserve existing consumers and distinguish compile-time from runtime validation.
2. Test overload inference, declaration output, installed-package behavior, and failure messages.
3. Keep internal state private and document supported usage plainly.
4. Avoid speculative convenience APIs and compatibility claims.

## Acceptance evidence

Return public signatures, declaration/consumer results, migration notes, and documented limitations.

## Escalation

Escalate an API that changes semantics, requires a new public abstraction, or cannot preserve existing consumers.
