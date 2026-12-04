import { describe, expect, it } from 'vitest';
import {
  analyzeAgainstSpec,
  calculateMetrics,
  evidenceFromAnalysis,
  extractFragments,
  FragmentLibrary,
  generateTruthTable,
  runSearch,
  synthesize,
  TraceBuilder,
  validateObjective,
} from '../../src/engine';
import type { SpecTruthTableRow, SynthesisMode, SynthesisObjective, SynthesisResult } from '../../src/engine';
import { loadCircuit, loadSpec, unwrap } from './fixtures';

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
      outputs: Object.fromEntries(Object.entries(columns).map(([id, text]) => [id, text[r] === '1'])),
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

/** Library recovered from the rejected mixed-fragment source (contains the 4-gate XOR). */
function recoveredLibrary(): FragmentLibrary {
  const source = loadCircuit('mixed-fragment-source.json');
  const analysis = analyzeAgainstSpec(source, loadSpec('mixed-fragment-source.spec.json'));
  const recoveryEvidence = unwrap(evidenceFromAnalysis(analysis));
  const extraction = unwrap(extractFragments(source, { recoveryEvidence }));
  const library = new FragmentLibrary();
  for (const fragment of extraction.fragments) unwrap(library.addFragment(fragment));
  return library;
}

/** A library holding only the four-gate XOR fragment. */
function xorOnlyLibrary(): FragmentLibrary {
  const full = recoveredLibrary();
  const xor = full.findBySignature('2:0110', 2).find((fragment) => fragment.circuit.gates.length === 4);
  if (xor === undefined) throw new Error('expected the recovered XOR fragment');
  const library = new FragmentLibrary();
  unwrap(library.addFragment(xor));
  return library;
}

const XOR2 = { out: '0110' };
const PARITY3 = { parity: '01101001' };

describe('synthesize: invalid objectives', () => {
  it('returns outcome invalid with issues, one rejection entry, zero statistics and no circuit', () => {
    const result = synthesize({ ...makeObjective(['a', 'b'], XOR2), maxGates: 0 });
    expect(result.outcome).toBe('invalid');
    expect(result.issues?.length).toBeGreaterThan(0);
    expect(result.issues?.some((issue) => issue.subject === 'maxGates')).toBe(true);
    expect(result.recoveryRequirement).toBe('not-required');
    expect(result.candidates).toEqual([]);
    expect(Object.hasOwn(result, 'circuit')).toBe(false);
    expect(result.trace.entries).toHaveLength(1);
    expect(result.trace.entries[0]).toMatchObject({ type: 'objective-rejected' });
    expect(result.trace.terminationReason).toBe('invalid');
    expect(result.statistics).toEqual({
      candidatesEvaluated: 0,
      fragmentsConsidered: 0,
      searchEffortExpended: 0,
      budgetRemaining: 0,
      rejectedCandidates: 0,
    });
  });

  it('never throws on non-object or hostile input', () => {
    const hostile = new Proxy({}, {
      getOwnPropertyDescriptor() { throw new Error('trap'); },
      has() { throw new Error('trap'); },
      get() { throw new Error('trap'); },
    });
    for (const input of [undefined, null, 42, 'objective', [], () => 1, hostile]) {
      const result = synthesize(input);
      expect(result.outcome).toBe('invalid');
      expect(result.issues?.length).toBeGreaterThan(0);
    }
  });

  it('rejects an output id equal to an input id, naming outputs[i]', () => {
    const objective = makeObjective(['a', 'b'], { a: '0110' });
    const validation = validateObjective(objective);
    expect(validation.valid).toBe(false);
    expect(validation.issues).toContainEqual(expect.objectContaining({
      code: 'duplicate-identifier',
      subject: 'outputs[0]',
    }));
    const result = synthesize(objective);
    expect(result.outcome).toBe('invalid');
    expect(result.issues).toContainEqual(expect.objectContaining({ subject: 'outputs[0]' }));
  });

  it('reports the index of the colliding output only', () => {
    const objective = makeObjective(['a', 'b'], { s: '0110', b: '0001' });
    const subjects = validateObjective(objective).issues.map((issue) => issue.subject);
    expect(subjects).toEqual(['outputs[1]']);
  });

  it('reports an unexpected exception on a valid objective as a labelled invalid result', () => {
    const library = new FragmentLibrary();
    library.listAll = () => { throw new Error('boom'); };
    const result = synthesize(makeObjective(['a', 'b'], XOR2, { library, mode: 'recovery-dependent' }));
    expect(result.outcome).toBe('invalid');
    expect(result.issues).toEqual([{ code: 'invalid-input', message: 'internal error: boom' }]);
    expect(result.trace.entries).toHaveLength(1);
  });
});

