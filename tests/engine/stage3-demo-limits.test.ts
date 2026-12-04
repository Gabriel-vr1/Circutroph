/**
 * Stage 3 demonstration of limits (task 6.6, requirements 3, 4, 7, 8.7).
 *
 * Everything runs through the REAL pipeline: libraries come from the Stage 2
 * extraction of the rejected fixtures (`buildDemoLibraries`), objectives from
 * `data/synthesis-demo.json`, and results from `synthesize`. Circuits are
 * checked with the plain-JS oracle in `stage3-demo-support`, never with the
 * engine's own evaluator.
 *
 * Trace note: after the search records its `search-terminated` entry,
 * `executeSynthesis` appends `search-complete` (and, for budget exhaustion,
 * `budget-exhausted`). So `search-terminated` is the FIRST terminal entry and
 * the retained terminal entries are asserted as a sequence.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_TRACE_ENTRIES,
  FragmentLibrary,
  MAX_TRACE_ENTRIES_LIMIT,
  runSearch,
  synthesize,
  TraceBuilder,
} from '../../src/engine';
import type {
  Fragment,
  SpecTruthTableRow,
  SynthesisObjective,
  SynthesisResult,
  TraceEntry,
} from '../../src/engine';
import {
  buildDemoLibraries,
  circuitTable,
  DEMO_FORMULAS,
  evaluateCircuit,
  expectedTable,
  loadDemoObjectives,
} from './stage3-demo-support';
import type { DemoLibraries, DemoObjective } from './stage3-demo-support';
import { unwrap } from './fixtures';

// ---------------------------------------------------------------------------
// Shared setup
// ---------------------------------------------------------------------------

let libraries: DemoLibraries;
let demos: ReadonlyMap<string, DemoObjective>;

beforeAll(() => {
  libraries = buildDemoLibraries();
  demos = new Map(loadDemoObjectives(libraries).map((demo) => [demo.id, demo]));
});

function demo(id: string): DemoObjective {
  const found = demos.get(id);
  if (found === undefined) throw new Error(`demo objective '${id}' is missing from data/synthesis-demo.json`);
  return found;
}

const TERMINAL_TYPES: readonly TraceEntry['type'][] = ['success', 'budget-exhausted', 'search-complete', 'search-terminated'];

function terminalEntries(result: SynthesisResult): TraceEntry[] {
  return result.trace.entries.filter((entry) => TERMINAL_TYPES.includes(entry.type));
}

function entriesOfType<T extends TraceEntry['type']>(result: SynthesisResult, type: T): Extract<TraceEntry, { type: T }>[] {
  return result.trace.entries.filter((entry): entry is Extract<TraceEntry, { type: T }> => entry.type === type);
}

/** Search effort as reported by the search itself, on a fresh trace and the same objective. */
function searchEffort(objective: SynthesisObjective): number {
  return runSearch(objective, new TraceBuilder()).effort;
}

/** The result of an unsuccessful run carries no circuit property at all and no candidates. */
function expectNoCircuit(result: SynthesisResult): void {
  expect(Object.hasOwn(result, 'circuit')).toBe(false);
  expect(result.candidates).toEqual([]);
}

/** Outcome first, then the recovery requirement; shared by every case below. */
function expectOutcome(result: SynthesisResult, outcome: SynthesisResult['outcome'], requirement: SynthesisResult['recoveryRequirement']): void {
  expect(result.outcome).toBe(outcome);
  expect(result.recoveryRequirement).toBe(requirement);
}

/** Truth table of the circuit (plain-JS oracle) equals both the objective table and its reference formulas. */
function expectCircuitMatchesDemo(result: SynthesisResult, id: string): void {
  const { objective } = demo(id);
  const formulas = DEMO_FORMULAS[id];
  if (formulas === undefined || result.circuit === undefined) throw new Error(`no circuit or formulas for '${id}'`);
  const table = circuitTable(result.circuit, objective.inputs, objective.outputs);
  expect(table).toEqual(objective.truthTable);
  expect(table).toEqual(expectedTable(formulas.inputs, formulas.outputs));
}

const NO_STATISTICS = {
  candidatesEvaluated: 0,
  fragmentsConsidered: 0,
  searchEffortExpended: 0,
  budgetRemaining: 0,
  rejectedCandidates: 0,
};

// ---------------------------------------------------------------------------
// budget-limited
// ---------------------------------------------------------------------------

