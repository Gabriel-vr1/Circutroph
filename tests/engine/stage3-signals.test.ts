import { describe, expect, it } from 'vitest';
import { evaluateGate, GATE_ARITY, GATE_TYPES } from '../../src/engine/gates';
import { extractFragments, simulateCircuit } from '../../src/engine';
import { buildFragment } from '../../src/engine/fragment';
import {
  computeFragmentVector,
  computeGateVector,
  inputSignalVectors,
  vectorKey,
  vectorMatches,
} from '../../src/engine/signals';
import type { SignalVector } from '../../src/engine/signals';
import { asymmetric, loadCircuit, unwrap } from './fixtures';

function bits(vector: SignalVector): string {
  return vector.map((v) => (v ? '1' : '0')).join('');
}

function inputs(ids: readonly string[]): ReadonlyMap<string, SignalVector> {
  const result = inputSignalVectors(ids);
  if (!result.ok) throw new Error('expected ok');
  return result.value;
}

describe('inputSignalVectors', () => {
  it('uses input 0 as the MSB of the row index', () => {
    const v = inputs(['A', 'B', 'C']);
    expect(bits(v.get('A') ?? [])).toBe('00001111');
    expect(bits(v.get('B') ?? [])).toBe('00110011');
    expect(bits(v.get('C') ?? [])).toBe('01010101');
  });

  it('handles zero inputs and the 12-input maximum', () => {
    expect(inputs([]).size).toBe(0);
    const ids = Array.from({ length: 12 }, (_, i) => `i${i}`);
    const v = inputs(ids);
    expect(v.get('i0')?.length).toBe(4096);
    expect(v.get('i0')?.[2047]).toBe(false);
    expect(v.get('i0')?.[2048]).toBe(true);
    expect(v.get('i11')?.[4095]).toBe(true);
    expect(v.get('i11')?.[4094]).toBe(false);
  });

  it('rejects more than 12 inputs, duplicates and non-string ids', () => {
    const tooMany = inputSignalVectors(Array.from({ length: 13 }, (_, i) => `i${i}`));
    expect(tooMany.ok).toBe(false);
    const dup = inputSignalVectors(['a', 'a']);
    expect(dup.ok).toBe(false);
    const bad = inputSignalVectors([1 as unknown as string]);
    expect(bad.ok).toBe(false);
  });
});

describe('computeGateVector', () => {
  const v = inputs(['A', 'B']);
  const a = v.get('A') ?? [];
  const b = v.get('B') ?? [];

  it('matches evaluateGate element-wise for every gate type', () => {
    for (const type of GATE_TYPES) {
      const args = GATE_ARITY[type] === 1 ? [a] : [a, b];
      const result = computeGateVector(type, args);
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      const expected = a.map((_, i) => evaluateGate(type, args.map((x) => x[i] === true)));
      expect(result.value).toEqual(expected);
    }
    const xor = computeGateVector('XOR', [a, b]);
    expect(xor.ok && bits(xor.value)).toBe('0110');
  });

  it('rejects wrong arity, unequal lengths and unknown gates', () => {
    expect(computeGateVector('NOT', [a, b]).ok).toBe(false);
    expect(computeGateVector('AND', [a]).ok).toBe(false);
    expect(computeGateVector('AND', [a, [true]]).ok).toBe(false);
    expect(computeGateVector('FOO' as never, [a, b]).ok).toBe(false);
  });

  it('does not mutate inputs and returns a fresh vector', () => {
    const left = [true, false, true, false];
    const right = [true, true, false, false];
    const snapshot = [[...left], [...right]];
    const result = computeGateVector('AND', [left, right]);
    expect(left).toEqual(snapshot[0]);
    expect(right).toEqual(snapshot[1]);
    expect(result.ok && result.value !== left && result.value !== right).toBe(true);
  });
});

