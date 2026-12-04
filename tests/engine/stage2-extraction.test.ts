import { areFunctionallyEquivalent, computeSignature, extractFragments } from '../../src/engine';
import { fragmentIdFromKey, fragmentOutputId } from '../../src/engine/fragment';
import type { Circuit, InputMapping } from '../../src/engine';
import { asymmetric, loadCircuit, unwrap } from './fixtures';

const mixed = loadCircuit('mixed-fragment-source.json');

describe('bounded fragment extraction', () => {
  it('enumerates root-connected single, partial and complete BFS prefixes', () => {
    const report = unwrap(extractFragments(mixed));
    expect(report.truncated).toBe(false);
    expect(report.fragments.filter((item) => item.rootGateId === 'wrong').map((item) => [
      item.circuit.gates.length, item.provenance[0]?.extractionMethod,
    ])).toEqual([[1, 'single-gate'], [2, 'partial-cone'], [3, 'partial-cone'], [4, 'partial-cone'], [5, 'full-cone']]);
    const partial = report.fragments.find((item) => item.rootGateId === 'wrong' && item.circuit.gates.length === 1)!;
    expect(partial.circuit.inputs).toEqual([{ id: 'xor-core' }]);
    expect(partial.circuit.connections.map(({ from }) => from)).toEqual(['xor-core', 'xor-core']);
    expect(partial.signature).toBe('1:10');
  });

  it('continues through oversized boundaries to discover eligible larger cones', () => {
    const report = unwrap(extractFragments(mixed, { limits: { maxBoundaryInputs: 2 } }));
    expect(report.truncationReasons).toContain('boundary input limit');
    expect(report.skippedForLimits).toBeGreaterThan(0);
    expect(report.fragments.some((item) => item.rootGateId === 'wrong' && item.circuit.gates.length === 5)).toBe(true);
  });

  it('reports gate, fragment and work limits only when they exclude work', () => {
    const full = unwrap(extractFragments(mixed));
    expect(unwrap(extractFragments(mixed, { limits: {
      maxFragments: full.fragments.length, maxTraversalSteps: full.stepsUsed, maxGates: 5,
    } })).truncated).toBe(false);
    for (const [limits, reason] of [
      [{ maxGates: 2 }, 'gate limit'],
      [{ maxFragments: 1 }, 'fragment limit'],
      [{ maxTraversalSteps: 70 }, 'traversal step budget'],
    ] as const) {
      const report = unwrap(extractFragments(mixed, { limits }));
      expect(report.truncationReasons).toContain(reason);
      expect(report.stepsUsed).toBeLessThanOrEqual('maxTraversalSteps' in limits ? limits.maxTraversalSteps : 2000);
    }
  });

  it.each([NaN, Infinity, -1, 1.5, 100001, undefined, '20'])('rejects malformed work limit %s', (limit) => {
    expect(extractFragments(mixed, { limits: { maxTraversalSteps: limit as number } }))
      .toMatchObject({ ok: false, issues: [{ subject: 'maxTraversalSteps' }] });
  });

  it('rejects invalid circuits and malformed options', () => {
    const cycle = { ...mixed, connections: mixed.connections.map((conn) =>
      conn.to.gateId === 'any' ? { ...conn, from: 'wrong' } : conn) };
    expect(extractFragments(cycle)).toMatchObject({ ok: false, issues: expect.arrayContaining([
      expect.objectContaining({ code: 'circular-dependency' }),
    ]) });
    expect(extractFragments(mixed, { limits: null as never }).ok).toBe(false);
    expect(extractFragments(mixed, { limits: { unknown: 1 } as never }).ok).toBe(false);
  });

  it('is deterministic and detaches gates, ports and boundaries from the source', () => {
    const source = JSON.parse(JSON.stringify(mixed)) as Circuit;
    const first = unwrap(extractFragments(source));
    expect(unwrap(extractFragments(source))).toEqual(first);
    expect(source).toEqual(mixed);
    const fragment = first.fragments[0]!;
    Object.assign(fragment.circuit.gates[0]!, { type: 'NOR' });
    Object.assign(fragment.circuit.connections[0]!.to, { port: 99 });
    expect(source).toEqual(mixed);
  });

  it('finds an unused id after both hash variants are occupied and handles output id collisions', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 4; i++) ids.add(fragmentIdFromKey('graph', (id) => ids.has(id)));
    expect(ids.size).toBe(4);
    expect(fragmentOutputId('root', new Set(['root__fragout', 'root__fragout2']))).toBe('root__fragout3');
  });
});

describe('ordered signatures and equivalence', () => {
  it('requires the correct permutation for an asymmetric function', () => {
    const a = { circuit: asymmetric(false) };
    const renamed = asymmetric(true);
    const b = { circuit: { ...renamed, inputs: [...renamed.inputs].reverse() } };
    expect(unwrap(computeSignature(a.circuit))).toMatchObject({ key: '2:0100', inputIds: ['a', 'b'] });
    expect(unwrap(computeSignature(b.circuit))).toMatchObject({ key: '2:0010', inputIds: ['b', 'z'] });
    expect(unwrap(areFunctionallyEquivalent(a, b))).toBe(false);
    expect(unwrap(areFunctionallyEquivalent(a, b, { a: 'z', b: 'b' }))).toBe(true);
    expect(unwrap(areFunctionallyEquivalent(a, b, { a: 'b', b: 'z' }))).toBe(false);
    for (const mapping of [{ a: 'z' }, { a: 'z', b: 'z' }, null]) {
      expect(areFunctionallyEquivalent(a, b, mapping as InputMapping).ok).toBe(false);
    }
  });

  it('handles prototype-related signal ids and own-property mappings', () => {
    const original = asymmetric(false);
    const circuit: Circuit = {
      ...original,
      inputs: [{ id: '__proto__' }, { id: 'constructor' }],
      outputs: [{ id: 'toString', source: 'root' }],
      connections: original.connections.map((conn) => ({
        ...conn, from: conn.from === 'a' ? '__proto__' : conn.from === 'b' ? 'constructor' : conn.from,
      })),
    };
    expect(unwrap(computeSignature(circuit)).key).toBe('2:0100');
    expect(unwrap(areFunctionallyEquivalent({ circuit }, { circuit: original }, {
      ['__proto__']: 'a', constructor: 'b',
    }))).toBe(true);
    expect(areFunctionallyEquivalent({ circuit }, { circuit: original }, Object.create({ __proto__: 'a', constructor: 'b' })).ok)
      .toBe(false);
  });

  it('rejects signatures wider than 12 inputs and malformed circuits', () => {
    const circuit = asymmetric(false);
    const inputs = [...circuit.inputs, ...Array.from({ length: 11 }, (_, index) => ({ id: `x${index}` }))];
    expect(computeSignature({ ...circuit, inputs }).ok).toBe(false);
    expect(computeSignature(null as unknown as Circuit).ok).toBe(false);
  });
});
