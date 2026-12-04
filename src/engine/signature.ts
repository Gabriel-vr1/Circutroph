/**
 * Deterministic Boolean functional signatures for single-output fragments.
 *
 * The signature is computed over the fragment circuit's *declared* boundary
 * input order (explicit, not assumed) and is the exhaustive output vector
 * of the fragment's root output. Functional identity is distinct from
 * structural identity: two structurally different fragments may share a
 * functional signature, and equivalence is only ever declared under a
 * caller-defined, compatible input mapping.
 */

import { isRecord, MAX_TRUTH_TABLE_INPUTS } from './runtime';
import { simulateCircuit } from './simulate';
import { validateCircuit } from './validate';
import type { Circuit, EngineResult } from './types';

export interface FunctionalSignature {
  /** Explicit boundary input order used for enumeration. */
  readonly inputIds: readonly string[];
  readonly inputCount: number;
  readonly outputId: string;
  /** 2^n output values; row i enumerates inputs with input 0 as the MSB. */
  readonly vector: readonly boolean[];
  /** Deterministic key: '<n>:<bits>'. */
  readonly key: string;
}

const MAX_SIGNATURE_INPUTS = MAX_TRUTH_TABLE_INPUTS;

/** Compute the exhaustive functional signature of a single-output circuit. */
export function computeSignature(circuit: Circuit): EngineResult<FunctionalSignature> {
  const structural = validateCircuit(circuit);
  if (!structural.valid) return { ok: false, issues: structural.issues };

  const outputs = circuit.outputs;
  if (outputs.length !== 1) {
    return {
      ok: false,
      issues: [{ code: 'invalid-output', message: `signature computation requires exactly one output, found ${outputs.length}`, subject: 'outputs' }],
    };
  }
  const outputId = outputs[0]?.id as string;

  const inputIds = circuit.inputs.map((input) => input.id);
  if (inputIds.length > MAX_SIGNATURE_INPUTS) {
    return {
      ok: false,
      issues: [{ code: 'invalid-input', message: `signature generation is limited to ${MAX_SIGNATURE_INPUTS} inputs`, subject: 'inputs' }],
    };
  }

  const vector: boolean[] = [];
  for (let i = 0; i < 2 ** inputIds.length; i++) {
    const assignment: Record<string, boolean> = Object.create(null);
    inputIds.forEach((id, index) => {
      assignment[id] = Math.floor(i / 2 ** (inputIds.length - 1 - index)) % 2 === 1;
    });
    const simulated = simulateCircuit(circuit, assignment);
    if (!simulated.ok) return simulated;
    vector.push(simulated.value.values[outputId] === true);
  }

  return {
    ok: true,
    value: {
      inputIds,
      inputCount: inputIds.length,
      outputId,
      vector,
      key: `${inputIds.length}:${vector.map((v) => (v ? '1' : '0')).join('')}`,
    },
  };
}

export interface SignatureCarrier {
  readonly circuit: Circuit;
}

export type InputMapping = Readonly<Record<string, string>>;

function isOwnMapping(mapping: InputMapping, fromIds: readonly string[], toIds: readonly string[]): boolean {
  const target = new Set(toIds);
  const seen = new Set<string>();
  for (const from of Reflect.ownKeys(mapping)) {
    if (typeof from !== 'string') return false;
    if (!fromIds.includes(from)) return false;
    const to = mapping[from];
    if (typeof to !== 'string' || !target.has(to) || seen.has(to)) return false;
    seen.add(to);
  }
  return seen.size === toIds.length && seen.size === fromIds.length;
}

/**
 * Declare functional equivalence between two single-output fragments.
 *
 * `inputMapping` maps every input id of `a` to a distinct input id of `b`;
 * `a`'s exhaustive row indices are permuted onto `b`'s declared input order
 * before the vectors are compared. Without a mapping, positional
 * identity of both fragments' declared input orders is used. Identical
 * unordered truth-table values are never treated as equivalence.
 */
export function areFunctionallyEquivalent(
  a: SignatureCarrier,
  b: SignatureCarrier,
  inputMapping?: InputMapping,
): EngineResult<boolean> {
  const sigA = computeSignature(a?.circuit);
  const sigB = computeSignature(b?.circuit);
  if (!sigA.ok) return sigA;
  if (!sigB.ok) return sigB;
  if (sigA.value.inputCount !== sigB.value.inputCount) return { ok: true, value: false };

  const orderB = sigB.value.inputIds;
  let mapping: InputMapping | undefined = inputMapping;
  if (mapping !== undefined) {
    if (!isRecord(mapping) || !isOwnMapping(mapping, sigA.value.inputIds, orderB)) {
      return {
        ok: false,
        issues: [{
          code: 'invalid-input',
          message: 'input mapping must be a bijection between the fragments declared input ids',
          subject: 'inputMapping',
        }],
      };
    }
  } else {
    // Documented default: positional identity of declared orders.
    mapping = Object.create(null) as InputMapping;
    sigA.value.inputIds.forEach((id, index) => {
      (mapping as Record<string, string>)[id] = orderB[index] as string;
    });
  }

  const positions = sigA.value.inputIds.map((id) => orderB.indexOf(mapping[id] as string));
  const equivalent = sigB.value.vector.every((value, row) => {
    let rowA = 0;
    for (const position of positions) {
      const bit = Math.floor(row / 2 ** (orderB.length - 1 - position)) % 2;
      rowA = rowA * 2 + bit;
    }
    return sigA.value.vector[rowA] === value;
  });
  return { ok: true, value: equivalent };
}