describe('demo objective "budget-limited"', () => {
  it('ends budget-exhausted with no circuit and an unmet recovery requirement', () => {
    const { objective, expected } = demo('budget-limited');
    const result = synthesize(objective);

    expectOutcome(result, 'budget-exhausted', 'unmet');
    expect(result.outcome).toBe(expected.outcome);
    expect(result.recoveryRequirement).toBe(expected.recoveryRequirement);
    expectNoCircuit(result);
    expect(result.issues).toBeUndefined();
  });

  it('reports effort at or below the budget, equal to the effort the search reports', () => {
    const { objective } = demo('budget-limited');
    const result = synthesize(objective);
    const effort = result.statistics.searchEffortExpended;

    expectOutcome(result, 'budget-exhausted', 'unmet');
    expect(effort).toBeGreaterThan(0);
    expect(effort).toBeLessThanOrEqual(objective.searchBudget);
    expect(effort).toBe(searchEffort(objective));
    expect(result.statistics.budgetRemaining).toBe(objective.searchBudget - effort);
    expect(result.statistics.budgetRemaining).toBeGreaterThanOrEqual(0);
  });

  it('counts no candidate, and its counters match the retained trace (nothing was dropped)', () => {
    const { objective } = demo('budget-limited');
    const result = synthesize(objective);

    expectOutcome(result, 'budget-exhausted', 'unmet');
    expect(result.trace.droppedEntries).toBeUndefined();
    expect(result.statistics.candidatesEvaluated).toBe(0);
    expect(result.statistics.rejectedCandidates).toBe(0);
    expect(entriesOfType(result, 'candidate-evaluated')).toHaveLength(0);
    expect(entriesOfType(result, 'fragment-considered')).toHaveLength(result.statistics.fragmentsConsidered);
    // Every committed expansion is paid for by the reported effort (fragments cost their gate count).
    const fragmentGates = entriesOfType(result, 'fragment-instantiated').reduce((sum, entry) => sum + entry.gateCount, 0);
    expect(entriesOfType(result, 'primitive-expanded').length + fragmentGates).toBeLessThanOrEqual(
      result.statistics.searchEffortExpended,
    );
  });

  it('states the budget exhaustion with the real numbers in the termination reason', () => {
    const { objective } = demo('budget-limited');
    const result = synthesize(objective);
    const effort = result.statistics.searchEffortExpended;

    expectOutcome(result, 'budget-exhausted', 'unmet');
    expect(result.trace.terminationReason).toBe(`budget-exhausted after effort ${effort} of ${objective.searchBudget}`);
  });

  it('terminates with search-terminated(budget-exhausted), then search-complete and budget-exhausted, all with the real effort', () => {
    const { objective } = demo('budget-limited');
    const result = synthesize(objective);
    const effort = result.statistics.searchEffortExpended;

    expectOutcome(result, 'budget-exhausted', 'unmet');
    expect(terminalEntries(result)).toEqual([
      { type: 'search-terminated', reason: 'budget-exhausted', effort },
      { type: 'search-complete', candidatesFound: 0 },
      { type: 'budget-exhausted', effort },
    ]);
    // These are the last entries of the trace; no success entry exists.
    expect(result.trace.entries.slice(-3)).toEqual(terminalEntries(result));
    expect(entriesOfType(result, 'success')).toHaveLength(0);
    expect(result.trace.entries[0]).toEqual({ type: 'objective-accepted' });
  });

  it('is deterministic', () => {
    const { objective } = demo('budget-limited');
    expect(synthesize(objective)).toEqual(synthesize(objective));
  });

  it('is budget-exhausted in primitive-only mode as well, with recovery not required', () => {
    const { objective } = demo('budget-limited');
    const result = synthesize({ ...objective, mode: 'primitive-only' });

    expectOutcome(result, 'budget-exhausted', 'not-required');
    expectNoCircuit(result);
    expect(result.statistics.searchEffortExpended).toBeLessThanOrEqual(objective.searchBudget);
    expect(result.trace.terminationReason).toMatch(/^budget-exhausted after effort \d+ of 6$/);
  });

  it('is not turned into success by a larger budget: a hard search cap stops it and is reported as such', () => {
    // Five-input parity needs 7 expanded gates with recovered material, but the pool cap
    // (MAX_POOL_SIGNALS) ends the search long before a budget of 100000 is spent.
    const { objective } = demo('budget-limited');
    const larger = { ...objective, searchBudget: 100_000 };
    const result = synthesize(larger);

    expectOutcome(result, 'budget-exhausted', 'unmet');
    expectNoCircuit(result);
    expect(result.statistics.searchEffortExpended).toBeLessThanOrEqual(larger.searchBudget);
    expect(result.statistics.searchEffortExpended).toBe(searchEffort(larger));
    expect(result.trace.terminationReason).toMatch(/^candidate-limit: a search cap was reached after effort \d+ of 100000/);
    expect(terminalEntries(result).map((entry) => entry.type)).toEqual(['search-terminated', 'search-complete']);
    expect(terminalEntries(result)[0]).toMatchObject({ reason: 'candidate-limit' });
  });
});

