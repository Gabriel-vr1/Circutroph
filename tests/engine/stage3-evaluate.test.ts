import { describe, expect, it } from 'vitest';
import { calculateMetrics, rankCandidates, rankVerifiedCandidates } from '../../src/engine/evaluate';
import type { ObjectiveBehaviour } from '../../src/engine/evaluate';
import type { Circuit, GateNode } from '../../src/engine';
import type { SynthesisCandidate } from '../../src/engine/synthesis-types';
import { loadCircuit, loadSpec, unwrap } from './fixtures';

function chain(length: number): Circuit {
  const gates: GateNode[] = [];
  const connections: Circuit['connections'][number][] = [];
  for (let i = 0; i < length; i++) {
    gates.push({ id: `n${i}`, type: 'NOT' });
    connections.push({ from: i === 0 ? 'a' : `n${i - 1}`, to: { gateId: `n${i}`, port: 0 } });
  }
  return {
    id: 'chain',
    inputs: [{ id: 'a' }],
    gates,
    outputs: [{ id: 'y', source: length === 0 ? 'a' : `n${length - 1}` }],
    connections,
  };
}

describe('calculateMetrics', () => {
  it('measures the half adder: 2 gates, depth 1', () => {
    expect(unwrap(calculateMetrics(loadCircuit('half-adder.json')))).toEqual({
      gateCount: 2,
      depth: 1,
      reachableGateCount: 2,
    });
  });

  it('measures the full adder: 5 gates, depth 3', () => {
    expect(unwrap(calculateMetrics(loadCircuit('full-adder.json')))).toEqual({
      gateCount: 5,
      depth: 3,
      reachableGateCount: 5,
    });
  });

  it('gives depth 0 to a wire-only circuit', () => {
    const wire: Circuit = {
      id: 'wire',
      inputs: [{ id: 'a' }],
      gates: [],
      outputs: [{ id: 'y', source: 'a' }],
      connections: [],
    };
    expect(unwrap(calculateMetrics(wire))).toEqual({ gateCount: 0, depth: 0, reachableGateCount: 0 });
  });

  it('measures chain depth equal to chain length', () => {
    expect(unwrap(calculateMetrics(chain(4)))).toEqual({ gateCount: 4, depth: 4, reachableGateCount: 4 });
  });

  it('does not count unreachable gates toward depth', () => {
    const base = chain(1);
    const circuit: Circuit = {
      ...base,
      gates: [...base.gates, { id: 'dead1', type: 'NOT' }, { id: 'dead2', type: 'NOT' }],
      connections: [
        ...base.connections,
        { from: 'a', to: { gateId: 'dead1', port: 0 } },
        { from: 'dead1', to: { gateId: 'dead2', port: 0 } },
      ],
    };
    expect(unwrap(calculateMetrics(circuit))).toEqual({ gateCount: 3, depth: 1, reachableGateCount: 1 });
  });

  it('takes the deepest path over all outputs', () => {
    const circuit: Circuit = { ...chain(3), outputs: [{ id: 'shallow', source: 'n0' }, { id: 'deep', source: 'n2' }] };
    expect(unwrap(calculateMetrics(circuit)).depth).toBe(3);
  });

  it('rejects structurally invalid circuits with validator issues', () => {
    const result = calculateMetrics({ ...loadCircuit('half-adder.json'), connections: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.some((issue) => issue.code === 'missing-connection')).toBe(true);
  });

  it('does not mutate its input', () => {
    const circuit = loadCircuit('full-adder.json');
    const before = JSON.stringify(circuit);
    calculateMetrics(circuit);
    expect(JSON.stringify(circuit)).toBe(before);
  });
});

// --- rankCandidates / rankVerifiedCandidates ----------------------------------

function candidateOf(
  circuit: Circuit,
  searchEffort: number,
  overrides: Partial<Pick<SynthesisCandidate, 'gateCount' | 'depth'>> = {},
): SynthesisCandidate {
  const metrics = unwrap(calculateMetrics(circuit));
  return {
    circuit,
    gateCount: overrides.gateCount ?? metrics.gateCount,
    depth: overrides.depth ?? metrics.depth,
    fragmentInstances: [],
    searchEffort,
  };
}

/** Correct half adder variants built from the data fixture. */
function halfAdderVariant(id: string, kind: 'plain' | 'nand-not' | 'dead-gate'): Circuit {
  const base = loadCircuit('half-adder.json');
  if (kind === 'plain') return { ...base, id };
  if (kind === 'dead-gate') {
    return {
      ...base,
      id,
      gates: [...base.gates, { id: 'dead', type: 'NOT' }],
      connections: [...base.connections, { from: 'a', to: { gateId: 'dead', port: 0 } }],
    };
  }
  // carry = NOT(NAND(a, b)): 3 gates, depth 2.
  return {
    ...base,
    id,
    gates: [
      { id: 'sum-xor', type: 'XOR' },
      { id: 'nand', type: 'NAND' },
      { id: 'carry-not', type: 'NOT' },
    ],
    outputs: [
      { id: 'sum', source: 'sum-xor' },
      { id: 'carry', source: 'carry-not' },
    ],
    connections: [
      { from: 'a', to: { gateId: 'sum-xor', port: 0 } },
      { from: 'b', to: { gateId: 'sum-xor', port: 1 } },
      { from: 'a', to: { gateId: 'nand', port: 0 } },
      { from: 'b', to: { gateId: 'nand', port: 1 } },
      { from: 'nand', to: { gateId: 'carry-not', port: 0 } },
    ],
  };
}

const spec = loadSpec('half-adder.spec.json');
const objective: ObjectiveBehaviour = {
  inputs: spec.inputs,
  outputs: spec.outputs,
  truthTable: spec.truthTable ?? [],
};

function ids(candidates: readonly SynthesisCandidate[]): string[] {
  return candidates.map((candidate) => candidate.circuit.id);
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  const result: T[][] = [];
  items.forEach((item, index) => {
    const rest = [...items.slice(0, index), ...items.slice(index + 1)];
    for (const tail of permutations(rest)) result.push([item, ...tail]);
  });
  return result;
}

describe('rankCandidates', () => {
  const small = candidateOf(halfAdderVariant('small', 'plain'), 9); // 2 gates, depth 1
  const smallEarly = candidateOf(halfAdderVariant('small-early', 'plain'), 3); // 2 gates, depth 1
  const shallow = candidateOf(halfAdderVariant('shallow', 'dead-gate'), 1); // 3 gates, depth 1
  const deep = candidateOf(halfAdderVariant('deep', 'nand-not'), 0); // 3 gates, depth 2

  it('orders by gate count, then depth, then search effort', () => {
    const ranked = rankCandidates([deep, shallow, small, smallEarly]);
    expect(ids(ranked)).toEqual(['small-early', 'small', 'shallow', 'deep']);
  });

  it('breaks full metric ties by the stable circuit text, independent of input order', () => {
    const zeta = candidateOf(halfAdderVariant('zeta', 'plain'), 4);
    const alpha = candidateOf(halfAdderVariant('alpha', 'plain'), 4);
    expect(ids(rankCandidates([zeta, alpha]))).toEqual(['alpha', 'zeta']);
    expect(ids(rankCandidates([alpha, zeta]))).toEqual(['alpha', 'zeta']);
  });

  it('keeps input order for candidates identical under every criterion', () => {
    const first = candidateOf(halfAdderVariant('same', 'plain'), 4);
    const second = candidateOf(halfAdderVariant('same', 'plain'), 4);
    const ranked = rankCandidates([first, second]);
    expect(ranked[0]).toBe(first);
    expect(ranked[1]).toBe(second);
  });

  it('produces the same order for every permutation of the input', () => {
    const zeta = candidateOf(halfAdderVariant('zeta', 'plain'), 4);
    const alpha = candidateOf(halfAdderVariant('alpha', 'plain'), 4);
    const pool = [deep, shallow, small, smallEarly, zeta, alpha];
    const expected = ids(rankCandidates(pool));
    expect(expected).toEqual(['small-early', 'alpha', 'zeta', 'small', 'shallow', 'deep']);
    for (const permutation of permutations([deep, shallow, small, alpha, zeta])) {
      expect(ids(rankCandidates([...permutation, smallEarly]))).toEqual(expected);
    }
  });

  it('returns a new array and does not mutate its input', () => {
    const input = [deep, shallow, small, smallEarly];
    const snapshot = JSON.stringify(input);
    const ranked = rankCandidates(input);
    expect(ranked).not.toBe(input);
    expect(input[0]).toBe(deep);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it('returns an empty list for no candidates', () => {
    expect(rankCandidates([])).toEqual([]);
  });
});

describe('rankVerifiedCandidates', () => {
  const broken = candidateOf(loadCircuit('broken-adder.json'), 0); // 2 gates, depth 1, WRONG
  const good = candidateOf(halfAdderVariant('good', 'nand-not'), 5); // 3 gates, depth 2
  const best = candidateOf(halfAdderVariant('best', 'plain'), 7); // 2 gates, depth 1

  it('excludes an incorrect candidate that would otherwise outrank correct ones', () => {
    // Without verification the broken adder wins on every metric.
    expect(ids(rankCandidates([good, broken, best]))[0]).toBe('broken-adder');

    const result = rankVerifiedCandidates([good, broken, best], objective);
    expect(ids(result.ranked)).toEqual(['best', 'good']);
    expect(result.rejected).toBe(1);
    expect(result.ranked).not.toContain(broken);
  });

  it('rejects a candidate whose reported gate count disagrees with the circuit', () => {
    const lying = candidateOf(halfAdderVariant('lying-gates', 'nand-not'), 0, { gateCount: 1 });
    const result = rankVerifiedCandidates([lying, best], objective);
    expect(ids(result.ranked)).toEqual(['best']);
    expect(result.rejected).toBe(1);
  });

  it('rejects a candidate whose reported depth disagrees with the circuit', () => {
    const lying = candidateOf(halfAdderVariant('lying-depth', 'nand-not'), 0, { depth: 1 });
    const result = rankVerifiedCandidates([lying, best], objective);
    expect(ids(result.ranked)).toEqual(['best']);
    expect(result.rejected).toBe(1);
  });

  it('rejects a structurally invalid candidate', () => {
    const invalid: SynthesisCandidate = {
      ...best,
      circuit: { ...halfAdderVariant('invalid', 'plain'), connections: [] },
    };
    const result = rankVerifiedCandidates([invalid, best], objective);
    expect(ids(result.ranked)).toEqual(['best']);
    expect(result.rejected).toBe(1);
  });

  it('ranks all-correct input fully and rejects none', () => {
    const result = rankVerifiedCandidates([good, best], objective);
    expect(ids(result.ranked)).toEqual(['best', 'good']);
    expect(result.rejected).toBe(0);
  });

  it('returns nothing ranked when every candidate is incorrect', () => {
    expect(rankVerifiedCandidates([broken], objective)).toEqual({ ranked: [], rejected: 1 });
  });

  it('is order-independent and does not mutate its input', () => {
    const input = [good, broken, best];
    const snapshot = JSON.stringify(input);
    const expected = ids(rankVerifiedCandidates(input, objective).ranked);
    for (const permutation of permutations(input)) {
      expect(ids(rankVerifiedCandidates(permutation, objective).ranked)).toEqual(expected);
    }
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(input[0]).toBe(good);
  });
});