describe('synthesize: primitive-only success', () => {
  it('builds a two-input XOR verified independently against a hand-written table', () => {
    const objective = makeObjective(['a', 'b'], XOR2);
    const result = synthesize(objective);
    expect(result.outcome).toBe('success');
    expect(result.recoveryRequirement).toBe('not-required');
    expect(result.issues).toBeUndefined();
    const circuit = result.circuit;
    if (circuit === undefined) throw new Error('expected a circuit');

    // Independent check: generateTruthTable against rows written out by hand.
    const table = unwrap(generateTruthTable(circuit));
    expect(table.inputIds).toEqual(['a', 'b']);
    expect(table.outputIds).toEqual(['out']);
    expect(table.rows.map((row) => row.outputs[0])).toEqual([false, true, true, false]);

    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.candidates[0]?.circuit).toBe(circuit);
    expect(result.candidates[0]?.gateCount).toBe(1);
    expect(result.candidates[0]?.depth).toBe(1);
    expect(result.candidates[0]?.fragmentInstances).toEqual([]);
  });

  it('builds a three-input parity with two gates (hand-written table)', () => {
    const result = synthesize(makeObjective(['a', 'b', 'c'], PARITY3));
    expect(result.outcome).toBe('success');
    const circuit = result.circuit;
    if (circuit === undefined) throw new Error('expected a circuit');
    const table = unwrap(generateTruthTable(circuit));
    const expected = [false, true, true, false, true, false, false, true];
    expect(table.rows.map((row) => row.outputs[0])).toEqual(expected);
    expect(circuit.gates).toHaveLength(2);
  });

  it('emits success and search-complete entries for the best candidate', () => {
    const result = synthesize(makeObjective(['a', 'b'], XOR2));
    expect(result.outcome).toBe('success');
    const types = result.trace.entries.map((entry) => entry.type);
    expect(types[0]).toBe('objective-accepted');
    expect(types).toContain('search-terminated');
    expect(types).toContain('search-complete');
    expect(result.trace.entries.filter((entry) => entry.type === 'success')).toEqual([
      { type: 'success', gateCount: 1, depth: 1 },
    ]);
  });
});