// ---------------------------------------------------------------------------
// unsuccessful-bounded
// ---------------------------------------------------------------------------

describe('demo objective "unsuccessful-bounded"', () => {
  const IMPOSSIBILITY_CLAIM = /\b(impossible|unsolvable|proven|proves)\b|cannot be (solved|synthesi[sz]ed|built)/i;

  it('ends unsuccessful with no circuit and an unmet recovery requirement', () => {
    const { objective, expected } = demo('unsuccessful-bounded');
    const result = synthesize(objective);

    expectOutcome(result, 'unsuccessful', 'unmet');
    expect(result.outcome).toBe(expected.outcome);
    expect(result.recoveryRequirement).toBe(expected.recoveryRequirement);
    expectNoCircuit(result);
    expect(result.issues).toBeUndefined();
  });

  it('describes the result as bounded and never claims impossibility', () => {
    const { objective } = demo('unsuccessful-bounded');
    const result = synthesize(objective);
    const reason = result.trace.terminationReason;

    expectOutcome(result, 'unsuccessful', 'unmet');
    expect(reason).toMatch(/^recovery-unmet: /);
    expect(reason).toContain('maxGates=3');
    expect(reason).toContain(`searchBudget=${objective.searchBudget}`);
    expect(reason).toContain('bounded search result');
    expect(reason).toContain('not proof that no recovery-using circuit exists');
    expect(reason).not.toMatch(IMPOSSIBILITY_CLAIM);
    // It is not mistaken for a budget problem.
    expect(reason).not.toContain('budget-exhausted');
  });

  it('records that the search stopped as recovery-unmet within budget and refused the primitive-only circuit', () => {
    const { objective } = demo('unsuccessful-bounded');
    const result = synthesize(objective);
    const effort = result.statistics.searchEffortExpended;

    expectOutcome(result, 'unsuccessful', 'unmet');
    expect(effort).toBeGreaterThan(0);
    expect(effort).toBeLessThan(objective.searchBudget);
    expect(effort).toBe(searchEffort(objective));
    expect(result.statistics.budgetRemaining).toBe(objective.searchBudget - effort);
    expect(terminalEntries(result)).toEqual([
      { type: 'search-terminated', reason: 'recovery-unmet', effort },
      { type: 'search-complete', candidatesFound: 0 },
    ]);
    // The correct 2-gate primitive circuit WAS evaluated and refused; no fragment was ever instantiated.
    expect(result.statistics.candidatesEvaluated).toBe(1);
    expect(result.statistics.rejectedCandidates).toBe(0);
    expect(result.trace.entries).toContainEqual({ type: 'functional-rejection', mismatchedOutputs: 'recovered-material-required' });
    expect(entriesOfType(result, 'fragment-instantiated')).toHaveLength(0);
    expect(entriesOfType(result, 'success')).toHaveLength(0);
  });

  it('finds a circuit for the SAME objective in primitive-only mode, so recovery-dependent mode did not substitute one', () => {
    const { objective } = demo('unsuccessful-bounded');
    const recovery = synthesize(objective);
    const primitive = synthesize({ ...objective, mode: 'primitive-only' });

    expectOutcome(recovery, 'unsuccessful', 'unmet');
    expectNoCircuit(recovery);

    expectOutcome(primitive, 'success', 'not-required');
    expect(primitive.circuit).toBeDefined();
    expect(primitive.candidates.length).toBeGreaterThan(0);
    expect(primitive.candidates[0]?.gateCount).toBe(2);
    expect(primitive.candidates.every((candidate) => candidate.fragmentInstances.length === 0)).toBe(true);
    expectCircuitMatchesDemo(primitive, 'unsuccessful-bounded');
  });

  it('never returns a circuit without a functional recovered fragment in recovery-dependent mode, whatever the bounds', () => {
    const { objective } = demo('unsuccessful-bounded');
    for (const maxGates of [1, 2, 3, 4, 5]) {
      const result = synthesize({ ...objective, maxGates, maxDepth: 4, searchBudget: 20_000 });
      if (result.outcome === 'success') {
        expect(result.recoveryRequirement).toBe('satisfied');
        expect(result.candidates.length).toBeGreaterThan(0);
        for (const candidate of result.candidates) {
          expect(candidate.fragmentInstances.some((instance) => instance.contributesToOutputs.length > 0)).toBe(true);
        }
      } else {
        expect(result.recoveryRequirement).toBe('unmet');
        expectNoCircuit(result);
      }
    }
  });

  it('is bound-induced: with the same budget as the demo, more gates only reach budget-exhausted; with enough budget and depth it succeeds using the recovered XOR', () => {
    const { objective } = demo('unsuccessful-bounded');

    // Raising maxGates alone (still the demo's budget of 5000) runs out of budget: not impossibility.
    const underBudget = synthesize({ ...objective, maxGates: 5, maxDepth: 4 });
    expectOutcome(underBudget, 'budget-exhausted', 'unmet');
    expectNoCircuit(underBudget);

    // Four gates are still too few: the recovered XOR (4 gates) plus the XOR of the third input need 5.
    const fourGates = synthesize({ ...objective, maxGates: 4, maxDepth: 4, searchBudget: 100_000 });
    expectOutcome(fourGates, 'unsuccessful', 'unmet');
    expectNoCircuit(fourGates);
    expect(fourGates.trace.terminationReason).toContain('a correct primitive-only circuit exists but is not returned');
    expect(fourGates.trace.terminationReason).toContain('not proof');

    // The recovered XOR has depth 3, so maxDepth 3 cannot hold it plus one more XOR level.
    const tooShallow = synthesize({ ...objective, maxGates: 5, maxDepth: 3, searchBudget: 100_000 });
    expectOutcome(tooShallow, 'unsuccessful', 'unmet');
    expectNoCircuit(tooShallow);

    // Enough gates, depth and budget: success with the recovered fragment.
    const enough = synthesize({ ...objective, maxGates: 5, maxDepth: 4, searchBudget: 100_000 });
    expectOutcome(enough, 'success', 'satisfied');
    expect(enough.circuit).toBeDefined();
    expect(enough.candidates[0]?.gateCount).toBe(5);
    expect(enough.candidates[0]?.depth).toBe(4);
    const instances = enough.candidates[0]?.fragmentInstances ?? [];
    expect(instances.length).toBeGreaterThan(0);
    expect(instances.every((instance) => instance.contributesToOutputs.includes('parity'))).toBe(true);
    expect(instances.every((instance) => instance.provenance.sourceCircuitId === 'mixed-fragment-source')).toBe(true);
    expectCircuitMatchesDemo(enough, 'unsuccessful-bounded');
  });
});

