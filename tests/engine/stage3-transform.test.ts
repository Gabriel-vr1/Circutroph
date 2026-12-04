import { describe, expect, it } from 'vitest';
import {
  combineCircuits,
  generateNodeId,
  instantiateFragment,
  pruneUnused,
  validateTransformedCircuit,
} from '../../src/engine/transform';
import type { InstantiatedFragment } from '../../src/engine/transform';
import {
  analyzeAgainstSpec,
  evidenceFromAnalysis,
  extractFragments,
  FragmentLibrary,
  generateTruthTable,
  simulateCircuit,
  validateCircuit,
} from '../../src/engine';
import { buildFragment } from '../../src/engine/fragment';
import type { Fragment } from '../../src/engine/fragment';
import { computeFragmentVector, inputSignalVectors } from '../../src/engine/signals';
import type { Circuit, Connection, GateNode } from '../../src/engine/types';
import { asymmetric, loadCircuit, loadSpec, unwrap } from './fixtures';

const inputs = [{ id: 'a' }, { id: 'b', name: 'B' }];
const gateLists: GateNode[][] = [[{ id: 'g1', type: 'AND', label: 'and' }], [{ id: 'g2', type: 'NOT' }]];
const connectionLists: Connection[][] = [
  [
    { from: 'a', to: { gateId: 'g1', port: 0 } },
    { from: 'b', to: { gateId: 'g1', port: 1 } },
  ],
  [{ from: 'g1', to: { gateId: 'g2', port: 0 } }],
];
const outputs = [{ id: 'y', source: 'g2' }];

