import { describe, expect, it } from 'vitest';
import { FragmentLibrary, synthesize } from '../../src/engine';
import type { Circuit, Fragment, SynthesisObjective, SynthesisResult } from '../../src/engine';
import { buildDemoLibrary, circuitTable, expectedTable } from './stage3-demo-support';
import { loadCircuit, unwrap } from './fixtures';

/**
 * Requirement 8.5: synthesis using at least two DISTINCT recovered fragments.
 *
 * Honest scope. A fragment is a circuit of primitive gates, so a primitive-only replacement
 * of any fragment instance always has the same gate count. The search therefore cannot be
 * FORCED to use two fragments; it can only choose them when its own ranking prefers them.
 * This objective is built so that the real search's best-ranked minimal circuit does contain
 * one instance each of two different recovered fragments (a single-gate XOR from
 * wrong-carry-adder and an AND-NOT pair from contextual-reject), each feeding a different
 * output. The test fails if the ranking ever stops choosing that circuit; it does not claim
 * that no equal-cost circuit with primitives exists.
 */

const INPUTS = ['a', 'b'] as const;
const FORMULAS = {
  x: (v: Readonly<Record<string, boolean>>) => v.a !== v.b,
  y: (v: Readonly<Record<string, boolean>>) => v.a === true && v.b === false,
};

/** Pick a recovered fragment from the real pipeline library by function and structure. */
function pick(all: readonly Fragment[], signature: string, types: readonly string[], source: string): Fragment {
  const found = all.filter((fragment) =>
    fragment.signature === signature &&
    fragment.circuit.gates.map((gate) => gate.type).join(',') === types.join(',') &&
    fragment.provenance.every((origin) => origin.sourceCircuitId === source));
  if (found.length !== 1) throw new Error(`expected exactly one ${types.join('+')} fragment from ${source}, found ${found.length}`);
  return found[0] as Fragment;
}

function build(): { objective: SynthesisObjective; xor: Fragment; andNot: Fragment; library: FragmentLibrary } {
  const all = buildDemoLibrary({ only: 'all' }).library.listAll();
  const xor = pick(all, '2:0110', ['XOR'], 'wrong-carry-adder');
  const andNot = pick(all, '2:0010', ['AND', 'NOT'], 'contextual-reject');
  const library = new FragmentLibrary();
  unwrap(library.addFragment(xor));
  unwrap(library.addFragment(andNot));
  const objective: SynthesisObjective = {
    inputs: INPUTS,
    outputs: ['x', 'y'],
    truthTable: expectedTable(INPUTS, FORMULAS),
    maxGates: 3,
    maxDepth: 4,
    searchBudget: 100_000,
    library,
    mode: 'recovery-dependent',
  };
  return { objective, xor, andNot, library };
}

/** Check that every gate of an instance traces to the real source circuit file. */
function expectTracesToSource(result: SynthesisResult, fragment: Fragment): void {
  const circuit = result.circuit as Circuit;
  const instance = (result.candidates[0]?.fragmentInstances ?? []).find((each) => each.fragmentId === fragment.id);
  if (instance === undefined) throw new Error(`no instance of ${fragment.id}`);
  const source = loadCircuit(`${instance.provenance.sourceCircuitId}.json`);
  const origin = fragment.provenance.find((each) => each.sourceCircuitId === instance.provenance.sourceCircuitId);
  expect(origin).toBeDefined();

  const finalGates = new Map(circuit.gates.map((gate) => [gate.id, gate.type]));
  const sourceGates = new Map(source.gates.map((gate) => [gate.id, gate.type]));
  const originalIds = [...instance.provenance.originalGateIds].sort();
  expect(Object.keys(instance.gateMapping).sort()).toEqual(originalIds);
  // The source circuit's boundary node behind each fragment input, via the recorded boundary mapping.
  const fragmentInputOf = new Map(instance.provenance.boundaryMappings.map((entry) => [entry.sourceNodeId, entry.fragmentInputId]));

  for (const originalId of originalIds) {
    const mapped = instance.gateMapping[originalId] as string;
    expect(finalGates.get(mapped)).toBe(sourceGates.get(originalId));
    const sourceWires = source.connections.filter((wire) => wire.to.gateId === originalId);
    const finalWires = circuit.connections.filter((wire) => wire.to.gateId === mapped);
    expect(finalWires).toHaveLength(sourceWires.length);
    for (const wire of sourceWires) {
      const driver = originalIds.includes(wire.from)
        ? instance.gateMapping[wire.from]
        : instance.boundaryMapping[fragmentInputOf.get(wire.from) as string];
      expect(driver).toBeDefined();
      expect(finalWires).toContainEqual({ from: driver, to: { gateId: mapped, port: wire.to.port } });
    }
  }
  expect(instance.outputSignal).toBe(instance.gateMapping[instance.provenance.outputRootId]);
}

describe('demonstration: two distinct recovered fragments (Requirement 8.5)', () => {
  it('selects two fragments from the real pipeline that really are different library entries', () => {
    const { xor, andNot } = build();
    expect(xor.id).not.toBe(andNot.id);
    expect(xor.provenance[0]?.sourceCircuitId).toBe('wrong-carry-adder');
    expect(andNot.provenance[0]?.sourceCircuitId).toBe('contextual-reject');
  });

  it('synthesizes the objective with one instance of each fragment, both contributing', () => {
    const { objective, xor, andNot, library } = build();
    const before = library.serialize();
    const result = synthesize(objective);

    expect(result.outcome).toBe('success');
    expect(result.recoveryRequirement).toBe('satisfied');
    const best = result.candidates[0];
    if (best === undefined || result.circuit === undefined) throw new Error('expected a best candidate');
    expect(result.circuit).toBe(best.circuit);
    expect(best.gateCount).toBe(3);

    // Two instances, two DIFFERENT fragment ids, each with its own non-empty contribution.
    expect(best.fragmentInstances).toHaveLength(2);
    const [first, second] = best.fragmentInstances;
    expect(first?.fragmentId).not.toBe(second?.fragmentId);
    expect(new Set(best.fragmentInstances.map((instance) => instance.fragmentId))).toEqual(new Set([xor.id, andNot.id]));
    for (const instance of best.fragmentInstances) expect(instance.contributesToOutputs.length).toBeGreaterThan(0);
    const contributes = (id: string) => best.fragmentInstances.find((instance) => instance.fragmentId === id)?.contributesToOutputs;
    expect(contributes(xor.id)).toEqual(['x']);
    expect(contributes(andNot.id)).toEqual(['y']);

    // Independent oracle (plain JS operators), not the engine's simulator.
    expect(circuitTable(result.circuit, INPUTS, objective.outputs)).toEqual(objective.truthTable);

    // Every recovered gate traces to its real source circuit.
    expectTracesToSource(result, xor);
    expectTracesToSource(result, andNot);

    expect(library.serialize()).toBe(before);
  });

  it('is limited honestly: an equal-cost circuit without recovered material also exists', () => {
    const { objective } = build();
    const primitive = synthesize({ ...objective, mode: 'primitive-only' });
    expect(primitive.outcome).toBe('success');
    // Same gate count, so use of two fragments is a ranking choice, not a necessity.
    expect(primitive.candidates[0]?.gateCount).toBe(3);
    expect(primitive.candidates[0]?.fragmentInstances).toEqual([]);
  });
});
