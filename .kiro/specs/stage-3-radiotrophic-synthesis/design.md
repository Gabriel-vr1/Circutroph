# Design Document: Stage 3 — Radiotrophic Synthesis

## Overview

Stage 3 implements a deterministic, bounded engineering synthesis mechanism that constructs new combinational digital circuits by selecting, adapting, and recombining computational fragments recovered from rejected designs. The synthesis operates on the fragment library produced by Stage 2 recovery, primitive gates from Stage 1, and explicitly defined synthesis objectives.

The design follows three core principles:
1. **Determinism**: Given identical inputs (objective, library, budget), the synthesis produces identical results
2. **Boundedness**: Search effort is explicitly limited by gate expansion budget
3. **Traceability**: Every synthesized element traces back to its origin through provenance records

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           Synthesis Engine                                   │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐        │
│  │ Synthesis       │───▶│ Search          │───▶│ Evaluation      │        │
│  │ Objective       │    │ Controller      │    │ & Ranking       │        │
│  └─────────────────┘    └────────┬────────┘    └────────┬────────┘        │
│                                  │                      │                  │
│                                  ▼                      ▼                  │
│  ┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐        │
│  │ Fragment        │◀───│ Transform       │◀───│ Candidate       │        │
│  │ Library         │    │ Operations      │    │ State           │        │
│  └─────────────────┘    └────────┬────────┘    └─────────────────┘        │
│                                  │                                          │
│                                  ▼                                          │
│                         ┌─────────────────┐                                │
│                         │ Provenance      │                                │
│                         │ Accumulator     │                                │
│                         └─────────────────┘                                │
│                                  │                                          │
│                                  ▼                                          │
│                         ┌─────────────────┐                                │
│                         │ Execution       │                                │
│                         │ Trace           │                                │
│                         └─────────────────┘                                │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘

Dependencies on Stage 1/2:
┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│ simulate.ts  │     │ validate.ts  │     │ library.ts   │
│ (Stage 1)    │     │ (Stage 1)    │     │ (Stage 2)    │
└──────────────┘     └──────────────┘     └──────────────┘
```

### Module Organization

| Module | Responsibility |
|--------|---------------|
| `types.ts` (extended) | Synthesis contracts: objectives, results, candidates |
| `transform.ts` | Graph transformation operations |
| `signals.ts` | Signal vector representation and operations |
| `search.ts` | Bounded synthesis search infrastructure |
| `evaluate.ts` | Candidate evaluation and ranking |
| `provenance.ts` | Provenance propagation and management |
| `trace.ts` | Execution trace management |
| `synthesize.ts` | Main synthesis entry point |
| `index.ts` (extended) | Public API exports |

## Components and Interfaces

### Synthesis Objective (types.ts)

```typescript
/** Synthesis mode determines fragment usage requirements. */
export type SynthesisMode = 'recovery-dependent' | 'primitive-only';

/** Strongly typed synthesis request. */
export interface SynthesisObjective {
  /** Named Boolean inputs (≤12, matching Stage 1/2 limits). */
  readonly inputs: readonly string[];
  /** Named Boolean outputs. */
  readonly outputs: readonly string[];
  /** Complete target truth table. Row i enumerates inputs with input 0 as MSB. */
  readonly truthTable: readonly SpecTruthTableRow[];
  /** Maximum expanded primitive gate count. */
  readonly maxGates: number;
  /** Maximum combinational depth. */
  readonly maxDepth: number;
  /** Search budget: maximum primitive gates to expand during search. */
  readonly searchBudget: number;
  /** Reference to fragment library (may be empty for primitive-only). */
  readonly library: FragmentLibrary;
  /** Synthesis mode. */
  readonly mode: SynthesisMode;
}

/** Synthesis outcome classification. */
export type SynthesisOutcome = 'invalid' | 'success' | 'budget-exhausted' | 'unsuccessful';

/** A candidate circuit under evaluation. */
export interface SynthesisCandidate {
  /** The assembled circuit. */
  readonly circuit: Circuit;
  /** Expanded primitive gate count. */
  readonly gateCount: number;
  /** Combinational depth. */
  readonly depth: number;
  /** Fragment instances with provenance. */
  readonly fragmentInstances: readonly FragmentInstance[];
  /** Search effort at discovery. */
  readonly searchEffort: number;
}

