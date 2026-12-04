/**
 * Stage 4: Comparative Evaluation Framework
 *
 * Provides deterministic comparison of synthesized circuits against baseline alternatives.
 */

import type { Circuit, GateType, CircuitSpec } from './types';
import type { Counterexample } from './analysis';
import type { SynthesisStatistics, FragmentInstance } from './synthesis-types';
import { calculateMetrics, verifyAgainstObjective } from './evaluate';
import { GATE_TYPES } from './gates';

// =============================================================================
// Public Types
// =============================================================================

/** A circuit to evaluate with optional metadata. */
export interface EvaluationSubject {
  /** The circuit to evaluate. */
  readonly circuit: Circuit;
  /** Optional name for identification. */
  readonly name?: string;
  /** Whether this is the synthesized circuit (for comparison). */
  readonly isSynthesized?: boolean;
  /** Synthesis statistics if available. */
  readonly synthesisMetadata?: SynthesisStatistics;
  /** Fragment instances if this is a synthesized circuit. */
  readonly fragmentInstances?: readonly FragmentInstance[];
}

/** Result of evaluating a single circuit. */
export interface CircuitAssessment {
  /** Name identifying this circuit. */
  readonly name: string;
  /** Whether the circuit satisfies the specification. */
  readonly correct: boolean;
  /** Counterexamples if incorrect. */
  readonly counterexamples?: readonly Counterexample[];
  /** Structural metrics. */
  readonly metrics: CircuitMetrics;
  /** Count of each gate type used. */
  readonly gateTypeCounts: Readonly<Record<GateType, number>>;
  /** Fragment contribution if synthesized. */
  readonly fragmentContribution?: FragmentContribution;
  /** Search effort expended (if synthesized). */
  readonly synthesisEffort?: number;
}

/** Fragment contribution summary for synthesized circuits. */
export interface FragmentContribution {
  /** Number of fragment instances used. */
  readonly fragmentCount: number;
  /** Total gates from fragments. */
  readonly fragmentGateCount: number;
  /** Total gates in the circuit. */
  readonly totalGateCount: number;
  /** Ratio of fragment gates to total gates. */
  readonly contributionRatio: number;
  /** Source circuit identifiers. */
  readonly sources: readonly string[];
}

/** Structural metrics for a circuit. */
export interface CircuitMetrics {
  /** Total gate count. */
  readonly gateCount: number;
  /** Combinational depth. */
  readonly depth: number;
  /** Gates with a path to an output. */
  readonly reachableGateCount: number;
}

/** Comparative evaluation result. */
export interface ComparisonResult {
  /** The specification used for evaluation. */
  readonly specification: CircuitSpec;
  /** Assessment of the synthesized circuit. */
  readonly synthesized: CircuitAssessment;
  /** Assessments of baseline circuits. */
  readonly baselines: readonly CircuitAssessment[];
  /** Ranking of all circuits. */
  readonly ranking: readonly RankingEntry[];
  /** Summary of the comparison. */
  readonly summary: ComparisonSummary;
}

/** Entry in the ranking. */
export interface RankingEntry {
  /** Name of the circuit. */
  readonly name: string;
  /** Rank position (1 = best). */
  readonly rank: number;
  /** Whether this is the synthesized circuit. */
  readonly isSynthesized: boolean;
  /** Whether the circuit is correct. */
  readonly correct: boolean;
  /** Gate count. */
  readonly gateCount: number;
  /** Combinational depth. */
  readonly depth: number;
  /** Improvement metrics (only for synthesized circuit). */
  readonly improvement?: ImprovementMetrics;
}

/** Improvement metrics for synthesized vs baseline. */
export interface ImprovementMetrics {
  /** Gate count improvement percentage (positive = better). */
  readonly gateCountImprovement: number;
  /** Depth improvement percentage (positive = better). */
  readonly depthImprovement: number;
}

/** Summary of the comparison. */
export interface ComparisonSummary {
  /** Whether the synthesized circuit ranks first. */
  readonly synthesizedWins: boolean;
  /** Name of the best circuit. */
  readonly bestName: string;
  /** Overall improvement percentage over best baseline (0 if baseline wins). */
  readonly improvementOverBaseline: number;
  /** Search effort per gate (if available). */
  readonly effortEfficiency: number | null;
}

// =============================================================================
// Internal Helpers
// =============================================================================

/** Count gate types in a circuit. */
function countGateTypes(circuit: Circuit): Record<GateType, number> {
  const counts: Record<GateType, number> = Object.fromEntries(
    GATE_TYPES.map((t) => [t, 0]),
  ) as Record<GateType, number>;

  for (const gate of circuit.gates) {
    counts[gate.type] = (counts[gate.type] ?? 0) + 1;
  }

  return counts;
}