describe('synthesize: recovery-dependent mode', () => {
  it('with an empty library is unsuccessful, recovery unmet, with no circuit and no fallback', () => {
    const result = synthesize(makeObjective(['a', 'b'], XOR2, { mode: 'recovery-dependent' }));
    expect(result.outcome).toBe('unsuccessful');
    expect(result.recoveryRequirement).toBe('unmet');
    expect(Object.hasOwn(result, 'circuit')).toBe(false);
    expect(result.candidates).toEqual([]);
    expect(result.trace.terminationReason).toMatch(/^recovery-unmet: .*no usable recovered fragment/);
  });

  it('succeeds with recovered material that is functional and traceable', () => {
    const library = xorOnlyLibrary();
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, { mode: 'recovery-dependent', library });
    const result = synthesize(objective);
    expect(result.outcome).toBe('success');
    expect(result.recoveryRequirement).toBe('satisfied');
    const circuit = result.circuit;
    if (circuit === undefined) throw new Error('expected a circuit');
    const table = unwrap(generateTruthTable(circuit));
    expect(table.rows.map((row) => row.outputs[0])).toEqual([false, true, true, false, true, false, false, true]);

    const best = result.candidates[0];
    expect(best?.circuit).toBe(circuit);
    const instances = best?.fragmentInstances ?? [];
    expect(instances.length).toBeGreaterThan(0);
    const gateIds = new Set(circuit.gates.map((gate) => gate.id));
    for (const instance of instances) {
      expect(instance.contributesToOutputs).toEqual(['parity']);
      expect(instance.provenance.sourceCircuitId).toBe('mixed-fragment-source');
      for (const mapped of Object.values(instance.gateMapping)) expect(gateIds.has(mapped)).toBe(true);
    }
    expect(result.statistics.fragmentsConsidered).toBeGreaterThan(0);
    expect(result.trace.terminationReason).toMatch(/^success: .*recovered fragment/);
  });

  it('never returns a primitive-only circuit when recovered material cannot help', () => {
    // maxGates 2 is too small for the 4-gate fragment; a 2-gate primitive solution exists.
    const library = xorOnlyLibrary();
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, { mode: 'recovery-dependent', library, maxGates: 2 });
    const result = synthesize(objective);
    expect(result.outcome).toBe('unsuccessful');
    expect(result.recoveryRequirement).toBe('unmet');
    expect(Object.hasOwn(result, 'circuit')).toBe(false);
    expect(result.candidates).toEqual([]);
    expect(result.trace.terminationReason).toMatch(/^recovery-unmet: /);
  });
});

describe('synthesize: limits and termination reasons', () => {
  it('reports budget-exhausted for a budget too small for the objective', () => {
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, { searchBudget: 1 });
    const result = synthesize(objective);
    expect(result.outcome).toBe('budget-exhausted');
    expect(result.recoveryRequirement).toBe('not-required');
    expect(Object.hasOwn(result, 'circuit')).toBe(false);
    expect(result.candidates).toEqual([]);
    const effort = result.statistics.searchEffortExpended;
    expect(effort).toBeLessThanOrEqual(1);
    expect(result.trace.terminationReason).toBe(`budget-exhausted after effort ${effort} of 1`);
    expect(result.trace.entries).toContainEqual({ type: 'budget-exhausted', effort });
    expect(result.trace.entries.some((entry) => entry.type === 'success')).toBe(false);
  });

  it('reports exhausted-search-space with the bounds and a no-proof caveat', () => {
    const result = synthesize(makeObjective(['a', 'b', 'c'], PARITY3, { maxGates: 1 }));
    expect(result.outcome).toBe('unsuccessful');
    expect(result.recoveryRequirement).toBe('not-required');
    expect(Object.hasOwn(result, 'circuit')).toBe(false);
    expect(result.trace.terminationReason).toBe(
      'exhausted-search-space within maxGates=1, maxDepth=8; this is not proof that no solution exists',
    );
    const lastTypes = result.trace.entries.map((entry) => entry.type);
    expect(lastTypes).toContain('search-complete');
    expect(result.trace.entries).toContainEqual({ type: 'search-complete', candidatesFound: 0 });
  });

  it('uses the success termination reason with counts and effort', () => {
    const result = synthesize(makeObjective(['a', 'b'], XOR2));
    expect(result.outcome).toBe('success');
    const effort = result.statistics.searchEffortExpended;
    expect(result.trace.terminationReason).toBe(
      `success: ${result.candidates.length} verified candidate(s); best has 1 gate(s) and depth 1; effort ${effort} of 100000`,
    );
  });
});

