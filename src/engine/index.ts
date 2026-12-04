/** Circutroph engine public API. Framework-independent and deterministic. */
export * from './types';
export {
  GATE_ARITY,
  GATE_TYPES,
  evaluateGate,
  gateTruthTable,
  isGateType,
} from './gates';
export { validateCircuit } from './validate';
export { simulateCircuit, gateTopologicalOrder, type SimulationOutputs } from './simulate';
export {
  generateTruthTable,
  DEFAULT_MAX_TRUTH_TABLE_INPUTS,
  type TruthTable,
  type TruthTableRow,
} from './truthtable';
export { validateSpec } from './spec';
export {
  parseCircuitJson,
  parseSpecJson,
  CIRCUIT_FORMAT,
  CIRCUIT_VERSION,
  SPEC_FORMAT,
  SPEC_VERSION,
} from './json';
export {
  analyzeAgainstSpec,
  characteriseGates,
  evidenceFromAnalysis,
  type AnalysisOutcome,
  type ContextualRejection,
  type Counterexample,
  type FailureAnalysis,
  type FunctionalVerdict,
  type GateCharacter,
  type OutputStatistic,
  type RecoveryEvidence,
} from './analysis';
export { extractFragments, DEFAULT_EXTRACTION_LIMITS, type ExtractionLimits, type ExtractionReport } from './extract';
export {
  buildFragment,
  type BoundaryMapping,
  type ExtractionMethod,
  type Fragment,
  type FragmentProvenance,
} from './fragment';
export { computeSignature, areFunctionallyEquivalent, type FunctionalSignature, type InputMapping } from './signature';
export { FragmentLibrary, LIBRARY_FORMAT, LIBRARY_VERSION } from './library';

// --- Stage 3: radiotrophic synthesis ------------------------------------------
export type {
  FragmentInstance,
  RecoveryRequirement,
  SearchAccounting,
  SearchPolicy,
  SearchStop,
  SearchStopReason,
  SearchTerminationReason,
  SynthesisCandidate,
  SynthesisMode,
  SynthesisObjective,
  SynthesisOutcome,
  SynthesisResult,
  SynthesisStatistics,
  SynthesisTrace,
  TraceEntry,
} from './synthesis-types';
export {
  MAX_SEARCH_BUDGET,
  SEARCH_POLICIES,
  MAX_SYNTHESIS_DEPTH,
  MAX_SYNTHESIS_GATES,
  SYNTHESIS_MODES,
  executeSynthesis,
  synthesize,
  validateObjective,
  type ObjectiveValidation,
} from './synthesize';
export {
  combineCircuits,
  generateNodeId,
  instantiateFragment,
  pruneUnused,
  validateTransformedCircuit,
  type InstantiatedFragment,
  type PruneResult,
} from './transform';
export {
  computeFragmentVector,
  computeGateVector,
  computeVectorFromSignature,
  inputSignalVectors,
  vectorKey,
  vectorMatches,
  type SignalVector,
} from './signals';
export {
  MAX_STORED_MISMATCHES,
  calculateMetrics,
  rankCandidates,
  rankVerifiedCandidates,
  verifyAgainstObjective,
  type CircuitMetrics,
  type ObjectiveBehaviour,
  type ObjectiveVerification,
  type RankedCandidates,
} from './evaluate';
export { ProvenanceAccumulator } from './provenance';
export { rootInfluence, type RootInfluence } from './influence';
export { DEFAULT_MAX_TRACE_ENTRIES, MAX_TRACE_ENTRIES_LIMIT, TraceBuilder } from './trace';
export {
  MAX_AGENDA_ENTRIES,
  MAX_ALTERNATIVES_PER_KEY,
  MAX_ENUMERATION_STEPS,
  MAX_FRAGMENT_SETS_PER_VECTOR,
  MAX_FRAGMENT_INPUTS,
  MAX_POOL_SIGNALS,
  MAX_RETURNED_CANDIDATES,
  MAX_SOURCE_VARIANTS,
  allOutputsSatisfied,
  assembleCandidate,
  checkOutputSatisfaction,
  expandWithFragment,
  expandWithPrimitive,
  initializeSearch,
  outputTargets,
  runSearch,
  type AssembledCandidate,
  type CandidateState,
  type SearchBounds,
  type SearchCandidate,
  type SearchOutcome,
} from './search';

// --- Stage 4: comparative evaluation ------------------------------------------
export {
  evaluateComparison,
  type CircuitAssessment,
  type ComparisonResult,
  type ComparisonSummary,
  type EvaluationSubject,
  type FragmentContribution,
  type ImprovementMetrics,
  type RankingEntry,
} from './evaluate-comparison';
export {
  runBenchmark,
  type BenchmarkCondition,
  type BenchmarkObjective,
  type BenchmarkRun,
  type BlockedRun,
  type ExecutedRun,
  type ResultKind,
  type ReuseSummary,
} from './benchmark';
