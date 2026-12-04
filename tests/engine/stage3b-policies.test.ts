/**
 * Stage 3B search: policies, structured stops, canonical bindings, terminal
 * screening, serial cross-source recovery and the benchmark runner's forwarding.
 * Libraries come from the real Stage 2 pipeline; correctness is cross-checked by
 * a plain-JS truth-table oracle that never calls the engine's simulator.
 */
import { describe, expect, it } from 'vitest';
import { FragmentLibrary, runBenchmark, synthesize, validateObjective } from '../../src/engine';
import type { SynthesisObjective, SynthesisResult } from '../../src/engine';
import { circuitTable, expectedTable, buildDemoLibrary, type Assignment } from './stage3-demo-support';
import { unwrap } from './fixtures';

type Formulas = Readonly<Record<string, (v: Assignment) => boolean>>;

function objective(
  inputs: readonly string[], formulas: Formulas, library: FragmentLibrary,
  extra: Partial<Pick<SynthesisObjective, 'mode' | 'maxGates' | 'maxDepth' | 'searchBudget' | 'searchPolicy'>> = {},
): SynthesisObjective {
  return {
    inputs, outputs: Object.keys(formulas), truthTable: expectedTable(inputs, formulas), library,
    mode: 'primitive-only', maxGates: 3, maxDepth: 3, searchBudget: 100_000, ...extra,
  };
}

const xor3: Formulas = { parity: (v) => v.a! !== v.b! !== v.c! };
const empty = () => new FragmentLibrary();
const verified = (result: SynthesisResult, inputs: readonly string[], formulas: Formulas) => {
  expect(result.outcome).toBe('success');
  expect(circuitTable(result.circuit!, inputs, Object.keys(formulas))).toEqual(expectedTable(inputs, formulas));
};

describe('search policy contract', () => {
  it('rejects an unsupported policy as an invalid objective and omits the stop metadata', () => {
    const bad = { ...objective(['a', 'b', 'c'], xor3, empty()), searchPolicy: 'fastest' };
    expect(validateObjective(bad).issues.some((issue) => issue.subject === 'searchPolicy')).toBe(true);
    const result = synthesize(bad);
    expect(result.outcome).toBe('invalid');
    expect(result.searchStop).toBeUndefined();
    expect(synthesize({ ...bad, searchPolicy: 7 }).outcome).toBe('invalid');
    expect(synthesize({ ...bad, searchPolicy: null }).outcome).toBe('invalid');
  });

  it('keeps the previous behaviour when the policy is omitted: bounded-optimisation', () => {
    const omitted = synthesize(objective(['a', 'b', 'c'], xor3, empty()));
    const explicit = synthesize(objective(['a', 'b', 'c'], xor3, empty(), { searchPolicy: 'bounded-optimisation' }));
    expect(omitted.searchStop?.policy).toBe('bounded-optimisation');
    expect(JSON.stringify(omitted.circuit)).toBe(JSON.stringify(explicit.circuit));
    expect(omitted.searchAccounting).toEqual(explicit.searchAccounting);
  });

  it('first-verified returns the first verified candidate; bounded-optimisation keeps searching the cost frontier', () => {
    const formulas: Formulas = { sum: (v) => v.a! !== v.b! !== v.c!, cout: (v) => [v.a!, v.b!, v.c!].filter(Boolean).length >= 2 };
    const inputs = ['a', 'b', 'c'];
    const first = synthesize(objective(inputs, formulas, empty(), { maxGates: 5, searchPolicy: 'first-verified' }));
    const bounded = synthesize(objective(inputs, formulas, empty(), { maxGates: 5, searchPolicy: 'bounded-optimisation' }));
    verified(first, inputs, formulas);
    verified(bounded, inputs, formulas);
    expect(first.searchStop).toMatchObject({ policy: 'first-verified', reason: 'first-verified' });
    expect(first.candidates).toHaveLength(1);
    // The same deterministic enumeration finds the same first candidate; first-verified simply stops there.
    expect(first.searchAccounting!.discoveryEffort).toBe(bounded.searchAccounting!.discoveryEffort);
    expect(first.searchAccounting!.effort).toBe(first.searchAccounting!.discoveryEffort);
    expect(first.searchAccounting!.effort).toBeLessThanOrEqual(bounded.searchAccounting!.effort);
    expect(bounded.searchStop?.reason).not.toBe('first-verified');
    expect(bounded.candidates[0]!.gateCount).toBeLessThanOrEqual(first.candidates[0]!.gateCount);
  });

  it('first-verified is still bound by independent verification: only a correct circuit is ever returned', () => {
    const inputs = ['a', 'b', 'c'];
    for (const searchPolicy of ['first-verified', 'bounded-optimisation'] as const) {
      const result = synthesize(objective(inputs, xor3, empty(), { searchPolicy }));
      verified(result, inputs, xor3);
    }
  });

  it('accepts a primary-input passthrough before any enumeration, at zero effort', () => {
    const tap: Formulas = { y: (v) => v.a! };
    const first = synthesize(objective(['a', 'b'], tap, empty(), { searchPolicy: 'first-verified' }));
    expect(first.outcome).toBe('success');
    expect(first.circuit!.gates).toHaveLength(0);
    expect(first.searchAccounting!.effort).toBe(0);
    expect(first.searchStop).toMatchObject({ policy: 'first-verified', reason: 'first-verified' });
    const bounded = synthesize(objective(['a', 'b'], tap, empty()));
    expect(bounded.searchAccounting!.effort).toBe(0);
    // A zero-gate answer leaves a cost limit of 0, so no expansion is ever queued: the agenda is empty.
    expect(bounded.searchStop).toEqual({ policy: 'bounded-optimisation', reason: 'agenda-drained', limitsReached: [] });
  });
});

