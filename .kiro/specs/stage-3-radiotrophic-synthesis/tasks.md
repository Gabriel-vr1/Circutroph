# Implementation Plan: Stage 3 — Radiotrophic Synthesis

## Overview

Implement a deterministic, bounded engineering synthesis mechanism that constructs new combinational circuits from recovered fragments and primitive gates. The synthesis operates on the fragment library from Stage 2, validates synthesis objectives, searches for solutions within budget constraints, and maintains complete provenance traceability.

**Status: COMPLETE** — all tasks 1.1–7.5 done; typecheck, lint, build and `npm test` pass (27 files, 567 tests). Awaiting developer approval before any later stage.

## Tasks

### Work Package 1: Synthesis Contracts and Types

- [x] 1.1 Extend types.ts with synthesis types
  - Add `SynthesisMode` type: `'recovery-dependent' | 'primitive-only'`
  - Add `SynthesisObjective` interface with inputs, outputs, truthTable, maxGates, maxDepth, searchBudget, library, mode
  - Add `SynthesisOutcome` type: `'invalid' | 'success' | 'budget-exhausted' | 'unsuccessful'`
  - Add `SynthesisCandidate` interface with circuit, gateCount, depth, fragmentInstances, searchEffort
  - Add `FragmentInstance` interface with fragmentId, sourceCircuitId, gateMapping, boundaryMapping, outputSignal, contributesToOutputs
  - Add `SynthesisResult` interface with outcome, circuit, candidates, trace, statistics, issues
  - Add `SynthesisStatistics` and `SynthesisTrace` interfaces
  - Add `TraceEntry` discriminated union type for all trace event types
  - _Requirements: 1.1, 1.2, 3.10, 3.11, 3.12_

- [x] 1.2 Create synthesize.ts with objective validation
  - Implement `validateObjective(objective: unknown): ObjectiveValidation`
  - Validate type structure (inputs, outputs, truthTable present)
  - Validate input count ≤ 12 (reuse MAX_TRUTH_TABLE_INPUTS constant)
  - Validate truth table row count = 2^inputCount
  - Validate each row has all input values and all output values
  - Validate output names match between objective.outputs and truth table columns
  - Validate library is a valid FragmentLibrary instance (using `library instanceof FragmentLibrary`)
  - Validate bounds (maxGates, maxDepth, searchBudget) are positive integers
  - Return validation issues with specific codes and messages
  - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.6_

- [x] 1.3 Add public API exports to index.ts
  - Note: only modules that exist today are exported. `synthesize`, `combineCircuits`, `pruneUnused`, `rankCandidates` (and `TraceBuilder`) are deferred; the tasks that implement them (2.3, 2.4, 4.3, 5.1, 6.2) must extend index.ts.
  - Export `synthesize` function
  - Export `SynthesisObjective`, `SynthesisResult`, `SynthesisCandidate`, `FragmentInstance` types
  - Export `SynthesisMode`, `SynthesisOutcome` types
  - Export transform functions: `instantiateFragment`, `combineCircuits`, `pruneUnused`
  - Export signal functions: `computeGateVector`, `computeFragmentVector`, `vectorMatches`
  - Export evaluation functions: `verifyAgainstObjective`, `rankCandidates`
  - _Requirements: 9.1_

### Work Package 2: Graph Transformation Operations

- [x] 2.1 Implement generateNodeId in transform.ts
  - Create function `generateNodeId(prefix: string, existing: ReadonlySet<string>): string`
  - Format: `${prefix}_${counter}` where counter starts at 0
  - Increment counter until collision-free identifier found
  - Ensure generated identifiers match pattern `^[A-Za-z_][A-Za-z0-9_-]*$`
  - Deterministic: same prefix + existing set produces same result
  - _Requirements: 2.1, 2.5_