/** Provenance record for a fragment instantiation. */
export interface FragmentInstance {
  /** Library fragment id. */
  readonly fragmentId: string;
  /** Original source circuit info. */
  readonly sourceCircuitId: string;
  readonly sourceCircuitName?: string;
  /** Original gate id → instantiated gate id. */
  readonly gateMapping: Readonly<Record<string, string>>;
  /** Boundary input mapping: fragment input id → circuit signal id. */
  readonly boundaryMapping: Readonly<Record<string, string>>;
  /** Output signal id in the synthesized circuit. */
  readonly outputSignal: string;
  /** Functional contribution verified. */
  readonly contributesToOutputs: readonly string[];
}

/** Complete synthesis result. */
export interface SynthesisResult {
  /** Outcome classification. */
  readonly outcome: SynthesisOutcome;
  /** The best circuit if successful. */
  readonly circuit?: Circuit;
  /** All correct candidates ranked by quality criteria. */
  readonly candidates: readonly SynthesisCandidate[];
  /** Execution trace. */
  readonly trace: SynthesisTrace;
  /** Summary statistics. */
  readonly statistics: SynthesisStatistics;
  /** Validation errors if outcome is 'invalid'. */
  readonly issues?: readonly ValidationIssue[];
}

export interface SynthesisStatistics {
  readonly candidatesEvaluated: number;
  readonly fragmentsConsidered: number;
  readonly searchEffortExpended: number;
  readonly budgetRemaining: number;
}

export interface SynthesisTrace {
  readonly entries: readonly TraceEntry[];
  readonly terminationReason: string;
}

export type TraceEntry = 
  | { readonly type: 'objective-accepted' }
  | { readonly type: 'objective-rejected'; readonly issues: readonly ValidationIssue[] }
  | { readonly type: 'iteration-started'; readonly iteration: number; readonly budgetRemaining: number }
  | { readonly type: 'fragment-considered'; readonly fragmentId: string; readonly mappingCount: number }
  | { readonly type: 'fragment-instantiated'; readonly fragmentId: string; readonly gateCount: number }
  | { readonly type: 'primitive-expanded'; readonly gateType: GateType; readonly signalCount: number }
  | { readonly type: 'candidate-evaluated'; readonly correct: boolean; readonly gateCount: number }
  | { readonly type: 'success'; readonly gateCount: number; readonly depth: number }
  | { readonly type: 'budget-exhausted'; readonly effort: number }
  | { readonly type: 'search-complete'; readonly candidatesFound: number };
```

### Objective Validation (synthesize.ts)

```typescript
interface ObjectiveValidation {
  readonly valid: boolean;
  readonly issues: readonly ValidationIssue[];
}

function validateObjective(objective: unknown): ObjectiveValidation {
  // 1. Type structure validation
  // 2. Input count ≤ 12 (MAX_TRUTH_TABLE_INPUTS)
  // 3. Truth table row count = 2^inputCount
  // 4. Each row has all input values and all output values
  // 5. Output names match between objective.outputs and truth table columns
  // 6. Library is a valid FragmentLibrary instance
  // 7. Bounds are positive integers
}
```

### Graph Transformation (transform.ts)

```typescript
/** Transform operations are pure and never mutate inputs. */

/** Generate a collision-free node identifier. */
export function generateNodeId(
  prefix: string,
  existing: ReadonlySet<string>,
): string {
  // Format: `${prefix}_${counter}` or `${prefix}_${hash}`
  // Counter starts at 0 and increments until collision-free
  // Deterministic: same prefix + existing set → same result
}

/** Instantiate a fragment with boundary mapping. */
export function instantiateFragment(params: {
  readonly fragment: Fragment;
  readonly boundaryMapping: Readonly<Record<string, string>>;
  readonly existingIds: ReadonlySet<string>;
  readonly idPrefix: string;
}): EngineResult<InstantiatedFragment> {
  // 1. Validate boundary mapping covers all fragment inputs
  // 2. Generate collision-free identifiers for all gates
  // 3. Copy gate nodes with new identifiers
  // 4. Rewrite connections with new identifiers
  // 5. Create output signal reference
  // 6. Record provenance mapping
}

interface InstantiatedFragment {
  readonly gates: readonly GateNode[];
  readonly connections: readonly Connection[];
  readonly outputSignal: string;
  readonly gateMapping: Readonly<Record<string, string>>;
  readonly gateCount: number;
}

