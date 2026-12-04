import { parseCircuitJson, parseSpecJson, validateSpec } from '../../src/engine';
import { readFixture, loadCircuit, loadSpec } from './fixtures';

describe('circuit JSON interchange', () => {
  it('parses every valid fixture', () => {
    for (const name of ['gates.json', 'half-adder.json', 'full-adder.json', 'mux2.json', 'broken-adder.json']) {
      const result = parseCircuitJson(readFixture(name));
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.id).toBeTruthy();
      }
    }
  });

  it('parses the gate showcase with all seven types', () => {
    const circuit = loadCircuit('gates.json');
    expect(circuit.gates.map((g) => g.type).sort()).toEqual(
      ['AND', 'NAND', 'NOR', 'NOT', 'OR', 'XNOR', 'XOR'].sort(),
    );
  });

  it('rejects malformed JSON', () => {
    const result = parseCircuitJson(readFixture('malformed.json'));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues[0]?.message).toContain('malformed JSON');
    }
  });

  it('rejects a wrong envelope format', () => {
    const result = parseCircuitJson(readFixture('invalid-format.json'));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues[0]?.message).toContain('circutroph-circuit');
    }
  });

  it('rejects an unsupported envelope version', () => {
    const result = parseCircuitJson(
      JSON.stringify({ format: 'circutroph-circuit', version: 99, circuit: { id: 'x' } }),
    );
    expect(result.ok).toBe(false);
  });

  it('rejects an envelope without a circuit body', () => {
    const result = parseCircuitJson('{"format":"circutroph-circuit","version":1}');
    expect(result.ok).toBe(false);
  });

  it('rejects a gate with an unsupported type at runtime', () => {
    const result = parseCircuitJson(
      JSON.stringify({
        format: 'circutroph-circuit',
        version: 1,
        circuit: {
          id: 'x',
          inputs: [{ id: 'a' }],
          gates: [{ id: 'g', type: 'BUFFER' }],
          outputs: [],
          connections: [],
        },
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((i) => i.message.includes('unsupported type'))).toBe(true);
    }
  });

  it('rejects non-integer or negative ports', () => {
    const result = parseCircuitJson(
      JSON.stringify({
        format: 'circutroph-circuit',
        version: 1,
        circuit: {
          id: 'x',
          inputs: [{ id: 'a' }],
          gates: [{ id: 'g', type: 'NOT' }],
          outputs: [{ id: 'out', source: 'g' }],
          connections: [{ from: 'a', to: { gateId: 'g', port: 0.5 } }],
        },
      }),
    );
    expect(result.ok).toBe(false);
  });

  for (const fixture of [
    'invalid-cycle.json',
    'invalid-multi-driver.json',
    'invalid-missing-connection.json',
  ]) {
    it(`rejects structurally invalid fixture ${fixture}`, () => {
      const result = parseCircuitJson(readFixture(fixture));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.length).toBeGreaterThan(0);
      }
    });
  }
});

describe('spec JSON interchange', () => {
  it('parses the intended half adder specification', () => {
    const spec = loadSpec('broken-adder.spec.json');
    expect(spec.id).toBe('half-adder-spec');
    expect(spec.targetCircuitId).toBe('broken-adder');
    expect(spec.truthTable).toHaveLength(4);
  });

  it('rejects a spec envelope with the wrong format', () => {
    const result = parseSpecJson(
      JSON.stringify({ format: 'circutroph-circuit', version: 1, spec: { id: 'x' } }),
    );
    expect(result.ok).toBe(false);
  });

  it('rejects a spec with an incomplete truth table', () => {
    const result = parseSpecJson(
      JSON.stringify({
        format: 'circutroph-spec',
        version: 1,
        spec: {
          id: 's',
          inputs: ['a', 'b'],
          outputs: ['y'],
          truthTable: [
            { inputs: { a: false, b: false }, outputs: { y: false } },
          ],
        },
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((i) => i.message.includes('expected 4'))).toBe(true);
    }
  });

  it('rejects a spec whose rows use undeclared keys', () => {
    const result = parseSpecJson(
      JSON.stringify({
        format: 'circutroph-spec',
        version: 1,
        spec: {
          id: 's',
          inputs: ['a'],
          outputs: ['y'],
          truthTable: [
            { inputs: { a: false, z: true }, outputs: { y: false } },
            { inputs: { a: true, z: false }, outputs: { y: true } },
          ],
        },
      }),
    );
    expect(result.ok).toBe(false);
  });

  it('rejects non-boolean spec row values', () => {
    const result = parseSpecJson(
      JSON.stringify({
        format: 'circutroph-spec',
        version: 1,
        spec: {
          id: 's',
          inputs: ['a'],
          outputs: ['y'],
          truthTable: [
            { inputs: { a: 'yes' }, outputs: { y: false } },
            { inputs: { a: true }, outputs: { y: true } },
          ],
        },
      }),
    );
    expect(result.ok).toBe(false);
  });

  it('validates a spec without a truth table', () => {
    const ok = validateSpec({ id: 's', inputs: ['a'], outputs: ['y'] });
    expect(ok.valid).toBe(true);
    const dup = validateSpec({ id: 's', inputs: ['a', 'a'], outputs: ['y'] });
    expect(dup.valid).toBe(false);
  });
});
