/**
 * Stage 3 synthesis contracts.
 *
 * These types live outside `types.ts` because `SynthesisObjective` references
 * `FragmentLibrary`; `library.ts` already imports `types.ts`, so keeping the
 * synthesis contracts separate avoids a types <-> library dependency cycle.
 * All imports here are type-only and erased at compile time.
 *
 * Runtime-safety contract for implementers of these types (not enforceable by
 * the type system):
 * - Identifier-keyed maps (`gateMapping`, `boundaryMapping`) must be built with
 *   `Object.create(null)` and read with own-property checks, so ids such as
 *   `__proto__` or `constructor` cannot corrupt lookups.
 * - Every identifier placed in these records must satisfy `isIdentifier`.
 * - `inputs.length` must not exceed `MAX_TRUTH_TABLE_INPUTS` (12); the vector
 *   length used by synthesis is `2 ** inputs.length`.
 * - Optional properties are never assigned `undefined`
 *   (`exactOptionalPropertyTypes`); omit the property instead.
 */

import type { FragmentProvenance } from './fragment';
import type { FragmentLibrary } from './library';
import type {
  Circuit,
  GateType,
  SpecTruthTableRow,
  ValidationIssue,
} from './types';

/** Synthesis mode determines whether recovered material is required. */
export type SynthesisMode = 'recovery-dependent' | 'primitive-only';

/** Strongly typed synthesis request. */
export interface SynthesisObjective {
  /** Named Boolean inputs (at most 12, matching the Stage 1/2 limit). */
  readonly inputs: readonly string[];
  /** Named Boolean outputs. */
  readonly outputs: readonly string[];
  /** Complete target truth table: one row per input combination (2^inputs). */
  readonly truthTable: readonly SpecTruthTableRow[];
  /** Maximum expanded primitive gate count of an accepted circuit. */
  readonly maxGates: number;
  /** Maximum combinational depth of an accepted circuit. */
  readonly maxDepth: number;
  /** Search budget: maximum primitive gates that may be expanded during search. */
  readonly searchBudget: number;
  /** Fragment library to draw recovered material from (may be empty). */
  readonly library: FragmentLibrary;
  /** Synthesis mode. */
  readonly mode: SynthesisMode;
}

/**
 * Synthesis outcome classification.
 * - `invalid`: the objective was rejected; no search was performed.
 * - `success`: at least one correct circuit satisfying all constraints was found.
 * - `budget-exhausted`: the search budget ran out before a solution was found.
 * - `unsuccessful`: the search finished within budget without a solution.
 */
export type SynthesisOutcome = 'invalid' | 'success' | 'budget-exhausted' | 'unsuccessful';

/**
 * Whether the recovery-dependent requirement was met.
 * - `not-required`: the objective did not require recovered material
 *   (primitive-only mode), or no synthesis was run (`invalid` outcome).
 * - `satisfied`: recovery-dependent mode, and a recovered fragment contributes
 *   functionally to the returned circuit.
 * - `unmet`: recovery-dependent mode, and no result with functional recovered
 *   material was produced. A primitive-only circuit is never reported as a
 *   recovery-dependent success.
 */
export type RecoveryRequirement = 'satisfied' | 'not-required' | 'unmet';

/** Provenance record for one fragment instantiation in a synthesized circuit. */
export interface FragmentInstance {
  /** Library fragment id. */
  readonly fragmentId: string;
  /**
   * The source-specific provenance record selected for this instantiation
   * (source circuit id/name, recovery evidence, original gate ids, ...).
   * A library fragment may carry several; this is the one used.
   */
  readonly provenance: FragmentProvenance;
  /** Original fragment gate id -> instantiated gate id in the synthesized circuit. */
  readonly gateMapping: Readonly<Record<string, string>>;
  /** Fragment input id -> circuit signal id driving it. */
  readonly boundaryMapping: Readonly<Record<string, string>>;
  /** Signal id in the synthesized circuit carrying the fragment output. */
  readonly outputSignal: string;
  /** Names of objective outputs this instance contributes to functionally. */
  readonly contributesToOutputs: readonly string[];
}

/** A correct (or under-evaluation) candidate circuit. */
export interface SynthesisCandidate {
  /** The assembled circuit. */
  readonly circuit: Circuit;
  /** Expanded primitive gate count. */
  readonly gateCount: number;
  /** Combinational depth. */
  readonly depth: number;
  /** Fragment instances with provenance. */
  readonly fragmentInstances: readonly FragmentInstance[];
  /** Expanded primitive gates consumed when the candidate was discovered. */
  readonly searchEffort: number;
}

