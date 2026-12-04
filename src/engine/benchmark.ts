/**
 * Stage 4: lightweight comparative runner.
 *
 * Runs the same objectives, with identical gate limits, depth limits and search
 * budgets, under several experimental conditions that differ only in synthesis
 * mode and fragment library. It reuses `synthesize` and `evaluateComparison`
 * unchanged and adds no search logic.
 *
 * Purity: no I/O and no global state. Wall-clock time is the only
 * non-deterministic quantity, so the caller injects the clock; every other
 * field of a run is a deterministic function of the inputs.
 *
 * Interpretation limits (see also the benchmark report):
 * - `reuse` separates three facts about the returned circuit: fragment
 *   instances present (and the gates mapped from them), instances with
 *   verified functional influence (a two-constant intervention at the
 *   fragment root changes an output), and the gates of those instances. None
 *   of them shows that a fragment made the search cheaper.
 * - Conditions differ in more than the library: `recovery-dependent` mode
 *   refuses any result without functional recovered material, so a condition
 *   using it can fail where primitive-only synthesis succeeds.
 */

import { evaluateComparison } from './evaluate-comparison';
import { MAX_ENUMERATION_STEPS } from './search';
import { synthesize } from './synthesize';
import type { FragmentLibrary } from './library';
import type { Circuit, CircuitSpec } from './types';
import type {
  RecoveryRequirement,
  SearchPolicy,
  SearchStop,
  SearchTerminationReason,
  SynthesisMode,
  SynthesisOutcome,
} from './synthesis-types';

/** An experimental condition: how synthesis is configured, not how well it did. */
export interface BenchmarkCondition {
  /** Short stable label, e.g. 'A'. */
  readonly id: string;
  readonly label: string;
  readonly mode: SynthesisMode;
  readonly library: FragmentLibrary;
  /** Search policy for this condition; omitted means the engine default (`bounded-optimisation`). */
  readonly searchPolicy?: SearchPolicy;
  /**
   * When set, the condition cannot be executed and this explains why. The
   * condition is reported as blocked and no synthesis is run for it: running
   * with an empty library would only measure the absence of material.
   */
  readonly blocker?: string;
}

/** One objective, defined once and applied identically to every condition. */
export interface BenchmarkObjective {
  readonly id: string;
  readonly description: string;
  /** Must carry a complete truth table. */
  readonly specification: CircuitSpec;
  readonly maxGates: number;
  readonly maxDepth: number;
  readonly searchBudget: number;
}

export interface ReuseSummary {
  /** Fragment instances in the returned circuit. */
  readonly instances: number;
  /** Instances with verified functional influence on at least one objective output. */
  readonly functionalInstances: number;
  /** Gates mapped from all present instances (structural; includes non-influential instances). */
  readonly gates: number;
  /** Gates mapped from the instances with verified influence. */
  readonly influentialGates: number;
  /** Sorted distinct source circuit ids of the instantiated fragments. */
  readonly distinctSources: readonly string[];
}

/** What a run produced, in terms that separate success from success with reuse. */
export type ResultKind = 'success-with-reuse' | 'success-without-reuse' | 'no-success';

export interface ExecutedRun {
  readonly executed: true;
  readonly objectiveId: string;
  readonly conditionId: string;
  readonly limits: { readonly maxGates: number; readonly maxDepth: number; readonly searchBudget: number };
  readonly libraryFragments: number;
  readonly outcome: SynthesisOutcome;
  readonly recoveryRequirement: RecoveryRequirement;
  readonly resultKind: ResultKind;
  /** The returned circuit, so callers can verify it independently; null when none was returned. */
  readonly circuit: Circuit | null;
  /** Re-verification of the returned circuit by the evaluation framework; null when none was returned. */
  readonly correct: boolean | null;
  readonly gateCount: number | null;
  readonly depth: number | null;
  /** Effort when the first verified candidate was found; null if none. */
  readonly discoveryEffort: number | null;
  readonly totalEffort: number | null;
  readonly enumerationSteps: number | null;
  readonly duplicateEvaluations: number | null;
  readonly runtimeMs: number;
  readonly reuse: ReuseSummary;
  /** Reason from the terminal trace entry; null when no search ran. */
  readonly termination: SearchTerminationReason | null;
  /** Structured stop (policy, reason, limits reached) from the engine; null when no search ran. */
  readonly stop: SearchStop | null;
  /**
   * True when the hard enumeration cap was exceeded, so operand enumeration was
   * truncated. This can be true for a successful run too: the solution was then
   * found within an incomplete enumeration, and effort figures reflect that.
   * Note that Stage 3 reports a `candidate-limit` stop as outcome
   * `budget-exhausted` even when search budget remains.
   */
  readonly enumerationCapReached: boolean;
  /** Trace entries dropped by the trace bound (counters stay exact). */
  readonly traceEntriesDropped: number;
}

