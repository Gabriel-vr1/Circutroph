import { MAX_SEARCH_BUDGET, MAX_SYNTHESIS_DEPTH, MAX_SYNTHESIS_GATES, validateObjective } from '../../src/engine';
import type { Circuit } from '../../src/engine';
import {
  buildDemoLibrary,
  circuitTable,
  DEMO_FORMULAS,
  evaluateCircuit,
  expectedTable,
  loadDemoObjectives,
  parseDemoEnvelope,
  readDemoEnvelope,
} from './stage3-demo-support';
import { readFixture } from './fixtures';

const EXPECTED_IDS = [
  'parity3', 'xor-plus-primitive', 'two-fragments', 'full-adder-two-output',
  'half-adder-two-output', 'budget-limited', 'unsuccessful-bounded', 'primitive-only-parity3',
];

describe('stage 3 demo file', () => {
  it('loads every demonstration objective with a library and an expectation', () => {
    const demos = loadDemoObjectives();
    expect(demos.map((demo) => demo.id)).toEqual(EXPECTED_IDS);
    const byId = Object.fromEntries(demos.map((demo) => [demo.id, demo]));
    expect(byId['parity3']?.expected).toMatchObject({ outcome: 'success', recoveryRequirement: 'satisfied' });
    expect(byId['budget-limited']?.expected).toMatchObject({ outcome: 'budget-exhausted', recoveryRequirement: 'unmet' });
    expect(byId['unsuccessful-bounded']?.expected).toMatchObject({ outcome: 'unsuccessful', recoveryRequirement: 'unmet' });
    expect(byId['primitive-only-parity3']).toMatchObject({
      libraryKind: 'empty',
      expected: { outcome: 'success', recoveryRequirement: 'not-required' },
      objective: { mode: 'primitive-only' },
    });
    expect(byId['primitive-only-parity3']?.objective.library.listAll()).toEqual([]);
    // Multi-output objectives have at least two named outputs.
    expect(byId['full-adder-two-output']?.objective.outputs).toEqual(['sum', 'cout']);
    expect(byId['half-adder-two-output']?.objective.outputs).toEqual(['sum', 'carry']);
    // The recovery-dependent library selections hold exactly the intended fragments.
    expect(byId['parity3']?.objective.library.listAll().map((f) => f.circuit.gates.length)).toEqual([4]);
    expect(byId['full-adder-two-output']?.objective.library.listAll().map((f) => f.circuit.gates.length)).toEqual([1]);
    for (const demo of demos) expect(demo.description.length).toBeGreaterThan(20);
  });

  it('gives every objective a valid, in-cap synthesis request', () => {
    for (const demo of loadDemoObjectives()) {
      const verdict = validateObjective(demo.objective);
      expect({ id: demo.id, issues: verdict.issues }).toEqual({ id: demo.id, issues: [] });
      expect(demo.objective.maxGates).toBeLessThanOrEqual(MAX_SYNTHESIS_GATES);
      expect(demo.objective.maxDepth).toBeLessThanOrEqual(MAX_SYNTHESIS_DEPTH);
      expect(demo.objective.searchBudget).toBeLessThanOrEqual(MAX_SEARCH_BUDGET);
    }
  });

  it('stores truth tables equal to independently computed tables', () => {
    const specs = readDemoEnvelope();
    expect(specs.map((spec) => spec.id)).toEqual(Object.keys(DEMO_FORMULAS));
    for (const spec of specs) {
      const formula = DEMO_FORMULAS[spec.id];
      if (formula === undefined) throw new Error(`no formula for ${spec.id}`);
      expect(spec.inputs).toEqual(formula.inputs);
      expect(spec.outputs).toEqual(Object.keys(formula.outputs));
      expect(spec.truthTable).toHaveLength(2 ** spec.inputs.length);
      expect({ id: spec.id, table: spec.truthTable }).toEqual({ id: spec.id, table: expectedTable(formula.inputs, formula.outputs) });
    }
  });

  it('matches hand-checked reference rows', () => {
    const table = (id: string) => readDemoEnvelope().find((spec) => spec.id === id)!.truthTable;
    // parity3 row 7 (a=b=c=1): three ones -> odd -> true; row 3 (0,1,1): two ones -> false.
    expect(table('parity3')[7]?.outputs).toEqual({ parity: true });
    expect(table('parity3')[3]?.outputs).toEqual({ parity: false });
    // Full adder 1 + 1 + 1 = binary 11; 1 + 1 + 0 = binary 10; 0 + 0 + 1 = binary 01.
    const adder = table('full-adder-two-output');
    expect(adder[7]?.outputs).toEqual({ sum: true, cout: true });
    expect(adder[6]?.outputs).toEqual({ sum: false, cout: true });
    expect(adder[1]?.outputs).toEqual({ sum: true, cout: false });
    // (a XOR b) AND c: only rows 101 and 011 are true.
    const rowsTrue = table('xor-plus-primitive').map((row, index) => (row.outputs['out'] === true ? index : -1)).filter((i) => i >= 0);
    expect(rowsTrue).toEqual([3, 5]);
    // Five-input parity: 32 rows, row 31 (five ones) true, row 30 (four ones) false.
    expect(table('budget-limited')).toHaveLength(32);
    expect(table('budget-limited')[31]?.outputs).toEqual({ parity: true });
    expect(table('budget-limited')[30]?.outputs).toEqual({ parity: false });
  });

  it('rejects malformed envelopes strictly', () => {
    const good = JSON.parse(readFixture('synthesis-demo.json')) as { objectives: Record<string, unknown>[] };
    const clone = (): typeof good => JSON.parse(JSON.stringify(good)) as typeof good;
    const mutations: ((doc: typeof good) => void)[] = [
      (doc) => { Object.assign(doc, { format: 'other' }); },
      (doc) => { Object.assign(doc, { version: 2 }); },
      (doc) => { Object.assign(doc, { extra: true }); },
      (doc) => { Object.assign(doc, { objectives: [] }); },
      (doc) => { Object.assign(doc.objectives[0]!, { library: 'mystery' }); },
      (doc) => { Object.assign(doc.objectives[0]!, { mode: 'free-for-all' }); },
      (doc) => { Object.assign(doc.objectives[0]!, { maxGates: '5' }); },
      (doc) => { Object.assign(doc.objectives[0]!, { maxDepth: 1.5 }); },
      (doc) => { Object.assign(doc.objectives[0]!, { surplus: 1 }); },
      (doc) => { delete doc.objectives[0]!['expected']; },
      (doc) => { Object.assign(doc.objectives[0]!, { expected: { outcome: 'invalid', recoveryRequirement: 'unmet', note: 'x' } }); },
      (doc) => { Object.assign(doc.objectives[0]!, { expected: { outcome: 'success', recoveryRequirement: 'unmet' } }); },
      (doc) => { Object.assign(doc.objectives[1]!, { id: 'parity3' }); },
      (doc) => { Object.assign(doc.objectives[0]!, { truthTable: [{ inputs: { a: 0, b: 0, c: 0 }, outputs: { parity: false } }] }); },
      (doc) => { Object.assign(doc.objectives[0]!, { truthTable: [{ inputs: { a: false }, outputs: { parity: false } }] }); },
    ];
    expect(() => parseDemoEnvelope(JSON.stringify(good))).not.toThrow();
    for (const mutate of mutations) {
      const doc = clone();
      mutate(doc);
      expect(() => parseDemoEnvelope(JSON.stringify(doc))).toThrow(/synthesis-demo:/);
    }
    expect(() => parseDemoEnvelope('{')).toThrow(/not valid JSON/);
    expect(() => parseDemoEnvelope('[]')).toThrow(/must be an object/);
  });
});

