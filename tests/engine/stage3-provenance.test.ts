import { describe, expect, it } from 'vitest';
import { ProvenanceAccumulator } from '../../src/engine/provenance';
import type { FragmentProvenance } from '../../src/engine/fragment';
import type { FragmentInstance } from '../../src/engine/synthesis-types';
import type { Circuit, Connection, GateNode } from '../../src/engine/types';

function provenance(sourceCircuitId: string): FragmentProvenance {
  return {
    sourceCircuitId,
    extractionMethod: 'full-cone',
    originalGateIds: ['g1'],
    originalConnections: [],
    boundaryMappings: [],
    outputRootId: 'g1',
    structuralKey: 'key',
    signature: 'sig',
    boundarySlots: [],
  };
}

function instance(
  fragmentId: string,
  gateMapping: Record<string, string>,
  outputSignal: string,
): FragmentInstance {
  return {
    fragmentId,
    provenance: provenance(`src-${fragmentId}`),
    gateMapping,
    boundaryMapping: { in0: 'a' },
    outputSignal,
    contributesToOutputs: [],
  };
}

const gate = (id: string, type: GateNode['type'] = 'AND'): GateNode => ({ id, type });
const wire = (from: string, gateId: string, port: number): Connection => ({ from, to: { gateId, port } });

function circuit(parts: Pick<Circuit, 'gates' | 'connections' | 'outputs'>): Circuit {
  return { id: 'c', inputs: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], ...parts };
}

/** A_0 = AND(a,b); A_1 = NOT(A_0); B_0 = OR(A_1,c); o1 <- A_1; o2 <- B_0; Orphan unused. */
function baseCircuit(): Circuit {
  return circuit({
    gates: [gate('A_0'), gate('A_1', 'NOT'), gate('B_0', 'OR'), gate('Orphan')],
    connections: [
      wire('a', 'A_0', 0), wire('b', 'A_0', 1), wire('A_0', 'A_1', 0),
      wire('A_1', 'B_0', 0), wire('c', 'B_0', 1), wire('a', 'Orphan', 0), wire('b', 'Orphan', 1),
    ],
    outputs: [{ id: 'o2', source: 'B_0' }, { id: 'o1', source: 'A_1' }],
  });
}

function accumulator(): ProvenanceAccumulator {
  const acc = new ProvenanceAccumulator();
  acc.recordInstantiation(instance('fragA', { g1: 'A_0', g2: 'A_1' }, 'A_1'));
  acc.recordInstantiation(instance('fragB', { g1: 'B_0' }, 'B_0'));
  acc.recordInstantiation(instance('fragO', { g1: 'Orphan' }, 'Orphan'));
  return acc;
}

describe('ProvenanceAccumulator.getContributingInstances', () => {
  it('reports contributing instances with sorted dependent output ids and omits unreachable ones', () => {
    const result = accumulator().getContributingInstances(baseCircuit());
    expect(result.map((entry) => entry.fragmentId)).toEqual(['fragA', 'fragB']);
    expect(result[0]?.contributesToOutputs).toEqual(['o1', 'o2']);
    expect(result[1]?.contributesToOutputs).toEqual(['o2']);
    expect(result[0]?.gateMapping).toEqual({ g1: 'A_0', g2: 'A_1' });
    expect(result[0]?.provenance.sourceCircuitId).toBe('src-fragA');
  });

  it('does not report gates that were removed from the circuit', () => {
    const pruned = circuit({
      gates: [gate('A_1', 'NOT'), gate('B_0', 'OR')],
      connections: [wire('a', 'A_1', 0), wire('A_1', 'B_0', 0), wire('c', 'B_0', 1)],
      outputs: [{ id: 'o2', source: 'B_0' }],
    });
    const result = accumulator().getContributingInstances(pruned);
    expect(result.map((entry) => entry.fragmentId)).toEqual(['fragA', 'fragB']);
    expect(result[0]?.gateMapping).toEqual({ g2: 'A_1' });
    expect(result[0]?.contributesToOutputs).toEqual(['o2']);
  });

  it('does not report an instance whose outputSignal gate is absent', () => {
    const noRoot = circuit({
      gates: [gate('A_0')],
      connections: [wire('a', 'A_0', 0), wire('b', 'A_0', 1)],
      outputs: [{ id: 'o1', source: 'A_0' }],
    });
    expect(accumulator().getContributingInstances(noRoot)).toEqual([]);
    expect(accumulator().contributingGateIds(noRoot).size).toBe(0);
  });

  it('returns nothing for an empty accumulator or when outputs are driven by inputs only', () => {
    expect(new ProvenanceAccumulator().getContributingInstances(baseCircuit())).toEqual([]);
    const passthrough = circuit({ gates: [gate('A_0')], connections: [], outputs: [{ id: 'o', source: 'a' }] });
    expect(accumulator().getContributingInstances(passthrough)).toEqual([]);
  });

  it('is pure: circuit and stored records are unchanged and results are independent copies', () => {
    const acc = accumulator();
    const target = baseCircuit();
    const circuitBefore = JSON.stringify(target);
    const recordsBefore = JSON.stringify(acc.export());

    const first = acc.getContributingInstances(target);
    (first[0]?.contributesToOutputs as string[]).push('tampered');
    (first[0]?.gateMapping as Record<string, string>)['extra'] = 'X';

    expect(JSON.stringify(target)).toBe(circuitBefore);
    expect(JSON.stringify(acc.export())).toBe(recordsBefore);
    expect(acc.getContributingInstances(target)).toEqual(acc.getContributingInstances(target));
    expect(acc.getContributingInstances(target)[0]?.contributesToOutputs).toEqual(['o1', 'o2']);
  });
});