describe('structured stop reasons', () => {
  it('reports the cost frontier for a bounded success, with no hard limit reached', () => {
    const result = synthesize(objective(['a', 'b', 'c'], xor3, empty()));
    expect(result.searchStop).toEqual({ policy: 'bounded-optimisation', reason: 'cost-frontier', limitsReached: [] });
  });

  it('reports budget exhaustion with the budget limit', () => {
    const result = synthesize(objective(['a', 'b', 'c'], xor3, empty(), { searchBudget: 6 }));
    expect(result.outcome).toBe('budget-exhausted');
    expect(result.searchStop).toMatchObject({ reason: 'budget' });
    expect(result.searchStop!.limitsReached).toContain('budget');
    expect(result.searchAccounting!.effort).toBeLessThanOrEqual(6);
  });

  it('reports a drained agenda when the bounded space holds no solution', () => {
    const result = synthesize(objective(['a', 'b', 'c'], xor3, empty(), { maxGates: 1 }));
    expect(result.outcome).toBe('unsuccessful');
    expect(result.searchStop).toEqual({ policy: 'bounded-optimisation', reason: 'agenda-drained', limitsReached: [] });
  });

  it('reports missing recovery material', () => {
    const result = synthesize(objective(['a', 'b', 'c'], xor3, empty(), { mode: 'recovery-dependent' }));
    expect(result.recoveryRequirement).toBe('unmet');
    expect(result.searchStop?.reason).toBe('no-recovery-material');
  });

  it('keeps the legacy outcome and terminal text untouched', () => {
    const result = synthesize(objective(['a', 'b', 'c'], xor3, empty(), { searchBudget: 6 }));
    expect(result.trace.terminationReason).toMatch(/^budget-exhausted after effort/);
    expect(result.trace.entries.find((entry) => entry.type === 'search-terminated')).toMatchObject({ reason: 'budget-exhausted' });
  });

  it('lists hard limits sorted and without duplicates', () => {
    const lib = buildDemoLibrary({ only: 'all' }).library;
    const result = synthesize(objective(['a', 'b', 'c', 'd'], { parity: (v) => v.a! !== v.b! !== v.c! !== v.d! }, lib, { mode: 'recovery-dependent', maxGates: 3, maxDepth: 2 }));
    const limits = result.searchStop!.limitsReached;
    expect([...limits]).toEqual([...new Set(limits)].sort());
  });
});

