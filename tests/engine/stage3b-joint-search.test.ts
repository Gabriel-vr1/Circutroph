/**
 * Stage 3B: joint-output search and search resource accounting.
 *
 * Objectives are specified by independent plain-JS formulas (never by the
 * engine), and every returned circuit is checked with the plain-JS oracle in
 * `stage3-demo-support` rather than the engine's evaluator.
 *
 * Background (diagnosed on the Stage 3 baseline): for the one-bit full adder
 * every signal of the five-gate shared construction reached the search pool,
 * and the search finished with `exhausted-search-space` far below every cap.
 * Novelty pruning kept one equivalent signal per vector, chosen only by pop
 * order. The retained carry-out had a four-gate cone that shared nothing with
 * the retained sum, so the joint circuit needed six gates, over the limit.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import {
  FragmentLibrary,
  MAX_ALTERNATIVES_PER_KEY,
  MAX_FRAGMENT_SETS_PER_VECTOR,
  MAX_POOL_SIGNALS,
  runSearch,
  synthesize,
  TraceBuilder,
} from '../../src/engine';
import type { SpecTruthTableRow, SynthesisObjective, SynthesisResult } from '../../src/engine';
import { buildDemoLibraries, circuitTable, expectedTable } from './stage3-demo-support';
import type { Assignment, DemoLibraries } from './stage3-demo-support';

const FULL_ADDER_INPUTS = ['a', 'b', 'cin'] as const;
const FULL_ADDER_FORMULAS: Record<string, (v: Assignment) => boolean> = {
  sum: (v) => [v.a, v.b, v.cin].filter(Boolean).length % 2 === 1,
  cout: (v) => [v.a, v.b, v.cin].filter(Boolean).length >= 2,
};
const FULL_ADDER_TABLE: SpecTruthTableRow[] = expectedTable(FULL_ADDER_INPUTS, FULL_ADDER_FORMULAS);

let libraries: DemoLibraries;
beforeAll(() => {
  libraries = buildDemoLibraries();
});

function fullAdder(overrides: Partial<SynthesisObjective> = {}): SynthesisObjective {
  return {
    inputs: [...FULL_ADDER_INPUTS],
    outputs: ['sum', 'cout'],
    truthTable: FULL_ADDER_TABLE,
    maxGates: 5,
    maxDepth: 3,
    searchBudget: 100_000,
    library: new FragmentLibrary(),
    mode: 'primitive-only',
    ...overrides,
  };
}

function expectVerifiedFullAdder(result: SynthesisResult): void {
  expect(result.outcome).toBe('success');
  const circuit = result.circuit;
  if (circuit === undefined) throw new Error('no circuit returned');
  expect(circuit.gates.length).toBeLessThanOrEqual(5);
  expect(circuitTable(circuit, FULL_ADDER_INPUTS, ['sum', 'cout'])).toEqual(FULL_ADDER_TABLE);
  expect(result.candidates[0]?.depth).toBeLessThanOrEqual(3);
}

describe('joint-output synthesis: one-bit full adder', () => {
  it('finds a verified primitive-only full adder within 5 gates and depth 3', () => {
    const result = synthesize(fullAdder());
    expectVerifiedFullAdder(result);
    expect(result.recoveryRequirement).toBe('not-required');
    expect(result.candidates[0]?.gateCount).toBe(5);
  });

  it('shares logic between the outputs: the circuit is smaller than two independent cones', () => {
    // Independent cones need 2 (sum) + 4 (cout, no sharing) = 6 gates; 5 means a shared gate.
    const result = synthesize(fullAdder());
    const circuit = result.circuit;
    if (circuit === undefined) throw new Error('no circuit returned');
    const sources = new Set(circuit.outputs.map((output) => output.source));
    expect(sources.size).toBe(2);
    const fanout = new Map<string, number>();
    for (const connection of circuit.connections) fanout.set(connection.from, (fanout.get(connection.from) ?? 0) + 1);
    const sharedGates = circuit.gates.filter((gate) => (fanout.get(gate.id) ?? 0) >= 2);
    expect(sharedGates.length).toBeGreaterThan(0);
  });

  it('is not possible in 4 gates: bounded search ends exhausted, without claiming impossibility', () => {
    const result = synthesize(fullAdder({ maxGates: 4 }));
    expect(result.outcome).toBe('unsuccessful');
    expect(result.trace.terminationReason).toContain('not proof');
  });

  it('is deterministic', () => {
    expect(synthesize(fullAdder())).toEqual(synthesize(fullAdder()));
  });
});

describe('search accounting', () => {
  function search(objective: SynthesisObjective) {
    return runSearch(objective, new TraceBuilder());
  }

  it('splits effort by outcome and the parts sum to the total effort', () => {
    const { accounting, effort } = search(fullAdder());
    expect(accounting.effort).toBe(effort);
    expect(accounting.novelEffort + accounting.alternativeEffort + accounting.duplicateEffort + accounting.failedEffort)
      .toBe(effort);
    expect(accounting.novelExpansions + accounting.alternativesRetained + accounting.duplicateEvaluations +
      accounting.failedEvaluations).toBe(accounting.evaluations);
  });

  it('keeps duplicate evaluations visible as work', () => {
    const { accounting } = search(fullAdder());
    expect(accounting.duplicateEvaluations).toBeGreaterThan(0);
    expect(accounting.duplicateEffort).toBe(accounting.duplicateEvaluations); // primitives cost 1 each
  });

  it('retains only a small number of non-dominated alternatives, not every equivalent signal', () => {
    const { accounting } = search(fullAdder());
    expect(accounting.alternativesRetained).toBeGreaterThan(0);
    expect(accounting.alternativesRetained).toBeLessThan(accounting.duplicateEvaluations / 10);
  });

  it('reports the effort at which the first verified candidate was found', () => {
    const outcome = search(fullAdder());
    expect(outcome.accounting.discoveryEffort).not.toBeNull();
    expect(outcome.accounting.discoveryEffort).toBe(outcome.candidates[0]?.searchEffort);
    expect(outcome.accounting.discoveryEffort as number).toBeLessThanOrEqual(outcome.effort);
  });

  it('reports no discovery effort when nothing is found', () => {
    const outcome = search(fullAdder({ maxGates: 4 }));
    expect(outcome.accounting.discoveryEffort).toBeNull();
  });

  it('is exposed on the synthesis result for valid objectives only', () => {
    expect(synthesize(fullAdder()).searchAccounting?.effort).toBeGreaterThan(0);
    expect(synthesize({}).searchAccounting).toBeUndefined();
  });
});

describe('recovery-dependent full adder', () => {
  // One shared run: the 17-entry search is the slowest case in this file.
  let shared: { objective: SynthesisObjective; result: SynthesisResult } | undefined;
  function recoveryRun(): { objective: SynthesisObjective; result: SynthesisResult } {
    if (shared === undefined) {
      const objective = fullAdder({ library: libraries.all, mode: 'recovery-dependent' });
      shared = { objective, result: synthesize(objective) };
    }
    return shared;
  }

  it('uses the complete recovered fragment library (17 entries) and a recovered instance really contributes', () => {
    expect(libraries.all.listAll()).toHaveLength(17);
    const { result } = recoveryRun();
    expectVerifiedFullAdder(result);
    expect(result.recoveryRequirement).toBe('satisfied');

    const best = result.candidates[0];
    const instances = best?.fragmentInstances ?? [];
    expect(instances.length).toBeGreaterThan(0);
    const libraryIds = new Set(libraries.all.listAll().map((fragment) => fragment.id));
    const gateIds = new Set((result.circuit?.gates ?? []).map((gate) => gate.id));
    for (const instance of instances) {
      expect(libraryIds.has(instance.fragmentId)).toBe(true);
      expect(instance.contributesToOutputs.length).toBeGreaterThan(0);
      // Every recovered gate exists in the circuit and traces to a real rejected source design.
      expect(instance.provenance.sourceCircuitId.length).toBeGreaterThan(0);
      for (const generated of Object.values(instance.gateMapping)) expect(gateIds.has(generated)).toBe(true);
    }
  });

  it('succeeds without raising any limit: success is reported within the objective budget', () => {
    const { objective, result } = recoveryRun();
    expect(result.statistics.searchEffortExpended).toBeLessThanOrEqual(objective.searchBudget);
    expect(result.searchAccounting?.discoveryEffort).not.toBeNull();
  });
});

describe('candidate cap does not hide a smaller circuit', () => {
  // x = a XOR b, y = a AND NOT b. With one recovered XOR available, the smallest
  // recovery-using circuit has 2 gates: the recovered XOR feeds x, and AND(a, x) gives y.
  // Larger 3-gate circuits arrive first and used to fill the 8-candidate cap, ending
  // the search before the pending cheaper entry was evaluated.
  it('returns the 2-gate recovery-using circuit, and only candidates at the best gate count', () => {
    const xor = libraries.all.listAll().find((fragment) =>
      fragment.signature === '2:0110' && fragment.circuit.gates.length === 1 &&
      fragment.provenance.every((origin) => origin.sourceCircuitId === 'wrong-carry-adder'));
    if (xor === undefined) throw new Error('recovered single-gate XOR missing');
    const library = new FragmentLibrary();
    expect(library.addFragment(xor).ok).toBe(true);
    const formulas = {
      x: (v: Assignment) => v.a !== v.b,
      y: (v: Assignment) => v.a === true && v.b === false,
    };
    const table = expectedTable(['a', 'b'], formulas);
    const result = synthesize({
      inputs: ['a', 'b'], outputs: ['x', 'y'], truthTable: table, maxGates: 3, maxDepth: 4,
      searchBudget: 100_000, library, mode: 'recovery-dependent',
    });
    expect(result.outcome).toBe('success');
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.candidates.every((candidate) => candidate.gateCount === 2)).toBe(true);
    expect(result.candidates[0]?.fragmentInstances[0]?.fragmentId).toBe(xor.id);
    if (result.circuit === undefined) throw new Error('no circuit');
    expect(circuitTable(result.circuit, ['a', 'b'], ['x', 'y'])).toEqual(table);
  });
});

describe('pool bounds', () => {
  it('limits the distinct recovered-fragment sets per vector, so the pool is not filled with copies', () => {
    expect(MAX_FRAGMENT_SETS_PER_VECTOR).toBe(2);
    expect(MAX_ALTERNATIVES_PER_KEY).toBe(8);
    const outcome = runSearch(
      fullAdder({ library: libraries.all, mode: 'recovery-dependent' }), new TraceBuilder());
    // Well below MAX_POOL_SIGNALS (2000): the pool cap was not what ended this search.
    expect(outcome.accounting.novelExpansions).toBeLessThan(MAX_POOL_SIGNALS / 2);
  });
});
