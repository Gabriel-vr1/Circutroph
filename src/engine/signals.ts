/**
 * Signal vectors: a signal's Boolean response across every assignment of the
 * objective inputs. For N inputs a vector has 2^N values; row i enumerates
 * the inputs with input 0 as the most significant bit (same ordering as
 * truthtable.ts and signature.ts).
 *
 * All functions are pure and never mutate their arguments.
 */

import type { Fragment } from './fragment';
import { evaluateGate, GATE_ARITY, isGateType } from './gates';
import { MAX_TRUTH_TABLE_INPUTS } from './runtime';
import { gateTopologicalOrder } from './simulate';
import { validateCircuit } from './validate';
import type { EngineResult, GateType, ValidationIssue } from './types';

export type SignalVector = readonly boolean[];

function fail<T>(issue: ValidationIssue): EngineResult<T> {
  return { ok: false, issues: [issue] };
}

/**
 * Canonical input vectors for the given ordered input ids, keyed by id.
 * Input k (0-based) is true on row r when floor(r / 2^(N-1-k)) is odd.
 * Arithmetic is used instead of bit shifts; N is limited to 12.
 */
export function inputSignalVectors(
  inputIds: readonly string[],
): EngineResult<ReadonlyMap<string, SignalVector>> {
  if (!Array.isArray(inputIds)) {
    return fail({ code: 'invalid-input', message: 'input ids must be an array', subject: 'inputs' });
  }
  const count = inputIds.length;
  if (count > MAX_TRUTH_TABLE_INPUTS) {
    return fail({
      code: 'invalid-input',
      message: `signal vectors are limited to ${MAX_TRUTH_TABLE_INPUTS} inputs, found ${count}`,
      subject: 'inputs',
    });
  }
  const seen = new Set<string>();
  for (const id of inputIds) {
    if (typeof id !== 'string') {
      return fail({ code: 'invalid-input', message: 'input ids must be strings', subject: 'inputs' });
    }
    if (seen.has(id)) {
      return fail({ code: 'duplicate-identifier', message: `duplicate input id '${id}'`, subject: id });
    }
    seen.add(id);
  }

  const rows = 2 ** count;
  const vectors = new Map<string, SignalVector>();
  inputIds.forEach((id, index) => {
    const weight = 2 ** (count - 1 - index);
    const vector: boolean[] = [];
    for (let row = 0; row < rows; row++) {
      vector.push(Math.floor(row / weight) % 2 === 1);
    }
    vectors.set(id, vector);
  });
  return { ok: true, value: vectors };
}

/**
 * Apply a primitive gate element-wise across its input vectors.
 * Requires exactly GATE_ARITY[gateType] vectors of equal length.
 */
export function computeGateVector(
  gateType: GateType,
  inputVectors: readonly SignalVector[],
): EngineResult<SignalVector> {
  if (!isGateType(gateType)) {
    return fail({ code: 'unsupported-gate-type', message: `unsupported gate type '${String(gateType)}'`, subject: String(gateType) });
  }
  if (!Array.isArray(inputVectors)) {
    return fail({ code: 'invalid-input', message: 'input vectors must be an array', subject: gateType });
  }
  const arity = GATE_ARITY[gateType];
  if (inputVectors.length !== arity) {
    return fail({
      code: 'invalid-arity',
      message: `${gateType} requires ${arity} input vector(s), found ${inputVectors.length}`,
      subject: gateType,
    });
  }
  const first = inputVectors[0];
  if (!Array.isArray(first)) {
    return fail({ code: 'invalid-input', message: 'input vectors must be arrays', subject: gateType });
  }
  const length = first.length;
  for (const vector of inputVectors) {
    if (!Array.isArray(vector) || vector.length !== length) {
      return fail({ code: 'invalid-input', message: 'input vectors must have equal lengths', subject: gateType });
    }
  }

  const result: boolean[] = [];
  for (let i = 0; i < length; i++) {
    result.push(evaluateGate(gateType, inputVectors.map((vector) => vector[i] === true)));
  }
  return { ok: true, value: result };
}

/**
 * Output vector of a fragment given the signal vectors that drive its
 * boundary inputs. inputSignalVectors[i] drives fragment.circuit.inputs[i]
 * (the fragment's declared boundary input order). All vectors must have the
 * same length (>= 1) and the fragment must expose exactly one output.
 *
 * The circuit is validated and ordered once, then each row is evaluated over
 * a precomputed port-source index; results are identical to running
 * simulateCircuit per row.
 */
