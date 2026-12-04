/**
 * Stage 3B: functional influence by two-constant intervention, and the separation
 * of structural reach, surviving ownership and verified influence in provenance.
 */
import { describe, expect, it } from 'vitest';
import { ProvenanceAccumulator, rootInfluence } from '../../src/engine';
import type { Circuit, FragmentInstance, GateType } from '../../src/engine';

const gate = (id: string, type: GateType) => ({ id, type });
const wire = (from: string, gateId: string, port: number) => ({ from, to: { gateId, port } });

/** Build a circuit with inputs a, b, c and the given gates, wires and a single output `out`. */
function circuitOf(gates: ReturnType<typeof gate>[], wires: ReturnType<typeof wire>[], source: string): Circuit {
  return {
    id: 'c', inputs: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], gates, connections: wires,
    outputs: [{ id: 'out', source }],
  };
}

// x1 = AND(a, b) is the root under test in every circuit below.
const normal = circuitOf(
  [gate('x1', 'AND'), gate('o', 'OR')],
  [wire('a', 'x1', 0), wire('b', 'x1', 1), wire('x1', 'o', 0), wire('c', 'o', 1)], 'o');
// masked: out = AND(x1, zero) where zero = AND(a, NOT a) is constant 0
const masked = circuitOf(
  [gate('x1', 'AND'), gate('na', 'NOT'), gate('zero', 'AND'), gate('o', 'AND')],
  [wire('a', 'x1', 0), wire('b', 'x1', 1), wire('a', 'na', 0), wire('a', 'zero', 0), wire('na', 'zero', 1), wire('x1', 'o', 0), wire('zero', 'o', 1)], 'o');
// cancelled: out = XOR(x1, x1) is constant 0 whatever x1 is
const cancelled = circuitOf(
  [gate('x1', 'AND'), gate('o', 'XOR')],
  [wire('a', 'x1', 0), wire('b', 'x1', 1), wire('x1', 'o', 0), wire('x1', 'o', 1)], 'o');
// redundant: out = OR(a, AND(a, x1)) = a (absorption)
const redundant = circuitOf(
  [gate('x1', 'AND'), gate('m', 'AND'), gate('o', 'OR')],
  [wire('a', 'x1', 0), wire('b', 'x1', 1), wire('a', 'm', 0), wire('x1', 'm', 1), wire('a', 'o', 0), wire('m', 'o', 1)], 'o');
// one-sided: the root itself is constant 0 (AND(a, NOT a)); out = OR(root, b)
const constantRoot = circuitOf(
  [gate('x1', 'AND'), gate('na', 'NOT'), gate('o', 'OR')],
  [wire('a', 'x1', 0), wire('na', 'x1', 1), wire('a', 'na', 0), wire('x1', 'o', 0), wire('b', 'o', 1)], 'o');

describe('rootInfluence (two-constant intervention)', () => {
  it('reports influence when both constant replacements change the output on some row', () => {
    const result = rootInfluence(normal, 'x1', ['out']);
    expect(result.influenced).toEqual(['out']);
    expect(result.againstZero.has('out')).toBe(true);
    expect(result.againstOne.has('out')).toBe(true);
  });

  it.each([
    ['masked by a constant-0 branch', masked],
    ['cancelled by a duplicated fan-out', cancelled],
    ['redundant under absorption', redundant],
  ])('finds no influence when the branch is %s', (_label, circuit) => {
    expect(rootInfluence(circuit, 'x1', ['out']).influenced).toEqual([]);
  });

  it('requires a witness against BOTH constants: a constant-0 root is one-sided', () => {
    const result = rootInfluence(constantRoot, 'x1', ['out']);
    expect(result.againstOne.has('out')).toBe(true);   // forcing it high changes out when b = 0
    expect(result.againstZero.has('out')).toBe(false); // it is already 0, so forcing low never changes anything
    expect(result.influenced).toEqual([]);
  });

  it('is exact per output and deterministic', () => {
    const two: Circuit = { ...normal, outputs: [{ id: 'out', source: 'o' }, { id: 'tap', source: 'a' }] };
    expect(rootInfluence(two, 'x1', ['out', 'tap']).influenced).toEqual(['out']);
    expect(rootInfluence(two, 'x1', ['tap']).influenced).toEqual([]);
    expect(rootInfluence(two, 'x1', ['out', 'tap'])).toEqual(rootInfluence(two, 'x1', ['out', 'tap']));
  });

  it('returns no influence, never throws, for unreadable requests, and never mutates the circuit', () => {
    const before = JSON.stringify(normal);
    expect(rootInfluence(normal, 'nope', ['out']).influenced).toEqual([]);
    expect(rootInfluence(normal, 'a', ['out']).influenced).toEqual([]); // an input is not a gate root
    expect(rootInfluence(normal, 'x1', ['missing']).influenced).toEqual([]);
    expect(JSON.stringify(normal)).toBe(before);
  });
});

function instance(root: string): FragmentInstance {
  return {
    fragmentId: 'frag_test', outputSignal: root, gateMapping: { orig: root }, boundaryMapping: { a: 'a' },
    provenance: { sourceCircuitId: 'source_a' }, contributesToOutputs: ['out'],
  } as unknown as FragmentInstance;
}

describe('provenance: reach, ownership and influence are separate facts', () => {
  const accumulate = () => { const acc = new ProvenanceAccumulator(); acc.recordInstantiation(instance('x1')); return acc; };

  it('keeps an influential instance in both the strict and the full analysis', () => {
    const acc = accumulate();
    const [strict] = acc.getContributingInstances(normal);
    expect(strict?.contributesToOutputs).toEqual(['out']);
    expect(strict?.reachableOutputs).toEqual(['out']);
    expect(acc.analyzeInstances(normal)).toHaveLength(1);
  });

  it.each([['masked', masked], ['cancelled', cancelled], ['redundant', redundant]])(
    'a %s instance is present and reachable but not contributing', (_label, circuit) => {
      const acc = accumulate();
      expect(acc.getContributingInstances(circuit)).toEqual([]);
      const [present] = acc.analyzeInstances(circuit);
      expect(present?.reachableOutputs).toEqual(['out']);
      expect(present?.contributesToOutputs).toEqual([]);
      expect(present?.gateMapping).toEqual({ orig: 'x1' });  // ownership and mapping survive
      expect(acc.contributingGateIds(circuit).size).toBe(0);
    });

  it('omits an instance that is present but reaches no output', () => {
    const acc = accumulate();
    const unreachable: Circuit = { ...normal, outputs: [{ id: 'out', source: 'a' }] };
    expect(acc.analyzeInstances(unreachable)).toEqual([]);
  });

  it('never mutates its records or the circuit', () => {
    const acc = accumulate();
    const before = JSON.stringify(acc.export());
    const circuitBefore = JSON.stringify(masked);
    acc.analyzeInstances(masked);
    acc.getContributingInstances(masked);
    expect(JSON.stringify(acc.export())).toBe(before);
    expect(JSON.stringify(masked)).toBe(circuitBefore);
  });
});