- [x] 2.2 Implement instantiateFragment in transform.ts
  - Create function `instantiateFragment(params): EngineResult<InstantiatedFragment>`
  - Validate boundary mapping covers all fragment inputs
  - Generate collision-free identifiers for all gates using generateNodeId
  - Copy gate nodes with new identifiers, preserving type and optional label
  - Rewrite connections with new gate identifiers
  - Create output signal reference (the instantiated root gate id)
  - Record gate mapping: original gate id → instantiated gate id
  - Return InstantiatedFragment with gates, connections, outputSignal, gateMapping, gateCount
  - Never mutate the source fragment
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.8_

- [x] 2.3 Implement combineCircuits in transform.ts
  - Create function `combineCircuits(components): Circuit`
  - Merge inputs from all sources
  - Merge all gate lists from gateLists parameter
  - Merge all connection lists from connectionLists parameter
  - Merge all outputs
  - Validate no identifier collisions across merged components
  - Return combined Circuit with deterministic id
  - _Requirements: 2.6_

- [x] 2.4 Implement pruneUnused in transform.ts
  - Create function `pruneUnused(circuit: Circuit): Circuit`
  - Mark all output sources
  - Backward-propagate marks through connections (reverse topological order)
  - Identify all gates with transitive path to any output
  - Remove unmarked gates and their connections
  - Return pruned circuit with only contributing structure
  - Preserve inputs that are referenced by remaining connections
  - _Requirements: 2.7_

- [x] 2.5 Implement validateTransformedCircuit in transform.ts
  - Create function `validateTransformedCircuit(circuit: Circuit): ValidationResult`
  - Reuse existing `validateCircuit` from Stage 1
  - Additional check: all gates reachable from outputs (no orphaned gates)
  - Return validation result with any issues found
  - _Requirements: 2.9_

### Work Package 3: Signal Vectors and Search Infrastructure

- [x] 3.1 Implement SignalVector type and operations in signals.ts
  - Define `SignalVector = readonly boolean[]`
  - Implement `computeGateVector(gateType: GateType, inputVectors: readonly SignalVector[]): SignalVector`
  - Apply gate truth table element-wise across input vectors
  - NOT gate: element-wise negation
  - Binary gates (AND, OR, XOR, NAND, NOR, XNOR): element-wise binary operation
  - _Requirements: 3.4_

- [x] 3.2 Implement computeFragmentVector in signals.ts
  - Create function `computeFragmentVector(fragment: Fragment, inputSignalVectors: readonly SignalVector[]): SignalVector`
  - Map boundary inputs to their corresponding signal vectors
  - Simulate fragment circuit for each truth-table row
  - Return output vector matching objective input ordering
  - _Requirements: 3.4_

- [x] 3.3 Implement vectorMatches in signals.ts
  - Create function `vectorMatches(signal: SignalVector, output: SignalVector): boolean`
  - Element-wise comparison of two vectors
  - Return true if and only if all elements match
  - _Requirements: 3.5_

- [x] 3.4 Implement CandidateState and initialization in search.ts
  - Define internal `CandidateState` interface with gates, connections, signals, expandedGates, fragmentInstances, outputSatisfaction
  - Implement `initializeSearch(objective: SynthesisObjective): CandidateState`
  - Create signal vectors for each primary input (standard basis vectors)
  - For N inputs, input i has vector with 2^N elements where element j has bit i of j set
  - Initialize expandedGates = 0, fragmentInstances = [], outputSatisfaction = empty map
  - _Requirements: 3.1_

- [x] 3.5 Implement expandWithPrimitive in search.ts
  - Create function `expandWithPrimitive(state, gateType, inputSignals, objective): CandidateState | null`
  - Check budget: state.expandedGates + 1 ≤ objective.searchBudget
  - Generate new gate id using generateNodeId
  - Create connections from input signals to gate ports
  - Compute output signal vector using computeGateVector
  - Return new state with added gate, connections, and signal
  - Return null if budget exceeded
  - _Requirements: 3.2, 3.9_

- [x] 3.6 Implement expandWithFragment in search.ts
  - Create function `expandWithFragment(state, fragment, boundaryMapping, objective, idPrefix): CandidateState | null`
  - Check budget: state.expandedGates + fragment.circuit.gates.length ≤ objective.searchBudget
  - Instantiate fragment using instantiateFragment
  - Compute output signal vector using computeFragmentVector
  - Record provenance in fragmentInstances
  - Return new state with added fragment instance
  - Return null if budget exceeded or instantiation fails
  - _Requirements: 3.2, 3.3, 3.9_