describe('combineCircuits', () => {
  it('concatenates components into a valid circuit that simulates', () => {
    const result = combineCircuits({ id: 'combo', inputs, gateLists, connectionLists, outputs, name: 'Combo' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const circuit = result.value;
    expect(circuit.id).toBe('combo');
    expect(circuit.name).toBe('Combo');
    expect('description' in circuit).toBe(false);
    expect(circuit.gates.map((g) => g.id)).toEqual(['g1', 'g2']);
    expect(circuit.connections).toHaveLength(3);
    const sim = simulateCircuit(circuit, { a: true, b: true });
    expect(sim.ok && sim.value.values['y']).toBe(false);
  });

  it('returns fresh copies and does not mutate its arguments', () => {
    const before = JSON.stringify({ inputs, gateLists, connectionLists, outputs });
    const result = combineCircuits({ id: 'combo', inputs, gateLists, connectionLists, outputs });
    expect(JSON.stringify({ inputs, gateLists, connectionLists, outputs })).toBe(before);
    if (!result.ok) throw new Error('expected ok');
    expect(result.value.inputs[0]).not.toBe(inputs[0]);
    expect(result.value.gates[0]).not.toBe(gateLists[0]?.[0]);
    expect(result.value.connections[0]).not.toBe(connectionLists[0]?.[0]);
    expect(result.value.connections[0]?.to).not.toBe(connectionLists[0]?.[0]?.to);
    expect(result.value.outputs[0]).not.toBe(outputs[0]);
  });

  it('reports duplicate gate ids across lists', () => {
    const result = combineCircuits({
      id: 'combo',
      inputs,
      gateLists: [[{ id: 'g1', type: 'AND' }], [{ id: 'g1', type: 'NOT' }]],
      connectionLists: [],
      outputs: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.filter((i) => i.code === 'duplicate-identifier')).toHaveLength(1);
  });

  it('reports an output id that collides with a node id', () => {
    const result = combineCircuits({ id: 'combo', inputs, gateLists, connectionLists, outputs: [{ id: 'g1', source: 'g2' }] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.some((i) => i.code === 'duplicate-identifier' && i.subject === 'outputs[0]')).toBe(true);
  });

  it('returns validation issues for an invalid graph and rejects a bad circuit id', () => {
    const missing = combineCircuits({ id: 'combo', inputs, gateLists, connectionLists: [], outputs });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.issues.some((i) => i.code === 'missing-connection')).toBe(true);

    const badId = combineCircuits({ id: '1 bad', inputs, gateLists, connectionLists, outputs });
    expect(badId.ok).toBe(false);
    if (!badId.ok) expect(badId.issues[0]?.code).toBe('invalid-identifier');
  });
});

describe('pruneUnused', () => {
  // live: s = a XOR b (shared), y = s OR c. dead: d1 = NOT a -> d2 = NOT d1, d3 = s AND c.
  const mixed: Circuit = {
    id: 'mixed',
    name: 'Mixed',
    inputs: [{ id: 'a' }, { id: 'b', name: 'B' }, { id: 'c' }, { id: 'unused' }],
    gates: [
      { id: 'd1', type: 'NOT' },
      { id: 's', type: 'XOR', label: 'shared' },
      { id: 'd2', type: 'NOT' },
      { id: 'live', type: 'OR' },
      { id: 'd3', type: 'AND' },
    ],
    outputs: [
      { id: 'y', source: 'live' },
      { id: 'z', name: 'tap', source: 'c' },
    ],
    connections: [
      { from: 'a', to: { gateId: 'd1', port: 0 } },
      { from: 'a', to: { gateId: 's', port: 0 } },
      { from: 'b', to: { gateId: 's', port: 1 } },
      { from: 'd1', to: { gateId: 'd2', port: 0 } },
      { from: 's', to: { gateId: 'live', port: 0 } },
      { from: 'c', to: { gateId: 'live', port: 1 } },
      { from: 's', to: { gateId: 'd3', port: 0 } },
      { from: 'c', to: { gateId: 'd3', port: 1 } },
    ],
  };

  function prune(circuit: Circuit) {
    const result = pruneUnused(circuit);
    if (!result.ok) throw new Error(`expected ok: ${JSON.stringify(result.issues)}`);
    return result.value;
  }

  it('removes unused gate chains and keeps shared fan-out and the interface', () => {
    const { circuit, removedGateIds, remainingGateIds } = prune(mixed);
    expect(removedGateIds).toEqual(['d1', 'd2', 'd3']);
    expect(remainingGateIds).toEqual(['s', 'live']);
    expect(circuit.gates).toEqual([
      { id: 's', type: 'XOR', label: 'shared' },
      { id: 'live', type: 'OR' },
    ]);
    expect(circuit.connections).toEqual([
      { from: 'a', to: { gateId: 's', port: 0 } },
      { from: 'b', to: { gateId: 's', port: 1 } },
      { from: 's', to: { gateId: 'live', port: 0 } },
      { from: 'c', to: { gateId: 'live', port: 1 } },
    ]);
    expect(circuit.inputs).toEqual(mixed.inputs);
    expect(circuit.outputs).toEqual(mixed.outputs);
    expect(circuit.name).toBe('Mixed');
    expect('description' in circuit).toBe(false);
    expect(validateCircuit(circuit).valid).toBe(true);
  });

  it('removes every gate when all outputs tap primary inputs', () => {
    const tapOnly: Circuit = { ...mixed, outputs: [{ id: 'z', source: 'a' }, { id: 'w', source: 'c' }] };
    const { circuit, removedGateIds, remainingGateIds } = prune(tapOnly);
    expect(circuit.gates).toEqual([]);
    expect(circuit.connections).toEqual([]);
    expect(removedGateIds).toEqual(['d1', 's', 'd2', 'live', 'd3']);
    expect(remainingGateIds).toEqual([]);
    expect(circuit.inputs).toHaveLength(4);
    expect(validateCircuit(circuit).valid).toBe(true);
  });

  it('is functionally identical to the input on every assignment', () => {
    const { circuit } = prune(mixed);
    const before = generateTruthTable(mixed);
    const after = generateTruthTable(circuit);
    expect(before.ok && after.ok).toBe(true);
    if (!before.ok || !after.ok) return;
    expect(after.value).toEqual(before.value);
    expect(after.value.rows).toHaveLength(16);
  });

  it('does not mutate the input and shares no references with it', () => {
    const snapshot = JSON.stringify(mixed);
    const { circuit } = prune(mixed);
    expect(JSON.stringify(mixed)).toBe(snapshot);
    expect(circuit).not.toBe(mixed);
    expect(circuit.inputs[1]).not.toBe(mixed.inputs[1]);
    expect(circuit.gates[0]).not.toBe(mixed.gates[1]);
    expect(circuit.outputs[0]).not.toBe(mixed.outputs[0]);
    expect(circuit.connections[0]).not.toBe(mixed.connections[1]);
    expect(circuit.connections[0]?.to).not.toBe(mixed.connections[1]?.to);
  });

  it('rejects an invalid circuit with validation issues', () => {
    const broken: Circuit = { ...mixed, connections: mixed.connections.slice(1) };
    const result = pruneUnused(broken);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.some((i) => i.code === 'missing-connection')).toBe(true);
    const notCircuit = pruneUnused(null as unknown as Circuit);
    expect(notCircuit.ok).toBe(false);
  });

  it('is idempotent', () => {
    const first = prune(mixed);
    const second = prune(first.circuit);
    expect(second.circuit).toEqual(first.circuit);
    expect(second.removedGateIds).toEqual([]);
    expect(second.remainingGateIds).toEqual(first.remainingGateIds);
  });
});

describe('validateTransformedCircuit', () => {
  const pruned: Circuit = {
    id: 'pruned',
    inputs: [{ id: 'a' }, { id: 'b' }],
    gates: [
      { id: 'g1', type: 'AND' },
      { id: 'g2', type: 'NOT' },
    ],
    outputs: [{ id: 'y', source: 'g2' }],
    connections: [
      { from: 'a', to: { gateId: 'g1', port: 0 } },
      { from: 'b', to: { gateId: 'g1', port: 1 } },
      { from: 'g1', to: { gateId: 'g2', port: 0 } },
    ],
  };

  it('accepts a valid circuit whose gates all reach an output', () => {
    expect(validateTransformedCircuit(pruned)).toEqual({ valid: true, issues: [] });
  });

  it('flags an unused gate with subject gates/<id> and an orphan message', () => {
    const circuit: Circuit = {
      ...pruned,
      gates: [...pruned.gates, { id: 'extra', type: 'OR' }],
      connections: [
        ...pruned.connections,
        { from: 'a', to: { gateId: 'extra', port: 0 } },
        { from: 'b', to: { gateId: 'extra', port: 1 } },
      ],
    };
    const result = validateTransformedCircuit(circuit);
    expect(result.valid).toBe(false);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.subject).toBe('gates/extra');
    expect(result.issues[0]?.message).toContain('orphan');
  });

  it('flags every gate of an unused chain in declaration order', () => {
    const circuit: Circuit = {
      ...pruned,
      gates: [
        { id: 'tail', type: 'NOT' },
        ...pruned.gates,
        { id: 'head', type: 'NOT' },
      ],
      connections: [
        ...pruned.connections,
        { from: 'a', to: { gateId: 'head', port: 0 } },
        { from: 'head', to: { gateId: 'tail', port: 0 } },
      ],
    };
    const result = validateTransformedCircuit(circuit);
    expect(result.valid).toBe(false);
    expect(result.issues.map((i) => i.subject)).toEqual(['gates/tail', 'gates/head']);
    expect(result.issues.every((i) => i.message.includes('orphan'))).toBe(true);
  });

  it('reports a circuit with no outputs', () => {
    const result = validateTransformedCircuit({ ...pruned, outputs: [] });
    expect(result.valid).toBe(false);
    expect(result.issues[0]?.subject).toBe('outputs');
    expect(result.issues.filter((i) => i.subject?.startsWith('gates/'))).toHaveLength(2);
  });

  it('rejects malformed input without throwing', () => {
    for (const bad of [null, undefined, 42, 'circuit', [], {}, { id: 'x', inputs: 1 }]) {
      let result: ReturnType<typeof validateTransformedCircuit> | undefined;
      expect(() => {
        result = validateTransformedCircuit(bad);
      }).not.toThrow();
      expect(result?.valid).toBe(false);
      expect(result?.issues.length).toBeGreaterThan(0);
    }
  });

  it('always accepts a circuit after pruneUnused', () => {
    const dirty: Circuit = {
      ...pruned,
      gates: [...pruned.gates, { id: 'd1', type: 'NOT' }, { id: 'd2', type: 'NOT' }],
      connections: [
        ...pruned.connections,
        { from: 'a', to: { gateId: 'd1', port: 0 } },
        { from: 'd1', to: { gateId: 'd2', port: 0 } },
      ],
    };
    expect(validateTransformedCircuit(dirty).valid).toBe(false);
    const result = pruneUnused(dirty);
    if (!result.ok) throw new Error('expected ok');
    expect(validateTransformedCircuit(result.value.circuit)).toEqual({ valid: true, issues: [] });
  });

  it('returns validateCircuit issues unchanged for a structurally invalid circuit', () => {
    const broken: Circuit = { ...pruned, connections: pruned.connections.slice(1) };
    const base = validateCircuit(broken);
    expect(base.valid).toBe(false);
    expect(validateTransformedCircuit(broken)).toEqual(base);
  });

  it('does not mutate its input', () => {
    const snapshot = JSON.stringify(pruned);
    validateTransformedCircuit(pruned);
    expect(JSON.stringify(pruned)).toBe(snapshot);
  });
});

// ---------------------------------------------------------------------------
// Identifier generation, fragment instantiation and composition
// ---------------------------------------------------------------------------

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** Fragment computing (NOT a) AND b: a structure where the two boundary inputs play different roles. */
function asymmetricFragment(): Fragment {
  const source = asymmetric(false);
  return unwrap(
    buildFragment({
      sourceCircuitId: source.id,
      allSourceGates: source.gates,
      allSourceConnections: source.connections,
      gateIds: new Set(['invert', 'root']),
      rootGateId: 'root',
      extractionMethod: 'full-cone',
    }),
  );
}

/** Fragment AND(__proto__, constructor) rooted at a gate called toString. */
function protoNamedFragment(): Fragment {
  const gates: GateNode[] = [{ id: 'toString', type: 'AND' }];
  const connections: Connection[] = [
    { from: '__proto__', to: { gateId: 'toString', port: 0 } },
    { from: 'constructor', to: { gateId: 'toString', port: 1 } },
  ];
  return unwrap(
    buildFragment({
      sourceCircuitId: 'protosrc',
      allSourceGates: gates,
      allSourceConnections: connections,
      gateIds: new Set(['toString']),
      rootGateId: 'toString',
      extractionMethod: 'single-gate',
    }),
  );
}

function instantiate(
  fragment: Fragment,
  boundaryMapping: Record<string, string>,
  existingIds: Iterable<string>,
  idPrefix = 'n',
): InstantiatedFragment {
  return unwrap(instantiateFragment({ fragment, boundaryMapping, existingIds: new Set(existingIds), idPrefix }));
}

/** Host circuit with the given primary inputs, instances, extra primitive gates and outputs. */
function host(
  hostInputs: readonly string[],
  instances: readonly InstantiatedFragment[],
  outputs: readonly { id: string; source: string }[],
  extra: { gates?: GateNode[]; connections?: Connection[] } = {},
): Circuit {
  return unwrap(
    combineCircuits({
      id: 'host',
      inputs: hostInputs.map((id) => ({ id })),
      gateLists: [...instances.map((i) => i.gates), extra.gates ?? []],
      connectionLists: [...instances.map((i) => i.connections), extra.connections ?? []],
      outputs,
    }),
  );
}

function evaluate(circuit: Circuit, assignment: Record<string, boolean>): Record<string, boolean> {
  const sim = simulateCircuit(circuit, assignment);
  if (!sim.ok) throw new Error(JSON.stringify(sim.issues));
  return { ...sim.value.values };
}

/** Every assignment of the given input ids, first id most significant. */
function assignments(ids: readonly string[]): Record<string, boolean>[] {
  return Array.from({ length: 2 ** ids.length }, (_, row) =>
    Object.fromEntries(ids.map((id, k) => [id, Math.floor(row / 2 ** (ids.length - 1 - k)) % 2 === 1])),
  );
}

describe('generateNodeId', () => {
  it('returns the smallest free index for the prefix', () => {
    expect(generateNodeId('g', new Set())).toBe('g_0');
    expect(generateNodeId('g', new Set(['g_0', 'g_1']))).toBe('g_2');
    expect(generateNodeId('g', new Set(['g_1']))).toBe('g_0');
    expect(generateNodeId('g', new Set(['g_0', 'g_2']))).toBe('g_1');
  });

  it('is independent of set insertion order and does not modify the set', () => {
    const forward = new Set(['g_0', 'g_1', 'g_2']);
    const backward = new Set(['g_2', 'g_1', 'g_0']);
    expect(generateNodeId('g', forward)).toBe(generateNodeId('g', backward));
    expect([...forward]).toEqual(['g_0', 'g_1', 'g_2']);
    expect(forward.size).toBe(3);
  });

  it('only avoids ids that equal the generated form, not lookalikes with other prefixes', () => {
    expect(generateNodeId('f', new Set(['f0_0', 'f_00', 'F_0', 'f_0x']))).toBe('f_0');
    expect(generateNodeId('f0', new Set(['f0_0']))).toBe('f0_1');
    expect(generateNodeId('g_0', new Set(['g_0']))).toBe('g_0_0');
    expect(generateNodeId('g', new Set(['g_0_0']))).toBe('g_0');
  });

  it('throws RangeError for an invalid prefix instead of repairing it', () => {
    for (const bad of ['', '1x', 'a b', 'a.b', 'é', '-a', 5 as unknown as string, undefined as unknown as string]) {
      expect(() => generateNodeId(bad, new Set())).toThrow(RangeError);
    }
  });

  it('handles prototype-like prefixes and always yields a valid identifier', () => {
    for (const prefix of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(generateNodeId(prefix, new Set())).toBe(`${prefix}_0`);
      const second = generateNodeId(prefix, new Set([`${prefix}_0`]));
      expect(second).toBe(`${prefix}_1`);
      expect(IDENTIFIER.test(second)).toBe(true);
    }
    // Set membership only: names that exist on Object.prototype are not "taken".
    expect(generateNodeId('x', new Set(['__proto__', 'constructor', 'toString']))).toBe('x_0');
  });
});

describe('instantiateFragment', () => {
  const fragment = asymmetricFragment();

  it('copies a fragment under fresh ids, preserving types, ports, order and the gate mapping', () => {
    const result = instantiate(fragment, { a: 'x', b: 'y' }, ['x', 'y']);
    expect(result.gates).toEqual([
      { id: 'n_0', type: 'NOT' },
      { id: 'n_1', type: 'AND' },
    ]);
    expect(result.connections).toEqual([
      { from: 'x', to: { gateId: 'n_0', port: 0 } },
      { from: 'n_0', to: { gateId: 'n_1', port: 0 } },
      { from: 'y', to: { gateId: 'n_1', port: 1 } },
    ]);
    expect(result.outputSignal).toBe('n_1');
    expect(result.gateCount).toBe(2);
    expect({ ...result.gateMapping }).toEqual({ invert: 'n_0', root: 'n_1' });
    expect({ ...result.boundaryMapping }).toEqual({ a: 'x', b: 'y' });
    expect(Object.getPrototypeOf(result.gateMapping)).toBeNull();
    expect(Object.getPrototypeOf(result.boundaryMapping)).toBeNull();
  });

  it('keeps labels only when the fragment gate has one', () => {
    const labelled: Fragment = {
      ...fragment,
      circuit: { ...fragment.circuit, gates: fragment.circuit.gates.map((g) => (g.id === 'root' ? { ...g, label: 'top' } : g)) },
    };
    const result = instantiate(labelled, { a: 'x', b: 'y' }, []);
    expect(result.gates[0]).toEqual({ id: 'n_0', type: 'NOT' });
    expect('label' in (result.gates[0] as GateNode)).toBe(false);
    expect(result.gates[1]).toEqual({ id: 'n_1', type: 'AND', label: 'top' });
  });

  it('rejects a partial boundary mapping with the missing input as subject', () => {
    const partial = instantiateFragment({ fragment, boundaryMapping: { a: 'x' }, existingIds: new Set(), idPrefix: 'n' });
    expect(partial.ok).toBe(false);
    if (partial.ok) return;
    expect(partial.issues).toEqual([expect.objectContaining({ code: 'missing-connection', subject: 'b' })]);

    const empty = instantiateFragment({ fragment, boundaryMapping: {}, existingIds: new Set(), idPrefix: 'n' });
    expect(empty.ok ? [] : empty.issues.map((i) => [i.code, i.subject])).toEqual([
      ['missing-connection', 'a'],
      ['missing-connection', 'b'],
    ]);
  });

  it('rejects extra keys, invalid host ids and inherited keys', () => {
    const extra = instantiateFragment({ fragment, boundaryMapping: { a: 'x', b: 'y', c: 'z' }, existingIds: new Set(), idPrefix: 'n' });
    expect(extra.ok ? [] : extra.issues).toEqual([expect.objectContaining({ code: 'unknown-node', subject: 'c' })]);

    for (const bad of ['', '1x', 'a b', 5, null]) {
      const result = instantiateFragment({
        fragment,
        boundaryMapping: { a: bad as unknown as string, b: 'y' },
        existingIds: new Set(),
        idPrefix: 'n',
      });
      expect(result.ok ? [] : result.issues).toEqual([expect.objectContaining({ code: 'invalid-identifier', subject: 'a' })]);
    }

    const inherited = instantiateFragment({
      fragment,
      boundaryMapping: Object.create({ a: 'x', b: 'y' }) as Record<string, string>,
      existingIds: new Set(),
      idPrefix: 'n',
    });
    expect(inherited.ok ? [] : inherited.issues.map((i) => [i.code, i.subject])).toEqual([
      ['missing-connection', 'a'],
      ['missing-connection', 'b'],
    ]);
  });

  it('reports bad arguments as structured issues without throwing', () => {
    const ok = { fragment, boundaryMapping: { a: 'x', b: 'y' }, existingIds: new Set<string>(), idPrefix: 'n' };
    const cases: [unknown, string, string | undefined][] = [
      [null, 'invalid-input', undefined],
      [{ ...ok, idPrefix: '1n' }, 'invalid-identifier', 'idPrefix'],
      [{ ...ok, existingIds: ['x'] }, 'invalid-input', 'existingIds'],
      [{ ...ok, fragment: null }, 'invalid-input', 'fragment'],
      [{ ...ok, boundaryMapping: null }, 'invalid-input', 'boundaryMapping'],
      [{ ...ok, fragment: { ...fragment, rootGateId: 'ghost' } }, 'unknown-node', 'rootGateId'],
    ];
    for (const [params, code, subject] of cases) {
      let result: ReturnType<typeof instantiateFragment> | undefined;
      expect(() => { result = instantiateFragment(params as Parameters<typeof instantiateFragment>[0]); }).not.toThrow();
      expect(result?.ok).toBe(false);
      if (result === undefined || result.ok) continue;
      expect(result.issues[0]?.code).toBe(code);
      if (subject !== undefined) expect(result.issues[0]?.subject).toBe(subject);
    }
  });

  it('does not mutate its inputs or share references with them', () => {
    const mapping = { a: 'x', b: 'y' };
    const existing = new Set(['x', 'y']);
    const before = JSON.stringify([fragment, mapping, [...existing]]);
    const result = instantiate(fragment, mapping, existing);
    expect(JSON.stringify([fragment, mapping, [...existing]])).toBe(before);
    expect(result.gates[0]).not.toBe(fragment.circuit.gates[0]);
    expect(result.boundaryMapping).not.toBe(mapping);
    expect(existing.size).toBe(2);
  });

  describe('identifier collisions', () => {
    it('avoids host ids that look like generated ids', () => {
      const result = instantiate(fragment, { a: 'x', b: 'y' }, ['x', 'y', 'n_0', 'n_1', 'n_3']);
      expect(result.gates.map((g) => g.id)).toEqual(['n_2', 'n_4']);
      expect(result.outputSignal).toBe('n_4');
    });

    it('avoids mapped host signals that look like generated ids and keeps them as sources', () => {
      const result = instantiate(fragment, { a: 'n_0', b: 'n_1' }, []);
      expect(result.gates.map((g) => g.id)).toEqual(['n_2', 'n_3']);
      expect(result.connections[0]).toEqual({ from: 'n_0', to: { gateId: 'n_2', port: 0 } });
      expect(result.connections[2]).toEqual({ from: 'n_1', to: { gateId: 'n_3', port: 1 } });
    });

    it('handles the f0_0 style mix of existing ids and mapped signals', () => {
      const result = instantiate(fragment, { a: 'f0_1', b: 'h' }, ['f0_0', 'h'], 'f0');
      expect(result.gates.map((g) => g.id)).toEqual(['f0_2', 'f0_3']);
      const all = [...result.gates.map((g) => g.id), 'f0_0', 'f0_1', 'h'];
      expect(new Set(all).size).toBe(all.length);
    });

    it('treats prefix-related ids as distinct: g_0 as prefix versus g_0 as existing id', () => {
      const result = instantiate(fragment, { a: 'x', b: 'y' }, ['g_0', 'g_1'], 'g_0');
      expect(result.gates.map((g) => g.id)).toEqual(['g_0_0', 'g_0_1']);
      const shorter = instantiate(fragment, { a: 'x', b: 'y' }, ['g_0_0'], 'g');
      expect(shorter.gates.map((g) => g.id)).toEqual(['g_0', 'g_1']);
    });

    it('does not collide with fragment-internal ids that equal generated ids', () => {
      // The fragment's own gate ids are invert/root; a prefix equal to one of them is still safe.
      const result = instantiate(fragment, { a: 'x', b: 'y' }, ['invert_0'], 'invert');
      expect(result.gates.map((g) => g.id)).toEqual(['invert_1', 'invert_2']);
      expect({ ...result.gateMapping }).toEqual({ invert: 'invert_1', root: 'invert_2' });
    });

    it('supports __proto__ and other prototype-like names as prefix, host ids and fragment ids', () => {
      const proto = protoNamedFragment();
      const mapping = Object.fromEntries([['__proto__', 'p'], ['constructor', 'q']]);
      expect(Object.hasOwn(mapping, '__proto__')).toBe(true);

      const withProtoPrefix = instantiate(proto, mapping, ['p', 'q'], '__proto__');
      expect(withProtoPrefix.gates).toEqual([{ id: '__proto___0', type: 'AND' }]);
      expect(withProtoPrefix.outputSignal).toBe('__proto___0');
      expect(Object.hasOwn(withProtoPrefix.gateMapping, 'toString')).toBe(true);
      expect(withProtoPrefix.gateMapping['toString']).toBe('__proto___0');
      expect(Object.hasOwn(withProtoPrefix.boundaryMapping, '__proto__')).toBe(true);
      expect(withProtoPrefix.boundaryMapping['__proto__']).toBe('p');
      expect(withProtoPrefix.boundaryMapping['constructor']).toBe('q');
      expect((withProtoPrefix.gateMapping as Record<string, unknown>)['constructor']).toBeUndefined();

      const withRepeatedPrefix = instantiate(proto, mapping, ['p', 'q', '__proto___0'], '__proto__');
      expect(withRepeatedPrefix.outputSignal).toBe('__proto___1');

      const circuit = host(['p', 'q'], [withProtoPrefix], [{ id: 'y', source: withProtoPrefix.outputSignal }]);
      for (const assignment of assignments(['p', 'q'])) {
        expect(evaluate(circuit, assignment)['y']).toBe(assignment['p'] === true && assignment['q'] === true);
      }
    });

    it('maps a host signal named like a prototype property', () => {
      const result = instantiate(fragment, { a: '__proto__', b: 'constructor' }, ['__proto__', 'constructor']);
      expect(result.connections[0]?.from).toBe('__proto__');
      expect(result.connections[2]?.from).toBe('constructor');
      expect(Object.hasOwn(result.boundaryMapping, '__proto__')).toBe(false);
      expect({ ...result.boundaryMapping }).toEqual({ a: '__proto__', b: 'constructor' });
    });
  });

  describe('boundary remapping and port semantics', () => {
    it('allows two fragment inputs to be mapped to the same host signal', () => {
      const result = instantiate(fragment, { a: 'h', b: 'h' }, ['h']);
      expect(result.connections.filter((c) => c.from === 'h').map((c) => [c.to.gateId, c.to.port])).toEqual([
        ['n_0', 0],
        ['n_1', 1],
      ]);
      const circuit = host(['h'], [result], [{ id: 'y', source: result.outputSignal }]);
      expect(validateCircuit(circuit).valid).toBe(true);
      // (NOT h) AND h is constant false.
      for (const assignment of assignments(['h'])) expect(evaluate(circuit, assignment)['y']).toBe(false);
    });

    it('preserves which boundary input drives which port, checked by simulation', () => {
      const ids = ['x', 'y'];
      const straight = instantiate(fragment, { a: 'x', b: 'y' }, ids);
      const swapped = instantiate(fragment, { a: 'y', b: 'x' }, ids);
      const straightCircuit = host(ids, [straight], [{ id: 'o', source: straight.outputSignal }]);
      const swappedCircuit = host(ids, [swapped], [{ id: 'o', source: swapped.outputSignal }]);
      for (const assignment of assignments(ids)) {
        const x = assignment['x'] === true;
        const y = assignment['y'] === true;
        expect(evaluate(straightCircuit, assignment)['o']).toBe(!x && y);
        expect(evaluate(swappedCircuit, assignment)['o']).toBe(!y && x);
      }
      expect(straight.connections.map((c) => c.to.port)).toEqual(fragment.circuit.connections.map((c) => c.to.port));
    });

    it('agrees with computeFragmentVector under the mapping', () => {
      const ids = ['x', 'y'];
      const vectors = unwrap(inputSignalVectors(ids));
      const direct = unwrap(computeFragmentVector(fragment, [vectors.get('y') ?? [], vectors.get('x') ?? []]));
      const mapped = instantiate(fragment, { a: 'y', b: 'x' }, ids);
      const circuit = host(ids, [mapped], [{ id: 'o', source: mapped.outputSignal }]);
      expect(assignments(ids).map((a) => evaluate(circuit, a)['o'])).toEqual([...direct]);
    });
  });
});

describe('composition of instantiated fragments', () => {
  const fragment = asymmetricFragment();
  const hostInputs = ['x', 'y', 'z'];

  it('places several instances of the same fragment in one host with unique ids', () => {
    const first = instantiate(fragment, { a: 'x', b: 'y' }, hostInputs);
    const second = instantiate(fragment, { a: 'y', b: 'z' }, [...hostInputs, ...first.gates.map((g) => g.id)]);
    expect(second.gates.map((g) => g.id)).toEqual(['n_2', 'n_3']);
    const circuit = host(
      hostInputs,
      [first, second],
      [{ id: 'o1', source: first.outputSignal }, { id: 'o2', source: second.outputSignal }],
    );
    expect(new Set(circuit.gates.map((g) => g.id)).size).toBe(4);
    expect(validateTransformedCircuit(circuit)).toEqual({ valid: true, issues: [] });
    for (const a of assignments(hostInputs)) {
      const values = evaluate(circuit, a);
      expect(values['o1']).toBe(a['x'] !== true && a['y'] === true);
      expect(values['o2']).toBe(a['y'] !== true && a['z'] === true);
    }
  });

  it('rejects the combination when the second instance reuses ids without being told about the first', () => {
    const first = instantiate(fragment, { a: 'x', b: 'y' }, hostInputs);
    const clash = instantiate(fragment, { a: 'y', b: 'z' }, hostInputs);
    expect(clash.gates.map((g) => g.id)).toEqual(first.gates.map((g) => g.id));
    const result = combineCircuits({
      id: 'host',
      inputs: hostInputs.map((id) => ({ id })),
      gateLists: [first.gates, clash.gates],
      connectionLists: [first.connections, clash.connections],
      outputs: [{ id: 'o', source: first.outputSignal }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.some((i) => i.code === 'duplicate-identifier')).toBe(true);
  });

  it('chains fragment into fragment', () => {
    const first = instantiate(fragment, { a: 'x', b: 'y' }, hostInputs);
    const second = instantiate(fragment, { a: first.outputSignal, b: 'z' }, [...hostInputs, ...first.gates.map((g) => g.id)]);
    const circuit = host(hostInputs, [first, second], [{ id: 'o', source: second.outputSignal }]);
    expect(validateTransformedCircuit(circuit).valid).toBe(true);
    for (const a of assignments(hostInputs)) {
      const inner = a['x'] !== true && a['y'] === true;
      expect(evaluate(circuit, a)['o']).toBe(!inner && a['z'] === true);
    }
  });

  it('composes a fragment with a primitive gate', () => {
    const first = instantiate(fragment, { a: 'x', b: 'y' }, hostInputs);
    const second = instantiate(fragment, { a: 'y', b: 'z' }, [...hostInputs, ...first.gates.map((g) => g.id)]);
    const used = new Set([...hostInputs, ...first.gates.map((g) => g.id), ...second.gates.map((g) => g.id)]);
    const primitiveId = generateNodeId('p', used);
    const circuit = host(
      hostInputs,
      [first, second],
      [{ id: 'o', source: primitiveId }],
      {
        gates: [{ id: primitiveId, type: 'OR' }],
        connections: [
          { from: first.outputSignal, to: { gateId: primitiveId, port: 0 } },
          { from: second.outputSignal, to: { gateId: primitiveId, port: 1 } },
        ],
      },
    );
    expect(circuit.gates.map((g) => g.id)).toEqual(['n_0', 'n_1', 'n_2', 'n_3', 'p_0']);
    expect(validateTransformedCircuit(circuit)).toEqual({ valid: true, issues: [] });
    for (const a of assignments(hostInputs)) {
      const x = a['x'] === true;
      const y = a['y'] === true;
      const z = a['z'] === true;
      expect(evaluate(circuit, a)['o']).toBe((!x && y) || (!y && z));
    }
  });
});

describe('library immutability under instantiation', () => {
  function recoveredLibrary(): FragmentLibrary {
    const source = loadCircuit('mixed-fragment-source.json');
    const analysis = analyzeAgainstSpec(source, loadSpec('mixed-fragment-source.spec.json'));
    const recoveryEvidence = unwrap(evidenceFromAnalysis(analysis));
    const extraction = unwrap(extractFragments(source, { recoveryEvidence }));
    const library = new FragmentLibrary();
    for (const extracted of extraction.fragments) unwrap(library.addFragment(extracted));
    return library;
  }

  it('leaves fragments, listing and serialization unchanged and each instance matches its fragment', () => {
    const library = recoveredLibrary();
    const fragments = library.listAll();
    expect(fragments.length).toBeGreaterThan(0);
    const serialized = library.serialize();
    const listing = JSON.stringify(library.listAll());
    const fragmentJson = fragments.map((f) => JSON.stringify(f));

    fragments.forEach((entry, index) => {
      const hostIds = entry.circuit.inputs.map((_, k) => `h${k}`);
      const mapping = Object.fromEntries(entry.circuit.inputs.map((input, k) => [input.id, hostIds[k] as string]));
      const instance = instantiate(entry, mapping, hostIds, 'inst');
      expect(instance.gateCount).toBe(entry.circuit.gates.length);
      const circuit = host(hostIds, [instance], [{ id: 'y', source: instance.outputSignal }]);
      expect(validateTransformedCircuit(circuit).valid).toBe(true);

      const vectors = unwrap(inputSignalVectors(hostIds));
      const expected = unwrap(computeFragmentVector(entry, hostIds.map((id) => vectors.get(id) ?? [])));
      expect(assignments(hostIds).map((a) => evaluate(circuit, a)['y'])).toEqual([...expected]);
      expect(JSON.stringify(entry)).toBe(fragmentJson[index]);
    });

    expect(library.serialize()).toBe(serialized);
    expect(JSON.stringify(library.listAll())).toBe(listing);
  });
});
