# Design Document — Stage 4: Comparative Evaluation

## Overview

Stage 4 implements a deterministic comparative evaluation framework. It takes synthesized circuits from Stage 3, evaluates them against baseline alternatives, and produces structured comparison reports. The design follows the same principles as earlier stages: determinism, purity, and framework independence.

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         Evaluation Framework                                 │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐        │
│  │ Evaluation      │───▶│ Individual      │───▶│ Comparative     │        │
│  │ Request         │    │ Assessment      │    │ Summary         │        │
│  └─────────────────┘    └────────┬────────┘    └─────────────────┘        │
│                                  │                                          │
│                                  ▼                                          │
│                         ┌─────────────────┐                                │
│                         │ Verification    │                                │
│                         │ (Stage 1/2)     │                                │
│                         └─────────────────┘                                │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

## Module Organization

| Module | Responsibility |
|--------|---------------|
| `evaluate-comparison.ts` | Comparative evaluation entry point and types |
| `benchmark.ts` | `runBenchmark`: pure runner over objectives x conditions (injected clock), reusing `synthesize` and `evaluateComparison` |
| `index.ts` (extended) | Public API exports |

## Components and Interfaces

### Evaluation Types

```typescript
/** A circuit to evaluate with optional name. */
export interface EvaluationSubject {
  readonly circuit: Circuit;
  readonly name?: string;
  readonly isSynthesized?: boolean;
  readonly synthesisMetadata?: SynthesisStatistics;
  readonly fragmentInstances?: readonly FragmentInstance[];
}

/** Result of evaluating a single circuit. */
export interface CircuitAssessment {
  readonly name: string;
  readonly correct: boolean;
  readonly counterexamples?: readonly Counterexample[];
  readonly metrics: CircuitMetrics;
  readonly gateTypeCounts: Readonly<Record<GateType, number>>;
  readonly fragmentContribution?: FragmentContribution;
  readonly synthesisEffort?: number;
}

/** Fragment contribution summary. */
export interface FragmentContribution {
  readonly fragmentCount: number;
  readonly fragmentGateCount: number;
  readonly totalGateCount: number;
  readonly contributionRatio: number;
  readonly sources: readonly string[];
}

/** Comparative evaluation result. */
export interface ComparisonResult {
  readonly specification: Spec;
  readonly synthesized: CircuitAssessment;
  readonly baselines: readonly CircuitAssessment[];
  readonly ranking: readonly RankingEntry[];
  readonly summary: ComparisonSummary;
}

export interface RankingEntry {
  readonly name: string;
  readonly rank: number;
  readonly isSynthesized: boolean;
  readonly correct: boolean;
  readonly gateCount: number;
  readonly depth: number;
  readonly improvement?: ImprovementMetrics;
}

export interface ImprovementMetrics {
  readonly gateCountImprovement: number; // percentage
  readonly depthImprovement: number; // percentage
}

export interface ComparisonSummary {
  readonly synthesizedWins: boolean;
  readonly bestName: string;
  readonly improvementOverBaseline: number; // percentage, 0 if baseline wins
  readonly effortEfficiency: number; // effort per gate, if available
}
```

### Main Evaluation Function

```typescript
/** Evaluate a synthesized circuit against baselines. */
export function evaluateComparison(params: {
  readonly circuit: Circuit;
  readonly specification: Spec;
  readonly synthesisResult?: SynthesisResult;
  readonly baselines?: readonly EvaluationSubject[];
}): ComparisonResult {
  // 1. Assess synthesized circuit
  // 2. Assess each baseline
  // 3. Rank by metrics
  // 4. Compute improvement percentages
  // 5. Generate summary
}
```

### Assessment Function

```typescript
/** Assess a single circuit against a specification. */
function assessCircuit(
  circuit: Circuit,
  specification: Spec,
  name: string,
  metadata?: { synthesisMetadata?, fragmentInstances? }
): CircuitAssessment {
  // 1. Verify against truth table
  // 2. Compute metrics (gate count, depth)
  // 3. Count gate types
  // 4. Analyze fragment contribution if available
}
```

### Ranking Logic

```typescript
/** Rank assessments deterministically. */
function rankAssessments(
  synthesized: CircuitAssessment,
  baselines: readonly CircuitAssessment[]
): readonly RankingEntry[] {
  // 1. Combine all assessments
  // 2. Sort: correct > incorrect, then gate count ascending, then depth ascending
  // 3. Assign ranks (ties allowed)
  // 4. Compute improvement percentages for synthesized vs best baseline
}
```

## Determinism Properties

1. **Verification Determinism**: Same circuit + spec always produces same counterexamples
2. **Metrics Determinism**: Same circuit always produces same gate count and depth
3. **Ranking Determinism**: Same assessments always produce same ranking order

## Error Handling

- Invalid circuits are assessed as incorrect with validation issues
- Missing baselines produce a solo evaluation
- Assessment failures are recorded, not thrown

## Testing Strategy

1. **Unit tests**: Individual assessment, ranking logic, improvement calculation
2. **Integration tests**: Full comparison with Stage 3 synthesized circuits
3. **Property tests**: Determinism across repeated evaluations

## Benchmark Runner

`runBenchmark({ objectives, conditions, now })` returns one `BenchmarkRun` per objective and condition, in input order. A condition with a `blocker` yields a `BlockedRun` without running synthesis. Test support (`tests/engine/stage4-benchmark-support.ts`) builds the libraries: condition C through the real Stage 2 pipeline, condition B by a genuine admission attempt without evidence. Results and limitations are in `benchmark-results.md`.