- [x] 3.7 Implement output satisfaction checking in search.ts
  - Implement `allOutputsSatisfied(state, outputVectors): boolean`
  - Check if each output has a matching signal in outputSatisfaction
  - Implement `checkOutputSatisfaction(state, outputVectors): Map<string, string>`
  - Return mapping of output names to satisfying signal ids
  - _Requirements: 3.5, 3.6_

- [x] 3.8 Implement main search loop in search.ts
  - Create function `search(objective: SynthesisObjective): { candidates, traceEntries, budgetExhausted }`
  - Initialize state queue with initial state
  - Implement bounded bottom-up expansion with budget enforcement
  - For each iteration while budget available:
    - Try all primitive gate types on all signal combinations (stable ordering)
    - Try all compatible fragments on all boundary mappings (stable ordering)
  - Deduplicate by signal vector signatures
  - Check for output satisfaction, record complete candidates
  - Generate trace entries for operations
  - Stop when budget exhausted or all outputs found
  - Return complete candidates and trace
  - _Requirements: 3.7, 3.8, 3.9, 3.10_

### Work Package 4: Evaluation, Ranking, and Provenance

- [x] 4.1 Implement verifyAgainstObjective in evaluate.ts
  - Create function `verifyAgainstObjective(candidate, objective): { correct, mismatches? }`
  - Simulate candidate circuit for each truth table row
  - Compare outputs against expected values from objective.truthTable
  - Return correctness verdict and any mismatches
  - _Requirements: 5.1, 5.2_

- [x] 4.2 Implement calculateMetrics in evaluate.ts
  - Create function `calculateMetrics(circuit: Circuit): { gateCount, depth }`
  - gateCount: count of gates in circuit.gates
  - depth: compute longest path from any input to any output
  - Use topological order and dynamic programming
  - Handle unreachable gates gracefully
  - _Requirements: 5.3, 5.4, 5.5_

- [x] 4.3 Implement rankCandidates in evaluate.ts
  - Create function `rankCandidates(candidates: readonly SynthesisCandidate[]): readonly SynthesisCandidate[]`
  - Sort by: correctness (correct > incorrect)
  - Among correct: gate count ascending
  - Equal gate counts: depth ascending
  - Equal depth: preserve discovery order (stable sort)
  - Return sorted list with incorrect candidates excluded from final result
  - _Requirements: 5.7, 5.8, 5.9_

- [x] 4.4 Implement ProvenanceAccumulator class in provenance.ts
  - Create class with internal `#records: Map<string, FragmentInstance>`
  - Implement `recordInstantiation(instance: FragmentInstance): void`
  - Store instance keyed by outputSignal
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6_

- [x] 4.5 Implement provenance query methods
  - Implement `getContributingInstances(outputs, connections): readonly FragmentInstance[]`
  - Find all gates with paths to specified outputs
  - Map back to fragment instances via gate mapping
  - Return only instances that contribute functionally
  - _Requirements: 6.8_

- [x] 4.6 Implement updateAfterPruning in provenance.ts
  - Implement `updateAfterPruning(remainingGateIds: ReadonlySet<string>): void`
  - Remove records for gates that were pruned
  - Update gate mappings to reflect remaining gates only
  - _Requirements: 6.7_

### Work Package 5: Execution Trace

- [x] 5.1 Implement TraceBuilder class in trace.ts
  - Create class with `#entries: TraceEntry[]` and `#maxEntries: number`
  - Default maxEntries = 10000 for memory bounding
  - Implement `add(entry: TraceEntry): void`
  - Add entry only if under maxEntries limit
  - Always update internal summary counts
  - _Requirements: 7.1, 7.3_