export interface BlockedRun {
  readonly executed: false;
  readonly objectiveId: string;
  readonly conditionId: string;
  readonly blocker: string;
}

export type BenchmarkRun = ExecutedRun | BlockedRun;

const NO_REUSE: ReuseSummary = { instances: 0, functionalInstances: 0, gates: 0, influentialGates: 0, distinctSources: [] };

/** Run every objective under every condition, in the given (stable) order. */
export function runBenchmark(params: {
  readonly objectives: readonly BenchmarkObjective[];
  readonly conditions: readonly BenchmarkCondition[];
  /** Monotonic millisecond clock, injected to keep this module deterministic. */
  readonly now: () => number;
}): readonly BenchmarkRun[] {
  const runs: BenchmarkRun[] = [];
  for (const objective of params.objectives) {
    const { specification } = objective;
    for (const condition of params.conditions) {
      if (condition.blocker !== undefined) {
        runs.push({ executed: false, objectiveId: objective.id, conditionId: condition.id, blocker: condition.blocker });
        continue;
      }
      const started = params.now();
      const result = synthesize({
        inputs: specification.inputs,
        outputs: specification.outputs,
        truthTable: specification.truthTable ?? [],
        maxGates: objective.maxGates,
        maxDepth: objective.maxDepth,
        searchBudget: objective.searchBudget,
        library: condition.library,
        mode: condition.mode,
        ...(condition.searchPolicy === undefined ? {} : { searchPolicy: condition.searchPolicy }),
      });
      const runtimeMs = params.now() - started;

      const best = result.candidates[0];
      const assessment = result.circuit === undefined
        ? undefined
        : evaluateComparison({ circuit: result.circuit, specification, synthesisResult: result }).synthesized;

      const instances = best?.fragmentInstances ?? [];
      const reuse: ReuseSummary = instances.length === 0 ? NO_REUSE : {
        instances: instances.length,
        functionalInstances: instances.filter((instance) => instance.contributesToOutputs.length > 0).length,
        gates: instances.reduce((sum, instance) => sum + Object.keys(instance.gateMapping).length, 0),
        influentialGates: instances.filter((instance) => instance.contributesToOutputs.length > 0)
          .reduce((sum, instance) => sum + Object.keys(instance.gateMapping).length, 0),
        distinctSources: [...new Set(instances.map((instance) => instance.provenance.sourceCircuitId))].sort(),
      };

      const terminal = result.trace.entries.find((entry) => entry.type === 'search-terminated');
      const termination = terminal?.type === 'search-terminated' ? terminal.reason : null;
      const accounting = result.searchAccounting;
      const success = result.outcome === 'success' && assessment !== undefined;

      runs.push({
        executed: true,
        objectiveId: objective.id,
        conditionId: condition.id,
        limits: { maxGates: objective.maxGates, maxDepth: objective.maxDepth, searchBudget: objective.searchBudget },
        libraryFragments: condition.library.listAll().length,
        outcome: result.outcome,
        recoveryRequirement: result.recoveryRequirement,
        resultKind: !success ? 'no-success' : reuse.functionalInstances > 0 ? 'success-with-reuse' : 'success-without-reuse',
        circuit: result.circuit ?? null,
        correct: assessment === undefined ? null : assessment.correct,
        gateCount: assessment === undefined ? null : assessment.metrics.gateCount,
        depth: assessment === undefined ? null : assessment.metrics.depth,
        discoveryEffort: accounting?.discoveryEffort ?? null,
        totalEffort: accounting?.effort ?? null,
        enumerationSteps: accounting?.enumerationSteps ?? null,
        duplicateEvaluations: accounting?.duplicateEvaluations ?? null,
        runtimeMs,
        reuse,
        termination,
        stop: result.searchStop ?? null,
        enumerationCapReached: (accounting?.enumerationSteps ?? 0) > MAX_ENUMERATION_STEPS,
        traceEntriesDropped: result.trace.droppedEntries ?? 0,
      });
    }
  }
  return runs;
}