describe('stage 3 demo recovery library', () => {
  it('recovers the verified four-gate XOR from the rejected mixed-fragment source', () => {
    const { library, analyses, extractionReports } = buildDemoLibrary({ only: 'xor4' });
    expect(analyses.map((analysis) => analysis.circuitId)).toEqual([
      'mixed-fragment-source', 'wrong-carry-adder', 'broken-adder', 'contextual-reject',
    ]);
    expect(analyses.map((analysis) => analysis.outcome)).toEqual([
      'functionally-incorrect', 'functionally-incorrect', 'functionally-incorrect', 'contextually-rejected',
    ]);
    expect(extractionReports.map((report) => report.fragments.length)).toEqual([13, 2, 2, 8]);

    const entries = library.listAll();
    expect(entries).toHaveLength(1);
    const xor = entries[0]!;
    expect(xor.circuit.gates).toHaveLength(4);
    expect(xor.circuit.inputs).toHaveLength(2);
    expect(xor.signature).toBe('2:0110');
    expect(xor.rootGateId).toBe('xor-core');
    expect(xor.provenance).toHaveLength(1);
    expect(xor.provenance[0]).toMatchObject({
      sourceCircuitId: 'mixed-fragment-source',
      outputRootId: 'xor-core',
      originalGateIds: ['any', 'both', 'not-both', 'xor-core'],
      recoveryEvidence: { analysisId: analyses[0]!.analysisId, basis: 'functional-failure' },
    });
    // Independent check that the recovered structure really is XOR.
    for (const a of [false, true]) {
      for (const b of [false, true]) {
        expect(Object.values(evaluateCircuit(xor.circuit, { a, b }))).toEqual([a !== b]);
      }
    }
  });

  it('recovers the single-gate XOR from the rejected wrong-carry adder', () => {
    const { library } = buildDemoLibrary({ only: 'xor1' });
    const entries = library.listAll();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ signature: '2:0110', rootGateId: 'sum-xor' });
    expect(entries[0]!.circuit.gates).toHaveLength(1);
    expect(entries[0]!.provenance.map((origin) => origin.sourceCircuitId)).toEqual(['wrong-carry-adder']);
  });

  it('builds the full recovery library from all four rejected designs', () => {
    const { library } = buildDemoLibrary();
    const entries = library.listAll();
    expect(entries).toHaveLength(17);
    const xors = entries.filter((fragment) => fragment.signature === '2:0110');
    expect(xors.map((fragment) => fragment.circuit.gates.length).sort()).toEqual([1, 4]);
    const sources = new Set(entries.flatMap((fragment) => fragment.provenance.map((origin) => origin.sourceCircuitId)));
    expect([...sources].sort()).toEqual(['broken-adder', 'contextual-reject', 'mixed-fragment-source', 'wrong-carry-adder']);
  });
});

