import {
  generateTruthTable,
  parseCircuitJson,
  parseSpecJson,
  simulateCircuit,
  validateCircuit,
  validateSpec,
  type Circuit,
} from '../../src/engine';

function wire(input = 'a', output = 'y'): Circuit {
  return {
    id: 'wire',
    inputs: [{ id: input }],
    gates: [],
    outputs: [{ id: output, source: input }],
    connections: [],
  };
}

function circuitJson(circuit: unknown): string {
  return JSON.stringify({ format: 'circutroph-circuit', version: 1, circuit });
}

function specJson(spec: unknown): string {
  return JSON.stringify({ format: 'circutroph-spec', version: 1, spec });
}

function wideCircuit(width: number): Circuit {
  return { ...wire(), inputs: Array.from({ length: width }, (_, i) => ({ id: i === 0 ? 'a' : `a${i}` })) };
}

describe('exhaustive truth-table bounds', () => {
  it.each([NaN, Infinity, 1.5, -1, 13, 31, 32])('rejects maxInputs = %s', (maxInputs) => {
    expect(generateTruthTable(wire(), { maxInputs })).toMatchObject({
      ok: false,
      issues: [{ code: 'invalid-input', subject: 'maxInputs' }],
    });
  });

  it.each([13, 31, 32])('rejects %s inputs for generation and complete specifications', (width) => {
    const circuit = wideCircuit(width);
    expect(generateTruthTable(circuit)).toMatchObject({ ok: false, issues: [{ subject: 'inputs' }] });
    expect(generateTruthTable(circuit, { maxInputs: width }).ok).toBe(false);
    const inputs = circuit.inputs.map(({ id }) => id);
    const spec = { id: 'wide', inputs, outputs: ['y'] };
    expect(validateSpec(spec).valid).toBe(true);
    expect(parseSpecJson(specJson({
      ...spec,
      truthTable: [{ inputs: Object.fromEntries(inputs.map((id) => [id, false])), outputs: { y: false } }],
    }))).toMatchObject({ ok: false, issues: [{ subject: 'truthTable' }] });
  });

  it('produces and validates all 4,096 vectors at the hard limit', () => {
    const circuit = wideCircuit(12);
    const result = generateTruthTable(circuit);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { inputIds, rows } = result.value;
    expect(rows).toHaveLength(4096);
    expect(rows[0]).toEqual({ inputs: Array<boolean>(12).fill(false), outputs: [false] });
    expect(rows[4095]).toEqual({ inputs: Array<boolean>(12).fill(true), outputs: [true] });
    expect(validateSpec({
      id: 'wide',
      inputs: inputIds,
      outputs: ['y'],
      truthTable: rows.map((row) => ({
        inputs: Object.fromEntries(inputIds.map((id, index) => [id, row.inputs[index]])),
        outputs: { y: row.outputs[0] },
      })),
    }).valid).toBe(true);
  });

  it('produces one empty vector with a zero limit and no inputs', () => {
    expect(generateTruthTable({ ...wire(), inputs: [], outputs: [] }, { maxInputs: 0 })).toEqual({
      ok: true,
      value: { inputIds: [], outputIds: [], rows: [{ inputs: [], outputs: [] }] },
    });
  });

  it('rejects duplicate spec vectors even at the expected row count', () => {
    const row = { inputs: { a: false }, outputs: { y: false } };
    expect(validateSpec({ id: 's', inputs: ['a'], outputs: ['y'], truthTable: [row, row] }).valid).toBe(false);
  });
});

describe('prototype-named signals', () => {
  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])('preserves %s in assignment, output and spec maps', (id) => {
    const output = simulateCircuit(wire('a', id), { a: true });
    expect(output.ok).toBe(true);
    if (output.ok) {
      expect(Object.hasOwn(output.value.values, id)).toBe(true);
      expect(output.value.values[id]).toBe(true);
    }

    const circuit = wire(id);
    const simulation = simulateCircuit(circuit, { [id]: true });
    expect(simulation.ok).toBe(true);
    if (simulation.ok) {
      expect(Object.hasOwn(simulation.value.nodeValues, id)).toBe(true);
      expect(simulation.value.nodeValues[id]).toBe(true);
    }
    const table = generateTruthTable(circuit);
    expect(table.ok).toBe(true);
    if (table.ok) expect(table.value.rows.map(({ outputs }) => outputs)).toEqual([[false], [true]]);
    const outputTable = generateTruthTable(wire('a', id));
    expect(outputTable.ok).toBe(true);
    if (outputTable.ok) expect(outputTable.value.rows.map(({ outputs }) => outputs)).toEqual([[false], [true]]);

    const row = (value: boolean) => ({ inputs: { [id]: value }, outputs: { [id]: value } });
    const parsed = parseSpecJson(specJson({
      id: 's', inputs: [id], outputs: [id], truthTable: [row(false), row(true)],
    }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(Object.hasOwn(parsed.value.truthTable?.[1]?.inputs ?? {}, id)).toBe(true);
      expect(parsed.value.truthTable?.[1]?.outputs[id]).toBe(true);
    }
  });

  it('rejects an undeclared own __proto__ key in assignments and parsed spec rows', () => {
    expect(simulateCircuit(wire(), { a: true, ['__proto__']: true }).ok).toBe(false);
    const spec = {
      id: 's', inputs: [], outputs: [],
      truthTable: [{ inputs: { ['__proto__']: true }, outputs: {} }],
    };
    expect(parseSpecJson(specJson(spec)).ok).toBe(false);
  });

  it('rejects inherited inputs, even when their values are boolean', () => {
    expect(simulateCircuit(wire(), Object.create({ a: true })).ok).toBe(false);
    expect(simulateCircuit(wire('constructor'), {}).ok).toBe(false);
  });
});