describe('synthesize: statistics', () => {
  it('match the search effort, the budget, and the recorded trace entries', () => {
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, { searchBudget: 500 });
    const result = synthesize(objective);
    expect(result.outcome).toBe('success');

    const reference = runSearch(objective, new TraceBuilder());
    expect(result.statistics.searchEffortExpended).toBe(reference.effort);
    expect(result.statistics.budgetRemaining).toBe(500 - reference.effort);

    const evaluated = result.trace.entries.filter((entry) => entry.type === 'candidate-evaluated');
    expect(result.trace.droppedEntries).toBeUndefined();
    expect(result.statistics.candidatesEvaluated).toBe(evaluated.length);
    const rejected = evaluated.filter((entry) => entry.type === 'candidate-evaluated' && !entry.correct);
    expect(result.statistics.rejectedCandidates).toBe(rejected.length);
    expect(result.statistics.fragmentsConsidered).toBe(0);
  });

  it('count considered fragments in recovery-dependent mode', () => {
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, {
      mode: 'recovery-dependent',
      library: xorOnlyLibrary(),
    });
    const result = synthesize(objective);
    expect(result.outcome).toBe('success');
    const considered = result.trace.entries.filter((entry) => entry.type === 'fragment-considered').length;
    expect(result.trace.droppedEntries).toBeUndefined();
    expect(result.statistics.fragmentsConsidered).toBe(considered);
    expect(result.statistics.searchEffortExpended).toBe(runSearch(objective, new TraceBuilder()).effort);
  });
});

describe('synthesize: determinism and immutability', () => {
  it('gives identical results for repeated runs', () => {
    const run = (): string => JSON.stringify(synthesize(makeObjective(['a', 'b', 'c'], PARITY3)));
    expect(run()).toBe(run());

    const library = xorOnlyLibrary();
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, { mode: 'recovery-dependent', library });
    expect(JSON.stringify(synthesize(objective))).toBe(JSON.stringify(synthesize(objective)));
  });

  it('does not modify the objective or the library', () => {
    const library = recoveredLibrary();
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, { mode: 'recovery-dependent', library });
    const libraryBefore = library.serialize();
    const objectiveBefore = JSON.stringify({ ...objective, library: undefined });

    // A deeply frozen objective would throw on any mutation attempt (ES modules are strict).
    for (const row of objective.truthTable) {
      Object.freeze(row.inputs);
      Object.freeze(row.outputs);
      Object.freeze(row);
    }
    Object.freeze(objective.truthTable);
    Object.freeze(objective.inputs);
    Object.freeze(objective.outputs);
    Object.freeze(objective);

    const result: SynthesisResult = synthesize(objective);
    expect(result.outcome).toBe('success');
    expect(library.serialize()).toBe(libraryBefore);
    expect(JSON.stringify({ ...objective, library: undefined })).toBe(objectiveBefore);
  });
});