// ---------------------------------------------------------------------------
// primitive-only-parity3
// ---------------------------------------------------------------------------

describe('demo objective "primitive-only-parity3"', () => {
  it('succeeds without requiring recovery and returns a circuit', () => {
    const { objective, expected } = demo('primitive-only-parity3');
    const result = synthesize(objective);

    expectOutcome(result, 'success', 'not-required');
    expect(result.outcome).toBe(expected.outcome);
    expect(result.recoveryRequirement).toBe(expected.recoveryRequirement);
    expect(result.circuit).toBeDefined();
    expect(result.issues).toBeUndefined();
    expect(result.candidates.length).toBeGreaterThan(0);
  });

  it('uses no fragment instances in any candidate and never touches the library', () => {
    const { objective } = demo('primitive-only-parity3');
    const result = synthesize(objective);

    expectOutcome(result, 'success', 'not-required');
    for (const candidate of result.candidates) expect(candidate.fragmentInstances).toEqual([]);
    expect(result.statistics.fragmentsConsidered).toBe(0);
    expect(entriesOfType(result, 'fragment-considered')).toHaveLength(0);
    expect(entriesOfType(result, 'fragment-selected')).toHaveLength(0);
    expect(entriesOfType(result, 'fragment-instantiated')).toHaveLength(0);
  });

  it('builds the 2-gate circuit, verified with the independent evaluator', () => {
    const { objective } = demo('primitive-only-parity3');
    const result = synthesize(objective);

    expectOutcome(result, 'success', 'not-required');
    expect(result.circuit?.gates).toHaveLength(2);
    expect(result.candidates[0]?.gateCount).toBe(2);
    expect(result.candidates[0]?.depth).toBe(2);
    expect(result.candidates[0]?.circuit).toBe(result.circuit);
    expectCircuitMatchesDemo(result, 'primitive-only-parity3');
  });

  it('reports effort within the budget, consistent with the search, and a success trace', () => {
    const { objective } = demo('primitive-only-parity3');
    const result = synthesize(objective);
    const effort = result.statistics.searchEffortExpended;

    expectOutcome(result, 'success', 'not-required');
    expect(effort).toBeGreaterThan(0);
    expect(effort).toBeLessThanOrEqual(objective.searchBudget);
    expect(effort).toBe(searchEffort(objective));
    expect(result.statistics.budgetRemaining).toBe(objective.searchBudget - effort);
    expect(result.candidates[0]?.searchEffort).toBeLessThanOrEqual(effort);
    expect(terminalEntries(result)).toEqual([
      { type: 'search-terminated', reason: 'success', effort },
      { type: 'search-complete', candidatesFound: result.candidates.length },
      { type: 'success', gateCount: 2, depth: 2 },
    ]);
    expect(result.trace.terminationReason).toMatch(/^success: /);
    expect(result.trace.terminationReason).not.toContain('recovered fragment');
  });

  it('ignores a populated library in primitive-only mode', () => {
    const { objective } = demo('primitive-only-parity3');
    const result = synthesize({ ...objective, library: libraries.all });

    expectOutcome(result, 'success', 'not-required');
    expect(result.candidates.every((candidate) => candidate.fragmentInstances.length === 0)).toBe(true);
    expect(result.statistics.fragmentsConsidered).toBe(0);
    expectCircuitMatchesDemo(result, 'primitive-only-parity3');
  });

  it('is unsuccessful (not budget-exhausted) when the gate bound is below the minimum, with a bounded reason', () => {
    const { objective } = demo('primitive-only-parity3');
    const result = synthesize({ ...objective, maxGates: 1 });

    expectOutcome(result, 'unsuccessful', 'not-required');
    expectNoCircuit(result);
    expect(result.trace.terminationReason).toBe(
      'exhausted-search-space within maxGates=1, maxDepth=2; this is not proof that no solution exists',
    );
    expect(result.statistics.searchEffortExpended).toBeLessThan(objective.searchBudget);
  });
});