/** Combine multiple circuit components into one graph. */
export function combineCircuits(components: {
  readonly inputs: readonly CircuitInput[];
  readonly gateLists: readonly (readonly GateNode[])[];
  readonly connectionLists: readonly (readonly Connection[])[];
  readonly outputs: readonly CircuitOutput[];
}): Circuit {
  // Merge all gate lists and connection lists
  // Validate no identifier collisions
  // Return combined circuit
}

/** Prune gates and connections not contributing to outputs. */
export function pruneUnused(circuit: Circuit): Circuit {
  // 1. Mark all output sources
  // 2. Backward-propagate marks through connections
  // 3. Remove unmarked gates and their connections
  // 4. Return pruned circuit
}

/** Validate a transformed circuit. */
export function validateTransformedCircuit(circuit: Circuit): ValidationResult {
  // Reuse existing validateCircuit from Stage 1
  // Additional check: all gates reachable from outputs
}
```

### Signal Vectors (signals.ts)

```typescript
/**
 * A SignalVector represents a signal's Boolean response across all 
 * objective input assignments. For an objective with N inputs, a 
 * SignalVector has 2^N Boolean values.
 * 
 * Signal vectors enable efficient candidate comparison and output matching
 * without simulating each candidate separately during search.
 */
export type SignalVector = readonly boolean[];

/** Compute the signal vector for a primitive gate applied to input signals. */
export function computeGateVector(
  gateType: GateType,
  inputVectors: readonly SignalVector[],
): SignalVector {
  // Apply gate truth table element-wise
  // NOT: [!v[0], !v[1], ...]
  // Binary: [op(v[0][0], v[1][0]), op(v[0][1], v[1][1]), ...]
}

/** Compute the signal vector for a fragment instantiation. */
export function computeFragmentVector(
  fragment: Fragment,
  inputSignalVectors: readonly SignalVector[],
): SignalVector {
  // 1. Map boundary inputs to their vectors
  // 2. Simulate fragment circuit for each truth-table row
  // 3. Return output vector
}

/** Check if a signal vector matches a required output vector. */
export function vectorMatches(signal: SignalVector, output: SignalVector): boolean {
  // Element-wise comparison
  return signal.length === output.length && 
    signal.every((v, i) => v === output[i]);
}
```

### Search Infrastructure (search.ts)

```typescript
/** Internal state during bounded search. */
interface CandidateState {
  /** Gates assembled so far. */
  readonly gates: readonly GateNode[];
  /** Connections assembled so far. */
  readonly connections: readonly Connection[];
  /** Available signals with their vectors. */
  readonly signals: ReadonlyMap<string, SignalVector>;
  /** Expanded gate count (primitives + fragment gates). */
  readonly expandedGates: number;
  /** Fragment instances with provenance. */
  readonly fragmentInstances: readonly FragmentInstance[];
  /** Which outputs are satisfied by which signals. */
  readonly outputSatisfaction: ReadonlyMap<string, string>;
}

/** Initialize search state from objective. */
function initializeSearch(objective: SynthesisObjective): CandidateState {
  // Create signal vectors for each primary input
  // signals = { [inputName]: standardBasisVector(inputIndex, inputCount) }
  // expandedGates = 0, fragmentInstances = [], outputSatisfaction = new Map()
}

/** Expand a candidate with a primitive gate. */
function expandWithPrimitive(
  state: CandidateState,
  gateType: GateType,
  inputSignals: readonly string[],
  objective: SynthesisObjective,
): CandidateState | null {
  // 1. Check budget: state.expandedGates + 1 ≤ objective.searchBudget
  // 2. Generate new gate id
  // 3. Create connections from input signals to gate ports
  // 4. Compute output signal vector
  // 5. Return new state with added gate, connections, and signal
}

/** Expand a candidate with a fragment instantiation. */
function expandWithFragment(
  state: CandidateState,
  fragment: Fragment,
  boundaryMapping: Readonly<Record<string, string>>,
  objective: SynthesisObjective,
  idPrefix: string,
): CandidateState | null {
  // 1. Check budget: state.expandedGates + fragment.gateCount ≤ objective.searchBudget
  // 2. Instantiate fragment
  // 3. Compute output signal vector
  // 4. Record provenance
  // 5. Return new state
}

