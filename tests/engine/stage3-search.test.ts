import { describe, expect, it } from 'vitest';
import { initializeSearch, outputTargets } from '../../src/engine/search';
import type { SignalVector } from '../../src/engine/signals';
import type { SpecTruthTableRow } from '../../src/engine/types';

function bits(vector: SignalVector | undefined): string {
  return (vector ?? []).map((v) => (v ? '1' : '0')).join('');
}

/** Build a full truth table in canonical order for the given ids and output functions. */
function buildTable(
  inputs: readonly string[],
  outputs: Readonly<Record<string, (values: boolean[]) => boolean>>,
): SpecTruthTableRow[] {
  const rows: SpecTruthTableRow[] = [];
  for (let r = 0; r < 2 ** inputs.length; r++) {
    const values = inputs.map((_, k) => Math.floor(r / 2 ** (inputs.length - 1 - k)) % 2 === 1);
    rows.push({
      inputs: Object.fromEntries(inputs.map((id, k) => [id, values[k] === true])),
      outputs: Object.fromEntries(Object.entries(outputs).map(([id, fn]) => [id, fn(values)])),
    });
  }
  return rows;
}

const INPUTS = ['a', 'b', 'c'];
const OUTPUTS = ['parity', 'major'];
const FUNCTIONS = {
  parity: (v: boolean[]) => v.filter(Boolean).length % 2 === 1,
  major: (v: boolean[]) => v.filter(Boolean).length >= 2,
};

describe('initializeSearch', () => {
  it('creates one depth-0 input signal per primary input in declared order', () => {
    const result = initializeSearch({ inputs: ['x', 'y', 'z'] });
    if (!result.ok) throw new Error('expected ok');
    const state = result.value;
    expect([...state.signals.keys()]).toEqual(['x', 'y', 'z']);
    expect(bits(state.signals.get('x')?.vector)).toBe('00001111');
    expect(bits(state.signals.get('y')?.vector)).toBe('00110011');
    expect(bits(state.signals.get('z')?.vector)).toBe('01010101');
    for (const entry of state.signals.values()) {
      expect(entry.depth).toBe(0);
      expect(entry.origin).toBe('input');
    }
  });

  it('starts with no gates, connections, instances or expansions', () => {
    const result = initializeSearch({ inputs: ['x', 'y'] });
    if (!result.ok) throw new Error('expected ok');
    const state = result.value;
    expect(state.gates).toEqual([]);
    expect(state.connections).toEqual([]);
    expect(state.fragmentInstances).toEqual([]);
    expect(state.expandedGates).toBe(0);
    expect(state.order).toBe(0);
    expect([...state.usedIds]).toEqual(['x', 'y']);
  });

  it('is deterministic and returns independent states per call', () => {
    const a = initializeSearch({ inputs: ['x', 'y'] });
    const b = initializeSearch({ inputs: ['x', 'y'] });
    if (!a.ok || !b.ok) throw new Error('expected ok');
    expect(a.value).toEqual(b.value);
    expect(a.value.signals).not.toBe(b.value.signals);
    expect(a.value.usedIds).not.toBe(b.value.usedIds);
  });

  it('does not alias the objective inputs array', () => {
    const inputs = ['x', 'y'];
    const result = initializeSearch({ inputs });
    inputs.push('z');
    if (!result.ok) throw new Error('expected ok');
    expect([...result.value.signals.keys()]).toEqual(['x', 'y']);
  });

  it('supports zero inputs and the 12-input maximum', () => {
    const empty = initializeSearch({ inputs: [] });
    if (!empty.ok) throw new Error('expected ok');
    expect(empty.value.signals.size).toBe(0);

    const ids = Array.from({ length: 12 }, (_, i) => `i${i}`);
    const max = initializeSearch({ inputs: ids });
    if (!max.ok) throw new Error('expected ok');
    expect(max.value.signals.get('i0')?.vector.length).toBe(4096);
    expect(max.value.signals.get('i0')?.vector[2048]).toBe(true);
    expect(max.value.signals.get('i11')?.vector[1]).toBe(true);
  });

  it('rejects more than 12 inputs without building vectors', () => {
    const ids = Array.from({ length: 13 }, (_, i) => `i${i}`);
    const result = initializeSearch({ inputs: ids });
    expect(result.ok).toBe(false);
  });

  it('rejects duplicate, invalid and non-array inputs without throwing', () => {
    const dup = initializeSearch({ inputs: ['a', 'a'] });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.issues[0]?.code).toBe('duplicate-identifier');

    const invalid = initializeSearch({ inputs: ['1bad'] });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.issues[0]?.code).toBe('invalid-identifier');

    expect(initializeSearch({ inputs: 'ab' } as never).ok).toBe(false);
    expect(initializeSearch(null as never).ok).toBe(false);
  });

  it('accepts prototype-like input names as plain data', () => {
    const result = initializeSearch({ inputs: ['__proto__', 'constructor'] });
    if (!result.ok) throw new Error('expected ok');
    expect([...result.value.signals.keys()]).toEqual(['__proto__', 'constructor']);
  });
});

