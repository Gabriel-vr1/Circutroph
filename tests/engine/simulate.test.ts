import { simulateCircuit, generateTruthTable } from '../../src/engine';
import type { Circuit } from '../../src/engine';
import { loadCircuit, loadSpec, readFixture } from './fixtures';

describe('simulation of known circuits', () => {
  it('computes the half adder for every input combination', () => {
    const circuit = loadCircuit('half-adder.json');
    for (const a of [false, true]) {
      for (const b of [false, true]) {
        const result = simulateCircuit(circuit, { a, b });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const expectedSum = a !== b;
        const expectedCarry = a && b;
        expect(result.value.values.sum).toBe(expectedSum);
        expect(result.value.values.carry).toBe(expectedCarry);
      }
    }
  });

  it('computes the full adder, exercising fan-out and gate chaining', () => {
    const circuit = loadCircuit('full-adder.json');
    for (let i = 0; i < 8; i++) {
      const a = (i & 4) !== 0;
      const b = (i & 2) !== 0;
      const cin = (i & 1) !== 0;
      const result = simulateCircuit(circuit, { a, b, cin });
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      const total = (a ? 1 : 0) + (b ? 1 : 0) + (cin ? 1 : 0);
      expect(result.value.values.sum).toBe((total & 1) === 1);
      expect(result.value.values.cout).toBe(total >= 2);
    }
  });

  it('computes the two-input multiplexer', () => {
    const circuit = loadCircuit('mux2.json');
    for (const sel of [false, true]) {
      for (const d0 of [false, true]) {
        for (const d1 of [false, true]) {
          const result = simulateCircuit(circuit, { sel, d0, d1 });
          expect(result.ok).toBe(true);
          if (!result.ok) continue;
          expect(result.value.values.out).toBe(sel ? d1 : d0);
        }
      }
    }
  });

  it('evaluates the seven-gate showcase with multiple outputs', () => {
    const circuit = loadCircuit('gates.json');
    const result = simulateCircuit(circuit, { a: true, b: false });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.values).toEqual({
      and: false,
      or: true,
      xor: true,
      nand: true,
      nor: false,
      xnor: false,
      not: false,
    });
  });
});

describe('validity vs. functional correctness', () => {
  it('simulates a structurally valid but functionally incorrect circuit', () => {
    const circuit = loadCircuit('broken-adder.json');
    const result = simulateCircuit(circuit, { a: true, b: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // OR instead of XOR: sum is wrong for a=b=1.
    expect(result.value.values.sum).toBe(true);
    expect(result.value.values.carry).toBe(true);

    const table = generateTruthTable(circuit);
    expect(table.ok).toBe(true);
    if (!table.ok) return;
    // Diverges from the intended specification on the 1,1 row.
    const lastRow = table.value.rows[3];
    expect(lastRow?.outputs[0]).toBe(true); // intended: false
  });

  it('exposes the divergence against the intended spec truth table', () => {
    const circuit = loadCircuit('broken-adder.json');
    const spec = loadSpec('broken-adder.spec.json');
    const table = generateTruthTable(circuit);
    expect(table.ok).toBe(true);
    if (!table.ok) return;
    const mismatches = table.value.rows.filter(
      (row, index) => {
        const intended = spec.truthTable?.[index];
        if (!intended) return true;
        return (
          intended.inputs.a !== row.inputs[0] ||
          intended.inputs.b !== row.inputs[1] ||
          intended.outputs.sum !== row.outputs[0] ||
          intended.outputs.carry !== row.outputs[1]
        );
      },
    );
    expect(mismatches).toHaveLength(1); // the a=b=1 row
  });
});

describe('declaration-order independence and determinism', () => {
  it('produces identical results regardless of gate declaration order', () => {
    const circuit = loadCircuit('full-adder.json');
    const reordered: Circuit = {
      ...circuit,
      gates: [...circuit.gates].reverse(),
      connections: [...circuit.connections].reverse(),
      inputs: [...circuit.inputs].reverse(),
    };
    for (let i = 0; i < 8; i++) {
      const assignment = {
        a: (i & 4) !== 0,
        b: (i & 2) !== 0,
        cin: (i & 1) !== 0,
      };
      const r1 = simulateCircuit(circuit, assignment);
      const r2 = simulateCircuit(reordered, assignment);
      expect(r1.ok).toBe(true);
      expect(r2.ok).toBe(true);
      if (r1.ok && r2.ok) {
        expect(r1.value.values).toEqual(r2.value.values);
      }
    }
  });

  it('is deterministic across repeated runs', () => {
    const circuit = loadCircuit('full-adder.json');
    const assignment = { a: true, b: true, cin: false };
    const first = simulateCircuit(circuit, assignment);
    expect(first.ok).toBe(true);
    for (let run = 0; run < 5; run++) {
      expect(simulateCircuit(circuit, assignment)).toEqual(first);
    }
  });

  it('does not mutate the circuit or the input assignment', () => {
    const circuit = loadCircuit('full-adder.json');
    const circuitSnapshot = structuredClone(circuit);
    const assignment = { a: true, b: false, cin: true };
    const assignmentSnapshot = { ...assignment };
    simulateCircuit(circuit, assignment);
    generateTruthTable(circuit);
    expect(circuit).toEqual(circuitSnapshot);
    expect(assignment).toEqual(assignmentSnapshot);
  });
});

describe('input assignment validation', () => {
  const circuit = loadCircuit('half-adder.json');

  it('rejects an assignment with a missing input', () => {
    const result = simulateCircuit(circuit, { a: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((i) => i.code === 'invalid-input')).toBe(true);
    }
  });

  it('rejects an assignment with an unknown input', () => {
    const result = simulateCircuit(circuit, { a: true, b: true, c: false });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((i) => i.code === 'invalid-input')).toBe(true);
    }
  });

  it('rejects a non-boolean value', () => {
    const result = simulateCircuit(circuit, { a: true, b: 1 as unknown as boolean });
    expect(result.ok).toBe(false);
  });
});

describe('structurally invalid circuits are not simulatable', () => {
  for (const fixture of [
    'invalid-cycle.json',
    'invalid-multi-driver.json',
    'invalid-missing-connection.json',
  ]) {
    it(`rejects ${fixture}`, () => {
      const raw = JSON.parse(readFixture(fixture));
      const result = simulateCircuit(raw.circuit, { a: true, b: true });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.length).toBeGreaterThan(0);
      }
    });
  }
});
