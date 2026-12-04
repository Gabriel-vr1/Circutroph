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
  type BoundaryMapping,
  type ExtractionMethod,
  type Fragment,
  type FragmentProvenance,
} from './fragment';
export { computeSignature, areFunctionallyEquivalent, type FunctionalSignature, type InputMapping } from './signature';
export { FragmentLibrary, LIBRARY_FORMAT, LIBRARY_VERSION } from './library';