export function computeFragmentVector(
  fragment: Fragment,
  inputSignalVectors: readonly SignalVector[],
): EngineResult<SignalVector> {
  const circuit = (fragment as { circuit?: unknown } | null | undefined)?.circuit;
  const structural = validateCircuit(circuit);
  if (!structural.valid) return { ok: false, issues: structural.issues };
  const { inputs, outputs, connections } = fragment.circuit;

  if (outputs.length !== 1) {
    return fail({
      code: 'invalid-output',
      message: `fragment must have exactly one output, found ${outputs.length}`,
      subject: fragment.id,
    });
  }
  if (!Array.isArray(inputSignalVectors)) {
    return fail({ code: 'invalid-input', message: 'input vectors must be an array', subject: 'inputs' });
  }
  if (inputSignalVectors.length !== inputs.length) {
    return fail({
      code: 'invalid-input',
      message: `fragment has ${inputs.length} input(s), found ${inputSignalVectors.length} input vector(s)`,
      subject: 'inputs',
    });
  }
  const length = inputSignalVectors[0]?.length ?? 0;
  for (const vector of inputSignalVectors) {
    if (!Array.isArray(vector) || vector.length !== length) {
      return fail({ code: 'invalid-input', message: 'input vectors must be arrays of equal length', subject: 'inputs' });
    }
    if (!vector.every((value) => typeof value === 'boolean')) {
      return fail({ code: 'invalid-input', message: 'input vectors must contain only booleans', subject: 'inputs' });
    }
  }
  if (length < 1) {
    return fail({ code: 'invalid-input', message: 'input vectors must have at least one row', subject: 'inputs' });
  }

  const order = gateTopologicalOrder(fragment.circuit);
  if (order === null) {
    return fail({ code: 'circular-dependency', message: 'fragment circuit contains a dependency cycle', subject: fragment.id });
  }

  // Node slots: inputs first (declared order), then gates in topological order.
  const slot = new Map<string, number>();
  inputs.forEach((input, index) => slot.set(input.id, index));
  order.forEach((gate, index) => slot.set(gate.id, inputs.length + index));
  const portSources = new Map<string, string>();
  for (const connection of connections) {
    portSources.set(`${connection.to.gateId}:${connection.to.port}`, connection.from);
  }
  const plan = order.map((gate) => {
    const sources: number[] = [];
    for (let port = 0; port < GATE_ARITY[gate.type]; port++) {
      sources.push(slot.get(portSources.get(`${gate.id}:${port}`) ?? '') ?? -1);
    }
    return { type: gate.type, sources };
  });
  const outputSource = outputs[0]?.source;
  const outputSlot = slot.get(outputSource ?? '') ?? -1;

  const values: boolean[] = new Array<boolean>(inputs.length + order.length).fill(false);
  const result: boolean[] = [];
  for (let row = 0; row < length; row++) {
    for (let i = 0; i < inputs.length; i++) values[i] = inputSignalVectors[i]?.[row] === true;
    plan.forEach((step, index) => {
      values[inputs.length + index] = evaluateGate(step.type, step.sources.map((s) => values[s] === true));
    });
    result.push(values[outputSlot] === true);
  }
  return { ok: true, value: result };
}

/**
 * Output vector of a single-output function given as its verified truth vector.
 *
 * `bits[i]` is the output when the function's inputs, in declared order and
 * MSB first, spell the number i (the layout of `computeSignature`). For each
 * row, the operand values select an index into `bits`. Results are identical
 * to `computeFragmentVector` for a fragment whose signature is `bits`, without
 * simulating its gates per row. `inputSignalVectors[j]` drives input j.
 */
export function computeVectorFromSignature(
  bits: readonly boolean[],
  inputSignalVectors: readonly SignalVector[],
): EngineResult<SignalVector> {
  const count = inputSignalVectors.length;
  if (!Array.isArray(bits) || count < 1 || bits.length !== 2 ** count) {
    return fail({ code: 'invalid-input', message: `signature must have 2^${count} entries`, subject: 'signature' });
  }
  const length = inputSignalVectors[0]?.length ?? 0;
  if (length < 1 || inputSignalVectors.some((vector) => !Array.isArray(vector) || vector.length !== length)) {
    return fail({ code: 'invalid-input', message: 'input vectors must be arrays of equal, non-zero length', subject: 'inputs' });
  }
  const result: boolean[] = [];
  for (let row = 0; row < length; row++) {
    let index = 0;
    for (let input = 0; input < count; input++) index = index * 2 + (inputSignalVectors[input]?.[row] === true ? 1 : 0);
    result.push(bits[index] === true);
  }
  return { ok: true, value: result };
}

/**
 * True iff both vectors have the same length and every element is strictly
 * equal. Two empty vectors match. Inputs are not mutated.
 */
export function vectorMatches(signal: SignalVector, target: SignalVector): boolean {
  if (signal.length !== target.length) return false;
  for (let i = 0; i < signal.length; i++) {
    if (signal[i] !== target[i]) return false;
  }
  return true;
}

/**
 * Deterministic '1'/'0' string for a vector, usable as a map key for search
 * deduplication. Only `true` maps to '1'. Inputs are not mutated.
 */
export function vectorKey(vector: SignalVector): string {
  let key = '';
  for (let i = 0; i < vector.length; i++) key += vector[i] === true ? '1' : '0';
  return key;
}