// ---------------------------------------------------------------------------
// Ad-hoc variants: unsuitable and empty libraries
// ---------------------------------------------------------------------------

/** Two-input AND, built from a plain formula (independent of any solution). */
function and2(library: FragmentLibrary, maxGates: number, maxDepth = 3): SynthesisObjective {
  const truthTable: SpecTruthTableRow[] = [false, true].flatMap((a) =>
    [false, true].map((b) => ({ inputs: { a, b }, outputs: { out: a && b } })),
  );
  return {
    inputs: ['a', 'b'],
    outputs: ['out'],
    truthTable,
    maxGates,
    maxDepth,
    searchBudget: 5000,
    library,
    mode: 'recovery-dependent',
  };
}

/** A library holding only the single-gate NOT fragment recovered by Stage 2. */
function notOnlyLibrary(): { library: FragmentLibrary; fragment: Fragment } {
  const fragment = libraries.all
    .listAll()
    .find((candidate) => candidate.circuit.inputs.length === 1 && candidate.circuit.gates.length === 1 && candidate.circuit.gates[0]?.type === 'NOT');
  if (fragment === undefined) throw new Error('the Stage 2 pipeline did not recover a single-gate NOT fragment');
  const library = new FragmentLibrary();
  unwrap(library.addFragment(fragment));
  return { library, fragment };
}

describe('ad-hoc variants: libraries that cannot help', () => {
  it('a NOT-only library does not help a 1-gate AND: unsuccessful, unmet, no circuit, primitive AND not substituted', () => {
    const { library } = notOnlyLibrary();
    const result = synthesize(and2(library, 1));

    expectOutcome(result, 'unsuccessful', 'unmet');
    expectNoCircuit(result);
    expect(result.trace.terminationReason).toMatch(/^recovery-unmet: a correct primitive-only circuit exists but is not returned/);
    expect(result.trace.terminationReason).toContain('not proof');
    // The primitive AND was evaluated and refused; it was never offered as the result.
    expect(result.statistics.candidatesEvaluated).toBe(1);
    expect(result.trace.entries).toContainEqual({ type: 'functional-rejection', mismatchedOutputs: 'recovered-material-required' });
    // The same objective in primitive-only mode is solved by that single AND gate.
    const primitive = synthesize({ ...and2(library, 1), mode: 'primitive-only' });
    expectOutcome(primitive, 'success', 'not-required');
    expect(primitive.circuit?.gates.map((gate) => gate.type)).toEqual(['AND']);
    expect(primitive.candidates[0]?.fragmentInstances).toEqual([]);
  });

  it('the same NOT fragment is a genuine contributor once the bound allows NOT(NAND(a, b))', () => {
    const { library, fragment } = notOnlyLibrary();
    const result = synthesize(and2(library, 2));

    expectOutcome(result, 'success', 'satisfied');
    expect(result.circuit?.gates).toHaveLength(2);
    const instances = result.candidates[0]?.fragmentInstances ?? [];
    expect(instances).toHaveLength(1);
    expect(instances[0]?.fragmentId).toBe(fragment.id);
    expect(instances[0]?.contributesToOutputs).toEqual(['out']);
    // The circuit's output really is driven through the recovered NOT gate.
    expect(result.circuit?.outputs[0]?.source).toBe(instances[0]?.outputSignal);
    if (result.circuit === undefined) throw new Error('missing circuit');
    expect(circuitTable(result.circuit, ['a', 'b'], ['out'])).toEqual(and2(library, 2).truthTable);
  });

  it('the recovered XOR cannot help a 2-input AND within 5 gates: unsuccessful, unmet', () => {
    const result = synthesize(and2(libraries.xor4, 5, 5));

    expectOutcome(result, 'unsuccessful', 'unmet');
    expectNoCircuit(result);
    expect(result.statistics.fragmentsConsidered).toBeGreaterThan(0);
    expect(result.trace.terminationReason).toMatch(/^recovery-unmet: a correct primitive-only circuit exists but is not returned/);
    expect(result.statistics.searchEffortExpended).toBeLessThan(5000);
  });

  it('an empty library in recovery-dependent mode is unsuccessful with a bounded, transparent reason', () => {
    const { objective } = demo('unsuccessful-bounded');
    const result = synthesize({ ...objective, library: libraries.empty, maxGates: 5 });

    expectOutcome(result, 'unsuccessful', 'unmet');
    expectNoCircuit(result);
    expect(result.statistics.fragmentsConsidered).toBe(0);
    expect(result.trace.terminationReason).toMatch(/^recovery-unmet: the fragment library offers no usable recovered fragment/);
    expect(result.trace.terminationReason).toContain('not proof');
    expect(terminalEntries(result)[0]).toMatchObject({ type: 'search-terminated', reason: 'recovery-unmet' });
  });

  it('an objective with no solution inside the bounds ends exhausted-search-space, stated as bounded, even with usable fragments', () => {
    // One recovered gate is usable, but three-input parity needs two XOR operations.
    const { objective } = demo('unsuccessful-bounded');
    const result = synthesize({ ...objective, library: libraries.xor1, maxGates: 1 });

    expectOutcome(result, 'unsuccessful', 'unmet');
    expectNoCircuit(result);
    expect(result.statistics.fragmentsConsidered).toBeGreaterThan(0);
    expect(result.trace.terminationReason).toBe(
      'exhausted-search-space within maxGates=1, maxDepth=3; this is not proof that no solution exists',
    );
    expect(terminalEntries(result)[0]).toMatchObject({ type: 'search-terminated', reason: 'exhausted-search-space' });
  });
});

