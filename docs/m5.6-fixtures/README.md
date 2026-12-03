# M5.6 synthetic fixture set

This directory is the M56-04 fixture-only input set for the planned
`M56-V-EVIDENCE/v1` contract. It contains nine positive F09 cases, eleven
negative F09 cases, and two auxiliary cases covering missing provenance hash
fields and unavailable evidence.

Every fixture is synthetic. Its provenance records `candidateSourceSha` as
`not-produced`, marks artifact hashes as symbolic-only, omits the containing
documentation SHA, and records `validatorStatus: not-run`. No fixture is a
runtime, benchmark, distribution, or hosted-CI result.

`expected-outcomes.json` is the coverage index. Each negative case has its own
file and one isolated mutation of a valid shape. Supplied malformed artifacts
expect exit `2` with an `M56-E-*` rejection code. The auxiliary artifact that
cannot be retrieved expects exit `3` with `M56-B-ARTIFACT`; this is separate
from the F09 malformed-artifact cases.

The fixtures preserve the frozen W01–W17 IDs, all twelve S04 observation
tuples, two warmups followed by exactly ten measured trials, legacy keyed-list
12-row/three-sample separation, VAL-08 assertions, W17 distribution
classification, and no-self-SHA provenance. The future validator is absent,
so all outcomes are contract expectations rather than observed executions.
