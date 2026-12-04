# M5.6 synthetic fixture set

This directory is the M56-04 synthetic input set for the implemented
`M56-V-EVIDENCE/v1` contract. It contains nine positive F09 cases, eleven
negative F09 cases, and two auxiliary cases covering missing provenance hash
fields and unavailable evidence.

Every fixture is synthetic. Its provenance records `candidateSourceSha` as
`not-produced`, marks artifact hashes as symbolic-only, omits the containing
documentation SHA, and records `validatorStatus: not-run`. No fixture is a
runtime, benchmark, distribution, or hosted-CI result.

`expected-outcomes.json` is the coverage index and independent assertion oracle
for the focused test. Each negative case has its own file and one isolated
mutation of a valid shape. Supplied malformed artifacts produce exit `2` with
an `M56-E-*` rejection code. The auxiliary artifact that cannot be retrieved
produces exit `3` with `M56-B-ARTIFACT`; this is separate from the F09
malformed-artifact cases.

The fixtures preserve the frozen W01–W17 IDs, all twelve S04 observation
tuples, two warmups followed by exactly ten measured trials, legacy keyed-list
12-row/three-sample separation, VAL-08 assertions, W17 distribution
classification, no-self-SHA provenance, and the frozen W08/W09 odd/even
interleaving with matching comparison-group, fixture-tuple, and reset metadata
(without requiring W14-W16 triad metadata). Run
`node scripts/test_m56_evidence.mjs` to validate every fixture through the
validator and independently assert its expected outcome and exit. These are
synthetic contract results only; the focused test also checks one benign
in-repository artifact path against its real SHA-256 content and keeps that
probe explicitly synthetic. No candidate runtime or benchmark evidence is
produced.