describe('independent truth-table oracle', () => {
  const xorCircuit: Circuit = {
    id: 'oracle-check',
    inputs: [{ id: 'a' }, { id: 'b' }],
    gates: [{ id: 'g0', type: 'NAND' }, { id: 'g1', type: 'OR' }, { id: 'g2', type: 'AND' }],
    outputs: [{ id: 'out', source: 'g2' }],
    connections: [
      { from: 'a', to: { gateId: 'g0', port: 0 } }, { from: 'b', to: { gateId: 'g0', port: 1 } },
      { from: 'a', to: { gateId: 'g1', port: 0 } }, { from: 'b', to: { gateId: 'g1', port: 1 } },
      { from: 'g0', to: { gateId: 'g2', port: 0 } }, { from: 'g1', to: { gateId: 'g2', port: 1 } },
    ],
  };

  it('orders rows with the first input as the most significant bit', () => {
    const rows = expectedTable(['a', 'b'], { out: (v) => v.a === true });
    expect(rows.map((row) => row.inputs)).toEqual([
      { a: false, b: false }, { a: false, b: true }, { a: true, b: false }, { a: true, b: true },
    ]);
    expect(rows.map((row) => row.outputs['out'])).toEqual([false, false, true, true]);
  });

  it('evaluates circuits without the engine and detects wrong circuits', () => {
    const table = circuitTable(xorCircuit, ['a', 'b'], ['out']);
    expect(table).toEqual(expectedTable(['a', 'b'], { out: (v) => v.a !== v.b }));
    const wrong: Circuit = { ...xorCircuit, gates: xorCircuit.gates.map((g) => (g.id === 'g1' ? { ...g, type: 'AND' as const } : g)) };
    expect(circuitTable(wrong, ['a', 'b'], ['out'])).not.toEqual(table);
    expect(() => evaluateCircuit({ ...xorCircuit, connections: xorCircuit.connections.slice(1) }, { a: true, b: true }))
      .toThrow(/no driver/);
  });
});