/** Check if all outputs are satisfied. */
function allOutputsSatisfied(
  state: CandidateState,
  outputVectors: ReadonlyMap<string, SignalVector>,
): boolean {
  // For each output, check if state.outputSatisfaction has an entry
  // and the signal vector matches
}

/** Main search loop: bounded bottom-up expansion. */
function search(objective: SynthesisObjective): {
  readonly candidates: readonly CandidateState[];
  readonly traceEntries: readonly TraceEntry[];
  readonly budgetExhausted: boolean;
} {
  // Initialize state queue with initial state
  // For each iteration (while budget available):
  //   1. For each state in queue:
  //      a. Try all primitive gate types on all signal combinations
  //      b. Try all compatible fragments on all boundary mappings
  //   2. Deduplicate by signal vector signatures
  //   3. Check for output satisfaction, record complete candidates
  //   4. Update trace
  //   5. Stop if budget exhausted or all outputs found
  // Return complete candidates and trace
}
```

### Candidate Evaluation (evaluate.ts)

```typescript
/** Verify a candidate against the complete objective truth table. */
export function verifyAgainstObjective(
  candidate: SynthesisCandidate,
  objective: SynthesisObjective,
): { readonly correct: boolean; readonly mismatches?: readonly Counterexample[] } {
  // Simulate candidate circuit for each truth table row
  // Compare outputs against expected values
  // Return correctness verdict
}

/** Calculate metrics for a correct candidate. */
export function calculateMetrics(circuit: Circuit): {
  readonly gateCount: number;
  readonly depth: number;
} {
  // gateCount: count of gates (already known)
  // depth: longest path from input to output
  // Use topological order and dynamic programming
}

/** Rank candidates deterministically. */
export function rankCandidates(
  candidates: readonly SynthesisCandidate[],
): readonly SynthesisCandidate[] {
  // Sort by: correctness (correct > incorrect)
  //           gate count (ascending)
  //           depth (ascending)
  //           discovery order (stable)
  // Return sorted list
}
```

### Provenance Management (provenance.ts)

```typescript
/** Accumulator for provenance records during synthesis. */
export class ProvenanceAccumulator {
  readonly #records: Map<string, FragmentInstance> = new Map();
  
  /** Record a fragment instantiation. */
  recordInstantiation(instance: FragmentInstance): void {
    this.#records.set(instance.outputSignal, instance);
  }
  
  /** Get all instances contributing to specified outputs. */
  getContributingInstances(
    outputs: readonly string[],
    connections: readonly Connection[],
  ): readonly FragmentInstance[] {
    // 1. Find all gates with paths to outputs
    // 2. Map back to fragment instances
    // 3. Return only contributing instances
  }
  
  /** Update records after pruning. */
  updateAfterPruning(
    remainingGateIds: ReadonlySet<string>,
  ): void {
    // Remove records for pruned gates
    // Update gate mappings
  }
  
  /** Export all provenance records. */
  export(): readonly FragmentInstance[] {
    return [...this.#records.values()];
  }
}
```

### Execution Trace (trace.ts)

```typescript
/** Bounded execution trace with memory limits. */
export class TraceBuilder {
  readonly #entries: TraceEntry[] = [];
  readonly #maxEntries: number;
  readonly #summaryCounts = {
    candidatesEvaluated: 0,
    fragmentsConsidered: 0,
    primitiveExpansions: 0,
  };
  
  constructor(maxEntries: number = 10000) {
    this.#maxEntries = maxEntries;
  }
  
  /** Add an entry, respecting memory bound. */
  add(entry: TraceEntry): void {
    if (this.#entries.length < this.#maxEntries) {
      this.#entries.push(entry);
    }
    // Always update summary counts
    this.updateCounts(entry);
  }
  