/** Verify a circuit against a specification. */
function verifyCircuitAgainstSpec(
  circuit: Circuit,
  specification: CircuitSpec,
): { correct: boolean; counterexamples?: readonly Counterexample[] } {
  if (!specification.truthTable) {
    return { correct: false };
  }

  const verification = verifyAgainstObjective(circuit, {
    inputs: specification.inputs,
    outputs: specification.outputs,
    truthTable: specification.truthTable,
  });

  if (verification.mismatches.length > 0) {
    return { correct: verification.correct, counterexamples: verification.mismatches };
  }
  return { correct: verification.correct };
}

/** Compute fragment contribution from instances. */
function computeFragmentContribution(
  fragmentInstances: readonly FragmentInstance[],
  totalGateCount: number,
): FragmentContribution {
  const fragmentCount = fragmentInstances.length;
  const fragmentGateCount = fragmentInstances.reduce(
    (sum, inst) => sum + Object.keys(inst.gateMapping).length,
    0,
  );

  const sources = [
    ...new Set(fragmentInstances.map((inst) => inst.provenance.sourceCircuitId)),
  ];

  return {
    fragmentCount,
    fragmentGateCount,
    totalGateCount,
    contributionRatio: totalGateCount > 0 ? fragmentGateCount / totalGateCount : 0,
    sources,
  };
}

/** Assess a single circuit. */
function assessCircuit(
  circuit: Circuit,
  specification: CircuitSpec,
  name: string,
  metadata?: {
    synthesisMetadata?: SynthesisStatistics;
    fragmentInstances?: readonly FragmentInstance[];
  },
): CircuitAssessment {
  const { correct, counterexamples } = verifyCircuitAgainstSpec(circuit, specification);

  const metricsResult = calculateMetrics(circuit);
  const metrics: CircuitMetrics = metricsResult.ok
    ? metricsResult.value
    : { gateCount: circuit.gates.length, depth: 0, reachableGateCount: 0 };

  const gateTypeCounts = countGateTypes(circuit);

  // Build base assessment
  const base: CircuitAssessment = {
    name,
    correct,
    metrics,
    gateTypeCounts,
  };

  // Add optional fields only when we have values
  const withCounterexamples = counterexamples
    ? { ...base, counterexamples }
    : base;

  if (metadata?.fragmentInstances && metadata.fragmentInstances.length > 0) {
    return {
      ...withCounterexamples,
      fragmentContribution: computeFragmentContribution(
        metadata.fragmentInstances,
        metrics.gateCount,
      ),
    };
  }

  if (metadata?.synthesisMetadata) {
    return {
      ...withCounterexamples,
      synthesisEffort: metadata.synthesisMetadata.searchEffortExpended,
    };
  }

  return withCounterexamples;
}

/** Compute improvement percentage (positive = synthesized better). */
function improvementPercentage(
  synthesizedValue: number,
  baselineValue: number,
): number {
  if (baselineValue === 0) {
    return 0;
  }
  return ((baselineValue - synthesizedValue) / baselineValue) * 100;
}

/** Rank assessments deterministically. */
function rankAssessments(
  synthesized: CircuitAssessment,
  baselines: readonly CircuitAssessment[],
): readonly RankingEntry[] {
  // Combine all assessments
  const all = [
    { assessment: synthesized, isSynthesized: true },
    ...baselines.map((b) => ({ assessment: b, isSynthesized: false })),
  ];

  // Sort: correct > incorrect, then gate count ascending, then depth ascending
  const sorted = [...all].sort((a, b) => {
    // Correct circuits outrank incorrect
    if (a.assessment.correct !== b.assessment.correct) {
      return a.assessment.correct ? -1 : 1;
    }
    // Lower gate count wins
    if (a.assessment.metrics.gateCount !== b.assessment.metrics.gateCount) {
      return a.assessment.metrics.gateCount - b.assessment.metrics.gateCount;
    }
    // Lower depth wins
    if (a.assessment.metrics.depth !== b.assessment.metrics.depth) {
      return a.assessment.metrics.depth - b.assessment.metrics.depth;
    }
    // Stable order: synthesized first, then alphabetical
    if (a.isSynthesized !== b.isSynthesized) {
      return a.isSynthesized ? -1 : 1;
    }
    return a.assessment.name.localeCompare(b.assessment.name);
  });

  // Find best baseline for improvement calculation
  const bestBaseline = baselines
    .filter((b) => b.correct)
    .sort((a, b) => {
      if (a.metrics.gateCount !== b.metrics.gateCount) {
        return a.metrics.gateCount - b.metrics.gateCount;
      }
      return a.metrics.depth - b.metrics.depth;
    })[0];

  // Assign ranks
  const entries: RankingEntry[] = [];
  let currentRank = 1;
  let prevCorrect = true;
  let prevGateCount = 0;
  let prevDepth = 0;

  for (let i = 0; i < sorted.length; i++) {
    const { assessment, isSynthesized } = sorted[i]!;

    // Update rank (ties allowed for same metrics)
    if (i > 0) {
      if (
        assessment.correct !== prevCorrect ||
        assessment.metrics.gateCount !== prevGateCount ||
        assessment.metrics.depth !== prevDepth
      ) {
        currentRank = i + 1;
      }
    }

    const entry: RankingEntry = {
      name: assessment.name,
      rank: currentRank,
      isSynthesized,
      correct: assessment.correct,
      gateCount: assessment.metrics.gateCount,
      depth: assessment.metrics.depth,
    };

    // Add improvement metrics for synthesized circuit
    if (isSynthesized && bestBaseline && synthesized.correct) {
      const improvement: ImprovementMetrics = {
        gateCountImprovement: improvementPercentage(
          synthesized.metrics.gateCount,
          bestBaseline.metrics.gateCount,
        ),
        depthImprovement: improvementPercentage(
          synthesized.metrics.depth,
          bestBaseline.metrics.depth,
        ),
      };
      entries.push({ ...entry, improvement });
    } else {
      entries.push(entry);
    }

    prevCorrect = assessment.correct;
    prevGateCount = assessment.metrics.gateCount;
    prevDepth = assessment.metrics.depth;
  }

  return entries;
}

