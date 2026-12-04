# Design: Stage 3B, Search Enhancements

## Files

| File | Change |
| --- | --- |
| `src/engine/search.ts` | Fragment profile (`describeFragment`), terminal screen, interchangeable-input ordering in `enumerateFragment`, agenda comparator with serial-reuse tie, policy handling, structured stop, new accounting counters |
| `src/engine/influence.ts` | New. `rootInfluence`: exhaustive two-constant intervention over at most 12 inputs |
| `src/engine/provenance.ts` | `analyzeInstances` (reach and influence, all present instances) and a strict `getContributingInstances` (influence required) |
| `src/engine/signals.ts` | `computeVectorFromSignature`, equal to `computeFragmentVector` for the same fragment |
| `src/engine/synthesis-types.ts`, `synthesize.ts`, `index.ts` | `SearchPolicy`, `SearchStop`, `SearchStopReason`, `searchPolicy` validation, `reachableOutputs`, optional profile counters |
| `src/engine/benchmark.ts` | Condition-level policy, stop forwarding, influential versus mapped gates |
| `src/app/*` | Policy select, stop and limits readings, reach versus verified influence |

## Decisions

- **Profile from the verified signature.** `computeSignature(circuit)` must equal the stored key (the library already requires this), so the truth vector is trustworthy and no new verification path is added.
- **Terminal screen.** Valid only because a fragment spending the full gate allowance can use only distinct primary inputs and must itself satisfy an output. The screen compares true-row weights, scaled by the objective inputs the fragment ignores. Fragments screened still count as recovery material offered, so "no usable fragment" stays accurate.
- **Interchangeability.** Inputs p and q are interchangeable when swapping them leaves every row's output unchanged and their input-to-root depths are equal. The nearest preceding partner is recorded and bindings are enumerated in ascending pool order. The rule that the newest signal participates is unchanged.
- **Serial tie.** `serialReuse` is set only for a direct consumption of another source's fragment output. A path through primitives gets no preference. Candidates at equal cost are all still returned and verified.
- **Influence is per root, per output, one intervention at a time.** It is not a proof that a fragment is necessary, not a joint intervention, and not a measure of search benefit. Reach and influence can differ for masked, cancelled or redundant branches.
- **Contribution semantics.** `contributesToOutputs` now means verified influence. Present instances that reach an output but do not influence it stay in candidate provenance (mappings preserved), with an empty influence list.
- **Stop reasons.** `first-verified`, `cost-frontier`, `candidate-cap`, `budget`, `pool-cap`, `agenda-drained`, `no-recovery-material`, `invalid-input`. Hard limits reached are listed separately (`agenda-cap`, `budget`, `candidate-cap`, `enumeration-cap`, `pool-cap`, `variant-cap`). A successful run can list limits that discarded work.

## Attribution

The documented technical findings of an experimental prototype (built with Codex, per the developer) were used as requirements. The implementation here was written independently against this repository. No engine file was copied from the prototype.