describe('malformed runtime definitions', () => {
  it.each([
    null, {}, { ...wire(), inputs: {} }, { ...wire(), gates: [null] },
    { ...wire(), outputs: [[]] }, { ...wire(), connections: [null] },
    { ...wire(), connections: [{ from: 'a', to: null }] },
    { ...wire(), name: 7 }, { ...wire(), name: { toString: null } },
    { ...wire(), description: false }, { ...wire(), inputs: [{ id: 'a', name: null }] },
    { ...wire(), outputs: [{ id: 'y', source: 'a', name: 2 }] },
    { ...wire(), gates: [{ id: 'g', type: 'NOT', label: false }] },
    { ...wire(), gates: [{ id: 'g', type: { toString: null } }] },
  ])('rejects malformed circuits through both entry points (%j)', (raw) => {
    expect(validateCircuit(raw)).toMatchObject({ valid: false, issues: expect.arrayContaining([expect.anything()]) });
    expect(parseCircuitJson(circuitJson(raw)).ok).toBe(false);
  });

  it.each([
    null, { id: 's' }, { id: 's', inputs: {}, outputs: [] },
    { id: 's', inputs: [true], outputs: [] },
    { id: 's', inputs: [], outputs: [], truthTable: [{}] },
    { id: 's', inputs: ['a'], outputs: [], truthTable: [{}, {}] },
    { id: 's', inputs: [], outputs: [], truthTable: [{ inputs: [], outputs: {} }] },
    { id: 's', inputs: [], outputs: [], truthTable: [null] },
    { id: 's', inputs: [], outputs: [], name: { toString: null } },
    { id: 's', inputs: [], outputs: [], description: 3 },
    { id: 's', inputs: [], outputs: [], targetCircuitId: 9 },
  ])('rejects malformed specs through both entry points (%j)', (raw) => {
    expect(validateSpec(raw).valid).toBe(false);
    expect(parseSpecJson(specJson(raw)).ok).toBe(false);
  });

  it.each([null, [], 'a', 1])('returns an invalid-input diagnostic for assignment %j', (assignment) => {
    const result = simulateCircuit(wire(), assignment as unknown as Record<string, boolean>);
    expect(result).toMatchObject({ ok: false, issues: [{ code: 'invalid-input' }] });
  });

  it('rejects object-valued envelope fields without coercion', () => {
    expect(parseCircuitJson('{"format":{"toString":null}}').ok).toBe(false);
    expect(parseSpecJson('{"format":"circutroph-spec","version":{"toString":null}}').ok).toBe(false);
  });

  it.each(['', '1bad', 'with space', 'has:colon'])('rejects circuit id %j consistently', (id) => {
    const circuit = { ...wire(), id };
    expect(validateCircuit(circuit)).toMatchObject({ valid: false, issues: [{ code: 'invalid-identifier' }] });
    expect(parseCircuitJson(circuitJson(circuit)).ok).toBe(false);
  });

  it('rejects output aliases that collide with an input or gate ID', () => {
    expect(validateCircuit(wire('a', 'a')).issues).toContainEqual(
      expect.objectContaining({ code: 'duplicate-identifier', subject: 'outputs[0]' }),
    );
    expect(validateCircuit({
      ...wire(),
      gates: [{ id: 'y', type: 'NOT' }],
      connections: [{ from: 'a', to: { gateId: 'y', port: 0 } }],
    }).issues).toContainEqual(expect.objectContaining({ code: 'duplicate-identifier', subject: 'outputs[0]' }));
  });
});