/** Generate comparison summary. */
function generateSummary(
  synthesized: CircuitAssessment,
  ranking: readonly RankingEntry[],
): ComparisonSummary {
  const synthesizedEntry = ranking.find((r) => r.isSynthesized);
  const synthesizedWins = synthesizedEntry?.rank === 1 && synthesizedEntry.correct;

  // Find best circuit name
  const bestEntry = ranking.find((r) => r.correct && r.rank === 1);
  const bestName = bestEntry?.name ?? synthesized.name;

  // Compute overall improvement
  let improvementOverBaseline = 0;
  if (synthesizedEntry?.improvement && synthesizedWins) {
    // Average of gate count and depth improvement
    improvementOverBaseline =
      (synthesizedEntry.improvement.gateCountImprovement +
        synthesizedEntry.improvement.depthImprovement) /
      2;
  }

  // Compute effort efficiency
  const effortEfficiency =
    synthesized.synthesisEffort !== undefined && synthesized.metrics.gateCount > 0
      ? synthesized.synthesisEffort / synthesized.metrics.gateCount
      : null;

  return {
    synthesizedWins,
    bestName,
    improvementOverBaseline: Math.round(improvementOverBaseline * 100) / 100,
    effortEfficiency,
  };
}

// =============================================================================
// Main Entry Point
// =============================================================================

/**
 * Evaluate a synthesized circuit against baseline alternatives.
 *
 * @param params.circuit - The synthesized circuit to evaluate
 * @param params.specification - The specification to evaluate against
 * @param params.synthesisResult - Optional synthesis result for metadata
 * @param params.baselines - Optional baseline circuits for comparison
 * @returns Comparative evaluation result
 */
export function evaluateComparison(params: {
  readonly circuit: Circuit;
  readonly specification: CircuitSpec;
  readonly synthesisResult?: {
    readonly circuit?: Circuit;
    readonly statistics?: SynthesisStatistics;
    readonly candidates?: readonly { readonly fragmentInstances?: readonly FragmentInstance[] }[];
  };
  readonly baselines?: readonly EvaluationSubject[];
}): ComparisonResult {
  const { circuit, specification, synthesisResult, baselines } = params;

  // Extract fragment instances from first candidate if available
  const fragmentInstances = synthesisResult?.candidates?.[0]?.fragmentInstances;

  // Build metadata only when we have actual values
  const stats = synthesisResult?.statistics;
  const hasFragments = fragmentInstances && fragmentInstances.length > 0;
  const metadata =
    stats || hasFragments
      ? {
          ...(stats ? { synthesisMetadata: stats } : {}),
          ...(hasFragments ? { fragmentInstances: fragmentInstances as readonly FragmentInstance[] } : {}),
        }
      : undefined;

  // Assess synthesized circuit
  const synthesized = assessCircuit(
    circuit,
    specification,
    'synthesized',
    metadata,
  );

  // Assess each baseline
  const baselineAssessments: CircuitAssessment[] = (baselines ?? []).map(
    (baseline, index) =>
      assessCircuit(
        baseline.circuit,
        specification,
        baseline.name ?? `baseline-${index}`,
      ),
  );

  // Rank all assessments
  const ranking = rankAssessments(synthesized, baselineAssessments);

  // Generate summary
  const summary = generateSummary(synthesized, ranking);

  return {
    specification,
    synthesized,
    baselines: baselineAssessments,
    ranking,
    summary,
  };
}