describe('ProvenanceAccumulator.contributingGateIds', () => {
  it('returns sorted reachable gate ids keyed by outputSignal', () => {
    const acc = new ProvenanceAccumulator();
    acc.recordInstantiation(instance('fragA', { g1: 'A_1', g2: 'A_0', g3: 'A_dead' }, 'A_1'));
    acc.recordInstantiation(instance('fragO', { g1: 'Orphan' }, 'Orphan'));
    const target = circuit({
      gates: [gate('A_0'), gate('A_1', 'NOT'), gate('A_dead'), gate('Orphan')],
      connections: [wire('a', 'A_0', 0), wire('b', 'A_0', 1), wire('A_0', 'A_1', 0)],
      outputs: [{ id: 'o1', source: 'A_1' }],
    });

    const ids = acc.contributingGateIds(target);
    expect([...ids.keys()]).toEqual(['A_1']);
    expect(ids.get('A_1')).toEqual(['A_0', 'A_1']);
    // The unreachable-but-present generated gate is still present in the reported mapping.
    expect(acc.getContributingInstances(target)[0]?.gateMapping).toEqual({ g1: 'A_1', g2: 'A_0', g3: 'A_dead' });
  });
});

describe('ProvenanceAccumulator.updateAfterPruning', () => {
  it('trims gateMapping to the remaining gates and keeps the other fields', () => {
    const acc = accumulator();
    acc.updateAfterPruning(new Set(['A_1', 'B_0', 'Orphan']));
    const fragA = acc.export().find((entry) => entry.fragmentId === 'fragA');
    expect(fragA?.gateMapping).toEqual({ g2: 'A_1' });
    expect(fragA?.outputSignal).toBe('A_1');
    expect(fragA?.boundaryMapping).toEqual({ in0: 'a' });
    expect(fragA?.provenance).toEqual(provenance('src-fragA'));
    expect(fragA?.contributesToOutputs).toEqual([]);
  });

  it('drops only the fully pruned instance and leaves the others untouched', () => {
    const acc = accumulator();
    const before = acc.export();
    acc.updateAfterPruning(new Set(['A_0', 'A_1', 'B_0']));
    expect(acc.size).toBe(2);
    expect(acc.export()).toEqual([before[0], before[1]]);
  });

  it('drops an instance whose outputSignal gate was pruned, including partial remnants', () => {
    const acc = accumulator();
    acc.updateAfterPruning(new Set(['A_0', 'B_0', 'Orphan']));
    expect(acc.export().map((entry) => entry.fragmentId)).toEqual(['fragB', 'fragO']);
    expect(acc.getContributingInstances(baseCircuit()).map((entry) => entry.fragmentId)).toEqual(['fragB']);
  });

  it('allows removed gate ids and output signals to be recorded again', () => {
    const acc = accumulator();
    acc.updateAfterPruning(new Set(['B_0']));
    expect(acc.size).toBe(1);
    expect(() => acc.recordInstantiation(instance('fragA2', { g1: 'A_0', g2: 'A_1' }, 'A_1'))).not.toThrow();
    expect(() => acc.recordInstantiation(instance('fragO2', { g1: 'Orphan' }, 'Orphan'))).not.toThrow();
    // Gates still owned by a surviving instance remain protected.
    expect(() => acc.recordInstantiation(instance('dup', { g1: 'B_0' }, 'B_0'))).toThrow(/duplicate output signal/);
    expect(() => acc.recordInstantiation(instance('steal', { g1: 'B_0', g2: 'Z' }, 'Z'))).toThrow(/already belongs/);
  });

  it('releases ownership of trimmed gates of surviving instances', () => {
    const acc = accumulator();
    acc.updateAfterPruning(new Set(['A_1', 'B_0', 'Orphan']));
    expect(() => acc.recordInstantiation(instance('reuse', { g1: 'A_0' }, 'A_0'))).not.toThrow();
  });

  it('empties the accumulator when no gates remain', () => {
    const acc = accumulator();
    acc.updateAfterPruning(new Set());
    expect(acc.size).toBe(0);
    expect(acc.export()).toEqual([]);
  });

  it('rejects invalid arguments without changing anything', () => {
    const acc = accumulator();
    const before = JSON.stringify(acc.export());
    const bad: unknown[] = [undefined, null, ['A_0'], 'A_0', { has: () => true }, new Set(['A_0', '1bad']), new Set(['A_0', 5])];
    for (const value of bad) {
      expect(() => acc.updateAfterPruning(value as ReadonlySet<string>)).toThrow(/ProvenanceAccumulator: remainingGateIds/);
    }
    expect(JSON.stringify(acc.export())).toBe(before);
    expect(() => acc.recordInstantiation(instance('dup', { g1: 'A_0' }, 'A_0'))).toThrow(/already belongs/);
  });

  it('does not mutate the argument or affect an earlier clone', () => {
    const acc = accumulator();
    const snapshot = acc.clone();
    const remaining = new Set(['B_0']);
    acc.updateAfterPruning(remaining);
    expect([...remaining]).toEqual(['B_0']);
    expect(snapshot.size).toBe(3);
    expect(acc.size).toBe(1);
  });

  it('is idempotent and keeps insertion order', () => {
    const acc = accumulator();
    const remaining = new Set(['A_1', 'B_0', 'Orphan']);
    acc.updateAfterPruning(remaining);
    const once = acc.export();
    acc.updateAfterPruning(remaining);
    expect(acc.export()).toEqual(once);
    expect(once.map((entry) => entry.fragmentId)).toEqual(['fragA', 'fragB', 'fragO']);
  });
});