describe('synthesize: candidate metrics, ranking and provenance consistency', () => {
  it('reports gate count and depth that match calculateMetrics, ranked best first, for every candidate', () => {
    const objectives = [
      makeObjective(['a', 'b', 'c'], PARITY3),
      makeObjective(['a', 'b', 'c'], PARITY3, { mode: 'recovery-dependent', library: recoveredLibrary() }),
      makeObjective(['a', 'b'], { x: '0110', y: '0001' }),
    ];
    for (const objective of objectives) {
      const result = synthesize(objective);
      expect(result.outcome).toBe('success');
      expect(result.candidates.length).toBeGreaterThan(0);
      let previous: [number, number] = [0, 0];
      for (const candidate of result.candidates) {
        const metrics = unwrap(calculateMetrics(candidate.circuit));
        expect(candidate.gateCount).toBe(metrics.gateCount);
        expect(candidate.depth).toBe(metrics.depth);
        expect(candidate.gateCount).toBe(candidate.circuit.gates.length);
        const key: [number, number] = [candidate.gateCount, candidate.depth];
        expect(key[0] > previous[0] || (key[0] === previous[0] && key[1] >= previous[1])).toBe(true);
        previous = key;
      }
      expect(result.circuit).toBe(result.candidates[0]?.circuit);
    }
  });

  it('keeps every reported fragment instance consistent with the final circuit and the library', () => {
    const library = recoveredLibrary();
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, { mode: 'recovery-dependent', library });
    const result = synthesize(objective);
    expect(result.outcome).toBe('success');
    for (const candidate of result.candidates) {
      const types = new Map(candidate.circuit.gates.map((gate) => [gate.id, gate.type]));
      const signals = new Set([...candidate.circuit.inputs.map((input) => input.id), ...types.keys()]);
      const claimed = new Set<string>();
      expect(candidate.fragmentInstances.length).toBeGreaterThan(0);
      for (const instance of candidate.fragmentInstances) {
        const fragment = library.getById(instance.fragmentId);
        if (fragment === undefined) throw new Error('instance refers to a fragment missing from the library');
        expect(Object.keys(instance.gateMapping).sort()).toEqual(fragment.circuit.gates.map((gate) => gate.id).sort());
        for (const original of fragment.circuit.gates) {
          const mapped = instance.gateMapping[original.id] as string;
          expect(types.get(mapped)).toBe(original.type);
          expect(claimed.has(mapped)).toBe(false);
          claimed.add(mapped);
        }
        expect(Object.keys(instance.boundaryMapping).sort()).toEqual(fragment.circuit.inputs.map((input) => input.id).sort());
        for (const signal of Object.values(instance.boundaryMapping)) expect(signals.has(signal)).toBe(true);
        expect(instance.outputSignal).toBe(instance.gateMapping[fragment.rootGateId]);
        expect(instance.contributesToOutputs.length).toBeGreaterThan(0);
        for (const name of instance.contributesToOutputs) expect(objective.outputs).toContain(name);
      }
      // Gates outside every instance are plain primitives; nothing is claimed twice or missing.
      expect(claimed.size).toBeLessThanOrEqual(candidate.circuit.gates.length);
    }
  });

  it('does not report a fragment instance that was created during the search but pruned from the result', () => {
    // out = (a XOR b) AND c. The search instantiates the XOR fragment on several operand pairs;
    // only the one feeding the output may appear in the reported provenance.
    const library = xorOnlyLibrary();
    const objective = makeObjective(['a', 'b', 'c'], { out: '00010100' }, { mode: 'recovery-dependent', library });
    const result = synthesize(objective);
    expect(result.outcome).toBe('success');
    const instantiated = result.trace.entries.filter((entry) => entry.type === 'fragment-instantiated').length;
    expect(result.trace.droppedEntries).toBeUndefined();
    const best = result.candidates[0];
    expect(best?.fragmentInstances).toHaveLength(1);
    expect(instantiated).toBeGreaterThan(best?.fragmentInstances.length ?? 0);
    // Every gate of the final circuit belongs to the single reported instance or is the primitive AND.
    const mapped = new Set(Object.values(best?.fragmentInstances[0]?.gateMapping ?? {}));
    const extra = (best?.circuit.gates ?? []).filter((gate) => !mapped.has(gate.id));
    expect(extra.map((gate) => gate.type)).toEqual(['AND']);
    expect(best?.gateCount).toBe(5);
  });
});

describe('synthesize: recovery-dependent versus primitive-only on the same objective', () => {
  it('primitive-only is never larger; recovery-dependent always contains a contributing instance', () => {
    const library = xorOnlyLibrary();
    const columns = PARITY3;
    const primitive = synthesize(makeObjective(['a', 'b', 'c'], columns, { library, mode: 'primitive-only' }));
    const recovery = synthesize(makeObjective(['a', 'b', 'c'], columns, { library, mode: 'recovery-dependent' }));
    expect(primitive.outcome).toBe('success');
    expect(recovery.outcome).toBe('success');
    expect(primitive.candidates.every((candidate) => candidate.fragmentInstances.length === 0)).toBe(true);
    expect(primitive.candidates[0]?.gateCount).toBe(2);
    expect(primitive.candidates[0]?.gateCount).toBeLessThanOrEqual(recovery.candidates[0]?.gateCount ?? 0);
    for (const candidate of recovery.candidates) {
      expect(candidate.fragmentInstances.some((instance) => instance.contributesToOutputs.length > 0)).toBe(true);
    }
    expect(primitive.recoveryRequirement).toBe('not-required');
    expect(recovery.recoveryRequirement).toBe('satisfied');
  });
});

