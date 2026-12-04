# Requirements: Stage 3B, Search Enhancements

Applies to the Stage 3 synthesis engine. Fragment admission, independent whole-circuit verification, provenance mappings, existing hard limits and backward compatibility are preserved.

1. **Fragment profiling.** Each usable recovered fragment is profiled from its verified signature: truth vector, weight, interchangeable inputs, input-to-root depths and source circuit.
2. **Terminal screening.** A fragment whose gates consume the whole gate allowance is skipped when it cannot directly satisfy an output (too many inputs, or a true-row weight no output has). Intermediate fragments are never screened.
3. **Canonical bindings.** Bindings that differ only by swapping interchangeable inputs are enumerated once.
4. **Signature evaluation.** A fragment's response on the agenda is read from its verified signature bits. Results equal simulation; effort accounting is unchanged.
5. **Serial cross-source preference.** At equal cost, a binding that directly consumes a signal produced by a fragment of a different source is tried first. It is a tie preference, not a requirement.
6. **Verified functional influence.** For each output an instance structurally reaches, influence is confirmed only if replacing the instance's root by constant 0 and by constant 1 each changes that output on some input row. Structural reach, surviving ownership and verified influence are reported separately. Recovery-dependent synthesis requires at least one verified influence.
7. **Search policies.** `bounded-optimisation` (default, unchanged behaviour) and `first-verified`. An unsupported policy makes the objective invalid.
8. **Structured stop and accounting.** Results carry the policy, a stop reason and the hard limits reached. Accounting adds profile rows examined and fragments screened. Legacy outcomes and terminal trace text are unchanged.
9. **Workstation.** The policy, stop reason, limits reached, reach and verified influence are shown through the existing controls and inspectors.
10. **Verification.** The verified serial case `(a XOR b) AND NOT c` is checked against an independent truth-table oracle. Existing tests are preserved.

Out of scope: the two-bit adder demonstration, conventional (non-rejected) fragment admission, new algorithms, and benchmark reruns.
