/**
 * Seeded, deterministic property checks for the Stage 3 engine.
 *
 * No property-testing dependency: a tiny mulberry32 PRNG with fixed seeds
 * drives each property, so every run checks exactly the same cases.
 */
import { describe, expect, it } from 'vitest';
import {
  FragmentLibrary,
  computeFragmentVector,
  extractFragments,
  generateTruthTable,
  inputSignalVectors,
  rankCandidates,
  simulateCircuit,
  synthesize,
  TraceBuilder,
  validateCircuit,
} from '../../src/engine';
import type { SpecTruthTableRow, SynthesisCandidate, SynthesisObjective, TraceEntry } from '../../src/engine';
import { GATE_ARITY, GATE_TYPES } from '../../src/engine/gates';
import { combineCircuits, instantiateFragment, pruneUnused, validateTransformedCircuit } from '../../src/engine/transform';
import type { Circuit, Connection, GateNode, GateType } from '../../src/engine/types';

// --- seeded generator and helpers -------------------------------------------

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = () => number;

const int = (rng: Rng, min: number, max: number): number => min + Math.floor(rng() * (max - min + 1));
const pick = <T>(rng: Rng, items: readonly T[]): T => items[int(rng, 0, items.length - 1)] as T;

/** Random valid acyclic circuit of primitive gates over 2..4 inputs, with 1..2 outputs. */
function randomCircuit(rng: Rng, id: string): Circuit {
  const inputCount = int(rng, 2, 4);
  const gateCount = int(rng, 1, 8);
  const inputs = Array.from({ length: inputCount }, (_, k) => ({ id: `i${k}` }));
  const gates: GateNode[] = [];
  const connections: Connection[] = [];
  const pool: string[] = inputs.map((input) => input.id);
  for (let g = 0; g < gateCount; g++) {
    const type: GateType = pick(rng, GATE_TYPES);
    const gateId = `g${g}`;
    gates.push({ id: gateId, type });
    for (let port = 0; port < GATE_ARITY[type]; port++) {
      connections.push({ from: pick(rng, pool), to: { gateId, port } });
    }
    pool.push(gateId);
  }
  const outputCount = Math.min(int(rng, 1, 2), gateCount);
  const sources = new Set<string>();
  while (sources.size < outputCount) sources.add(`g${int(rng, 0, gateCount - 1)}`);
  const outputs = [...sources].map((source, k) => ({ id: `o${k}`, source }));
  return { id, inputs, gates, outputs, connections };
}

/** Independent plain-JS gate semantics (does not use the engine evaluator). */
function gate(type: GateType, a: boolean, b: boolean): boolean {
  switch (type) {
    case 'AND': return a && b;
    case 'OR': return a || b;
    case 'XOR': return a !== b;
    case 'NAND': return !(a && b);
    case 'NOR': return !(a || b);
    case 'XNOR': return a === b;
    case 'NOT': return !a;
  }
}

/** Independent evaluation of a circuit on one assignment: memoized recursion over port sources. */
function evaluateOutputs(circuit: Circuit, assignment: Readonly<Record<string, boolean>>): Record<string, boolean> {
  const byGate = new Map(circuit.gates.map((g) => [g.id, g]));
  const portSource = new Map(circuit.connections.map((c) => [`${c.to.gateId}/${c.to.port}`, c.from]));
  const memo = new Map<string, boolean>();
  const value = (id: string): boolean => {
    const cached = memo.get(id);
    if (cached !== undefined) return cached;
    const node = byGate.get(id);
    let result: boolean;
    if (node === undefined) result = assignment[id] === true;
    else {
      const a = value(portSource.get(`${id}/0`) as string);
      const b = GATE_ARITY[node.type] === 2 ? value(portSource.get(`${id}/1`) as string) : false;
      result = gate(node.type, a, b);
    }
    memo.set(id, result);
    return result;
  };
  return Object.fromEntries(circuit.outputs.map((output) => [output.id, value(output.source)]));
}

/** Every assignment of the ids, first id most significant. */
function allAssignments(ids: readonly string[]): Record<string, boolean>[] {
  return Array.from({ length: 2 ** ids.length }, (_, row) =>
    Object.fromEntries(ids.map((id, k) => [id, Math.floor(row / 2 ** (ids.length - 1 - k)) % 2 === 1])),
  );
}