- [x] 5.2 Implement trace statistics and termination
  - Track summary counts: candidatesEvaluated, fragmentsConsidered, primitiveExpansions
  - Implement `getStatistics(): SynthesisStatistics`
  - Implement `build(terminationReason: string): SynthesisTrace`
  - Return trace with entries and termination reason
  - _Requirements: 7.2, 7.5_

### Work Package 6: Integration and Demonstration

- [x] 6.1 Implement executeSynthesis in synthesize.ts
  - Create internal function `executeSynthesis(objective: SynthesisObjective): SynthesisResult`
  - Step 1: Record objective acceptance in trace
  - Step 2: Compute output signal vectors from truth table
  - Step 3: Run bounded search
  - Step 4: Evaluate and rank candidates
  - Step 5: Check recovery-dependent mode constraint if applicable
  - Step 6: Build and return final result with outcome classification
  - Note: candidates returned by `runSearch` are verified again here (`rankVerifiedCandidates`: truth table, recomputed gate count and depth, maxGates/maxDepth). In recovery-dependent mode primitive-only candidates are dropped, and a primitive-only circuit is never returned.
  - Note: the optional primitive-only fallback of requirement 4.6 is deliberately NOT implemented; `recoveryRequirement: 'unmet'` reports the limitation instead.
  - Note: `validateObjective` now also rejects an output id equal to an input id (subject `outputs[i]`), since such objectives cannot be assembled.
  - Note: index.ts now exports `synthesize`, `executeSynthesis`, `runSearch` and the other exports deferred by earlier tasks.
  - _Requirements: 1.6, 3.10, 3.11, 3.12_

- [x] 6.2 Implement main synthesize function
  - Create public function `synthesize(objective: unknown): SynthesisResult`
  - Validate objective using validateObjective
  - If invalid, return outcome 'invalid' with issues
  - If valid, delegate to executeSynthesis
  - _Requirements: 1.5, 1.6_

- [x] 6.3 Create data/synthesis-demo.json
  - Define three-input parity objective (8 truth table rows)
  - Define half-adder objective (sum and carry outputs)
  - Define budget-limited objective (for unsuccessful demonstration)
  - Include expected outcomes for each objective
  - _Requirements: 8.1, 8.2, 8.7, 8.8_

- [x] 6.4 Implement three-input parity demonstration
  - Use Stage 2 recovered XOR fragment from library
  - Define objective independently (not derived from solution)
  - Verify synthesis uses fragment functionally
  - Verify complete truth table satisfaction
  - Verify provenance traces gates to original source circuit
  - _Requirements: 8.1, 8.2, 8.3, 8.8, 8.10, 8.11_

- [x] 6.5 Implement multi-output half-adder demonstration
  - Define objective with two outputs: sum and carry
  - Verify both outputs satisfied simultaneously
  - Verify provenance for any fragments used
  - _Requirements: 8.6, 8.10_

- [x] 6.6 Implement unsuccessful budget-limited demonstration
  - Define complex objective with tight budget
  - Verify outcome is 'budget-exhausted'
  - Verify trace records budget consumption correctly
  - _Requirements: 8.7_

### Work Package 7: Testing

- [x] 7.1 Create tests/engine/stage3-objective.test.ts
  - Test valid objectives with varying input counts (1-12)
  - Test invalid objectives: >12 inputs
  - Test mismatched truth tables (wrong row count, missing columns)
  - Test missing outputs in truth table
  - Test boundary conditions: empty inputs, single input, max inputs
  - Test invalid bounds (negative, zero, non-integer)
  - Verify validation issues include specific codes and messages
  - _Requirements: 9.2, 9.10_

- [x] 7.2 Create tests/engine/stage3-transform.test.ts
  - Test identifier generation: collision avoidance, format validation
  - Test fragment instantiation: single fragment, multiple instances
  - Test boundary mapping: complete mapping, partial mapping fails
  - Test port preservation: internal connectivity maintained
  - Test gate mapping: original-to-instantiated id correspondence
  - Test combination: fragment-fragment, fragment-primitive
  - Test pruning: unused gate removal, contributing structure preserved
  - Test source immutability: library unchanged after operations
  - _Requirements: 9.3, 9.4, 9.5, 9.13_