/** Summary statistics for one synthesis run. */
export interface SynthesisStatistics {
  readonly candidatesEvaluated: number;
  readonly fragmentsConsidered: number;
  /** Expanded primitive gates (fragment gates counted individually). */
  readonly searchEffortExpended: number;
  readonly budgetRemaining: number;
  /** Candidates evaluated and rejected as functionally or structurally incorrect. */
  readonly rejectedCandidates: number;
}

/**
 * Where search effort went. `effort` (the budget unit) counts every attempted
 * semantic evaluation of an agenda entry, so duplicate work stays visible;
 * the fields below split it by what the attempt produced. Invariant:
 * `effort = novelEffort + alternativeEffort + duplicateEffort + failedEffort`.
 */
export interface SearchAccounting {
  /** Expanded primitive gates consumed (the budgeted quantity). */
  readonly effort: number;
  /** Agenda entries evaluated (one per attempted semantic evaluation). */
  readonly evaluations: number;
  /** Evaluations that added a new signal to the enumeration pool. */
  readonly novelExpansions: number;
  /** Evaluations rejected because an equivalent signal already existed. */
  readonly duplicateEvaluations: number;
  /**
   * Duplicate evaluations kept as joint-output alternatives: they match an
   * objective output, are not dominated, and can still fit the gate bound
   * together with the other outputs. They are not added to the enumeration pool.
   */
  readonly alternativesRetained: number;
  /** Evaluations that could not be committed (invalid vector or expansion failure). */
  readonly failedEvaluations: number;
  readonly novelEffort: number;
  readonly alternativeEffort: number;
  readonly duplicateEffort: number;
  readonly failedEffort: number;
  /** Operand combinations examined while building the agenda. */
  readonly enumerationSteps: number;
  /** Effort spent when the first verified candidate was found; null if none. */
  readonly discoveryEffort: number | null;
}

/** Bounded record of operations actually executed. */
export interface SynthesisTrace {
  readonly entries: readonly TraceEntry[];
  readonly terminationReason: string;
  /**
   * Number of entries offered but not stored because the trace cap was reached.
   * Omitted when no entry was dropped.
   */
  readonly droppedEntries?: number;
}

/** Why a search stopped; carried by the terminal `search-terminated` entry. */
export type SearchTerminationReason =
  | 'success'
  | 'budget-exhausted'
  | 'exhausted-search-space'
  | 'recovery-unmet'
  | 'candidate-limit';

export type TraceEntry =
  | { readonly type: 'objective-accepted' }
  | { readonly type: 'objective-rejected'; readonly issues: readonly ValidationIssue[] }
  | { readonly type: 'iteration-started'; readonly iteration: number; readonly budgetRemaining: number }
  | { readonly type: 'fragment-considered'; readonly fragmentId: string; readonly mappingCount: number }
  | {
    readonly type: 'fragment-selected';
    readonly fragmentId: string;
    readonly gateCount: number;
    /** Fragment input id -> circuit signal id (ids only). */
    readonly boundaryMapping?: Readonly<Record<string, string>>;
  }
  | { readonly type: 'fragment-instantiated'; readonly fragmentId: string; readonly gateCount: number }
  | {
    readonly type: 'candidate-composed';
    readonly gateCount: number;
    readonly depth: number;
    readonly fragmentInstances: number;
  }
  | { readonly type: 'primitive-expanded'; readonly gateType: GateType; readonly signalCount: number }
  | { readonly type: 'candidate-evaluated'; readonly correct: boolean; readonly gateCount: number }
  | {
    readonly type: 'functional-rejection';
    /** Number of required outputs not matching, or a short reason string. */
    readonly mismatchedOutputs: number | string;
  }
  | { readonly type: 'success'; readonly gateCount: number; readonly depth: number }
  | { readonly type: 'budget-exhausted'; readonly effort: number }
  | { readonly type: 'search-complete'; readonly candidatesFound: number }
  | {
    readonly type: 'search-terminated';
    readonly reason: SearchTerminationReason;
    /** Expanded primitive gates consumed. */
    readonly effort: number;
  };

/** Complete synthesis result. */
export interface SynthesisResult {
  readonly outcome: SynthesisOutcome;
  /** Recovery-dependent requirement status; see {@link RecoveryRequirement}. */
  readonly recoveryRequirement: RecoveryRequirement;
  /** The best circuit, present only when `outcome` is `success`. */
  readonly circuit?: Circuit;
  /** All correct candidates, ranked by gate count, then depth, then discovery order. */
  readonly candidates: readonly SynthesisCandidate[];
  readonly trace: SynthesisTrace;
  readonly statistics: SynthesisStatistics;
  /** Search resource accounting; omitted when the objective was invalid and no search ran. */
  readonly searchAccounting?: SearchAccounting;
  /** Validation issues, present only when `outcome` is `invalid`. */
  readonly issues?: readonly ValidationIssue[];
}
