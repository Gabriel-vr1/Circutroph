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
