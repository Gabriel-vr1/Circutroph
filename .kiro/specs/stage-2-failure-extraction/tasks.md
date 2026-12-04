# Stage 2 — Failure Analysis and Structural Extraction: Tasks

## 1. Analysis
- [x] analysis.ts — outcomes, counterexamples, output statistics, evidence
- [x] characteriseGates — internal response vectors

## 2. Fragment model and extraction
- [x] fragment.ts — fragment types, canonical structural key, safe ids
- [x] extract.ts — bounded prefix enumeration, limits, truncation reporting

## 3. Signatures and library
- [x] signature.ts — exhaustive vectors, mapping-based equivalence
- [x] library.ts — evidence-gated admission, dedup, provenance, serialisation

## 4. Fixtures
- [x] wrong-carry-adder (+spec), mixed-fragment-source (+spec),
      contextual-reject (+mux spec), half-adder spec

## 5. Tests and verification
- [x] Analysis: counterexamples, order independence, invalid/incompatible specs
- [x] Extraction: single/multi-gate, cones, fan-out, shared boundaries, limits,
      truncation, invalid circuits, no source mutation
- [x] Signatures: equivalence under mapping, non-equivalence without mapping
- [x] Library: admission gating, dedup with retained multi-source provenance,
      queries, serialisation/ restoration
- [x] Pipeline demonstration: rejected circuit → analysis → evidence →
      extraction → signatures → library → provenance; multi-gate fragment
      independently verified against its source
- [x] typecheck + lint + tests + build green; 117 Stage 1 tests preserved

## Verification

All 151 tests passed, including the 117 Stage 1 tests. Typecheck, lint and
production build passed.

Run the recovery demonstration with:

```sh
npm test -- --reporter=verbose tests/engine/stage2-recovery-demo.test.ts
```

The mixed fixture failed all four specification rows. Extraction produced
13 candidates in 960 work units without truncation. The restored library
contained 12 structures. The four-gate XOR (`frag_ef3e2942`, signature
`2:0110`) matched the independent XOR rule and the original `xor-core`
signal on all four input assignments.

## Status: COMPLETE — awaiting developer review.
