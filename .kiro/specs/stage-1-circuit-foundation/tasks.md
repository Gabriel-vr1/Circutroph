# Stage 1 — Circuit Computational Foundation: Tasks

## 1. Core model
- [x] types.ts — identifiers, gates, connections, circuit, specs
- [x] gates.ts — arity map, pure evaluation, gate truth tables

## 2. Validation and simulation
- [x] validate.ts — structured diagnostics, all R2 defect classes
- [x] simulate.ts — Kahn ordering, pure evaluation, no mutation
- [x] truthtable.ts — exhaustive generation, ordering, safety limit
- [x] spec.ts — engineering specification model and validation

## 3. Interchange and fixtures
- [x] json.ts — runtime parsing/validation, versioned formats
- [x] data/ fixtures (gates, half adder, full adder, mux2, broken adder + spec, invalid set)

## 4. Tests and verification
- [x] Gate truth tables for all seven gates
- [x] Known circuits, multi-output, fan-out, declaration-order independence
- [x] Cycles, malformed graphs, invalid assignments, invalid JSON
- [x] Truth-table ordering, completeness, safety limit
- [x] Determinism and input immutability
- [x] typecheck + lint + tests + production build all green
- [x] Enforce the 12-input hard limit and verify complete tables at the boundary
- [x] Preserve prototype-named signals and reject inherited or undeclared assignments
- [x] Validate malformed runtime data and enforce the shared circuit namespace
- [x] Strengthen Boolean result and successful determinism assertions
- [x] Preserve the original 63 tests and add 54 regression cases

## Status: COMPLETE — awaiting developer review before Stage 2.
