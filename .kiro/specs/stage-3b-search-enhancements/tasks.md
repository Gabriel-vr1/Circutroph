# Tasks: Stage 3B, Search Enhancements

**Status: IMPLEMENTED, committed by the developer (`afe5d37`).** Benchmarks were not rerun; see below.

- [x] 1. Contracts: `SearchPolicy`, `SearchStop`, `reachableOutputs`, optional accounting counters, `searchPolicy` validation
- [x] 2. `influence.ts` two-constant intervention; provenance separates reach, ownership and influence
- [x] 3. Fragment profiling from verified signature bits
- [x] 4. Terminal-fragment screening
- [x] 5. Symmetric binding elimination
- [x] 6. Signature-based agenda evaluation (`computeVectorFromSignature`)
- [x] 7. Serial cross-source tie preference
- [x] 8. `first-verified` and `bounded-optimisation` policies; structured stop and limits
- [x] 9. Benchmark runner: policy, stop, influential gates
- [x] 10. Workstation: policy control, stop and limits, reach versus verified influence
- [x] 11. Tests: `stage3b-influence.test.ts` (13) and `stage3b-policies.test.ts` (19), including the serial `(a XOR b) AND NOT c` case against an independent oracle
- [ ] 12. Rerun the Stage 4 benchmarks against this engine. **Not done.** `benchmark-results.md` is a historical record.

## Verification

- 683 tests passed (651 existing plus 32 new) at the time the enhancements were finalised; typecheck, lint and production build passed.
- The canonical-binding test was shown to fail with symmetric elimination disabled (the XOR was bound twice, not once).
- Timing of the two heaviest existing search tests was identical with and without the changes (about 1.7 s and 2.4 s alone). No speed or quality gain is claimed.
- Vitest `testTimeout` is 20 s: those two tests intermittently exceeded the 5 s default when the whole suite ran in parallel.

## Deferred

Two-bit adder demonstration; wider serial-source ranking; matched-library benchmarking; conventional (non-rejected) fragment admission; benchmark rerun.