- [x] 7.3 Create tests/engine/stage3-search.test.ts
  - Test determinism: repeated execution produces identical results
  - Test budget enforcement: termination at exact limit
  - Test enumeration: fragment mapping coverage
  - Test deduplication: equivalent state detection
  - Test output satisfaction: single output, multiple outputs
  - _Requirements: 9.10, 9.13_

- [x] 7.4 Create tests/engine/stage3-synthesis.test.ts
  - Test end-to-end synthesis: successful, unsuccessful, budget-exhausted
  - Test recovery-dependent mode: success with fragments, fails without
  - Test primitive-only mode: success without fragments
  - Test provenance: fragment-to-circuit gate mapping preserved
  - Test provenance update after pruning
  - Test three-input parity demonstration
  - Test half-adder multi-output demonstration
  - Test budget-limited unsuccessful attempt
  - Verify all 151 existing tests still pass
  - _Requirements: 9.1, 9.6, 9.7, 9.8, 9.9, 9.11, 9.12_

- [x] 7.5 Checkpoint - Run full test suite
  - Run `npm test` to verify all tests pass
  - Verify 151 existing tests unchanged
  - Verify all new Stage 3 tests pass
  - Ensure no regressions in Stage 1 or Stage 2 functionality
  - Result: `typecheck`, `lint`, `build` and `npm test` all exit 0. 27 test files, 567 tests (12 pre-Stage-3 files = exactly 151 tests; 15 Stage 3 files = 416 tests). No pre-Stage-3 test file was modified (`git status`: only `src/engine/index.ts` modified, everything else new).
  - Reproducible end-to-end report: `npx vitest run tests/engine/stage3-demo-report.test.ts` (asserts key results, prints the report with `console.info`).

## Notes