describe('fragment profiling, canonical bindings and terminal screening', () => {
  const xor1 = () => buildDemoLibrary({ only: 'xor1' }).library;

  it('binds a symmetric two-input recovered XOR once, not once per input order', () => {
    // NOT a has the same true-row weight as XOR, so the one-gate fragment is not screened out, but XOR never
    // equals it: every binding is evaluated and none succeeds. Binding (a, b) and (b, a) are one candidate.
    const target: Formulas = { y: (v) => !v.a! };
    const result = synthesize(objective(['a', 'b'], target, xor1(), { mode: 'recovery-dependent', maxGates: 1, maxDepth: 1 }));
    expect(result.outcome).not.toBe('success');
    expect(result.searchAccounting!.terminalFragmentsScreened).toBe(0);
    expect(result.statistics.fragmentsConsidered).toBe(1);
  });

  it('still synthesises the XOR through that single canonical binding, verified independently', () => {
    const formulas: Formulas = { y: (v) => v.a! !== v.b! };
    const result = synthesize(objective(['a', 'b'], formulas, xor1(), { mode: 'recovery-dependent', maxGates: 1, maxDepth: 1 }));
    verified(result, ['a', 'b'], formulas);
    expect(result.candidates[0]!.fragmentInstances).toHaveLength(1);
  });

  it('screens terminal fragments that cannot directly satisfy an output, and reports the work', () => {
    const lib = buildDemoLibrary({ only: 'all' }).library;
    const formulas: Formulas = { y: (v) => v.a! !== v.b! };
    const result = synthesize(objective(['a', 'b'], formulas, lib, { mode: 'recovery-dependent', maxGates: 1, maxDepth: 1 }));
    verified(result, ['a', 'b'], formulas);
    expect(result.searchAccounting!.terminalFragmentsScreened).toBeGreaterThanOrEqual(2); // the AND and the OR
    expect(result.searchAccounting!.profileRowsExamined).toBeGreaterThan(0);
    expect(result.recoveryRequirement).toBe('satisfied');
  });

  it('never screens an intermediate fragment: a fragment smaller than the allowance is always enumerated', () => {
    const lib = buildDemoLibrary({ only: 'all' }).library;
    const parity3 = synthesize(objective(['a', 'b', 'c'], xor3, lib, { mode: 'recovery-dependent', maxGates: 5, maxDepth: 4 }));
    verified(parity3, ['a', 'b', 'c'], xor3);
    expect(parity3.recoveryRequirement).toBe('satisfied');
  });

  it('counts profile work separately from search effort', () => {
    const result = synthesize(objective(['a', 'b'], { y: (v) => v.a! !== v.b! }, xor1(), { mode: 'recovery-dependent', maxGates: 1, maxDepth: 1 }));
    const accounting = result.searchAccounting!;
    expect(accounting.effort).toBe(accounting.novelEffort + accounting.alternativeEffort + accounting.duplicateEffort + accounting.failedEffort);
    expect(accounting.profileRowsExamined).toBeGreaterThan(0);
  });
});