describe('synthesize: multi-output with a direct input tap', () => {
  it('lets one output tap an input while another is computed', () => {
    const objective = makeObjective(['a', 'b'], { x: '0110', y: '0011' });
    const result = synthesize(objective);
    expect(result.outcome).toBe('success');
    const circuit = result.circuit;
    if (circuit === undefined) throw new Error('expected a circuit');
    expect(circuit.outputs.find((output) => output.id === 'y')?.source).toBe('a');
    expect(circuit.gates).toHaveLength(1);
    const table = unwrap(generateTruthTable(circuit));
    expect(table.outputIds).toEqual(['x', 'y']);
    expect(table.rows.map((row) => row.outputs)).toEqual([[false, false], [true, false], [true, true], [false, true]]);
  });

  it('keeps the tapped output working when the other output needs recovered material', () => {
    const objective = makeObjective(['a', 'b'], { x: '0110', y: '0011' }, {
      mode: 'recovery-dependent',
      library: xorOnlyLibrary(),
      maxGates: 4,
    });
    const result = synthesize(objective);
    expect(result.outcome).toBe('success');
    const best = result.candidates[0];
    expect(best?.fragmentInstances[0]?.contributesToOutputs).toEqual(['x']);
    expect(best?.circuit.outputs.find((output) => output.id === 'y')?.source).toBe('a');
    const table = unwrap(generateTruthTable(best?.circuit as NonNullable<typeof best>['circuit']));
    expect(table.rows.map((row) => row.outputs)).toEqual([[false, false], [true, false], [true, true], [false, true]]);
  });
});

describe('synthesize: result isolation', () => {
  it('lets callers mutate a returned result without affecting the library or a later run', () => {
    const library = xorOnlyLibrary();
    const libraryBefore = library.serialize();
    const objective = makeObjective(['a', 'b', 'c'], PARITY3, { mode: 'recovery-dependent', library });
    const first = synthesize(objective);
    const snapshot = JSON.stringify(first);

    // A result may be frozen (mutation throws) or plain; either way nothing shared may change.
    const attempts: (() => void)[] = [
      () => { (first.candidates as unknown[]).length = 0; },
      () => { (first.circuit?.gates as unknown[] | undefined)?.splice(0, 1); },
      () => { (first.candidates[0]?.fragmentInstances[0]?.gateMapping as Record<string, string>)['xor-core'] = 'tampered'; },
      () => { (first.trace.entries as unknown[]).length = 0; },
    ];
    for (const attempt of attempts) {
      try { attempt(); } catch { /* frozen result */ }
    }

    expect(library.serialize()).toBe(libraryBefore);
    expect(JSON.stringify(synthesize(objective))).toBe(snapshot);
  });

  it('accepts a deeply frozen objective (library excluded) and synthesizes it', () => {
    const objective = makeObjective(['a', 'b'], XOR2);
    const frozen = Object.freeze({
      ...objective,
      inputs: Object.freeze([...objective.inputs]),
      outputs: Object.freeze([...objective.outputs]),
      truthTable: Object.freeze(objective.truthTable.map((row) => Object.freeze({
        inputs: Object.freeze({ ...row.inputs }),
        outputs: Object.freeze({ ...row.outputs }),
      }))),
    });
    const result = synthesize(frozen);
    expect(result.outcome).toBe('success');
    expect(result.circuit?.gates).toHaveLength(1);
  });
});