- Tasks marked with `*` are optional test tasks that verify implementation correctness
- Each task references specific requirements for traceability
- Work packages are ordered for incremental development and testing
- Property-based tests validate universal correctness properties
- Unit tests validate specific examples and edge cases
- All tests use Vitest with jsdom environment
- Engine modules remain framework-agnostic (no React imports in src/engine)

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1", "3.1"] },
    { "id": 2, "tasks": ["1.3", "2.2", "3.2", "3.3", "4.1", "4.4"] },
    { "id": 3, "tasks": ["2.3", "3.4", "4.2", "4.5", "5.1"] },
    { "id": 4, "tasks": ["2.4", "3.5", "4.3", "4.6", "5.2"] },
    { "id": 5, "tasks": ["2.5", "3.6"] },
    { "id": 6, "tasks": ["3.7"] },
    { "id": 7, "tasks": ["3.8"] },
    { "id": 8, "tasks": ["6.1"] },
    { "id": 9, "tasks": ["6.2", "6.3"] },
    { "id": 10, "tasks": ["6.4", "6.5", "6.6"] },
    { "id": 11, "tasks": ["7.1", "7.2", "7.3", "7.4"] },
    { "id": 12, "tasks": ["7.5"] }
  ]
}
```

## Implementation notes and deviations

Real differences between the delivered implementation and `design.md` / the task wording above:

- **Types location.** Synthesis contracts live in `src/engine/synthesis-types.ts`, not `types.ts`. `SynthesisObjective` references `FragmentLibrary`, and `library.ts` already imports `types.ts`; the separate file avoids a types <-> library cycle. Types are re-exported from `index.ts`.
- **Extra contract fields.** `SynthesisResult` carries `recoveryRequirement` (`satisfied | not-required | unmet`). `FragmentInstance` carries the selected `provenance` record and `boundaryMapping` (instead of a bare `sourceCircuitId`). `SynthesisTrace` has an optional `droppedEntries`. `TraceEntry` includes `search-terminated` with a typed `SearchTerminationReason`.
- **`EngineResult` returns.** `instantiateFragment`, `combineCircuits` and `pruneUnused` return the Stage 1/2 `EngineResult` shape (structured issues, no throwing). `generateNodeId` throws `RangeError` for an invalid prefix.
- **`rankVerifiedCandidates`.** `executeSynthesis` re-verifies every search candidate through `rankVerifiedCandidates` (truth table, recomputed gate count and depth, `maxGates`/`maxDepth`), in addition to the plain `rankCandidates`.
- **`pruneUnused` keeps all inputs.** Primary inputs are always preserved (not only those referenced after pruning) so the circuit interface stays identical to the objective.
- **No requirement 4.6 fallback.** The optional primitive-only fallback in recovery-dependent mode is not implemented. A recovery-dependent run that finds no functional recovered material reports `recoveryRequirement: 'unmet'` and never returns a primitive-only circuit.
- **Search strategy.** Single growing signal pool, bottom-up, with observational-equivalence pruning (dedupe key = signal vector + fragment-id set) and a deterministic cost-ordered agenda, instead of per-state candidate queues. Hard caps: agenda 200,000 entries, pool 2,000 signals, 8 returned candidates, 32 source variants per fragment, fragments with more than 4 inputs ignored, 5,000,000 enumeration steps. `candidate-limit` is the termination reason when a cap ends the search.
- **Effort accounting.** Effort counts expanded primitive gates of every evaluated agenda entry (1 per primitive, fragment gate count per fragment instance), not iterations.
- **Trace cap 500.** Default stored trace entries is 500 (design said 10000; configurable up to 5000). Counters stay exact; overflow is reported through `droppedEntries`, and the last 3 slots are reserved for terminal entries.
- **Objective bounds.** `validateObjective` additionally caps `maxGates` and `maxDepth` at 16 and `searchBudget` at 100,000, and rejects an output id equal to an input id (`subject: outputs[i]`).
- **Provenance.** `ProvenanceAccumulator` and `updateAfterPruning` are used when the search assembles a candidate (`search.ts`: record instances, prune, keep only surviving contributing instances), and `executeSynthesis` re-verifies the resulting candidates. The search keeps authoritative plain arrays and builds the accumulator at export time only.
- **Demonstration data.** `data/synthesis-demo.json` holds eight objectives (parity3, xor-plus-primitive, half-adder-two-output, full-adder-two-output, two-fragments, budget-limited, unsuccessful-bounded, primitive-only-parity3) rather than the three in task 6.3. Test support lives in `tests/engine/stage3-demo-support.ts` (library builder via the real Stage 2 pipeline, strict envelope parser, independent oracle).
- **Test files.** Task 7.x files were supplemented by `stage3-evaluate`, `stage3-signals`, `stage3-provenance`, `stage3-trace`, `stage3-properties`, `stage3-demo-*` and `stage3-demo-report` test files.

### Residual limitations

- Search is bounded, not complete. `exhausted-search-space` / `unsuccessful` is not a proof that no circuit exists beyond the bounds.
- Observational-equivalence pruning keeps the cheapest signal per (vector, fragment-id set), so multi-output circuits are not guaranteed gate-minimal (e.g. full-adder-two-output returns 5 gates).
- Search stops early once cheaper-first enumeration reaches the pool cap; `budget-limited` demonstrates this: a 100,000 budget does not turn it into success.
- Agenda cap (`MAX_AGENDA_ENTRIES`) and `MAX_ENUMERATION_STEPS` are documented and exported but only the constants are asserted; no test drives a search to those limits (the pool cap and candidate limit are driven).
- Binary gates are enumerated over unordered operand pairs (earlier pool signal on port 0), relying on all supported binary gates being commutative. Fragment boundary assignments are enumerated per fragment (at most 4 inputs), which dominates effort: full-adder-two-output consumes its entire 100,000 budget although it succeeds.
- Recovery-dependent mode never falls back to primitive-only circuits (by design; see above).
- An output id equal to an input id is rejected by `validateObjective`; pass-through outputs cannot be requested. The comment in `search.ts` about such objectives ending without a candidate is now only a second line of defence.
- Fragments with more than 4 boundary inputs or exceeding `maxGates`/`maxDepth` are silently skipped.