describe('serial cross-source recovery: (a XOR b) AND NOT c', () => {
  // One-gate XOR from wrong-carry-adder feeds a two-gate AND-NOT from the contextually rejected mux.
  const inputs = ['a', 'b', 'c'];
  const z: Formulas = { z: (v) => (v.a! !== v.b!) && !v.c! };
  const library = () => {
    const all = buildDemoLibrary({ only: 'all' }).library.listAll();
    const pick = (source: string, signature: string, gates: number) => {
      const found = all.filter((f) => f.signature === signature && f.circuit.gates.length === gates && f.provenance.length === 1 && f.provenance[0]!.sourceCircuitId === source);
      expect(found).toHaveLength(1);
      return found[0]!;
    };
    const lib = new FragmentLibrary();
    unwrap(lib.addFragment(pick('wrong-carry-adder', '2:0110', 1)));
    unwrap(lib.addFragment(pick('contextual-reject', '2:0010', 2)));
    return lib;
  };

  it('uses both recovered roots, with exact gate mappings, and both verifiably influence z', () => {
    const result = synthesize(objective(inputs, z, library(), { mode: 'recovery-dependent', maxGates: 3, maxDepth: 3 }));
    verified(result, inputs, z);
    expect(result.recoveryRequirement).toBe('satisfied');
    expect(result.circuit!.gates).toHaveLength(3);

    const instances = result.candidates[0]!.fragmentInstances;
    expect(instances.map((i) => i.provenance.sourceCircuitId).sort()).toEqual(['contextual-reject', 'wrong-carry-adder']);
    const xor = instances.find((i) => i.provenance.sourceCircuitId === 'wrong-carry-adder')!;
    const andNot = instances.find((i) => i.provenance.sourceCircuitId === 'contextual-reject')!;
    for (const instance of instances) {
      expect(instance.contributesToOutputs).toEqual(['z']);
      expect(instance.reachableOutputs).toEqual(['z']);
    }
    // The downstream fragment drives z; the XOR feeds the downstream fragment's boundary.
    expect(result.circuit!.outputs[0]!.source).toBe(andNot.outputSignal);
    expect(Object.values(andNot.boundaryMapping)).toContain(xor.outputSignal);
    // Mappings: every original gate id maps to a distinct generated gate present in the circuit, with the original type.
    const generated = new Map(result.circuit!.gates.map((g) => [g.id, g.type]));
    for (const instance of instances) {
      expect(Object.keys(instance.gateMapping).sort()).toEqual([...instance.provenance.originalGateIds].sort());
      for (const id of Object.values(instance.gateMapping)) expect(generated.has(id)).toBe(true);
    }
    // Original connections and ports are preserved through the mapping.
    for (const instance of instances) {
      const edges = new Set(result.circuit!.connections.map((c) => `${c.from}>${c.to.gateId}:${c.to.port}`));
      for (const original of instance.provenance.originalConnections) {
        const target = instance.gateMapping[original.to.gateId]!;
        const from = instance.gateMapping[original.from] ?? instance.boundaryMapping[original.from];
        expect(edges.has(`${from}>${target}:${original.to.port}`)).toBe(true);
      }
    }
  });

  it('is deterministic and leaves the library untouched', () => {
    const lib = library();
    const before = lib.serialize();
    const run = () => synthesize(objective(inputs, z, lib, { mode: 'recovery-dependent', maxGates: 3, maxDepth: 3 }));
    const a = run();
    const b = run();
    expect(JSON.stringify(a.circuit)).toBe(JSON.stringify(b.circuit));
    expect(JSON.stringify(a.searchAccounting)).toBe(JSON.stringify(b.searchAccounting));
    expect(JSON.stringify(a.searchStop)).toBe(JSON.stringify(b.searchStop));
    expect(lib.serialize()).toBe(before);
  });
});

describe('benchmark runner forwards policy and stop metadata', () => {
  it('runs a condition under its own policy and reports stop and verified-influence reuse separately', () => {
    const spec = {
      id: 'parity3', inputs: ['a', 'b', 'c'], outputs: ['parity'], truthTable: expectedTable(['a', 'b', 'c'], xor3),
    };
    const objectives = [{ id: 'parity3', description: 'p', specification: spec, maxGates: 5, maxDepth: 4, searchBudget: 100_000 }];
    const lib = buildDemoLibrary({ only: 'xor4' }).library;
    const runs = runBenchmark({
      objectives, now: () => 0,
      conditions: [
        { id: 'A', label: 'a', mode: 'primitive-only', library: empty(), searchPolicy: 'first-verified' },
        { id: 'C', label: 'c', mode: 'recovery-dependent', library: lib },
      ],
    });
    const [a, c] = runs;
    expect(a!.executed && a!.stop).toMatchObject({ policy: 'first-verified', reason: 'first-verified' });
    expect(c!.executed && c!.stop).toMatchObject({ policy: 'bounded-optimisation' });
    if (c!.executed) {
      expect(c!.resultKind).toBe('success-with-reuse');
      expect(c!.reuse.functionalInstances).toBeGreaterThan(0);
      expect(c!.reuse.influentialGates).toBeGreaterThan(0);
      expect(c!.reuse.influentialGates).toBeLessThanOrEqual(c!.reuse.gates);
    }
  });
});