describe('outputTargets', () => {
  const table = buildTable(INPUTS, FUNCTIONS);

  it('produces one target vector per output in objective.outputs order', () => {
    const result = outputTargets({ inputs: INPUTS, outputs: OUTPUTS, truthTable: table });
    if (!result.ok) throw new Error('expected ok');
    expect([...result.value.keys()]).toEqual(OUTPUTS);
    expect(bits(result.value.get('parity'))).toBe('01101001');
    expect(bits(result.value.get('major'))).toBe('00010111');
  });

  it('follows objective.outputs order, not table column order', () => {
    const result = outputTargets({ inputs: INPUTS, outputs: ['major', 'parity'], truthTable: table });
    if (!result.ok) throw new Error('expected ok');
    expect([...result.value.keys()]).toEqual(['major', 'parity']);
  });

  it('maps rows by input values when the table is shuffled', () => {
    const shuffled = [5, 2, 7, 0, 3, 6, 1, 4].map((i) => table[i] as SpecTruthTableRow);
    const canonical = outputTargets({ inputs: INPUTS, outputs: OUTPUTS, truthTable: table });
    const result = outputTargets({ inputs: INPUTS, outputs: OUTPUTS, truthTable: shuffled });
    if (!canonical.ok || !result.ok) throw new Error('expected ok');
    expect(bits(result.value.get('parity'))).toBe('01101001');
    expect(bits(result.value.get('major'))).toBe('00010111');
    expect(result.value).toEqual(canonical.value);
  });

  it('matches the first-declared input to the most significant row bit', () => {
    // Output equals input 'a' (MSB): vector is 0000 1111.
    const rows = buildTable(INPUTS, { out: (v) => v[0] === true }).reverse();
    const result = outputTargets({ inputs: INPUTS, outputs: ['out'], truthTable: rows });
    if (!result.ok) throw new Error('expected ok');
    expect(bits(result.value.get('out'))).toBe('00001111');
  });

  it('is independent of key order inside a row', () => {
    const reordered = table.map((row) => ({
      inputs: Object.fromEntries(Object.entries(row.inputs).reverse()),
      outputs: Object.fromEntries(Object.entries(row.outputs).reverse()),
    }));
    const a = outputTargets({ inputs: INPUTS, outputs: OUTPUTS, truthTable: table });
    const b = outputTargets({ inputs: INPUTS, outputs: OUTPUTS, truthTable: reordered });
    expect(b).toEqual(a);
  });

  it('rejects a duplicated row (and the combination it leaves missing)', () => {
    const rows = [...table];
    rows[3] = rows[2] as SpecTruthTableRow;
    const result = outputTargets({ inputs: INPUTS, outputs: OUTPUTS, truthTable: rows });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.some((i) => /duplicates/.test(i.message))).toBe(true);
  });

  it('rejects a table with a missing row', () => {
    const result = outputTargets({ inputs: INPUTS, outputs: OUTPUTS, truthTable: table.slice(1) });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.message).toMatch(/7 rows, expected 8/);
  });

  it('rejects rows with missing, extra or non-boolean values', () => {
    const base = table[0] as SpecTruthTableRow;
    const bad: unknown[][] = [
      [{ inputs: { a: false, b: false }, outputs: base.outputs }],
      [{ inputs: { ...base.inputs, d: true }, outputs: base.outputs }],
      [{ inputs: base.inputs, outputs: { parity: false } }],
      [{ inputs: base.inputs, outputs: { parity: 0, major: false } }],
    ];
    for (const [row] of bad) {
      const rows = [row, ...table.slice(1)] as unknown as SpecTruthTableRow[];
      expect(outputTargets({ inputs: INPUTS, outputs: OUTPUTS, truthTable: rows }).ok).toBe(false);
    }
  });

  it('rejects malformed objectives without throwing', () => {
    expect(outputTargets(null as never).ok).toBe(false);
    expect(outputTargets({ inputs: INPUTS, outputs: [], truthTable: table }).ok).toBe(false);
    expect(outputTargets({ inputs: INPUTS, outputs: ['x', 'x'], truthTable: table }).ok).toBe(false);
    expect(outputTargets({ inputs: INPUTS, outputs: OUTPUTS, truthTable: 'nope' } as never).ok).toBe(false);
    expect(outputTargets({ inputs: ['a', 'a'], outputs: OUTPUTS, truthTable: table }).ok).toBe(false);
  });

  it('handles zero inputs with a single row', () => {
    const result = outputTargets({
      inputs: [],
      outputs: ['one'],
      truthTable: [{ inputs: {}, outputs: { one: true } }],
    });
    if (!result.ok) throw new Error('expected ok');
    expect(bits(result.value.get('one'))).toBe('1');
  });

  it('enforces safety limits: 13 inputs rejected before any row is read', () => {
    const ids = Array.from({ length: 13 }, (_, i) => `i${i}`);
    let reads = 0;
    const hostile = new Proxy([] as unknown[], {
      get(target, key, receiver) {
        reads += 1;
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const result = outputTargets({ inputs: ids, outputs: ['o'], truthTable: hostile as never });
    expect(result.ok).toBe(false);
    expect(reads).toBe(0);
  });

  it('enforces safety limits: a wrong-sized table is rejected without walking rows', () => {
    let rowReads = 0;
    const row = new Proxy({}, {
      get() {
        rowReads += 1;
        return undefined;
      },
      ownKeys() {
        rowReads += 1;
        return [];
      },
    });
    const rows = Array.from({ length: 5 }, () => row) as unknown as SpecTruthTableRow[];
    const result = outputTargets({ inputs: INPUTS, outputs: OUTPUTS, truthTable: rows });
    expect(result.ok).toBe(false);
    expect(rowReads).toBe(0);
  });

  it('supports the 12-input maximum', () => {
    const ids = Array.from({ length: 12 }, (_, i) => `i${i}`);
    const rows = buildTable(ids, { first: (v) => v[0] === true, last: (v) => v[11] === true });
    const result = outputTargets({ inputs: ids, outputs: ['first', 'last'], truthTable: rows });
    if (!result.ok) throw new Error('expected ok');
    expect(result.value.get('first')?.length).toBe(4096);
    expect(result.value.get('first')?.[2048]).toBe(true);
    expect(result.value.get('last')?.[1]).toBe(true);
    expect(result.value.get('last')?.[2]).toBe(false);
  });

  it('does not mutate the objective', () => {
    const objective = { inputs: [...INPUTS], outputs: [...OUTPUTS], truthTable: structuredClone(table) };
    const snapshot = structuredClone(objective);
    outputTargets(objective);
    expect(objective).toEqual(snapshot);
  });
});

// ---------------------------------------------------------------------------
// Task 3.5: expandWithPrimitive / budgetRemaining
// ---------------------------------------------------------------------------

import {
  budgetRemaining,
  expandWithPrimitive,
  type CandidateState,
  type SearchBounds,
} from '../../src/engine/search';
import { simulateCircuit } from '../../src/engine/simulate';
import type { Circuit } from '../../src/engine/types';

const ROOMY: SearchBounds = { searchBudget: 10, maxGates: 10, maxDepth: 10 };

function initial(inputs: readonly string[]): CandidateState {
  const result = initializeSearch({ inputs });
  if (!result.ok) throw new Error('expected ok');
  return result.value;
}

function must(state: CandidateState | null): CandidateState {
  if (state === null) throw new Error('expected a state');
  return state;
}

describe('expandWithPrimitive', () => {
  it('adds one gate with the expected id, ports, vector, depth and origin', () => {
    const start = initial(['a', 'b']);
    const next = must(expandWithPrimitive(start, 'AND', ['a', 'b'], ROOMY));
    expect(next.gates).toEqual([{ id: 'g_0', type: 'AND' }]);
    expect(next.connections).toEqual([
      { from: 'a', to: { gateId: 'g_0', port: 0 } },
      { from: 'b', to: { gateId: 'g_0', port: 1 } },
    ]);
    expect([...next.signals.keys()]).toEqual(['a', 'b', 'g_0']);
    const entry = next.signals.get('g_0');
    expect(bits(entry?.vector)).toBe('0001');
    expect(entry?.depth).toBe(1);
    expect(entry?.origin).toBe('primitive');
    expect([...next.usedIds]).toEqual(['a', 'b', 'g_0']);
    expect(next.expandedGates).toBe(1);
    expect(next.order).toBe(1);
    expect(next.fragmentInstances).toEqual([]);
  });

  it('keeps port order and computes depth from the deepest input', () => {
    const s1 = must(expandWithPrimitive(initial(['a', 'b']), 'XOR', ['a', 'b'], ROOMY));
    const s2 = must(expandWithPrimitive(s1, 'NOR', ['b', 'g_0'], ROOMY));
    expect(s2.connections.slice(2)).toEqual([
      { from: 'b', to: { gateId: 'g_1', port: 0 } },
      { from: 'g_0', to: { gateId: 'g_1', port: 1 } },
    ]);
    expect(s2.signals.get('g_1')?.depth).toBe(2);
    expect(bits(s2.signals.get('g_1')?.vector)).toBe('1000');
    expect(s2.expandedGates).toBe(2);
    expect(s2.order).toBe(2);
  });

  it('builds a NOT gate from one input', () => {
    const next = must(expandWithPrimitive(initial(['a', 'b']), 'NOT', ['a'], ROOMY));
    expect(next.connections).toEqual([{ from: 'a', to: { gateId: 'g_0', port: 0 } }]);
    expect(bits(next.signals.get('g_0')?.vector)).toBe('1100');
  });

  it('allows one signal to drive both ports of a binary gate', () => {
    const next = must(expandWithPrimitive(initial(['a']), 'XOR', ['a', 'a'], ROOMY));
    expect(bits(next.signals.get('g_0')?.vector)).toBe('00');
    expect(next.connections).toHaveLength(2);
  });

  it('does not modify the input state or share mutable structures', () => {
    const start = initial(['a', 'b']);
    const before = {
      gates: [...start.gates],
      connections: [...start.connections],
      signals: [...start.signals.keys()],
      used: [...start.usedIds],
    };
    const next = must(expandWithPrimitive(start, 'OR', ['a', 'b'], ROOMY));
    expect(start.gates).toEqual(before.gates);
    expect(start.connections).toEqual(before.connections);
    expect([...start.signals.keys()]).toEqual(before.signals);
    expect([...start.usedIds]).toEqual(before.used);
    expect(start.expandedGates).toBe(0);
    expect(start.order).toBe(0);
    expect(next).not.toBe(start);
    expect(next.signals).not.toBe(start.signals);
    expect(next.usedIds).not.toBe(start.usedIds);
    expect(next.gates).not.toBe(start.gates);
    expect(Object.isFrozen(next)).toBe(true);
    expect(Object.isFrozen(next.gates)).toBe(true);
    expect(Object.isFrozen(next.connections)).toBe(true);
    // Two branches from the same state stay independent.
    const other = must(expandWithPrimitive(start, 'AND', ['a', 'b'], ROOMY));
    expect(other.gates).toEqual([{ id: 'g_0', type: 'AND' }]);
    expect(next.gates).toEqual([{ id: 'g_0', type: 'OR' }]);
  });

  it('refuses when the search budget would be exceeded and allows the exact limit', () => {
    const bounds: SearchBounds = { searchBudget: 2, maxGates: 10, maxDepth: 10 };
    const s1 = must(expandWithPrimitive(initial(['a', 'b']), 'AND', ['a', 'b'], bounds));
    expect(budgetRemaining(s1, bounds)).toBe(1);
    const s2 = must(expandWithPrimitive(s1, 'OR', ['a', 'b'], bounds));
    expect(budgetRemaining(s2, bounds)).toBe(0);
    expect(expandWithPrimitive(s2, 'XOR', ['a', 'b'], bounds)).toBeNull();
    expect(expandWithPrimitive(initial(['a']), 'NOT', ['a'], { ...bounds, searchBudget: 0 })).toBeNull();
  });

  it('refuses when maxGates would be exceeded', () => {
    const bounds: SearchBounds = { searchBudget: 10, maxGates: 1, maxDepth: 10 };
    const s1 = must(expandWithPrimitive(initial(['a', 'b']), 'AND', ['a', 'b'], bounds));
    expect(expandWithPrimitive(s1, 'OR', ['a', 'b'], bounds)).toBeNull();
  });

  it('refuses when the new signal depth would exceed maxDepth', () => {
    const bounds: SearchBounds = { searchBudget: 10, maxGates: 10, maxDepth: 1 };
    const s1 = must(expandWithPrimitive(initial(['a', 'b']), 'AND', ['a', 'b'], bounds));
    expect(expandWithPrimitive(s1, 'NOT', ['g_0'], bounds)).toBeNull();
    expect(expandWithPrimitive(s1, 'NOT', ['a'], bounds)).not.toBeNull();
    expect(expandWithPrimitive(initial(['a']), 'NOT', ['a'], { ...bounds, maxDepth: 0 })).toBeNull();
  });

  it('refuses wrong arity and unknown signals', () => {
    const start = initial(['a', 'b']);
    expect(expandWithPrimitive(start, 'AND', ['a'], ROOMY)).toBeNull();
    expect(expandWithPrimitive(start, 'AND', ['a', 'b', 'a'], ROOMY)).toBeNull();
    expect(expandWithPrimitive(start, 'NOT', ['a', 'b'], ROOMY)).toBeNull();
    expect(expandWithPrimitive(start, 'NOT', [], ROOMY)).toBeNull();
    expect(expandWithPrimitive(start, 'AND', ['a', 'zzz'], ROOMY)).toBeNull();
    expect(expandWithPrimitive(start, 'NOT', ['g_0'], ROOMY)).toBeNull();
    expect(expandWithPrimitive(start, 'NOT', ['toString'], ROOMY)).toBeNull();
    expect(expandWithPrimitive(start, 'NOT', ['__proto__'], ROOMY)).toBeNull();
    expect(expandWithPrimitive(start, 'BOGUS' as never, ['a'], ROOMY)).toBeNull();
  });

  it('avoids id collisions with an input named g_0', () => {
    const start = initial(['g_0', 'g_1']);
    const s1 = must(expandWithPrimitive(start, 'AND', ['g_0', 'g_1'], ROOMY));
    expect(s1.gates[0]?.id).toBe('g_2');
    const s2 = must(expandWithPrimitive(s1, 'NOT', ['g_2'], ROOMY));
    expect(s2.gates.map((g) => g.id)).toEqual(['g_2', 'g_3']);
    expect(new Set(s2.signals.keys()).size).toBe(4);
  });

  it('is deterministic', () => {
    const run = () => {
      let state = initial(['a', 'b', 'c']);
      state = must(expandWithPrimitive(state, 'XOR', ['a', 'b'], ROOMY));
      state = must(expandWithPrimitive(state, 'XOR', ['g_0', 'c'], ROOMY));
      return state;
    };
    expect(run()).toEqual(run());
  });

  it('produces gates whose simulation reproduces the stored vectors', () => {
    let state = initial(['a', 'b', 'c']);
    state = must(expandWithPrimitive(state, 'NAND', ['a', 'b'], ROOMY));
    state = must(expandWithPrimitive(state, 'XNOR', ['g_0', 'c'], ROOMY));
    state = must(expandWithPrimitive(state, 'NOT', ['g_1'], ROOMY));
    const circuit: Circuit = {
      id: 'from-state',
      inputs: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      gates: state.gates,
      connections: state.connections,
      outputs: [
        { id: 'o0', source: 'g_0' },
        { id: 'o1', source: 'g_1' },
        { id: 'o2', source: 'g_2' },
      ],
    };
    for (let row = 0; row < 8; row++) {
      const assignment = {
        a: Math.floor(row / 4) % 2 === 1,
        b: Math.floor(row / 2) % 2 === 1,
        c: row % 2 === 1,
      };
      const sim = simulateCircuit(circuit, assignment);
      if (!sim.ok) throw new Error('expected ok');
      expect(sim.value.values['o0']).toBe(state.signals.get('g_0')?.vector[row]);
      expect(sim.value.values['o1']).toBe(state.signals.get('g_1')?.vector[row]);
      expect(sim.value.values['o2']).toBe(state.signals.get('g_2')?.vector[row]);
    }
  });
});

// ---------------------------------------------------------------------------
// Task 3.6: expandWithFragment
// ---------------------------------------------------------------------------

import { analyzeAgainstSpec, evidenceFromAnalysis, extractFragments, FragmentLibrary } from '../../src/engine';
import type { Fragment } from '../../src/engine/fragment';
import { expandWithFragment } from '../../src/engine/search';
import { loadCircuit, loadSpec, unwrap } from './fixtures';

/** Real library recovered from the rejected mixed-fragment source (contains the 4-gate XOR). */
function recoveredXor(): { library: FragmentLibrary; xor: Fragment } {
  const source = loadCircuit('mixed-fragment-source.json');
  const analysis = analyzeAgainstSpec(source, loadSpec('mixed-fragment-source.spec.json'));
  const recoveryEvidence = unwrap(evidenceFromAnalysis(analysis));
  const extraction = unwrap(extractFragments(source, { recoveryEvidence }));
  const library = new FragmentLibrary();
  for (const fragment of extraction.fragments) unwrap(library.addFragment(fragment));
  const xor = library.findBySignature('2:0110', 2).find((fragment) => fragment.circuit.gates.length === 4);
  if (xor === undefined) throw new Error('expected the recovered XOR fragment');
  return { library, xor };
}

/** Combined circuit built only from state.gates/connections, exposing the given signals. */
function circuitOf(state: CandidateState, inputs: readonly string[], exposed: readonly string[]): Circuit {
  return {
    id: 'from-state',
    inputs: inputs.map((id) => ({ id })),
    gates: state.gates.map((gate) => ({ ...gate })),
    connections: state.connections.map((conn) => ({ from: conn.from, to: { ...conn.to } })),
    outputs: exposed.map((source, index) => ({ id: `o${index}`, source })),
  };
}

function simulateVector(circuit: Circuit, inputs: readonly string[], outputId: string): boolean[] {
  const result: boolean[] = [];
  for (let row = 0; row < 2 ** inputs.length; row++) {
    const assignment = Object.fromEntries(
      inputs.map((id, k) => [id, Math.floor(row / 2 ** (inputs.length - 1 - k)) % 2 === 1]),
    );
    const sim = simulateCircuit(circuit, assignment);
    if (!sim.ok) throw new Error('expected ok');
    result.push(sim.value.values[outputId] === true);
  }
  return result;
}

describe('expandWithFragment', () => {
  const { xor } = recoveredXor();
  const ab = { a: 'a', b: 'b' };

  it('adds the whole fragment: gates, ports, one new signal, counters and provenance', () => {
    const start = initial(['a', 'b', 'c']);
    const next = must(expandWithFragment(start, xor, ab, ROOMY));
    expect(next.gates).toHaveLength(4);
    expect(next.connections).toHaveLength(7);
    expect(next.gates.map((g) => g.id)).toEqual(['f0_0', 'f0_1', 'f0_2', 'f0_3']);
    expect(next.expandedGates).toBe(4);
    expect(next.order).toBe(1);

    const instance = next.fragmentInstances[0];
    if (instance === undefined) throw new Error('expected an instance');
    // Only the root becomes a signal; internal gates are not exposed.
    expect([...next.signals.keys()]).toEqual(['a', 'b', 'c', instance.outputSignal]);
    const entry = next.signals.get(instance.outputSignal);
    expect(entry?.origin).toBe('fragment');
    expect(entry?.depth).toBe(3);
    expect(bits(entry?.vector)).toBe('00111100'); // a XOR b over rows of (a, b, c)
    expect([...next.usedIds].sort()).toEqual(['a', 'b', 'c', 'f0_0', 'f0_1', 'f0_2', 'f0_3']);
  });

  it('matches independent simulation of the combined circuit on two different input pairs', () => {
    const inputs = ['a', 'b', 'c'];
    const first = must(expandWithFragment(initial(inputs), xor, ab, ROOMY));
    const second = must(expandWithFragment(first, xor, { a: 'b', b: 'c' }, ROOMY));
    const [i0, i1] = second.fragmentInstances;
    if (i0 === undefined || i1 === undefined) throw new Error('expected two instances');
    const circuit = circuitOf(second, inputs, [i0.outputSignal, i1.outputSignal]);
    expect(simulateVector(circuit, inputs, 'o0')).toEqual([...(second.signals.get(i0.outputSignal)?.vector ?? [])]);
    expect(simulateVector(circuit, inputs, 'o1')).toEqual([...(second.signals.get(i1.outputSignal)?.vector ?? [])]);
    expect(bits(second.signals.get(i0.outputSignal)?.vector)).toBe('00111100');
    expect(bits(second.signals.get(i1.outputSignal)?.vector)).toBe('01100110'); // b XOR c
    // Port order: swapping the mapping must still give a valid, independently verified vector.
    const swapped = must(expandWithFragment(initial(inputs), xor, { a: 'c', b: 'a' }, ROOMY));
    const [si] = swapped.fragmentInstances;
    if (si === undefined) throw new Error('expected an instance');
    expect(simulateVector(circuitOf(swapped, inputs, [si.outputSignal]), inputs, 'o0'))
      .toEqual([...(swapped.signals.get(si.outputSignal)?.vector ?? [])]);
  });

  it('counts expanded gates against the budget and maxGates, allowing the exact limit', () => {
    const start = initial(['a', 'b']);
    const exact = must(expandWithFragment(start, xor, ab, { searchBudget: 4, maxGates: 4, maxDepth: 10 }));
    expect(budgetRemaining(exact, { searchBudget: 4, maxGates: 4, maxDepth: 10 })).toBe(0);
    expect(expandWithFragment(start, xor, ab, { searchBudget: 3, maxGates: 10, maxDepth: 10 })).toBeNull();
    expect(expandWithFragment(start, xor, ab, { searchBudget: 10, maxGates: 3, maxDepth: 10 })).toBeNull();
    // Already-expanded gates count too.
    const one = must(expandWithPrimitive(start, 'AND', ['a', 'b'], ROOMY));
    expect(expandWithFragment(one, xor, ab, { searchBudget: 4, maxGates: 10, maxDepth: 10 })).toBeNull();
    expect(must(expandWithFragment(one, xor, ab, { searchBudget: 5, maxGates: 5, maxDepth: 10 })).expandedGates).toBe(5);
  });

  it('accounts for depth through the deepest boundary signal and enforces maxDepth', () => {
    const start = initial(['a', 'b']);
    const bounds = (maxDepth: number): SearchBounds => ({ searchBudget: 20, maxGates: 20, maxDepth });
    expect(expandWithFragment(start, xor, ab, bounds(2))).toBeNull();
    const root = (state: CandidateState): string => state.fragmentInstances[0]?.gateMapping[xor.rootGateId] ?? '';
    const flat = must(expandWithFragment(start, xor, ab, bounds(3)));
    expect(flat.fragmentInstances[0]?.outputSignal).toBe(root(flat));
    // Host signal at depth 1 pushes the fragment output to depth 4.
    const host = must(expandWithPrimitive(start, 'NOT', ['a'], ROOMY));
    expect(expandWithFragment(host, xor, { a: 'g_0', b: 'b' }, bounds(3))).toBeNull();
    const deep = must(expandWithFragment(host, xor, { a: 'g_0', b: 'b' }, bounds(4)));
    expect(deep.signals.get(root(deep))?.depth).toBe(4);
    // Depth is measured per input path: a depth-0 mapping on the same host stays at 3.
    const shallow = must(expandWithFragment(host, xor, ab, bounds(3)));
    expect(shallow.signals.get(root(shallow))?.depth).toBe(3);
  });

  it('records provenance that references the actual generated gates and the source circuit', () => {
    const next = must(expandWithFragment(initial(['p', 'q']), xor, { a: 'p', b: 'q' }, ROOMY));
    const instance = next.fragmentInstances[0];
    if (instance === undefined) throw new Error('expected an instance');
    expect(instance.fragmentId).toBe(xor.id);
    expect(instance.provenance).toEqual(xor.provenance[0]);
    expect(instance.provenance.sourceCircuitId).toBe('mixed-fragment-source');
    expect(instance.provenance.recoveryEvidence).toBeDefined();
    expect(Object.keys(instance.gateMapping).sort()).toEqual(['any', 'both', 'not-both', 'xor-core']);
    expect(instance.gateMapping['xor-core']).toBe(instance.outputSignal);
    const generated = new Set(next.gates.map((g) => g.id));
    expect(new Set(Object.values(instance.gateMapping))).toEqual(generated);
    // Mapped gates keep their original type.
    for (const original of xor.circuit.gates) {
      const mapped = instance.gateMapping[original.id];
      expect(next.gates.find((g) => g.id === mapped)?.type).toBe(original.type);
    }
    expect(instance.boundaryMapping).toEqual({ a: 'p', b: 'q' });
    expect(instance.contributesToOutputs).toEqual([]);
  });

  it('selects the provenance record matching the representative circuit, never fabricating one', () => {
    const real = xor.provenance[0];
    if (real === undefined) throw new Error('expected provenance');
    const foreign = {
      ...real,
      sourceCircuitId: 'other-source',
      originalGateIds: ['x1', 'x2', 'x3', 'x4'],
      outputRootId: 'x4',
    };
    const mixed: Fragment = { ...xor, provenance: [foreign, real] };
    const used = must(expandWithFragment(initial(['a', 'b']), mixed, ab, ROOMY));
    expect(used.fragmentInstances[0]?.provenance.sourceCircuitId).toBe('mixed-fragment-source');

    const onlyForeign: Fragment = { ...xor, provenance: [foreign] };
    expect(expandWithFragment(initial(['a', 'b']), onlyForeign, ab, ROOMY)).toBeNull();
    expect(expandWithFragment(initial(['a', 'b']), { ...xor, provenance: [] }, ab, ROOMY)).toBeNull();
    const wrongRoot: Fragment = { ...xor, provenance: [{ ...real, outputRootId: 'both' }] };
    expect(expandWithFragment(initial(['a', 'b']), wrongRoot, ab, ROOMY)).toBeNull();
    const wrongConnections: Fragment = {
      ...xor,
      provenance: [{ ...real, originalConnections: real.originalConnections.slice(1) }],
    };
    expect(expandWithFragment(initial(['a', 'b']), wrongConnections, ab, ROOMY)).toBeNull();
  });

  it('does not mutate or alias the library fragment, the mapping or the input state', () => {
    const { library, xor: fragment } = recoveredXor();
    const librarySnapshot = library.serialize();
    const fragmentSnapshot = JSON.stringify(fragment);
    const mapping = { a: 'a', b: 'b' };
    const start = initial(['a', 'b']);
    const before = { gates: [...start.gates], signals: [...start.signals.keys()], used: [...start.usedIds] };
    const next = must(expandWithFragment(start, fragment, mapping, ROOMY));

    expect(JSON.stringify(fragment)).toBe(fragmentSnapshot);
    expect(library.serialize()).toBe(librarySnapshot);
    expect(mapping).toEqual({ a: 'a', b: 'b' });
    expect(start.gates).toEqual(before.gates);
    expect([...start.signals.keys()]).toEqual(before.signals);
    expect([...start.usedIds]).toEqual(before.used);
    expect(start.fragmentInstances).toEqual([]);
    expect(start.expandedGates).toBe(0);
    expect(start.order).toBe(0);

    const instance = next.fragmentInstances[0];
    if (instance === undefined) throw new Error('expected an instance');
    expect(instance.provenance).not.toBe(fragment.provenance[0]);
    expect(instance.provenance.originalGateIds).not.toBe(fragment.provenance[0]?.originalGateIds);
    expect(instance.boundaryMapping).not.toBe(mapping);
    expect(Object.isFrozen(next)).toBe(true);
    expect(Object.isFrozen(next.gates)).toBe(true);
    expect(Object.isFrozen(next.gates[0])).toBe(true);
    expect(Object.isFrozen(next.connections[0]?.to)).toBe(true);
    expect(Object.isFrozen(next.fragmentInstances)).toBe(true);
    expect(Object.isFrozen(instance)).toBe(true);
    expect(Object.isFrozen(instance.provenance)).toBe(true);
    expect(Object.isFrozen(instance.gateMapping)).toBe(true);
    expect(Object.isFrozen(instance.boundaryMapping)).toBe(true);
    expect(next.signals).not.toBe(start.signals);
    expect(next.usedIds).not.toBe(start.usedIds);
  });

  it('gives distinct ids when the same fragment is instantiated twice', () => {
    const first = must(expandWithFragment(initial(['a', 'b']), xor, ab, ROOMY));
    const second = must(expandWithFragment(first, xor, ab, ROOMY));
    const ids = second.gates.map((g) => g.id);
    expect(new Set(ids).size).toBe(8);
    expect(ids.slice(4)).toEqual(['f1_0', 'f1_1', 'f1_2', 'f1_3']);
    expect(second.fragmentInstances.map((i) => i.gateMapping[xor.rootGateId])).toEqual(
      second.fragmentInstances.map((i) => i.outputSignal),
    );
    expect(new Set(second.fragmentInstances.map((i) => i.outputSignal)).size).toBe(2);
    expect(second.expandedGates).toBe(8);
    expect(second.order).toBe(2);
    expect(second.fragmentInstances).toHaveLength(2);
    // The first state is untouched by the second expansion.
    expect(first.gates).toHaveLength(4);
    expect(first.fragmentInstances).toHaveLength(1);
  });

  it('avoids collisions with existing ids such as an input named f0_0', () => {
    const start = initial(['f0_0', 'f0_1']);
    const next = must(expandWithFragment(start, xor, { a: 'f0_0', b: 'f0_1' }, ROOMY));
    expect(next.gates.map((g) => g.id)).toEqual(['f0_2', 'f0_3', 'f0_4', 'f0_5']);
    expect(new Set(next.signals.keys()).size).toBe(3);
  });

  it('returns null for missing, extra or invalid mappings', () => {
    const start = initial(['a', 'b']);
    expect(expandWithFragment(start, xor, { a: 'a' }, ROOMY)).toBeNull();
    expect(expandWithFragment(start, xor, {}, ROOMY)).toBeNull();
    expect(expandWithFragment(start, xor, { a: 'a', b: 'b', c: 'a' }, ROOMY)).toBeNull();
    expect(expandWithFragment(start, xor, { a: 'a', z: 'b' }, ROOMY)).toBeNull();
    expect(expandWithFragment(start, xor, { a: 'a', b: 1 } as never, ROOMY)).toBeNull();
    expect(expandWithFragment(start, xor, null as never, ROOMY)).toBeNull();
    expect(expandWithFragment(start, xor, ['a', 'b'] as never, ROOMY)).toBeNull();
    // Inherited keys do not count as mapping entries.
    expect(expandWithFragment(start, xor, Object.create({ a: 'a', b: 'b' }) as never, ROOMY)).toBeNull();
    expect(expandWithFragment(start, null as never, ab, ROOMY)).toBeNull();
    expect(expandWithFragment(start, { ...xor, circuit: null } as never, ab, ROOMY)).toBeNull();
  });

  it('returns null when a mapped signal is not in the state', () => {
    const start = initial(['a', 'b']);
    expect(expandWithFragment(start, xor, { a: 'a', b: 'nope' }, ROOMY)).toBeNull();
    expect(expandWithFragment(start, xor, { a: 'f0_0', b: 'b' }, ROOMY)).toBeNull();
    expect(expandWithFragment(start, xor, { a: 'toString', b: 'b' }, ROOMY)).toBeNull();
    expect(expandWithFragment(start, xor, { a: '__proto__', b: 'b' }, ROOMY)).toBeNull();
  });

  it('works with prototype-named signal ids', () => {
    const inputs = ['__proto__', 'constructor'];
    const mapping = Object.fromEntries([['a', '__proto__'], ['b', 'constructor']]);
    const next = must(expandWithFragment(initial(inputs), xor, mapping, ROOMY));
    const instance = next.fragmentInstances[0];
    if (instance === undefined) throw new Error('expected an instance');
    expect(bits(next.signals.get(instance.outputSignal)?.vector)).toBe('0110');
    expect(instance.boundaryMapping['a']).toBe('__proto__');
    expect(Object.hasOwn(instance.boundaryMapping, 'b')).toBe(true);
    expect(simulateVector(circuitOf(next, inputs, [instance.outputSignal]), inputs, 'o0')).toEqual([false, true, true, false]);
  });

  it('is deterministic', () => {
    const run = () => must(expandWithFragment(initial(['a', 'b', 'c']), xor, { a: 'c', b: 'a' }, ROOMY));
    expect(run()).toEqual(run());
  });
});

// ---------------------------------------------------------------------------
// Task 3.7: output satisfaction and candidate assembly
// ---------------------------------------------------------------------------

import { allOutputsSatisfied, assembleCandidate, checkOutputSatisfaction } from '../../src/engine/search';
import { verifyAgainstObjective } from '../../src/engine/evaluate';

/** Build a state by applying primitive expansions in order. */
function withPrimitives(
  inputs: readonly string[],
  steps: readonly (readonly [GateTypeName, readonly string[]])[],
): CandidateState {
  let state = initial(inputs);
  for (const [type, from] of steps) state = must(expandWithPrimitive(state, type, from, ROOMY));
  return state;
}
type GateTypeName = Parameters<typeof expandWithPrimitive>[1];

function targetsOf(
  inputs: readonly string[],
  outputs: Readonly<Record<string, (values: boolean[]) => boolean>>,
): ReadonlyMap<string, SignalVector> {
  const result = outputTargets({ inputs, outputs: Object.keys(outputs), truthTable: buildTable(inputs, outputs) });
  if (!result.ok) throw new Error('expected ok');
  return result.value;
}

function must2<T>(result: { ok: true; value: T } | { ok: false; issues: readonly unknown[] }): T {
  if (!result.ok) throw new Error(`expected ok: ${JSON.stringify(result.issues)}`);
  return result.value;
}

// Independently written half-adder behaviour.
const HALF_ADDER = {
  sum: (v: boolean[]) => v[0] !== v[1],
  carry: (v: boolean[]) => v[0] === true && v[1] === true,
};

describe('checkOutputSatisfaction / allOutputsSatisfied', () => {
  it('lists every matching signal in insertion order, per target in target order', () => {
    const state = withPrimitives(['a', 'b'], [
      ['XOR', ['a', 'b']], // g_0
      ['AND', ['a', 'b']], // g_1
      ['XOR', ['b', 'a']], // g_2 duplicates g_0
    ]);
    const targets = targetsOf(['a', 'b'], { carry: HALF_ADDER.carry, sum: HALF_ADDER.sum });
    const mapping = checkOutputSatisfaction(state, targets);
    expect([...mapping.keys()]).toEqual(['carry', 'sum']);
    expect(mapping.get('carry')).toEqual(['g_1']);
    expect(mapping.get('sum')).toEqual(['g_0', 'g_2']);
  });

  it('includes primary inputs and maps unmatched outputs to an empty list', () => {
    const state = withPrimitives(['a', 'b'], [['AND', ['a', 'b']]]);
    const targets = targetsOf(['a', 'b'], { copy: (v) => v[0] === true, never: () => false });
    const mapping = checkOutputSatisfaction(state, targets);
    expect(mapping.get('copy')).toEqual(['a']);
    expect(mapping.get('never')).toEqual([]);
  });

  it('reports all-satisfied only when every output has a match', () => {
    const targets = targetsOf(['a', 'b'], HALF_ADDER);
    const start = initial(['a', 'b']);
    expect(allOutputsSatisfied(start, targets)).toBe(false);
    const half = must(expandWithPrimitive(start, 'XOR', ['a', 'b'], ROOMY));
    expect(allOutputsSatisfied(half, targets)).toBe(false);
    const full = must(expandWithPrimitive(half, 'AND', ['a', 'b'], ROOMY));
    expect(allOutputsSatisfied(full, targets)).toBe(true);
  });

  it('treats an empty target map as satisfied and does not mutate its arguments', () => {
    const state = withPrimitives(['a', 'b'], [['XOR', ['a', 'b']]]);
    const targets = targetsOf(['a', 'b'], HALF_ADDER);
    const stateBefore = JSON.stringify([...state.signals]);
    const targetsBefore = JSON.stringify([...targets]);
    expect(allOutputsSatisfied(state, new Map())).toBe(true);
    checkOutputSatisfaction(state, targets);
    expect(JSON.stringify([...state.signals])).toBe(stateBefore);
    expect(JSON.stringify([...targets])).toBe(targetsBefore);
  });
});

describe('assembleCandidate', () => {
  const inputs = ['a', 'b'];
  const objective = { inputs, outputs: ['sum', 'carry'] };
  const targets = targetsOf(inputs, HALF_ADDER);
  const behaviour = {
    inputs,
    outputs: ['sum', 'carry'],
    truthTable: buildTable(inputs, HALF_ADDER),
  };

  it('assembles a two-output half adder and verifies against an independent truth table', () => {
    const state = withPrimitives(inputs, [['XOR', ['a', 'b']], ['AND', ['a', 'b']]]);
    const candidate = must2(assembleCandidate(state, objective, targets));
    expect(candidate.circuit.id).toBe('synthesized');
    expect(candidate.circuit.inputs.map((i) => i.id)).toEqual(['a', 'b']);
    expect(candidate.circuit.outputs).toEqual([
      { id: 'sum', source: 'g_0' },
      { id: 'carry', source: 'g_1' },
    ]);
    expect(candidate.outputSources).toEqual({ sum: 'g_0', carry: 'g_1' });
    expect(candidate.gateCount).toBe(2);
    expect(candidate.depth).toBe(1);
    expect(candidate.removedGateIds).toEqual([]);
    expect(candidate.fragmentInstances).toEqual([]);
    const verdict = verifyAgainstObjective(candidate.circuit, behaviour);
    expect(verdict.correct).toBe(true);
    expect(verdict.rowsChecked).toBe(4);
  });

  it('prunes unused gates and excludes them from the gate count', () => {
    const state = withPrimitives(inputs, [
      ['OR', ['a', 'b']], // g_0 unused
      ['XOR', ['a', 'b']], // g_1
      ['NOT', ['g_0']], // g_2 unused
      ['AND', ['a', 'b']], // g_3
    ]);
    const candidate = must2(assembleCandidate(state, objective, targets));
    expect(candidate.removedGateIds).toEqual(['g_0', 'g_2']);
    expect(candidate.circuit.gates.map((g) => g.id)).toEqual(['g_1', 'g_3']);
    expect(candidate.gateCount).toBe(2);
    expect(state.expandedGates).toBe(4);
    expect(verifyAgainstObjective(candidate.circuit, behaviour).correct).toBe(true);
  });

  it('prefers the lowest-depth matching signal, then the earliest insertion', () => {
    const state = withPrimitives(inputs, [
      ['NAND', ['a', 'b']], // g_0
      ['AND', ['a', 'g_0']], // g_1
      ['AND', ['b', 'g_0']], // g_2
      ['OR', ['g_1', 'g_2']], // g_3: depth 3, equals XOR
      ['XOR', ['a', 'b']], // g_4: depth 1, equals XOR
      ['XOR', ['b', 'a']], // g_5: depth 1, ties with g_4
      ['AND', ['a', 'b']], // g_6
    ]);
    const mapping = checkOutputSatisfaction(state, targets);
    expect(mapping.get('sum')).toEqual(['g_3', 'g_4', 'g_5']);
    const candidate = must2(assembleCandidate(state, objective, targets));
    expect(candidate.outputSources).toEqual({ sum: 'g_4', carry: 'g_6' });
    expect(candidate.gateCount).toBe(2);
    expect(candidate.removedGateIds).toEqual(['g_0', 'g_1', 'g_2', 'g_3', 'g_5']);
  });

  it('lets outputs tap primary inputs directly with zero gates', () => {
    const copyTargets = targetsOf(inputs, { x: (v) => v[0] === true, y: (v) => v[1] === true });
    const candidate = must2(assembleCandidate(initial(inputs), { inputs, outputs: ['x', 'y'] }, copyTargets));
    expect(candidate.outputSources).toEqual({ x: 'a', y: 'b' });
    expect(candidate.circuit.gates).toEqual([]);
    expect(candidate.gateCount).toBe(0);
    expect(candidate.depth).toBe(0);
    expect(candidate.circuit.inputs.map((i) => i.id)).toEqual(['a', 'b']);
    const behaviourXY = { inputs, outputs: ['x', 'y'], truthTable: buildTable(inputs, { x: (v) => v[0] === true, y: (v) => v[1] === true }) };
    expect(verifyAgainstObjective(candidate.circuit, behaviourXY).correct).toBe(true);
  });

  it('keeps unused primary inputs and may drive several outputs from one signal', () => {
    const three = ['a', 'b', 'c'];
    const state = withPrimitives(three, [['XOR', ['a', 'b']]]);
    const t = targetsOf(three, { p: (v) => v[0] !== v[1], q: (v) => v[0] !== v[1] });
    const candidate = must2(assembleCandidate(state, { inputs: three, outputs: ['p', 'q'] }, t));
    expect(candidate.circuit.inputs.map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(candidate.outputSources).toEqual({ p: 'g_0', q: 'g_0' });
    expect(candidate.gateCount).toBe(1);
  });

  it('returns structured issues when an output is unsatisfied', () => {
    const state = withPrimitives(inputs, [['XOR', ['a', 'b']]]);
    const result = assembleCandidate(state, objective, targets);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toHaveLength(1);
      expect(result.issues[0]?.code).toBe('invalid-output');
      expect(result.issues[0]?.subject).toBe('carry');
    }
    // An output missing from the targets is also reported.
    const missing = assembleCandidate(state, { inputs, outputs: ['sum', 'ghost'] }, targets);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.issues.some((i) => i.subject === 'ghost')).toBe(true);
  });

  it('rejects an output whose name collides with an input or a gate id', () => {
    const state = withPrimitives(inputs, [['XOR', ['a', 'b']], ['AND', ['a', 'b']]]);
    const clash = targetsOf(inputs, { a: HALF_ADDER.sum, carry: HALF_ADDER.carry });
    const withInput = assembleCandidate(state, { inputs, outputs: ['a', 'carry'] }, clash);
    expect(withInput.ok).toBe(false);
    if (!withInput.ok) {
      expect(withInput.issues[0]?.code).toBe('duplicate-identifier');
      expect(withInput.issues[0]?.subject).toBe('a');
    }
    const gateClash = targetsOf(inputs, { g_0: HALF_ADDER.sum, carry: HALF_ADDER.carry });
    const withGate = assembleCandidate(state, { inputs, outputs: ['g_0', 'carry'] }, gateClash);
    expect(withGate.ok).toBe(false);
    if (!withGate.ok) expect(withGate.issues[0]?.code).toBe('duplicate-identifier');
  });

  it('rejects objective inputs that do not match the state, and invalid options', () => {
    const state = withPrimitives(inputs, [['XOR', ['a', 'b']], ['AND', ['a', 'b']]]);
    expect(assembleCandidate(state, { inputs: ['a', 'z'], outputs: ['sum', 'carry'] }, targets).ok).toBe(false);
    expect(assembleCandidate(state, { inputs: ['a'], outputs: ['sum', 'carry'] }, targets).ok).toBe(false);
    expect(assembleCandidate(state, objective, targets, { circuitId: '1bad' }).ok).toBe(false);
    expect(assembleCandidate(state, null as never, targets).ok).toBe(false);
    const named = must2(assembleCandidate(state, objective, targets, { circuitId: 'half-adder' }));
    expect(named.circuit.id).toBe('half-adder');
  });

  describe('with a recovered fragment', () => {
    const { xor } = recoveredXor();
    const three = ['a', 'b', 'c'];

    it('drops provenance of a pruned fragment instance and keeps a contributing one', () => {
      let state = must(expandWithFragment(initial(three), xor, { a: 'a', b: 'b' }, ROOMY));
      state = must(expandWithFragment(state, xor, { a: 'b', b: 'c' }, ROOMY));
      const [used, unused] = state.fragmentInstances;
      if (used === undefined || unused === undefined) throw new Error('expected two instances');
      const t = targetsOf(three, { p: (v) => v[0] !== v[1] });

      const candidate = must2(assembleCandidate(state, { inputs: three, outputs: ['p'] }, t));
      expect(candidate.outputSources).toEqual({ p: used.outputSignal });
      expect(candidate.gateCount).toBe(4);
      expect(candidate.depth).toBe(3);
      expect(candidate.removedGateIds).toEqual(Object.values(unused.gateMapping));
      expect(candidate.circuit.gates.map((g) => g.id)).toEqual(Object.values(used.gateMapping));
      expect(candidate.fragmentInstances).toHaveLength(1);

      const kept = candidate.fragmentInstances[0];
      if (kept === undefined) throw new Error('expected an instance');
      expect(kept.fragmentId).toBe(xor.id);
      expect(kept.provenance.sourceCircuitId).toBe('mixed-fragment-source');
      expect(kept.outputSignal).toBe(used.outputSignal);
      expect(kept.contributesToOutputs).toEqual(['p']);
      expect(kept.gateMapping).toEqual(used.gateMapping);
      expect(kept.boundaryMapping).toEqual({ a: 'a', b: 'b' });
      expect(JSON.stringify(candidate.fragmentInstances)).not.toContain(unused.outputSignal);
      expect(verifyAgainstObjective(candidate.circuit, {
        inputs: three,
        outputs: ['p'],
        truthTable: buildTable(three, { p: (v) => v[0] !== v[1] }),
      }).correct).toBe(true);
    });

    it('records every output an instance feeds, and keeps only instances that contribute', () => {
      let state = must(expandWithFragment(initial(three), xor, { a: 'a', b: 'b' }, ROOMY));
      state = must(expandWithFragment(state, xor, { a: 'b', b: 'c' }, ROOMY));
      const t = targetsOf(three, { p: (v) => v[0] !== v[1], q: (v) => v[1] !== v[2], r: (v) => v[0] !== v[1] });
      const candidate = must2(assembleCandidate(state, { inputs: three, outputs: ['p', 'q', 'r'] }, t));
      expect(candidate.gateCount).toBe(8);
      expect(candidate.removedGateIds).toEqual([]);
      expect(candidate.fragmentInstances.map((i) => i.contributesToOutputs)).toEqual([['p', 'r'], ['q']]);
    });

    it('does not report a fragment whose output is not used by any output', () => {
      let state = must(expandWithFragment(initial(three), xor, { a: 'a', b: 'b' }, ROOMY));
      state = must(expandWithPrimitive(state, 'AND', ['b', 'c'], ROOMY));
      const t = targetsOf(three, { out: (v) => v[1] === true && v[2] === true });
      const candidate = must2(assembleCandidate(state, { inputs: three, outputs: ['out'] }, t));
      expect(candidate.fragmentInstances).toEqual([]);
      expect(candidate.gateCount).toBe(1);
      expect(candidate.removedGateIds).toHaveLength(4);
    });

    it('does not modify the fragment instances stored in the state', () => {
      const state = must(expandWithFragment(initial(three), xor, { a: 'a', b: 'b' }, ROOMY));
      const t = targetsOf(three, { p: (v) => v[0] !== v[1] });
      const before = JSON.stringify(state.fragmentInstances);
      const candidate = must2(assembleCandidate(state, { inputs: three, outputs: ['p'] }, t));
      expect(JSON.stringify(state.fragmentInstances)).toBe(before);
      expect(state.fragmentInstances[0]?.contributesToOutputs).toEqual([]);
      expect(candidate.fragmentInstances[0]).not.toBe(state.fragmentInstances[0]);
    });
  });

  it('never mutates the state, objective or targets', () => {
    const state = withPrimitives(inputs, [['OR', ['a', 'b']], ['XOR', ['a', 'b']], ['AND', ['a', 'b']]]);
    const snapshot = () => JSON.stringify({
      gates: state.gates,
      connections: state.connections,
      signals: [...state.signals],
      used: [...state.usedIds],
      expanded: state.expandedGates,
      order: state.order,
      instances: state.fragmentInstances,
    });
    const before = snapshot();
    const obj = { inputs: [...inputs], outputs: ['sum', 'carry'] };
    const objBefore = JSON.stringify(obj);
    const targetsBefore = JSON.stringify([...targets]);
    const first = must2(assembleCandidate(state, obj, targets));
    const second = must2(assembleCandidate(state, obj, targets));
    expect(snapshot()).toBe(before);
    expect(JSON.stringify(obj)).toBe(objBefore);
    expect(JSON.stringify([...targets])).toBe(targetsBefore);
    expect(first).toEqual(second);
    expect(first.circuit.gates).not.toBe(state.gates);
    // The pruned circuit is built from fresh objects.
    expect(first.circuit.gates[0]).not.toBe(state.gates[1]);
    expect(state.gates).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// Task 3.8: assembleCandidate sourceChoice and runSearch
// ---------------------------------------------------------------------------

import {
  MAX_AGENDA_ENTRIES,
  MAX_FRAGMENT_INPUTS,
  MAX_POOL_SIGNALS,
  MAX_RETURNED_CANDIDATES,
  MAX_SOURCE_VARIANTS,
  runSearch,
  type SearchOutcome,
} from '../../src/engine/search';
import { TraceBuilder } from '../../src/engine/trace';
import type { SynthesisMode, SynthesisObjective } from '../../src/engine/synthesis-types';

/**
 * Hand-written truth table: `columns` gives each output as a bit string over the
 * rows 00..0, 00..1, ... 11..1 (first input is the most significant bit).
 */
function tableFromBits(inputs: readonly string[], columns: Readonly<Record<string, string>>): SpecTruthTableRow[] {
  const rows: SpecTruthTableRow[] = [];
  for (let r = 0; r < 2 ** inputs.length; r++) {
    const rowBits = r.toString(2).padStart(inputs.length, '0');
    rows.push({
      inputs: Object.fromEntries(inputs.map((id, k) => [id, rowBits[k] === '1'])),
      outputs: Object.fromEntries(Object.entries(columns).map(([id, bitsText]) => [id, bitsText[r] === '1'])),
    });
  }
  return rows;
}

function makeObjective(
  inputs: readonly string[],
  columns: Readonly<Record<string, string>>,
  overrides: Partial<SynthesisObjective> = {},
): SynthesisObjective {
  return {
    inputs,
    outputs: Object.keys(columns),
    truthTable: tableFromBits(inputs, columns),
    maxGates: 8,
    maxDepth: 8,
    searchBudget: 100_000,
    library: new FragmentLibrary(),
    mode: 'primitive-only' as SynthesisMode,
    ...overrides,
  };
}

function search(objective: SynthesisObjective): { outcome: SearchOutcome; trace: TraceBuilder } {
  const trace = new TraceBuilder();
  const outcome = runSearch(objective, trace);
  return { outcome, trace };
}

function firstCandidate(outcome: SearchOutcome): SearchOutcome['candidates'][number] {
  const candidate = outcome.candidates[0];
  if (candidate === undefined) throw new Error(`expected a candidate, got termination '${outcome.termination}'`);
  return candidate;
}

/** A fresh library holding ONLY the recovered four-gate XOR fragment. */
function libraryWithXor(): FragmentLibrary {
  const library = new FragmentLibrary();
  unwrap(library.addFragment(recoveredXor().xor));
  return library;
}

const XOR2 = { out: '0110' };
const PARITY3 = { parity: '01101001' };
const MAJORITY3 = { major: '00010111' };
const HALF_ADDER_COLUMNS = { sum: '0110', carry: '0001' };

describe('assembleCandidate sourceChoice', () => {
  const inputs = ['a', 'b'];
  const objective = { inputs, outputs: ['sum', 'carry'] };
  const targets = targetsOf(inputs, HALF_ADDER);
  const state = withPrimitives(inputs, [
    ['XOR', ['a', 'b']], // g_0
    ['AND', ['a', 'b']], // g_1
    ['XNOR', ['a', 'b']], // g_2
    ['NOT', ['g_2']], // g_3 equals XOR
  ]);

  it('forces the chosen source even when a lower-depth signal also matches', () => {
    const forced = must2(assembleCandidate(state, objective, targets, { sourceChoice: { sum: 'g_3', carry: 'g_1' } }));
    expect(forced.outputSources).toEqual({ sum: 'g_3', carry: 'g_1' });
    expect(forced.gateCount).toBe(3); // g_1, g_2, g_3
    expect(forced.depth).toBe(2);
    const defaulted = must2(assembleCandidate(state, objective, targets));
    expect(defaulted.outputSources).toEqual({ sum: 'g_0', carry: 'g_1' });
  });

  it('rejects a choice that does not satisfy the output, is missing, or is malformed', () => {
    expect(assembleCandidate(state, objective, targets, { sourceChoice: { sum: 'g_1', carry: 'g_1' } }).ok).toBe(false);
    expect(assembleCandidate(state, objective, targets, { sourceChoice: { sum: 'g_0' } }).ok).toBe(false);
    expect(assembleCandidate(state, objective, targets, { sourceChoice: { sum: 'nope', carry: 'g_1' } }).ok).toBe(false);
    expect(assembleCandidate(state, objective, targets, { sourceChoice: 'g_0' as never }).ok).toBe(false);
  });
});

describe('runSearch: primitive-only synthesis', () => {
  it('constants document the hard caps', () => {
    expect(MAX_AGENDA_ENTRIES).toBe(200_000);
    expect(MAX_POOL_SIGNALS).toBe(2_000);
    expect(MAX_RETURNED_CANDIDATES).toBe(8);
    expect(MAX_SOURCE_VARIANTS).toBe(32);
    expect(MAX_FRAGMENT_INPUTS).toBe(4);
  });

  it('synthesizes a 2-input XOR with one XOR gate', () => {
    const objective = makeObjective(['a', 'b'], XOR2);
    const { outcome, trace } = search(objective);
    expect(outcome.termination).toBe('success');
    const candidate = firstCandidate(outcome);
    expect(candidate.gateCount).toBe(1);
    expect(candidate.depth).toBe(1);
    expect(candidate.circuit.gates.map((gate) => gate.type)).toEqual(['XOR']);
    expect(candidate.fragmentInstances).toEqual([]);
    expect(candidate.searchEffort).toBeGreaterThan(0);
    expect(candidate.searchEffort).toBeLessThanOrEqual(outcome.effort);
    expect(outcome.effort).toBeLessThanOrEqual(objective.searchBudget);
    expect(outcome.recoveryMaterialAvailable).toBe(false);
    expect(verifyAgainstObjective(candidate.circuit, objective)).toMatchObject({ correct: true, rowsChecked: 4 });
    // The trace is real: the terminal entry matches the outcome.
    const last = trace.entries[trace.entries.length - 1];
    expect(last).toEqual({ type: 'search-terminated', reason: 'success', effort: outcome.effort });
    expect(trace.candidatesEvaluated).toBeGreaterThanOrEqual(1);
    expect(trace.primitiveExpansions).toBeGreaterThanOrEqual(1);
    expect(trace.fragmentsConsidered).toBe(0);
  });

  it('synthesizes a two-output half adder (sum, carry) with two gates', () => {
    const objective = makeObjective(['a', 'b'], HALF_ADDER_COLUMNS);
    const { outcome } = search(objective);
    expect(outcome.termination).toBe('success');
    const candidate = firstCandidate(outcome);
    expect(candidate.gateCount).toBe(2);
    expect(candidate.circuit.outputs.map((output) => output.id)).toEqual(['sum', 'carry']);
    expect(candidate.circuit.gates.map((gate) => gate.type).sort()).toEqual(['AND', 'XOR']);
    expect(verifyAgainstObjective(candidate.circuit, objective).correct).toBe(true);
    // Hand-checked simulation of every row.
    for (const [a, b, sum, carry] of [[false, false, false, false], [false, true, true, false],
      [true, false, true, false], [true, true, false, true]] as const) {
      const sim = must2(simulateCircuit(candidate.circuit, { a, b }));
      expect(sim.values['sum']).toBe(sum);
      expect(sim.values['carry']).toBe(carry);
    }
  });

  it('synthesizes 3-input parity with two XOR gates', () => {
    const objective = makeObjective(['a', 'b', 'c'], PARITY3);
    const { outcome } = search(objective);
    expect(outcome.termination).toBe('success');
    const candidate = firstCandidate(outcome);
    expect(candidate.gateCount).toBe(2);
    expect(candidate.depth).toBe(2);
    expect(verifyAgainstObjective(candidate.circuit, objective).correct).toBe(true);
  });

  it('synthesizes 3-input majority from primitives within the gate bound', () => {
    const objective = makeObjective(['a', 'b', 'c'], MAJORITY3);
    const { outcome } = search(objective);
    expect(outcome.termination).toBe('success');
    const candidate = firstCandidate(outcome);
    expect(candidate.gateCount).toBeLessThanOrEqual(4);
    expect(candidate.gateCount).toBeLessThanOrEqual(objective.maxGates);
    expect(verifyAgainstObjective(candidate.circuit, objective).correct).toBe(true);
  });

  it('returns only equally cheap candidates, ranked, capped and structurally distinct', () => {
    const objective = makeObjective(['a', 'b', 'c'], { x: '01101001', y: '00010111' }, { maxGates: 8 });
    const { outcome } = search(objective);
    expect(outcome.termination).toBe('success');
    expect(outcome.candidates.length).toBeGreaterThan(0);
    expect(outcome.candidates.length).toBeLessThanOrEqual(MAX_RETURNED_CANDIDATES);
    const best = firstCandidate(outcome).gateCount;
    const texts = new Set<string>();
    for (const candidate of outcome.candidates) {
      expect(candidate.gateCount).toBe(best);
      expect(candidate.gateCount).toBeLessThanOrEqual(objective.maxGates);
      expect(candidate.depth).toBeLessThanOrEqual(objective.maxDepth);
      expect(verifyAgainstObjective(candidate.circuit, objective).correct).toBe(true);
      texts.add(JSON.stringify([candidate.circuit.gates, candidate.circuit.connections, candidate.circuit.outputs]));
    }
    expect(texts.size).toBe(outcome.candidates.length);
  });

  it('lets an output tap a primary input with zero gates and zero effort', () => {
    const objective = makeObjective(['a', 'b'], { y: '0011' });
    const { outcome } = search(objective);
    expect(outcome.termination).toBe('success');
    expect(outcome.effort).toBe(0);
    expect(firstCandidate(outcome).gateCount).toBe(0);
    expect(verifyAgainstObjective(firstCandidate(outcome).circuit, objective).correct).toBe(true);
  });

  it('does not let an output id collide with a generated gate id', () => {
    const objective = makeObjective(['a', 'b'], { g_0: '0110' });
    const { outcome } = search(objective);
    expect(outcome.termination).toBe('success');
    const candidate = firstCandidate(outcome);
    expect(candidate.circuit.outputs[0]?.id).toBe('g_0');
    expect(candidate.circuit.gates.some((gate) => gate.id === 'g_0')).toBe(false);
    expect(verifyAgainstObjective(candidate.circuit, objective).correct).toBe(true);
  });

  it('respects maxDepth: 3-input parity at depth 1 is not reachable', () => {
    const { outcome } = search(makeObjective(['a', 'b', 'c'], PARITY3, { maxDepth: 1 }));
    expect(outcome.termination).toBe('exhausted-search-space');
    expect(outcome.candidates).toEqual([]);
  });

  it('reports exhausted-search-space when no solution fits maxGates', () => {
    const { outcome, trace } = search(makeObjective(['a', 'b', 'c'], PARITY3, { maxGates: 1 }));
    expect(outcome.termination).toBe('exhausted-search-space');
    expect(outcome.candidates).toEqual([]);
    expect(outcome.truncated).toBe(false);
    expect(outcome.effort).toBeLessThan(1_000);
    expect(trace.entries[trace.entries.length - 1]).toMatchObject({ type: 'search-terminated', reason: 'exhausted-search-space' });
  });

  it('stops with candidate-limit when the pool cap is reached before any solution', () => {
    // A 4-input function with no short implementation: the pool fills up first.
    const objective = makeObjective(['a', 'b', 'c', 'd'], { o: '0100110111010001' });
    const { outcome, trace } = search(objective);
    expect(outcome.termination).toBe('candidate-limit');
    expect(outcome.truncated).toBe(true);
    expect(outcome.candidates).toEqual([]);
    expect(outcome.effort).toBeLessThanOrEqual(objective.searchBudget);
    expect(trace.entries[trace.entries.length - 1]).toMatchObject({ type: 'search-terminated', reason: 'candidate-limit' });
    // Every committed primitive is a pool signal, so the pool cap bounds the count.
    expect(trace.primitiveExpansions).toBeLessThanOrEqual(MAX_POOL_SIGNALS);
  });

  it('reports budget-exhausted with effort never above a tiny budget', () => {
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, { searchBudget: 3 });
    const { outcome } = search(objective);
    expect(outcome.termination).toBe('budget-exhausted');
    expect(outcome.candidates).toEqual([]);
    expect(outcome.effort).toBe(3);
  });

  it('never exceeds the budget, for any budget', () => {
    for (const searchBudget of [1, 2, 5, 13, 40, 120, 500]) {
      const { outcome } = search(makeObjective(['a', 'b', 'c'], MAJORITY3, { searchBudget }));
      expect(outcome.effort).toBeLessThanOrEqual(searchBudget);
      if (outcome.termination !== 'success') expect(outcome.termination).toBe('budget-exhausted');
    }
  });

  it('is deterministic: two runs give identical outcomes and circuit JSON', () => {
    const run = () => search(makeObjective(['a', 'b', 'c'], { x: '01101001', y: '00010111' })).outcome;
    const first = run();
    const second = run();
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(JSON.stringify(second.candidates.map((c) => c.circuit))).toBe(JSON.stringify(first.candidates.map((c) => c.circuit)));
  });

  it('does not mutate the objective', () => {
    const objective = makeObjective(['a', 'b', 'c'], PARITY3);
    const snapshot = JSON.stringify({ ...objective, library: objective.library.serialize() });
    search(objective);
    expect(JSON.stringify({ ...objective, library: objective.library.serialize() })).toBe(snapshot);
  });

  it('ignores the library entirely in primitive-only mode', () => {
    const library = libraryWithXor();
    const before = library.serialize();
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, { library, mode: 'primitive-only' });
    const { outcome, trace } = search(objective);
    expect(outcome.termination).toBe('success');
    expect(firstCandidate(outcome).fragmentInstances).toEqual([]);
    expect(firstCandidate(outcome).gateCount).toBe(2);
    expect(outcome.recoveryMaterialAvailable).toBe(false);
    expect(trace.fragmentsConsidered).toBe(0);
    expect(trace.fragmentsInstantiated).toBe(0);
    expect(library.serialize()).toBe(before);
    // The library object is never even read: a hollow instance would throw on listAll().
    const hollow = Object.create(FragmentLibrary.prototype) as FragmentLibrary;
    expect(() => hollow.listAll()).toThrow();
    const { outcome: unread } = search(makeObjective(['a', 'b'], XOR2, { library: hollow, mode: 'primitive-only' }));
    expect(unread.termination).toBe('success');
  });
});

describe('runSearch: recovery-dependent synthesis', () => {
  it('synthesizes 3-input parity using the recovered XOR fragment, which genuinely contributes', () => {
    const { xor } = recoveredXor();
    const library = libraryWithXor();
    const before = library.serialize();
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, {
      library,
      mode: 'recovery-dependent',
      maxGates: 8,
      maxDepth: 8,
      searchBudget: 50_000,
    });
    const started = Date.now();
    const { outcome, trace } = search(objective);
    expect(Date.now() - started).toBeLessThan(5000);

    expect(outcome.termination).toBe('success');
    expect(outcome.recoveryMaterialAvailable).toBe(true);
    // A cheaper circuit without recovered material exists, but is never returned.
    expect(outcome.primitiveOnlySolutionSeen).toBe(true);
    expect(outcome.effort).toBeLessThanOrEqual(objective.searchBudget);

    const candidate = firstCandidate(outcome);
    expect(verifyAgainstObjective(candidate.circuit, objective).correct).toBe(true);
    // Fragment (4 gates) plus one XOR gate is the cheapest circuit that contains the fragment.
    expect(candidate.gateCount).toBe(5);
    for (const each of outcome.candidates) {
      expect(each.fragmentInstances.length).toBeGreaterThan(0);
      expect(each.fragmentInstances.some((instance) => instance.contributesToOutputs.includes('parity'))).toBe(true);
    }

    // Provenance: every mapped gate exists in the circuit, with the source fragment's gate types.
    const instance = candidate.fragmentInstances[0];
    if (instance === undefined) throw new Error('expected a fragment instance');
    expect(instance.fragmentId).toBe(xor.id);
    expect(instance.provenance.sourceCircuitId).toBe('mixed-fragment-source');
    expect(Object.keys(instance.gateMapping).sort()).toEqual(['any', 'both', 'not-both', 'xor-core']);
    const circuitGates = new Map(candidate.circuit.gates.map((gate) => [gate.id, gate.type]));
    for (const original of xor.circuit.gates) {
      const mapped = instance.gateMapping[original.id];
      expect(mapped).toBeDefined();
      expect(circuitGates.get(mapped as string)).toBe(original.type);
    }
    expect(instance.outputSignal).toBe(instance.gateMapping['xor-core']);
    const nodes = new Set([...candidate.circuit.inputs.map((input) => input.id), ...circuitGates.keys()]);
    for (const signal of Object.values(instance.boundaryMapping)) expect(nodes.has(signal)).toBe(true);
    expect(instance.contributesToOutputs).toEqual(['parity']);

    // Trace records real fragment activity, and the recovered library is untouched.
    expect(trace.fragmentsConsidered).toBeGreaterThan(0);
    expect(trace.fragmentsInstantiated).toBeGreaterThan(0);
    expect(trace.entries.some((entry) => entry.type === 'fragment-selected')).toBe(true);
    expect(library.serialize()).toBe(before);
  });

  it('uses smaller recovered fragments too when the whole recovered library is offered', () => {
    const { library } = recoveredXor(); // every fragment extracted from the rejected design
    const before = library.serialize();
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, {
      library,
      mode: 'recovery-dependent',
      searchBudget: 50_000,
    });
    const { outcome } = search(objective);
    expect(outcome.termination).toBe('success');
    const candidate = firstCandidate(outcome);
    expect(verifyAgainstObjective(candidate.circuit, objective).correct).toBe(true);
    expect(candidate.gateCount).toBeLessThanOrEqual(5);
    expect(candidate.fragmentInstances.length).toBeGreaterThan(0);
    for (const instance of candidate.fragmentInstances) {
      expect(instance.contributesToOutputs).toEqual(['parity']);
      expect(library.getById(instance.fragmentId)).toBeDefined();
      for (const gateId of Object.values(instance.gateMapping)) {
        expect(candidate.circuit.gates.some((gate) => gate.id === gateId)).toBe(true);
      }
    }
    expect(library.serialize()).toBe(before);
  });

  it('is deterministic with a recovered library', () => {
    const run = () => search(makeObjective(['a', 'b', 'c'], PARITY3, {
      library: libraryWithXor(),
      mode: 'recovery-dependent',
      searchBudget: 50_000,
    })).outcome;
    const first = run();
    expect(first.termination).toBe('success');
    expect(JSON.stringify(run())).toBe(JSON.stringify(first));
  });

  it('reports recovery-unmet for an empty library and never returns a primitive-only circuit', () => {
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, { mode: 'recovery-dependent' });
    const { outcome, trace } = search(objective);
    expect(outcome.termination).toBe('recovery-unmet');
    expect(outcome.candidates).toEqual([]);
    expect(outcome.recoveryMaterialAvailable).toBe(false);
    expect(outcome.primitiveOnlySolutionSeen).toBe(true);
    expect(outcome.effort).toBeLessThanOrEqual(objective.searchBudget);
    expect(trace.entries[trace.entries.length - 1]).toMatchObject({ type: 'search-terminated', reason: 'recovery-unmet' });
  });

  it('reports recovery-unmet when recovered material cannot reach the objective within bounds', () => {
    // The XOR fragment (4 gates) is usable under maxGates 4, but parity of 3 inputs needs 5 with it.
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, {
      library: libraryWithXor(),
      mode: 'recovery-dependent',
      maxGates: 4,
    });
    const { outcome } = search(objective);
    expect(outcome.recoveryMaterialAvailable).toBe(true);
    expect(outcome.primitiveOnlySolutionSeen).toBe(true);
    expect(outcome.termination).toBe('recovery-unmet');
    expect(outcome.candidates).toEqual([]);
  });

  it('ignores fragments larger than maxGates and reports no usable material', () => {
    const objective = makeObjective(['a', 'b'], XOR2, {
      library: libraryWithXor(),
      mode: 'recovery-dependent',
      maxGates: 3,
    });
    const { outcome, trace } = search(objective);
    expect(outcome.recoveryMaterialAvailable).toBe(false);
    expect(outcome.termination).toBe('recovery-unmet');
    expect(outcome.candidates).toEqual([]);
    expect(trace.fragmentsConsidered).toBe(0);
  });

  it('reports exhausted-search-space when usable material exists but nothing fits the bounds', () => {
    // Parity and majority of 3 inputs together need 5 gates; maxGates 4 admits the 4-gate XOR fragment only.
    const objective = makeObjective(['a', 'b', 'c'], { parity: '01101001', major: '00010111' }, {
      library: libraryWithXor(),
      mode: 'recovery-dependent',
      maxGates: 4,
    });
    const { outcome } = search(objective);
    expect(outcome.recoveryMaterialAvailable).toBe(true);
    expect(outcome.primitiveOnlySolutionSeen).toBe(false);
    expect(outcome.termination).toBe('exhausted-search-space');
    expect(outcome.truncated).toBe(false);
    expect(outcome.candidates).toEqual([]);
    expect(outcome.effort).toBeLessThanOrEqual(objective.searchBudget);
  });

  it('treats a fragment deeper than maxDepth as unusable material', () => {
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, {
      library: libraryWithXor(),
      mode: 'recovery-dependent',
      maxDepth: 2, // the XOR fragment has depth 3
    });
    const { outcome } = search(objective);
    expect(outcome.recoveryMaterialAvailable).toBe(false);
    expect(outcome.termination).toBe('recovery-unmet');
    expect(outcome.candidates).toEqual([]);
  });

  it('counts a fragment as its expanded gate count (4), not 1, against the budget', () => {
    const objective = (searchBudget: number) => makeObjective(['a', 'b'], XOR2, {
      library: libraryWithXor(),
      mode: 'recovery-dependent',
      maxGates: 4,
      searchBudget,
    });
    const full = search(objective(100_000));
    expect(full.outcome.termination).toBe('success');
    const candidate = firstCandidate(full.outcome);
    expect(candidate.gateCount).toBe(4);
    expect(candidate.fragmentInstances).toHaveLength(1);
    const discovered = candidate.searchEffort;
    expect(full.trace.fragmentsConsidered).toBeGreaterThan(0);
    // Each fragment pop costs 4, each primitive pop 1; nothing else is charged.
    expect(full.outcome.effort).toBeGreaterThanOrEqual(4 * full.trace.fragmentsConsidered);

    // A budget exactly equal to the effort at discovery admits the fragment ...
    const exact = search(objective(discovered));
    expect(exact.outcome.termination).toBe('success');
    expect(firstCandidate(exact.outcome).searchEffort).toBe(discovered);
    expect(exact.outcome.effort).toBeLessThanOrEqual(discovered);
    // ... one less does not: the fragment would cost 4, so the search stops 4 below the discovery effort.
    const short = search(objective(discovered - 1));
    expect(short.outcome.termination).toBe('budget-exhausted');
    expect(short.outcome.effort).toBe(discovered - 4);
    expect(short.outcome.candidates).toEqual([]);
  });

  it('never exceeds the budget in recovery-dependent mode', () => {
    for (const searchBudget of [1, 4, 9, 30, 150]) {
      const { outcome } = search(makeObjective(['a', 'b', 'c'], PARITY3, {
        library: libraryWithXor(),
        mode: 'recovery-dependent',
        searchBudget,
      }));
      expect(outcome.effort).toBeLessThanOrEqual(searchBudget);
    }
  });
});

