import {
  analyzeAgainstSpec, evidenceFromAnalysis, extractFragments, FragmentLibrary,
} from '../../src/engine';
import type { Circuit, CircuitSpec, Fragment } from '../../src/engine';
import { asymmetric, loadCircuit, loadSpec, unwrap } from './fixtures';

function recoverAsymmetric(circuit: Circuit): Fragment {
  const inputs = circuit.inputs.map(({ id }) => id);
  const output = circuit.outputs[0]!.id;
  const spec: CircuitSpec = {
    id: 'asymmetric-spec',
    inputs,
    outputs: [output],
    truthTable: [[false, false], [false, true], [true, false], [true, true]].map((bits) => ({
      inputs: Object.fromEntries(inputs.map((id, index) => [id, bits[index] === true])),
      outputs: { [output]: !bits[0] && bits[1] === true },
    })),
  };
  const evidence = unwrap(evidenceFromAnalysis(analyzeAgainstSpec(circuit, spec,
    { rejection: { reason: 'Implementation exceeded the gate allowance' } })));
  return unwrap(extractFragments(circuit, { recoveryEvidence: evidence }))
    .fragments.find((item) => item.circuit.gates.length === 2)!;
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe('recovered fragment library', () => {
  it('rejects general-purpose fragments and fabricated source origins', () => {
    const library = new FragmentLibrary();
    const plain = unwrap(extractFragments(asymmetric(false))).fragments[0]!;
    const valid = recoverAsymmetric(asymmetric(false));
    const origin = valid.provenance[0]!;
    for (const input of [null, plain, { ...valid, provenance: [] },
      { ...valid, provenance: [{ ...origin, originalGateIds: ['root', 'invented'] }] },
      { ...valid, provenance: [{ ...origin, extractionMethod: 'partial-cone' }] },
      { ...valid, provenance: [{ ...origin, sourceCircuitId: 'unrelated' }] },
      { ...valid, boundary: { a: 'b', b: 'a' } }]) {
      expect(library.addFragment(input)).toMatchObject({ ok: false, issues: expect.any(Array) });
    }
    expect(library.listAll()).toEqual([]);
  });

  it('deduplicates renamed graphs while preserving each source order and signature', () => {
    const library = new FragmentLibrary();
    const original = recoverAsymmetric(asymmetric(false));
    const other = asymmetric(true);
    const renamed = recoverAsymmetric({
      ...other,
      gates: other.gates.map((gate) => ({ ...gate, id: `new_${gate.id}` })).reverse(),
      outputs: other.outputs.map((out) => ({ ...out, source: `new_${out.source}` })),
      connections: other.connections.map(({ from, to }) => ({
        from: from === 'invert' ? 'new_invert' : from,
        to: { ...to, gateId: `new_${to.gateId}` },
      })).reverse(),
    });
    const first = unwrap(library.addFragment(original));
    const merged = unwrap(library.addFragment(renamed));
    expect(merged.id).toBe(first.id);
    expect(merged.signature).toBe('2:0100');
    expect(merged.provenance).toMatchObject([
      { sourceCircuitId: 'original', signature: '2:0100', boundarySlots: [0, 1], outputRootId: 'root' },
      { sourceCircuitId: 'renamed', signature: '2:0010', boundarySlots: [1, 0], outputRootId: 'new_root' },
    ]);
    expect(unwrap(library.addFragment(renamed)).provenance).toHaveLength(2);
    expect(library.findBySignature('2:0010', 2)).toEqual([merged]);
    expect(library.findBySignature('2:0010', 1)).toEqual([]);
    expect(library.findByInputCount(2)).toEqual([merged]);
    expect(unwrap(FragmentLibrary.restore(library.serialize())).listAll()).toEqual([merged]);
  });

  it('keeps functional equivalents with distinct gate topology and treats ids as untrusted', () => {
    const library = new FragmentLibrary();
    const carry = loadCircuit('wrong-carry-adder.json');
    const mixed = loadCircuit('mixed-fragment-source.json');
    const xorFragments = [
      [carry, loadSpec('wrong-carry-adder.spec.json'), 'sum-xor', 1],
      [mixed, loadSpec('mixed-fragment-source.spec.json'), 'xor-core', 4],
    ] as const;
    for (const [source, spec, root, gates] of xorFragments) {
      const recoveryEvidence = unwrap(evidenceFromAnalysis(analyzeAgainstSpec(source, spec)));
      const candidate = unwrap(extractFragments(source, { recoveryEvidence })).fragments.find(
        (fragment) => fragment.rootGateId === root && fragment.circuit.gates.length === gates,
      )!;
      unwrap(library.addFragment({ ...candidate, id: '__proto__' }));
    }
    const matches = library.findBySignature('2:0110', 2);
    expect(matches).toHaveLength(2);
    expect(new Set(matches.map(({ structuralKey }) => structuralKey)).size).toBe(2);
    expect(library.getById('__proto__')).toBeUndefined();
    expect(library.getById('constructor')).toBeUndefined();
    expect(library.listAll().map(({ id }) => id)).toEqual(matches.map(({ id }) => id).sort());
  });

  it('keeps every distinct origin within one source even when signatures and structures match', () => {
    const source = loadCircuit('contextual-reject.json');
    const spec = loadSpec('mux2.spec.json');
    const recoveryEvidence = unwrap(evidenceFromAnalysis(
      analyzeAgainstSpec(source, spec, { rejection: { reason: 'Contextual gate allowance' } }),
    ));
    const library = new FragmentLibrary();
    const candidates = unwrap(extractFragments(source, { recoveryEvidence }));
    const ands = candidates.fragments.filter(({ rootGateId, circuit }) => rootGateId.startsWith('and') && circuit.gates.length === 1);
    expect(ands).toHaveLength(2);
    const saved = ands.map((entry) => unwrap(library.addFragment(entry)));
    expect(saved[0]?.id).toBe(saved[1]?.id);
    expect(saved[1]?.provenance.map(({ outputRootId }) => outputRootId)).toEqual(['and0', 'and1']);
  });

  it('preserves port identity when connecting an asymmetric branch to a different root port', () => {
    const source = asymmetric(false);
    const swapped = {
      ...source, id: 'swapped',
      connections: source.connections.map((conn) => conn.to.gateId === 'root'
        ? { ...conn, to: { ...conn.to, port: 1 - conn.to.port } } : conn),
    };
    const library = new FragmentLibrary();
    unwrap(library.addFragment(recoverAsymmetric(source)));
    unwrap(library.addFragment(recoverAsymmetric(swapped)));
    expect(library.findBySignature('2:0100', 2)).toHaveLength(2);
  });

  it('distinguishes shared topology at equal gate counts, types and functional signatures', () => {
    const library = new FragmentLibrary();
    const spec: CircuitSpec = {
      id: 'negation', inputs: ['a'], outputs: ['out'],
      truthTable: [
        { inputs: { a: false }, outputs: { out: true } },
        { inputs: { a: true }, outputs: { out: false } },
      ],
    };
    for (const [id, combineDriver, rootDriver] of [
      ['shared_elsewhere', 'n2', 'n1'], ['shared_at_combine', 'n1', 'n2'],
    ] as const) {
      const circuit: Circuit = {
        id, inputs: [{ id: 'a' }], outputs: [{ id: 'out', source: 'root' }],
        gates: [{ id: 'n1', type: 'NOT' }, { id: 'n2', type: 'NOT' },
          { id: 'combine', type: 'OR' }, { id: 'root', type: 'OR' }],
        connections: [
          { from: 'a', to: { gateId: 'n1', port: 0 } },
          { from: 'a', to: { gateId: 'n2', port: 0 } },
          { from: 'n1', to: { gateId: 'combine', port: 0 } },
          { from: combineDriver, to: { gateId: 'combine', port: 1 } },
          { from: 'combine', to: { gateId: 'root', port: 0 } },
          { from: rootDriver, to: { gateId: 'root', port: 1 } },
        ],
      };
      const recoveryEvidence = unwrap(evidenceFromAnalysis(analyzeAgainstSpec(circuit, spec,
        { rejection: { reason: 'Gate allowance exceeded' } })));
      const fragment = unwrap(extractFragments(circuit, { recoveryEvidence })).fragments.find(
        (entry) => entry.rootGateId === 'root' && entry.circuit.gates.length === 4,
      )!;
      unwrap(library.addFragment(fragment));
    }
    expect(library.findBySignature('1:10', 1)).toHaveLength(2);
  });

  it('preserves prototype-related provenance mappings across restoration', () => {
    const source = asymmetric(false);
    const circuit: Circuit = {
      ...source,
      inputs: [{ id: '__proto__' }, { id: 'constructor' }],
      connections: source.connections.map((conn) => ({
        ...conn, from: conn.from === 'a' ? '__proto__' : conn.from === 'b' ? 'constructor' : conn.from,
      })),
    };
    const library = new FragmentLibrary();
    const stored = unwrap(library.addFragment(recoverAsymmetric(circuit)));
    const restored = unwrap(FragmentLibrary.restore(library.serialize())).getById(stored.id)!;
    expect(Object.hasOwn(restored.boundary, '__proto__')).toBe(true);
    expect(restored.boundary['__proto__']).toBe('__proto__');
    expect(restored.provenance[0]?.boundaryMappings).toHaveLength(2);
  });

  it('isolates owned records from mutation through admission, retrieval and query results', () => {
    const library = new FragmentLibrary();
    const input = copy(recoverAsymmetric(asymmetric(false)));
    const admitted = unwrap(library.addFragment(input));
    const baseline = library.serialize();
    for (const fragment of [input, admitted, library.getById(admitted.id)!,
      library.listAll()[0]!, library.findBySignature('2:0100', 2)[0]!]) {
      Object.assign(fragment.circuit.gates[0]!, { id: 'changed' });
      Object.assign(fragment.provenance[0]!.recoveryEvidence!.sourceCircuit, { id: 'changed' });
    }
    expect(library.serialize()).toBe(baseline);
  });

  it('rejects malformed, duplicate and tampered serialised entries', () => {
    const library = new FragmentLibrary();
    unwrap(library.addFragment(recoverAsymmetric(asymmetric(false))));
    const text = library.serialize();
    const tamperings: ((entry: Fragment) => void)[] = [
      (entry) => { Object.assign(entry, { signature: '2:0000' }); },
      (entry) => { Object.assign(entry, { structuralKey: 'invented' }); },
      (entry) => { Object.assign(entry, { id: 'constructor' }); },
      (entry) => { Object.assign(entry.provenance[0]!, { boundarySlots: [1, 0] }); },
      (entry) => { Object.assign(entry.provenance[0]!, { signature: '2:0010' }); },
      (entry) => { Object.assign(entry.provenance[0]!.originalConnections[0]!.to, { port: 99 }); },
      (entry) => { Object.assign(entry.provenance[0]!.recoveryEvidence!, { mismatchCount: 1 }); },
      (entry) => { Object.assign(entry.provenance[0]!.recoveryEvidence!, { rejectionReason: 'Different premise' }); },
      (entry) => { Object.assign(entry.provenance[0]!.recoveryEvidence!.sourceCircuit.gates[0]!, { type: 'NAND' }); },
      (entry) => { Object.assign(entry.circuit, { inputs: null }); },
      (entry) => { Object.assign(entry, { provenance: [null] }); },
    ];
    for (const tamper of tamperings) {
      const envelope = JSON.parse(text) as { fragments: Fragment[] };
      tamper(envelope.fragments[0]!);
      expect(FragmentLibrary.restore(JSON.stringify(envelope)).ok).toBe(false);
    }
    const envelope = JSON.parse(text) as { fragments: Fragment[] };
    envelope.fragments.push(envelope.fragments[0]!);
    expect(FragmentLibrary.restore(JSON.stringify(envelope)).ok).toBe(false);
    for (const malformed of ['{', 'null', '{"format":"circutroph-library","version":2,"fragments":[]}', null]) {
      expect(FragmentLibrary.restore(malformed as string).ok).toBe(false);
    }
    expect(unwrap(FragmentLibrary.restore(text)).serialize()).toBe(text);
  });
});