describe('computeFragmentVector', () => {
  const fragments = ['full-adder.json', 'mux2.json', 'broken-adder.json', 'half-adder.json']
    .flatMap((name) => unwrap(extractFragments(loadCircuit(name))).fragments);

  it('matches simulateCircuit row by row for extracted fragments', () => {
    expect(fragments.length).toBeGreaterThan(0);
    for (const fragment of fragments) {
      const ids = fragment.circuit.inputs.map((input) => input.id);
      const vectors = inputs(ids);
      const args = ids.map((id) => vectors.get(id) ?? []);
      const result = computeFragmentVector(fragment, args);
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      const outputId = fragment.circuit.outputs[0]?.id ?? '';
      const expected = result.value.map((_, row) => {
        const assignment: Record<string, boolean> = Object.create(null);
        ids.forEach((id, k) => { assignment[id] = args[k]?.[row] === true; });
        return unwrap(simulateCircuit(fragment.circuit, assignment)).values[outputId];
      });
      expect(result.value).toEqual(expected);
    }
  });

  it('maps vectors positionally onto the declared boundary input order', () => {
    const source = asymmetric(false); // out = AND(NOT a, b)
    const build = (order: readonly string[]) => unwrap(buildFragment({
      sourceCircuitId: source.id,
      allSourceGates: source.gates,
      allSourceConnections: source.connections,
      gateIds: new Set(source.gates.map((gate) => gate.id)),
      rootGateId: 'root',
      extractionMethod: 'full-cone',
      boundaryInputOrder: order,
    }));
    const v = inputs(['x', 'y']);
    const x = v.get('x') ?? [];
    const y = v.get('y') ?? [];
    const ab = computeFragmentVector(build(['a', 'b']), [x, y]);
    const ba = computeFragmentVector(build(['b', 'a']), [x, y]);
    expect(ab.ok && bits(ab.value)).toBe('0100'); // !x & y
    expect(ba.ok && bits(ba.value)).toBe('0010'); // x drives b, y drives a: !y & x
  });

  it('rejects wrong vector count, unequal or empty vectors, and non-boolean values', () => {
    const fragment = fragments[0];
    if (!fragment) throw new Error('expected a fragment');
    const n = fragment.circuit.inputs.length;
    const row = [true, false];
    expect(computeFragmentVector(fragment, Array.from({ length: n + 1 }, () => row)).ok).toBe(false);
    expect(computeFragmentVector(fragment, []).ok).toBe(false);
    expect(computeFragmentVector(fragment, Array.from({ length: n }, () => [])).ok).toBe(false);
    expect(computeFragmentVector(fragment, Array.from({ length: n }, (_, i) => (i === 0 ? row : [true]))).ok).toBe(n === 1);
    expect(computeFragmentVector(fragment, Array.from({ length: n }, () => [1 as unknown as boolean])).ok).toBe(false);
  });

  it('rejects fragments that do not have exactly one output or are invalid', () => {
    const fragment = fragments[0];
    if (!fragment) throw new Error('expected a fragment');
    const two = { ...fragment, circuit: { ...fragment.circuit, outputs: [...fragment.circuit.outputs, { id: 'extra_out', source: fragment.rootGateId }] } };
    const args = fragment.circuit.inputs.map(() => [true, false]);
    expect(computeFragmentVector(two, args).ok).toBe(false);
    const broken = { ...fragment, circuit: { ...fragment.circuit, connections: [] } };
    expect(computeFragmentVector(broken, args).ok).toBe(false);
  });

  it('does not mutate inputs and returns a fresh vector', () => {
    const fragment = fragments[0];
    if (!fragment) throw new Error('expected a fragment');
    const args = fragment.circuit.inputs.map(() => [true, false, true, false]);
    const snapshot = JSON.stringify([args, fragment]);
    const result = computeFragmentVector(fragment, args);
    expect(JSON.stringify([args, fragment])).toBe(snapshot);
    expect(result.ok && args.every((a) => a !== result.value)).toBe(true);
  });
});

describe('vectorMatches', () => {
  it('is true only for equal-length, element-wise equal vectors', () => {
    expect(vectorMatches([true, false, true], [true, false, true])).toBe(true);
    expect(vectorMatches([true, false, true], [true, true, true])).toBe(false);
    expect(vectorMatches([true, false], [true, false, false])).toBe(false);
    expect(vectorMatches([true], [])).toBe(false);
  });

  it('matches two empty vectors', () => {
    expect(vectorMatches([], [])).toBe(true);
  });

  it('does not mutate its inputs', () => {
    const a = [true, false];
    const b = [true, false];
    vectorMatches(a, b);
    expect(a).toEqual([true, false]);
    expect(b).toEqual([true, false]);
  });
});

describe('vectorKey', () => {
  it('returns a deterministic 1/0 string', () => {
    expect(vectorKey([true, false, true, true])).toBe('1011');
    expect(vectorKey([])).toBe('');
    expect(vectorKey([false, false])).toBe('00');
  });

  it('agrees with vectorMatches and does not mutate input', () => {
    const a = [true, false, false];
    const b = [true, false, true];
    expect(vectorKey(a) === vectorKey([...a])).toBe(vectorMatches(a, [...a]));
    expect(vectorKey(a) === vectorKey(b)).toBe(vectorMatches(a, b));
    expect(a).toEqual([true, false, false]);
  });
});