function ok<T>(result: { ok: true; value: T } | { ok: false; issues: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.value;
}

const CASES = 150;

// --- P1 ---------------------------------------------------------------------

describe('P1: pruneUnused on random acyclic circuits', () => {
  it('preserves the truth table, is idempotent and yields a transformed-valid circuit', () => {
    const rng = mulberry32(0x5eed01);
    let removedSomewhere = 0;
    for (let c = 0; c < CASES; c++) {
      const circuit = randomCircuit(rng, `p1_${c}`);
      expect(validateCircuit(circuit).valid, `generator case ${c}`).toBe(true);

      const first = ok(pruneUnused(circuit));
      if (first.removedGateIds.length > 0) removedSomewhere += 1;
      const before = ok(generateTruthTable(circuit));
      const after = ok(generateTruthTable(first.circuit));
      expect(after, `case ${c}`).toEqual(before);

      const names = circuit.inputs.map((input) => input.id);
      for (const assignment of allAssignments(names)) {
        expect(evaluateOutputs(first.circuit, assignment), `case ${c}`).toEqual(evaluateOutputs(circuit, assignment));
      }

      const second = ok(pruneUnused(first.circuit));
      expect(second.circuit, `case ${c}`).toEqual(first.circuit);
      expect(second.removedGateIds).toEqual([]);

      expect(validateTransformedCircuit(first.circuit), `case ${c}`).toEqual({ valid: true, issues: [] });
      expect(first.removedGateIds.length + first.remainingGateIds.length).toBe(circuit.gates.length);
    }
    // The generator really produces dead logic, so the property is not vacuous.
    expect(removedSomewhere).toBeGreaterThan(CASES / 10);
  });
});

// --- P2 ---------------------------------------------------------------------

describe('P2: instantiated fragments simulate like their fragment vector', () => {
  it('matches computeFragmentVector under random boundary mappings', () => {
    const rng = mulberry32(0x5eed02);
    const prefixes = ['n', 'f0', '__proto__', 'constructor', 'g'];
    let instantiated = 0;
    for (let c = 0; c < CASES; c++) {
      const circuit = randomCircuit(rng, `p2_${c}`);
      const extraction = ok(extractFragments(circuit));
      if (extraction.fragments.length === 0) continue;
      const fragment = pick(rng, extraction.fragments);

      const hostIds = Array.from({ length: int(rng, 1, 4) }, (_, k) => `h${k}`);
      const mapping: Record<string, string> = {};
      for (const input of fragment.circuit.inputs) mapping[input.id] = pick(rng, hostIds);

      // Host ids that look like generated ids make the collision paths part of the property.
      const prefix = pick(rng, prefixes);
      const existing = new Set<string>([...hostIds, 'y', `${prefix}_0`, `${prefix}_2`]);
      const instance = ok(instantiateFragment({ fragment, boundaryMapping: mapping, existingIds: existing, idPrefix: prefix }));
      for (const gateNode of instance.gates) expect(existing.has(gateNode.id), `case ${c}`).toBe(false);

      const host = ok(
        combineCircuits({
          id: 'host',
          inputs: hostIds.map((id) => ({ id })),
          gateLists: [instance.gates],
          connectionLists: [instance.connections],
          outputs: [{ id: 'y', source: instance.outputSignal }],
        }),
      );

      const vectors = ok(inputSignalVectors(hostIds));
      const driven = fragment.circuit.inputs.map((input) => vectors.get(mapping[input.id] as string) ?? []);
      const expected = ok(computeFragmentVector(fragment, driven));
      const observed = allAssignments(hostIds).map((assignment) => {
        const sim = simulateCircuit(host, assignment);
        return sim.ok && sim.value.values['y'] === true;
      });
      expect(observed, `case ${c} fragment ${fragment.id}`).toEqual([...expected]);
      instantiated += 1;
    }
    expect(instantiated).toBeGreaterThan(CASES / 2);
  });
});

// --- P3 ---------------------------------------------------------------------

function objectiveFor(inputs: readonly string[], bits: string, library = new FragmentLibrary()): SynthesisObjective {
  const truthTable: SpecTruthTableRow[] = [];
  for (let r = 0; r < 2 ** inputs.length; r++) {
    const rowBits = r.toString(2).padStart(inputs.length, '0');
    truthTable.push({
      inputs: Object.fromEntries(inputs.map((id, k) => [id, rowBits[k] === '1'])),
      outputs: { y: bits[r] === '1' },
    });
  }
  return {
    inputs,
    outputs: ['y'],
    truthTable,
    maxGates: 8,
    maxDepth: 8,
    searchBudget: 50_000,
    library,
    mode: 'primitive-only',
  };
}

function checkSynthesis(inputs: readonly string[], bits: string): void {
  const objective = objectiveFor(inputs, bits);
  const result = synthesize(objective);
  expect(result.outcome, `target ${bits}: ${result.trace.terminationReason}`).toBe('success');
  const circuit = result.circuit;
  if (circuit === undefined) throw new Error('success without circuit');
  expect(result.statistics.searchEffortExpended).toBeLessThanOrEqual(objective.searchBudget);
  expect(result.statistics.searchEffortExpended + result.statistics.budgetRemaining).toBe(objective.searchBudget);

  const observed = allAssignments(inputs).map((assignment) => (evaluateOutputs(circuit, assignment)['y'] === true ? '1' : '0'));
  expect(observed.join(''), `target ${bits}`).toBe(bits);
  expect(circuit.outputs.map((output) => output.id)).toEqual(['y']);
  expect(circuit.inputs.map((input) => input.id)).toEqual([...inputs]);

  // Deterministic on re-run.
  expect(JSON.stringify(synthesize(objectiveFor(inputs, bits)))).toBe(JSON.stringify(result));
}

describe('P3: primitive-only synthesis reproduces random target functions', () => {
  it('solves all 16 two-input functions exactly', () => {
    for (let f = 0; f < 16; f++) checkSynthesis(['a', 'b'], f.toString(2).padStart(4, '0'));
  });

  it('solves a sample of three-input functions exactly', () => {
    const rng = mulberry32(0x5eed03);
    const sample = new Set<number>([0x96, 0xe8, 0x69, 0x80, 0x01, 0x00, 0xff]);
    while (sample.size < 20) sample.add(int(rng, 0, 255));
    for (const f of sample) checkSynthesis(['a', 'b', 'c'], f.toString(2).padStart(8, '0'));
    // Runs about 1.5s alone but 4.7-5.8s under parallel full-suite load, so it gets its own timeout.
  }, 15_000);
});

// --- P4 ---------------------------------------------------------------------

function shuffled<T>(rng: Rng, items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = int(rng, 0, i);
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

describe('P4: rankCandidates is invariant under input permutation', () => {
  it('returns the same order for any permutation and sorts by the documented keys', () => {
    const rng = mulberry32(0x5eed04);
    for (let c = 0; c < CASES; c++) {
      const count = int(rng, 0, 9);
      // Small metric ranges force frequent ties; unique circuit ids make the order total.
      const candidates: SynthesisCandidate[] = Array.from({ length: count }, (_, k) => ({
        circuit: randomCircuit(rng, `cand_${c}_${k}`),
        gateCount: int(rng, 1, 3),
        depth: int(rng, 1, 3),
        fragmentInstances: [],
        searchEffort: int(rng, 1, 3),
      }));
      const snapshot = candidates.map((candidate) => candidate.circuit.id);

      const reference = rankCandidates(candidates).map((candidate) => candidate.circuit.id);
      expect(candidates.map((candidate) => candidate.circuit.id)).toEqual(snapshot);
      expect([...reference].sort()).toEqual([...snapshot].sort());

      for (let p = 0; p < 4; p++) {
        const permuted = rankCandidates(shuffled(rng, candidates)).map((candidate) => candidate.circuit.id);
        expect(permuted, `case ${c} permutation ${p}`).toEqual(reference);
      }

      const byId = new Map(candidates.map((candidate) => [candidate.circuit.id, candidate]));
      const ranked = reference.map((id) => byId.get(id) as SynthesisCandidate);
      for (let i = 1; i < ranked.length; i++) {
        const prev = ranked[i - 1] as SynthesisCandidate;
        const next = ranked[i] as SynthesisCandidate;
        const order =
          prev.gateCount - next.gateCount || prev.depth - next.depth || prev.searchEffort - next.searchEffort;
        expect(order, `case ${c} position ${i}`).toBeLessThanOrEqual(0);
      }
    }
  });
});

// --- P5 ---------------------------------------------------------------------

function randomEntry(rng: Rng): TraceEntry {
  switch (int(rng, 0, 11)) {
    case 0: return { type: 'objective-accepted' };
    case 1: return { type: 'iteration-started', iteration: int(rng, 0, 9), budgetRemaining: int(rng, 0, 99) };
    case 2: return { type: 'fragment-considered', fragmentId: 'f', mappingCount: int(rng, 0, 5) };
    case 3: return { type: 'fragment-selected', fragmentId: 'f', gateCount: int(rng, 1, 5) };
    case 4: return { type: 'fragment-instantiated', fragmentId: 'f', gateCount: int(rng, 1, 5) };
    case 5: return { type: 'candidate-composed', gateCount: 3, depth: 2, fragmentInstances: 1 };
    case 6: return { type: 'primitive-expanded', gateType: pick(rng, GATE_TYPES), signalCount: int(rng, 1, 9) };
    case 7: return { type: 'candidate-evaluated', correct: rng() < 0.3, gateCount: int(rng, 1, 9) };
    case 8: return { type: 'functional-rejection', mismatchedOutputs: int(rng, 0, 3) };
    case 9: return { type: 'success', gateCount: 2, depth: 1 };
    case 10: return { type: 'search-complete', candidatesFound: int(rng, 0, 3) };
    default: return { type: 'budget-exhausted', effort: int(rng, 0, 99) };
  }
}

describe('P5: TraceBuilder counters are exact beyond the cap', () => {
  it('counts every offered entry whether or not it was stored', () => {
    const rng = mulberry32(0x5eed05);
    let overflowed = 0;
    for (let c = 0; c < CASES; c++) {
      const cap = int(rng, 1, 30);
      const offered = int(rng, 0, 200);
      const trace = new TraceBuilder(cap);
      const expected = { evaluated: 0, rejected: 0, considered: 0, instantiated: 0, expanded: 0 };
      for (let k = 0; k < offered; k++) {
        const entry = randomEntry(rng);
        trace.add(entry);
        if (entry.type === 'candidate-evaluated') {
          expected.evaluated += 1;
          if (!entry.correct) expected.rejected += 1;
        } else if (entry.type === 'fragment-considered') expected.considered += 1;
        else if (entry.type === 'fragment-instantiated') expected.instantiated += 1;
        else if (entry.type === 'primitive-expanded') expected.expanded += 1;
      }
      const label = `case ${c} cap ${cap} offered ${offered}`;
      expect(trace.candidatesEvaluated, label).toBe(expected.evaluated);
      expect(trace.rejectedCandidates, label).toBe(expected.rejected);
      expect(trace.fragmentsConsidered, label).toBe(expected.considered);
      expect(trace.fragmentsInstantiated, label).toBe(expected.instantiated);
      expect(trace.primitiveExpansions, label).toBe(expected.expanded);

      expect(trace.entries.length, label).toBeLessThanOrEqual(cap);
      expect(trace.entries.length + trace.droppedEntries, label).toBe(offered);
      if (trace.droppedEntries > 0) overflowed += 1;

      const stats = trace.getStatistics({ searchBudget: 500, searchEffortExpended: 120 });
      expect(stats, label).toEqual({
        candidatesEvaluated: expected.evaluated,
        fragmentsConsidered: expected.considered,
        searchEffortExpended: 120,
        budgetRemaining: 380,
        rejectedCandidates: expected.rejected,
      });
      const built = trace.build('done');
      expect(built.entries.length, label).toBe(trace.entries.length);
      expect(Object.hasOwn(built, 'droppedEntries'), label).toBe(trace.droppedEntries > 0);
      if (trace.droppedEntries > 0) expect(built.droppedEntries, label).toBe(trace.droppedEntries);
    }
    expect(overflowed).toBeGreaterThan(CASES / 4);
  });
});