describe('runSearch: ordering stability and deduplication', () => {
  /** The same recovered fragments added in the given order. */
  function libraryInOrder(reverse: boolean): FragmentLibrary {
    const fragments = [...recoveredXor().library.listAll()];
    if (reverse) fragments.reverse();
    const library = new FragmentLibrary();
    for (const fragment of fragments) unwrap(library.addFragment(fragment));
    return library;
  }

  it('gives identical outcomes and traces whatever order the library was filled in', () => {
    expect(recoveredXor().library.listAll().length).toBeGreaterThan(1);
    const run = (reverse: boolean) => {
      const objective = makeObjective(['a', 'b', 'c'], PARITY3, {
        library: libraryInOrder(reverse),
        mode: 'recovery-dependent',
        searchBudget: 50_000,
      });
      const { outcome, trace } = search(objective);
      return { outcome, entries: trace.entries };
    };
    const forward = run(false);
    const backward = run(true);
    expect(forward.outcome.termination).toBe('success');
    expect(JSON.stringify(backward.outcome)).toBe(JSON.stringify(forward.outcome));
    expect(JSON.stringify(backward.entries)).toBe(JSON.stringify(forward.entries));
  });

  it('keeps a fragment-derived signal that has the same vector as a primitive signal', () => {
    // The 4-gate XOR fragment and one XOR gate compute the same vector. Novelty pruning keys on the
    // vector AND the fragment ids, so the fragment-derived signal survives and satisfies recovery mode.
    const objective = makeObjective(['a', 'b'], XOR2, {
      library: libraryWithXor(),
      mode: 'recovery-dependent',
      maxGates: 4,
    });
    const { outcome, trace } = search(objective);
    expect(outcome.termination).toBe('success');
    expect(outcome.primitiveOnlySolutionSeen).toBe(true);
    expect(trace.entries).toContainEqual({ type: 'functional-rejection', mismatchedOutputs: 'recovered-material-required' });
    const candidate = firstCandidate(outcome);
    expect(candidate.gateCount).toBe(4);
    expect(candidate.fragmentInstances).toHaveLength(1);
    expect(candidate.fragmentInstances[0]?.contributesToOutputs).toEqual(['out']);
  });

  it('admits each primitive vector at most once and returns structurally distinct candidates', () => {
    const { outcome, trace } = search(makeObjective(['a', 'b', 'c'], PARITY3));
    expect(outcome.termination).toBe('success');
    // Only primitives, so each distinct vector enters the pool once: at most 2^(2^3) = 256 vectors.
    expect(trace.primitiveExpansions).toBeLessThanOrEqual(256);
    const texts = new Set(outcome.candidates.map((candidate) => JSON.stringify(candidate.circuit)));
    expect(texts.size).toBe(outcome.candidates.length);
  });
});