// ---------------------------------------------------------------------------
// Ad-hoc variants: invalid objectives through synthesize
// ---------------------------------------------------------------------------

describe('ad-hoc variants: invalid objectives', () => {
  function validBase(): SynthesisObjective {
    return { ...demo('primitive-only-parity3').objective };
  }

  function expectInvalid(result: SynthesisResult): void {
    expectOutcome(result, 'invalid', 'not-required');
    expect(result.issues).toBeDefined();
    expect(result.issues?.length).toBeGreaterThan(0);
    expectNoCircuit(result);
    expect(result.statistics).toEqual(NO_STATISTICS);
    expect(result.trace.terminationReason).toBe('invalid');
    expect(result.trace.entries).toHaveLength(1);
    expect(result.trace.entries[0]).toMatchObject({ type: 'objective-rejected' });
    expect(result.trace.droppedEntries).toBeUndefined();
  }

  it('rejects 13 inputs', () => {
    const inputs = Array.from({ length: 13 }, (_, index) => `x${index}`);
    const result = synthesize({ ...validBase(), inputs, truthTable: [] });

    expectInvalid(result);
    expect(result.issues?.some((issue) => issue.subject === 'inputs' && /at most 12/.test(issue.message))).toBe(true);
  });

  it('rejects missing outputs (empty list and absent property)', () => {
    const emptyOutputs = synthesize({ ...validBase(), outputs: [] });
    expectInvalid(emptyOutputs);
    expect(emptyOutputs.issues?.some((issue) => issue.subject === 'outputs')).toBe(true);

    const { outputs: _omitted, ...withoutOutputs } = validBase();
    void _omitted;
    const absent = synthesize(withoutOutputs);
    expectInvalid(absent);
    expect(absent.issues?.some((issue) => issue.subject === 'outputs')).toBe(true);
  });

  it('rejects a library that is not a FragmentLibrary instance', () => {
    const lookalike = { listAll: () => [] };
    for (const library of [{}, lookalike, null, JSON.parse(JSON.stringify(libraries.xor4)) as unknown]) {
      const result = synthesize({ ...validBase(), library });
      expectInvalid(result);
      expect(result.issues?.some((issue) => issue.subject === 'library')).toBe(true);
    }
  });

  it('rejects a mismatched truth table (wrong row count, undeclared and missing output columns)', () => {
    const base = validBase();

    const missingRow = synthesize({ ...base, truthTable: base.truthTable.slice(0, 7) });
    expectInvalid(missingRow);
    expect(missingRow.issues?.some((issue) => issue.subject === 'truthTable')).toBe(true);

    const extraColumn = synthesize({
      ...base,
      truthTable: base.truthTable.map((row) => ({ inputs: row.inputs, outputs: { ...row.outputs, carry: false } })),
    });
    expectInvalid(extraColumn);

    const missingColumn = synthesize({
      ...base,
      outputs: ['parity', 'carry'],
    });
    expectInvalid(missingColumn);
  });

  it('rejects non-object objectives and out-of-range bounds without running a search', () => {
    for (const input of [null, undefined, 42, 'objective', []]) expectInvalid(synthesize(input));
    for (const bad of [0, -1, 1.5, Number.NaN, '5']) {
      const result = synthesize({ ...validBase(), searchBudget: bad });
      expectInvalid(result);
      expect(result.issues?.some((issue) => issue.subject === 'searchBudget')).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Trace boundedness
// ---------------------------------------------------------------------------

describe('trace boundedness on a larger search', () => {
  const large = (): SynthesisObjective => ({ ...demo('budget-limited').objective, searchBudget: 100_000 });

  it('caps stored entries, keeps counters exact, reports dropped entries and keeps the terminal entries', () => {
    const objective = large();
    const result = synthesize(objective);
    const entries = result.trace.entries;

    expectOutcome(result, 'budget-exhausted', 'unmet');
    expect(entries.length).toBeLessThanOrEqual(DEFAULT_MAX_TRACE_ENTRIES);
    expect(result.trace.droppedEntries).toBeGreaterThan(0);

    // Counters cover every offered entry, so they are never below what was retained.
    expect(result.statistics.candidatesEvaluated).toBeGreaterThanOrEqual(entriesOfType(result, 'candidate-evaluated').length);
    expect(result.statistics.fragmentsConsidered).toBeGreaterThanOrEqual(entriesOfType(result, 'fragment-considered').length);
    expect(result.statistics.rejectedCandidates).toBeGreaterThanOrEqual(
      entriesOfType(result, 'candidate-evaluated').filter((entry) => !entry.correct).length,
    );

    // The effort counter is exact although most per-expansion entries were dropped.
    const effort = result.statistics.searchEffortExpended;
    expect(effort).toBe(searchEffort(objective));
    expect(effort).toBeGreaterThan(entriesOfType(result, 'primitive-expanded').length);
    expect(effort).toBeLessThanOrEqual(objective.searchBudget);

    // The terminal entries survive the cap, in order, with the real effort.
    expect(terminalEntries(result)).toEqual([
      { type: 'search-terminated', reason: 'candidate-limit', effort },
      { type: 'search-complete', candidatesFound: 0 },
    ]);
    expect(entries[entries.length - 1]).toEqual({ type: 'search-complete', candidatesFound: 0 });
    expect(entries[0]).toEqual({ type: 'objective-accepted' });
  });

  it('counts exactly the same with a small cap as with the largest cap: only storage differs', () => {
    const objective = large();
    const big = new TraceBuilder(MAX_TRACE_ENTRIES_LIMIT);
    const bigOutcome = runSearch(objective, big);
    const small = new TraceBuilder(20);
    const smallOutcome = runSearch(objective, small);

    expect(big.droppedEntries).toBe(0);
    expect(small.entries.length).toBeLessThanOrEqual(20);
    expect(small.droppedEntries).toBeGreaterThan(0);
    // Every offered entry is either stored or counted as dropped.
    expect(small.entries.length + small.droppedEntries).toBe(big.entries.length);

    expect(smallOutcome.effort).toBe(bigOutcome.effort);
    expect(smallOutcome.termination).toBe(bigOutcome.termination);
    expect(small.candidatesEvaluated).toBe(big.candidatesEvaluated);
    expect(small.rejectedCandidates).toBe(big.rejectedCandidates);
    expect(small.fragmentsConsidered).toBe(big.fragmentsConsidered);
    expect(small.fragmentsInstantiated).toBe(big.fragmentsInstantiated);
    expect(small.primitiveExpansions).toBe(big.primitiveExpansions);
    expect(small.primitiveExpansions).toBeGreaterThan(small.entries.length);
    // Counters exceed what a 20-entry trace can hold.
    expect(small.primitiveExpansions).toBeGreaterThan(20);

    // The last retained entry is still the terminal search-terminated entry with the real effort.
    expect(small.entries[small.entries.length - 1]).toEqual({
      type: 'search-terminated',
      reason: bigOutcome.termination,
      effort: bigOutcome.effort,
    });

    // The synthesize statistics equal the exact counters of the uncapped run.
    const result = synthesize(objective);
    expect(result.statistics).toEqual(big.getStatistics({
      searchBudget: objective.searchBudget,
      searchEffortExpended: bigOutcome.effort,
    }));
  });
});

// ---------------------------------------------------------------------------
// Prototype-named identifiers
// ---------------------------------------------------------------------------

describe('prototype-named identifiers', () => {
  /**
   * Objective whose table is built with `Object.fromEntries` so that names such
   * as `__proto__` become OWN properties (plain assignment would set the prototype).
   */
  function protoObjective(
    inputs: readonly string[],
    outputs: Readonly<Record<string, (values: Readonly<Record<string, boolean>>) => boolean>>,
    overrides: Partial<SynthesisObjective> = {},
  ): SynthesisObjective {
    const truthTable: SpecTruthTableRow[] = [];
    for (let row = 0; row < 2 ** inputs.length; row++) {
      const values = Object.fromEntries(inputs.map((name, k) => [name, ((row >> (inputs.length - 1 - k)) & 1) === 1]));
      truthTable.push({
        inputs: values,
        outputs: Object.fromEntries(Object.entries(outputs).map(([name, formula]) => [name, formula(values)])),
      });
    }
    return {
      inputs,
      outputs: Object.keys(outputs),
      truthTable,
      maxGates: 4,
      maxDepth: 4,
      searchBudget: 5000,
      library: new FragmentLibrary(),
      mode: 'primitive-only',
      ...overrides,
    };
  }

  /** Check every row with the plain-JS evaluator; output ids are renamed first because the oracle stores them on a plain object. */
  function expectCircuitSatisfies(result: SynthesisResult, objective: SynthesisObjective): void {
    const circuit = result.circuit;
    if (circuit === undefined) throw new Error('expected a circuit');
    const renamed = { ...circuit, outputs: circuit.outputs.map((output, index) => ({ id: `o${index}`, source: output.source })) };
    expect(circuit.outputs.map((output) => output.id)).toEqual(objective.outputs);
    for (const row of objective.truthTable) {
      const values = evaluateCircuit(renamed, row.inputs);
      objective.outputs.forEach((name, index) => {
        expect(Object.getOwnPropertyDescriptor(row.outputs, name)?.value).toBe(values[`o${index}`]);
      });
    }
  }

  it('accepts "__proto__" and "constructor" as input names and synthesizes the right circuit', () => {
    const objective = protoObjective(['__proto__', 'constructor'], {
      out: (values) => Object.getOwnPropertyDescriptor(values, '__proto__')?.value !== Object.getOwnPropertyDescriptor(values, 'constructor')?.value,
    });
    const result = synthesize(objective);

    expectOutcome(result, 'success', 'not-required');
    expect(result.issues).toBeUndefined();
    expect(result.circuit?.inputs.map((input) => input.id)).toEqual(['__proto__', 'constructor']);
    expect(result.circuit?.gates.map((gate) => gate.type)).toEqual(['XOR']);
    expect(result.circuit?.connections.map((connection) => connection.from)).toEqual(['__proto__', 'constructor']);
    expectCircuitSatisfies(result, objective);
    // No pollution of the shared prototype.
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).out).toBeUndefined();
  });

  it('accepts prototype-named outputs, including two outputs at once', () => {
    const objective = protoObjective(['a', 'b'], {
      constructor: (values: Readonly<Record<string, boolean>>) => values.a !== values.b,
      toString: (values: Readonly<Record<string, boolean>>) => values.a === true && values.b === true,
    });
    const result = synthesize(objective);

    expectOutcome(result, 'success', 'not-required');
    expect(result.circuit?.outputs.map((output) => output.id)).toEqual(['constructor', 'toString']);
    expectCircuitSatisfies(result, objective);

    const protoOutput = protoObjective(['a', 'b'], { ['__proto__']: (values) => values.a !== values.b });
    const protoResult = synthesize(protoOutput);
    expectOutcome(protoResult, 'success', 'not-required');
    expect(protoResult.circuit?.outputs.map((output) => output.id)).toEqual(['__proto__']);
    expectCircuitSatisfies(protoResult, protoOutput);
  });

  it('keeps prototype-named signals intact through a recovered fragment instance', () => {
    const objective = protoObjective(
      ['__proto__', 'constructor'],
      {
        out: (values) => Object.getOwnPropertyDescriptor(values, '__proto__')?.value !== Object.getOwnPropertyDescriptor(values, 'constructor')?.value,
      },
      { library: libraries.xor4, mode: 'recovery-dependent' },
    );
    const result = synthesize(objective);

    expectOutcome(result, 'success', 'satisfied');
    const instance = result.candidates[0]?.fragmentInstances[0];
    expect(instance).toBeDefined();
    expect(Object.values(instance?.boundaryMapping ?? {}).sort()).toEqual(['__proto__', 'constructor']);
    expect(instance?.contributesToOutputs).toEqual(['out']);
    expectCircuitSatisfies(result, objective);
  });
});