  /** Build final trace with summary. */
  build(terminationReason: string): SynthesisTrace {
    return {
      entries: [...this.#entries],
      terminationReason,
    };
  }
  
  getStatistics(): SynthesisStatistics {
    return { ...this.#summaryCounts };
  }
}
```

### Main Synthesis Entry Point (synthesize.ts)

```typescript
/** Execute synthesis for a validated objective. */
function executeSynthesis(
  objective: SynthesisObjective,
): SynthesisResult {
  const trace = new TraceBuilder();
  trace.add({ type: 'objective-accepted' });
  
  // 1. Compute output signal vectors from truth table
  const outputVectors = computeOutputVectors(objective);
  
  // 2. Run bounded search
  const { candidates, traceEntries, budgetExhausted } = search(objective);
  for (const entry of traceEntries) trace.add(entry);
  
  // 3. Evaluate and rank candidates
  const evaluated = candidates.map(state => 
    buildAndEvaluateCandidate(state, objective)
  );
  for (const eval of evaluated) {
    trace.add({ type: 'candidate-evaluated', 
                correct: eval.correct, 
                gateCount: eval.gateCount });
  }
  
  const ranked = rankCandidates(evaluated.filter(c => c.correct));
  
  // 4. Check recovery-dependent mode constraint
  if (objective.mode === 'recovery-dependent') {
    const withFragments = ranked.filter(c => 
      c.fragmentInstances.some(fi => fi.contributesToOutputs.length > 0)
    );
    if (ranked.length > 0 && withFragments.length === 0) {
      // Report transparently: no fragment used functionally
      trace.add({ type: 'search-complete', candidatesFound: 0 });
      return {
        outcome: 'unsuccessful',
        candidates: [],
        trace: trace.build('No suitable recovered material within budget'),
        statistics: trace.getStatistics(),
      };
    }
  }
  
  // 5. Build result
  const outcome = budgetExhausted && ranked.length === 0
    ? 'budget-exhausted'
    : ranked.length > 0 ? 'success' : 'unsuccessful';
    
  if (outcome === 'success') {
    trace.add({ type: 'success', 
                gateCount: ranked[0]!.gateCount, 
                depth: ranked[0]!.depth });
  }
  
  return {
    outcome,
    circuit: ranked[0]?.circuit,
    candidates: ranked,
    trace: trace.build(outcome),
    statistics: trace.getStatistics(),
  };
}

/** Main synthesis function. */
export function synthesize(objective: unknown): SynthesisResult {
  const validation = validateObjective(objective);
  if (!validation.valid) {
    return {
      outcome: 'invalid',
      candidates: [],
      trace: { 
        entries: [{ type: 'objective-rejected', issues: validation.issues }],
        terminationReason: 'invalid',
      },
      statistics: { candidatesEvaluated: 0, fragmentsConsidered: 0, 
                    searchEffortExpended: 0, budgetRemaining: 0 },
      issues: validation.issues,
    };
  }
  
  return executeSynthesis(objective as SynthesisObjective);
}
```

## Data Models

### Signal Vector Representation

```
For an objective with inputs [A, B, C] and outputs [X, Y]:

Truth table rows (8 rows for 3 inputs):
  Row 0: A=0, B=0, C=0 → X=?, Y=?
  Row 1: A=0, B=0, C=1 → X=?, Y=?
  ...
  Row 7: A=1, B=1, C=1 → X=?, Y=?

Signal vectors (length 8):
  Input A: [0, 0, 0, 0, 1, 1, 1, 1]
  Input B: [0, 0, 1, 1, 0, 0, 1, 1]
  Input C: [0, 1, 0, 1, 0, 1, 0, 1]
  
  AND(A, B): [0, 0, 0, 0, 0, 0, 1, 1]
  XOR(A, B): [0, 0, 1, 1, 1, 1, 0, 0]
```

### Search State Deduplication

Two candidate states are equivalent if they produce identical signal vectors for all available signals. When deduplicating:

1. Compare signal vector signatures (string encoding of all signal vectors)
2. If identical, keep the state with lower expanded gate count
3. If gate counts equal, keep earlier discovery order (stable)

### Provenance Chain

```
Synthesized Circuit Gate
        │
        ▼
FragmentInstance {
  fragmentId: "frag_abc123"
  sourceCircuitId: "broken-adder"
  gateMapping: { "xor1": "inst_0_xor1", "xor2": "inst_0_xor2" }
  boundaryMapping: { "a": "A", "b": "B" }
  outputSignal: "inst_0_xor2"
  contributesToOutputs: ["sum"]
}
        │
        ▼
Fragment Library Entry {
  id: "frag_abc123"
  structuralKey: "XOR(D0,D1);XOR(D1,B0)/r:1/b:2"
  signature: "2:0110"
  provenance: [{
    sourceCircuitId: "broken-adder"
    originalGateIds: ["xor1", "xor2"]
    recoveryEvidence: { ... }
  }]
}
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Objective Validation Correctness

*For any* synthesis objective, the validation outcome is deterministic and complete: valid objectives are accepted, invalid objectives are rejected with non-empty issues, and the 12-input limit is strictly enforced.

**Validates: Requirements 1.1, 1.2, 1.5, 1.6**

### Property 2: Truth Table Completeness

*For any* valid synthesis objective with N inputs, the truth table contains exactly 2^N rows, and each row defines values for all declared inputs and outputs.

**Validates: Requirements 1.3, 1.4**

### Property 3: Collision-Free Identifier Generation

*For any* fragment instantiation and any set of existing identifiers, all generated gate and connection identifiers are unique and valid according to the identifier grammar.

**Validates: Requirements 2.1, 2.5**

### Property 4: Fragment Instantiation Preservation

*For any* fragment and boundary mapping, the instantiated circuit is graph-isomorphic to the fragment: internal connectivity and port semantics are preserved, only identifiers change.

**Validates: Requirements 2.2, 2.3, 2.4**

### Property 5: Composition Validity

*For any* combination of fragments and primitive gates, the resulting circuit passes structural validation (no orphaned gates, no cycles, valid connectivity).

**Validates: Requirements 2.6, 2.9**

### Property 6: Pruning Correctness

*For any* circuit and specified outputs, after pruning, all remaining gates have a transitive path to at least one output, and no contributing structure is removed.

**Validates: Requirements 2.7**

### Property 7: Source Immutability

*For any* synthesis operation, the source fragment library entries remain unchanged. The library's serialization before and after synthesis is identical.

**Validates: Requirements 2.8**

### Property 8: Search Determinism

*For any* synthesis objective, repeated execution with identical inputs produces identical results: same outcome, same circuit (if successful), same candidate ranking.

**Validates: Requirements 3.8**

### Property 9: Budget Enforcement

*For any* synthesis with budget B, the expanded gate count never exceeds B. If budget exhaustion occurs, the outcome is "budget-exhausted".

**Validates: Requirements 3.9, 3.10**

### Property 10: Output Satisfaction Completeness

*For any* successful synthesis, the generated circuit satisfies all declared outputs against the complete truth table. Every output matches its expected values for all input combinations.

**Validates: Requirements 3.4, 3.6, 5.2**

### Property 11: Recovery Mode Constraint

*For any* synthesis in recovery-dependent mode with a successful result, at least one recovered fragment has a transitive path to at least one output.

**Validates: Requirements 4.1, 4.3, 4.4**

### Property 12: Candidate Ranking Correctness

*For any* set of evaluated candidates, ranking is deterministic: correct candidates always outrank incorrect ones; among correct candidates, lower gate count outranks higher; equal gate counts are resolved by depth; equal depth preserves discovery order.

**Validates: Requirements 5.7, 5.8, 5.9**

### Property 13: Metric Accuracy

*For any* correct candidate, the reported gate count equals the actual gate count, and the reported depth equals the actual combinational depth.

**Validates: Requirements 5.3, 5.4, 5.5**

### Property 14: Provenance Completeness

*For any* synthesized circuit containing recovered fragments, the provenance records trace every fragment gate to its original source circuit, with complete gate and boundary mappings.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.8**

### Property 15: Provenance Update After Pruning

*For any* pruning operation, provenance records are updated to remove entries for pruned gates while preserving records for remaining gates.

**Validates: Requirements 6.7**

### Property 16: Trace Accuracy

*For any* synthesis execution, the trace entries correspond to actual executed operations, and summary statistics match the actual counts of candidates evaluated, fragments considered, and search effort expended.

**Validates: Requirements 7.1, 7.2, 7.4**

### Property 17: Termination Reason Correctness

*For any* synthesis termination, the termination reason in the trace matches the outcome classification.

**Validates: Requirements 7.5**

### Property 18: Outcome Classification Correctness

*For any* synthesis result, the outcome classification correctly reflects the search result: "invalid" for invalid objectives, "success" for valid circuits found, "budget-exhausted" for budget limits reached without solution, "unsuccessful" for complete search without solution.

**Validates: Requirements 3.10, 3.11, 3.12**

## Error Handling

### Invalid Objectives

Invalid objectives return immediately with outcome "invalid" and specific validation issues. No search is performed.

```typescript
// Example: objective with 13 inputs
const result = synthesize({
  inputs: Array.from({ length: 13 }, (_, i) => `in${i}`),
  // ... other fields
});
// result.outcome === 'invalid'
// result.issues includes { code: 'invalid-input', message: 'input count exceeds limit of 12' }
```

### Budget Exhaustion

When the search budget is exhausted before finding a solution:

```typescript
const result = synthesize({
  inputs: ['a', 'b', 'c'],
  outputs: ['parity'],
  truthTable: parity3TruthTable,
  searchBudget: 5, // Too low for 3-input parity
  // ... other fields
});
// result.outcome === 'budget-exhausted'
// result.trace.terminationReason includes budget information
```

### Empty Fragment Library

In recovery-dependent mode with an empty library:

```typescript
const emptyLibrary = new FragmentLibrary();
const result = synthesize({
  mode: 'recovery-dependent',
  library: emptyLibrary,
  // ... other fields
});
// result.outcome === 'unsuccessful' (no fragments available)
// result.trace.terminationReason indicates no suitable material
```

### Fragment Instantiation Failure

If a fragment cannot be instantiated (invalid boundary mapping):

```typescript
// Instantiation returns EngineResult
// Search skips invalid instantiations
// Trace records consideration without instantiation
```

## Testing Strategy

### Unit Tests

Unit tests cover specific behaviors and edge cases:

1. **Objective validation tests** (`stage3-objective.test.ts`)
   - Valid objectives with varying input counts (1-12)
   - Invalid objectives: >12 inputs, mismatched truth tables, missing outputs
   - Boundary conditions: empty inputs, single input, max inputs

2. **Transformation tests** (`stage3-transform.test.ts`)
   - Identifier generation: collision avoidance, format validation
   - Fragment instantiation: single fragment, multiple instances, boundary mapping
   - Combination: fragment-fragment, fragment-primitive
   - Pruning: unused gate removal, contributing structure preservation

3. **Signal vector tests** (`stage3-signals.test.ts`)
   - Vector computation for all gate types
   - Fragment vector computation
   - Vector matching for output satisfaction

4. **Search tests** (`stage3-search.test.ts`)
   - Determinism: repeated execution produces identical results
   - Budget enforcement: termination at limit
   - Enumeration: fragment mapping coverage
   - Deduplication: equivalent state detection

5. **Evaluation tests** (`stage3-evaluate.test.ts`)
   - Verification: correct and incorrect candidates
   - Metric calculation: gate count, depth
   - Ranking: deterministic ordering

6. **Provenance tests** (`stage3-provenance.test.ts`)
   - Fragment instance recording
   - Gate mapping preservation
   - Update after pruning
   - Source immutability

### Property-Based Tests

Property tests validate universal correctness properties:

```typescript
// Property 1: Objective validation correctness
fc.assert(fc.property(
  objectiveArbitrary,
  (objective) => {
    const result = synthesize(objective);
    if (isValid(objective)) {
      expect(result.outcome).not.toBe('invalid');
    } else {
      expect(result.outcome).toBe('invalid');
      expect(result.issues?.length).toBeGreaterThan(0);
    }
  }
));

// Property 8: Search determinism
fc.assert(fc.property(
  validObjectiveArbitrary,
  (objective) => {
    const result1 = synthesize(objective);
    const result2 = synthesize(objective);
    expect(result1).toEqual(result2);
  }
));

// Property 10: Output satisfaction completeness
fc.assert(fc.property(
  successfulSynthesisArbitrary,
  ({ objective, result }) => {
    const table = generateTruthTable(result.circuit!);
    expect(table.value.rows).toEqual(objective.truthTable);
  }
));
```

### Integration Tests

Integration tests verify end-to-end synthesis scenarios:

1. **Three-input parity using recovered XOR fragment**
   - Recover XOR fragment from Stage 2 library
   - Define parity objective independently
   - Verify synthesis uses fragment
   - Verify truth table satisfaction

2. **Multi-output synthesis (half-adder)**
   - Define sum and carry outputs
   - Verify both outputs satisfied
   - Verify provenance for any fragments used

3. **Recovery-dependent vs primitive-only modes**
   - Same objective in both modes
   - Verify mode constraint enforcement
   - Compare results

4. **Budget-limited unsuccessful attempt**
   - Tight budget for complex objective
   - Verify budget exhaustion outcome
   - Verify trace records budget consumption

### Test Coverage Requirements

| Area | Minimum Coverage |
|------|-----------------|
| Objective validation | 100% of branches |
| Transformation operations | 100% of branches |
| Search loop | 100% of branches |
| Evaluation | 100% of branches |
| Provenance | 100% of branches |
| Integration scenarios | All demonstration cases |

### Regression Requirements

All 151 existing Stage 1 and Stage 2 tests must pass. No changes to existing engine modules except additive exports.

## Demonstration Scenarios

### Scenario 1: Three-Input Parity with XOR Fragment

```typescript
// Objective: XOR(a, XOR(b, c))
const parity3Objective: SynthesisObjective = {
  inputs: ['a', 'b', 'c'],
  outputs: ['parity'],
  truthTable: [
    { inputs: { a: false, b: false, c: false }, outputs: { parity: false } },
    { inputs: { a: false, b: false, c: true }, outputs: { parity: true } },
    // ... all 8 rows
  ],
  maxGates: 10,
  maxDepth: 4,
  searchBudget: 20,
  library: recoveryLibrary, // Contains XOR fragment from Stage 2
  mode: 'recovery-dependent',
};

const result = synthesize(parity3Objective);
// Expected: success, uses XOR fragment, 4 gates total
```

### Scenario 2: Half-Adder with Multi-Output

```typescript
const halfAdderObjective: SynthesisObjective = {
  inputs: ['a', 'b'],
  outputs: ['sum', 'carry'],
  truthTable: [
    { inputs: { a: false, b: false }, outputs: { sum: false, carry: false } },
    { inputs: { a: false, b: true }, outputs: { sum: true, carry: false } },
    { inputs: { a: true, b: false }, outputs: { sum: true, carry: false } },
    { inputs: { a: true, b: true }, outputs: { sum: false, carry: true } },
  ],
  maxGates: 10,
  maxDepth: 3,
  searchBudget: 15,
  library: recoveryLibrary,
  mode: 'recovery-dependent',
};

const result = synthesize(halfAdderObjective);
// Expected: success, both outputs satisfied
```

### Scenario 3: Primitive-Only Mode

```typescript
const primitiveOnlyObjective: SynthesisObjective = {
  // Same as half-adder but primitive-only mode
  mode: 'primitive-only',
  library: new FragmentLibrary(), // Empty library
};

const result = synthesize(primitiveOnlyObjective);
// Expected: success, no fragment provenance
```

### Scenario 4: Budget-Limited Failure

```typescript
const impossibleObjective: SynthesisObjective = {
  inputs: ['a', 'b', 'c'],
  outputs: ['parity'],
  truthTable: parity3TruthTable,
  searchBudget: 3, // Too few for 3-input parity
  mode: 'primitive-only',
};

const result = synthesize(impossibleObjective);
// Expected: outcome === 'budget-exhausted'
```

## Implementation Notes

### Work Package Order

1. **WP1: Types and Contracts** — Define all TypeScript interfaces in `types.ts`
2. **WP2: Graph Transformation** — Implement `transform.ts` operations
3. **WP3: Search Infrastructure** — Implement `signals.ts` and `search.ts`
4. **WP4: Evaluation and Provenance** — Implement `evaluate.ts` and `provenance.ts`
5. **WP5: Execution Trace** — Implement `trace.ts`
6. **WP6: Integration** — Implement `synthesize.ts` and wire components
7. **WP7: Testing** — Write all test files

### Design Rationale

**Why bounded bottom-up search instead of beam search?**
Simpler to implement correctly, fully deterministic without heuristic scoring, and sufficient for the small circuit sizes (≤12 inputs, ≤20 gates budget) in scope.

**Why signal vectors instead of on-demand simulation?**
Signal vectors enable efficient output matching and candidate deduplication without repeated simulation. For small circuits, the vector size (≤4096 elements) is manageable.

**Why separate provenance module?**
Provenance is a cross-cutting concern that needs careful management during transformation, pruning, and result assembly. A dedicated module ensures consistency.

**Why trace memory bounds?**
Synthesis can explore many states. Bounded traces prevent memory exhaustion while preserving essential operation records for debugging.

### Preserved Invariants

- 12-input limit from Stage 1/2
- No mutation of source material (fragments, library)
- Structural validity of all generated circuits
- Deterministic results for identical inputs
- Complete truth table verification before success
