import { generateTruthTable, DEFAULT_MAX_TRUTH_TABLE_INPUTS } from '../../src/engine';
import type { Circuit } from '../../src/engine';
import { loadCircuit } from './fixtures';

describe('truth-table generation', () => {
  it('generates exhaustive tables in deterministic ascending order', () => {
    const circuit = loadCircuit('half-adder.json');
    const table = generateTruthTable(circuit);
    expect(table.ok).toBe(true);
    if (!table.ok) return;
    expect(table.value.inputIds).toEqual(['a', 'b']);
    expect(table.value.outputIds).toEqual(['sum', 'carry']);
    expect(table.value.rows).toHaveLength(4);
    expect(table.value.rows.map((r) => r.inputs.map((v) => (v ? 1 : 0)).join(''))).toEqual([
      '00',
      '01',
      '10',
      '11',
    ]);
    expect(table.value.rows.map((r) => r.outputs)).toEqual([
      [false, false],
      [true, false],
      [true, false],
      [false, true],
    ]);
  });

  it('covers every input combination once', () => {
    const circuit = loadCircuit('full-adder.json');
    const table = generateTruthTable(circuit);
    expect(table.ok).toBe(true);
    if (!table.ok) return;
    expect(table.value.rows).toHaveLength(8);
    const vectors = new Set(table.value.rows.map((r) => r.inputs.map((v) => (v ? 1 : 0)).join('')));
    expect(vectors.size).toBe(8);
  });

  it('is deterministic across repeated generation', () => {
    const circuit = loadCircuit('mux2.json');
    const first = generateTruthTable(circuit);
    expect(first.ok).toBe(true);
    for (let i = 0; i < 3; i++) {
      expect(generateTruthTable(circuit)).toEqual(first);
    }
  });

  it('refuses circuits above the input-count safety limit', () => {
    const inputs = Array.from({ length: 13 }, (_, i) => ({ id: `in${i}` }));
    const circuit: Circuit = {
      id: 'too-many',
      inputs,
      gates: [],
      outputs: [{ id: 'out', source: 'in0' }],
      connections: [],
    };
    const result = generateTruthTable(circuit);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues[0]?.message).toContain('limit is 12');
    }
  });

  it('honours a stricter per-call limit', () => {
    const inputs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const circuit: Circuit = {
      id: 'three-inputs',
      inputs,
      gates: [],
      outputs: [{ id: 'out', source: 'a' }],
      connections: [],
    };
    const allowed = generateTruthTable(circuit, { maxInputs: 3 });
    const refused = generateTruthTable(circuit, { maxInputs: 2 });
    expect(allowed.ok).toBe(true);
    expect(refused.ok).toBe(false);
  });

  it('exposes the documented default limit', () => {
    expect(DEFAULT_MAX_TRUTH_TABLE_INPUTS).toBe(12);
  });

  it('rejects structurally invalid circuits', () => {
    const circuit: Circuit = {
      id: 'invalid',
      inputs: [{ id: 'a' }],
      gates: [{ id: 'g', type: 'AND' }],
      outputs: [{ id: 'out', source: 'g' }],
      connections: [],
    };
    const result = generateTruthTable(circuit);
    expect(result.ok).toBe(false);
  });
});
