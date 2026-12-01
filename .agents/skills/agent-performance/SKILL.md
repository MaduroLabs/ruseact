---
name: agent-performance
description: Design reproducible Ruseact benchmarks, profile bottlenecks, and constrain optimizations to measured evidence.
---
# Performance and benchmarks

## Required inputs

- Equivalent workload definitions and baseline SHA.
- Pinned toolchain, environment, warmup, sample, and integrity rules.
- Existing benchmark artifacts and thresholds.

## Procedure

1. Preserve scenario names, integrity gates, and comparable workloads.
2. Record source SHA, host, runtime versions, warmup, sample count, and raw failure causes.
3. Validate that operations succeed before accepting measurements.
4. Distinguish calibration variance, infrastructure failure, and regression.
5. Propose optimizations only after profiling and rerun unchanged gates.

## Acceptance evidence

Return reproducible commands, artifact IDs, valid-row counts, failure rows, and a conclusion that does not overclaim performance.

## Escalation

Escalate any request to remove scenarios, weaken thresholds, or publish results from non-equivalent workloads.
