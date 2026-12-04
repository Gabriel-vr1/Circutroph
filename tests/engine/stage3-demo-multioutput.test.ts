/**
 * Stage 3 demonstration (task 6.5): multi-output synthesis (requirements 8.6, 8.10, 8.11).
 *
 * Real pipeline, nothing mocked: rejected fixtures in `data/` -> analyzeAgainstSpec
 * -> evidenceFromAnalysis -> extractFragments -> FragmentLibrary -> synthesize.
 * The objectives come from `data/synthesis-demo.json` and are cross-checked against
 * formulas written independently in `stage3-demo-support.ts` (plain JS operators),
 * so a wrong objective file or a wrong circuit cannot pass silently.
 *
 * Objective bounds in the data file were NOT changed for this task; both
 * objectives synthesize as declared. Observation: the full-adder search reports
 * its effort as exactly the search budget (100000 of 100000) although it succeeds.
 * The asserted contract is `effort <= budget`, which holds.
 */

import {
  DEFAULT_MAX_TRACE_ENTRIES,
  generateTruthTable,
  validateCircuit,
  validateTransformedCircuit,
  verifyAgainstObjective,
  synthesize,
} from '../../src/engine';
import type {
  Circuit,
  FragmentInstance,
  GateType,
  SynthesisCandidate,
  SynthesisMode,
  SynthesisObjective,
  SynthesisResult,
} from '../../src/engine';
import { loadCircuit } from './fixtures';
import {
  buildDemoLibraries,
  buildDemoLibrary,
  circuitTable,
  DEMO_FORMULAS,
  evaluateCircuit,
  expectedTable,
  loadDemoObjectives,
} from './stage3-demo-support';
import type { DemoObjective } from './stage3-demo-support';

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

interface Case {
  readonly id: string;
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  /** Rejected design the recovered fragment must come from. */
  readonly source: string;
  /** Whether some gate (not only a primary input) must drive several connections. */
  readonly sharedGate: boolean;
}

const CASES: readonly Case[] = [
  { id: 'half-adder-two-output', inputs: ['a', 'b'], outputs: ['sum', 'carry'], source: 'mixed-fragment-source', sharedGate: false },
  { id: 'full-adder-two-output', inputs: ['a', 'b', 'cin'], outputs: ['sum', 'cout'], source: 'wrong-carry-adder', sharedGate: true },
];

/** Every rejected design the demo library is built from, keyed by circuit id. */
const SOURCE_FILES = [
  'mixed-fragment-source.json',
  'wrong-carry-adder.json',
  'broken-adder.json',
  'contextual-reject.json',
];
const SOURCE_CIRCUITS = new Map<string, Circuit>(
  SOURCE_FILES.map((file) => {
    const circuit = loadCircuit(file);
    return [circuit.id, circuit] as const;
  }),
);

/** Gate type that always flips the output of the same inputs. */
const COMPLEMENT: Readonly<Record<string, GateType>> = {
  AND: 'NAND', NAND: 'AND', OR: 'NOR', NOR: 'OR', XOR: 'XNOR', XNOR: 'XOR',
};

// ---------------------------------------------------------------------------
// Independent graph helpers (no engine code)
// ---------------------------------------------------------------------------

/** Ids of the gates in the backward cone of `sourceId` (including itself when it is a gate). */
function coneGates(circuit: Circuit, sourceId: string): ReadonlySet<string> {
  const gateIds = new Set(circuit.gates.map((gate) => gate.id));
  const drivers = new Map<string, string[]>();
  for (const connection of circuit.connections) {
    drivers.set(connection.to.gateId, [...(drivers.get(connection.to.gateId) ?? []), connection.from]);
  }
  const cone = new Set<string>();
  const stack = [sourceId];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (!gateIds.has(node) || cone.has(node)) continue;
    cone.add(node);
    stack.push(...(drivers.get(node) ?? []));
  }
  return cone;
}

/** Number of connections driven by each signal (input or gate) that drives at least one. */
function fanOut(circuit: Circuit): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const connection of circuit.connections) counts.set(connection.from, (counts.get(connection.from) ?? 0) + 1);
  return counts;
}

function orphanGates(circuit: Circuit): readonly string[] {
  const live = new Set<string>();
  for (const output of circuit.outputs) for (const id of coneGates(circuit, output.source)) live.add(id);
  return circuit.gates.map((gate) => gate.id).filter((id) => !live.has(id));
}

/** Output ids whose backward cone contains at least one of `gateIds`. */
function outputsDependingOn(circuit: Circuit, gateIds: readonly string[]): readonly string[] {
  return circuit.outputs
    .filter((output) => {
      const cone = coneGates(circuit, output.source);
      return gateIds.some((id) => cone.has(id));
    })
    .map((output) => output.id)
    .sort();
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

// ---------------------------------------------------------------------------
// Mutations (return modified copies; the original is never touched)
// ---------------------------------------------------------------------------

/** Rotate output sources so each output reads another output's signal. */
function withSwappedOutputSources(circuit: Circuit): Circuit {
  const sources = circuit.outputs.map((output) => output.source);
  return {
    ...circuit,
    outputs: circuit.outputs.map((output, index) => ({ ...output, source: sources[(index + 1) % sources.length]! })),
  };
}

/** Replace one gate by its complement type (same inputs, always opposite output). */
function withComplementedGate(circuit: Circuit, gateId: string): Circuit {
  return {
    ...circuit,
    gates: circuit.gates.map((gate) => {
      if (gate.id !== gateId) return gate;
      const complement = COMPLEMENT[gate.type];
      if (complement === undefined) throw new Error(`no complement for gate type ${gate.type}`);
      return { ...gate, type: complement };
    }),
  };
}

// ---------------------------------------------------------------------------
// Demonstrations
// ---------------------------------------------------------------------------

describe.each(CASES)('multi-output synthesis: $id', (testCase) => {
  const libraries = buildDemoLibraries();
  const { analyses } = buildDemoLibrary({ only: 'all' });
  const demo: DemoObjective = loadDemoObjectives(libraries).find((item) => item.id === testCase.id)!;
  const { objective } = demo;
  const librarySnapshot = objective.library.serialize();
  const result: SynthesisResult = synthesize(objective);

  /** Gate that is only used after the success assertion has passed. */
  function solved(): { readonly circuit: Circuit; readonly result: SynthesisResult } {
    if (result.outcome !== 'success' || result.circuit === undefined) {
      throw new Error(`objective '${testCase.id}' did not synthesize: ${result.outcome} (${result.trace.terminationReason})`);
    }
    return { circuit: result.circuit, result };
  }

  const formulas = DEMO_FORMULAS[testCase.id]!;

  it('synthesizes successfully with the recovery requirement satisfied (checked first)', () => {
    expect(result.outcome).toBe('success');
    expect(result.recoveryRequirement).toBe('satisfied');
    expect(result.outcome).toBe(demo.expected.outcome);
    expect(result.recoveryRequirement).toBe(demo.expected.recoveryRequirement);
    expect(result.circuit).toBeDefined();
    expect(result.candidates.length).toBeGreaterThan(0);
  });

  it('uses an objective whose truth table equals the independently derived one', () => {
    expect(objective.mode).toBe('recovery-dependent');
    expect(objective.inputs).toEqual(testCase.inputs);
    expect(objective.outputs).toEqual(testCase.outputs);
    expect(formulas.inputs).toEqual(testCase.inputs);
    expect(Object.keys(formulas.outputs)).toEqual(testCase.outputs);
    expect(objective.truthTable).toHaveLength(2 ** testCase.inputs.length);
    expect(objective.truthTable).toStrictEqual(expectedTable(testCase.inputs, formulas.outputs));
  });

  it('satisfies the full truth table of BOTH outputs (independent evaluator and engine)', () => {
    const { circuit } = solved();
    const expected = expectedTable(objective.inputs, formulas.outputs);

    // Independent plain-JS evaluator: exact boolean equality on every row and output.
    expect(circuitTable(circuit, objective.inputs, objective.outputs)).toStrictEqual(expected);
    for (const row of expected) {
      const actual = evaluateCircuit(circuit, row.inputs);
      for (const name of objective.outputs) expect(actual[name]).toBe(row.outputs[name]);
    }

    // Engine truth table, compared with the same independently derived expectation.
    const generated = generateTruthTable(circuit);
    if (!generated.ok) throw new Error(JSON.stringify(generated.issues));
    const table = generated.value;
    expect(sorted(table.inputIds)).toEqual(sorted(objective.inputs));
    expect(sorted(table.outputIds)).toEqual(sorted(objective.outputs));
    const engineRows = table.rows.map((row) => ({
      inputs: Object.fromEntries(table.inputIds.map((id, index) => [id, row.inputs[index]])),
      outputs: Object.fromEntries(table.outputIds.map((id, index) => [id, row.outputs[index]])),
    }));
    expect(engineRows).toStrictEqual(expectedTable(table.inputIds, formulas.outputs));

    // The engine's own objective verifier agrees.
    const verdict = verifyAgainstObjective(circuit, objective);
    expect(verdict).toMatchObject({ correct: true, structurallyValid: true, mismatches: [], rowsChecked: expected.length });
  });

  it('exposes exactly the declared inputs and outputs', () => {
    const { circuit } = solved();
    expect(sorted(circuit.inputs.map((input) => input.id))).toEqual(sorted(testCase.inputs));
    expect(sorted(circuit.outputs.map((output) => output.id))).toEqual(sorted(testCase.outputs));
    // Two named outputs, each with its own distinct source gate.
    expect(circuit.outputs).toHaveLength(2);
    const gateIds = new Set(circuit.gates.map((gate) => gate.id));
    for (const output of circuit.outputs) expect(gateIds.has(output.source)).toBe(true);
    expect(new Set(circuit.outputs.map((output) => output.source)).size).toBe(2);
  });

  it('builds a structurally valid circuit without orphaned gates', () => {
    const { circuit } = solved();
    expect(validateCircuit(circuit).valid).toBe(true);
    expect(validateTransformedCircuit(circuit)).toEqual({ valid: true, issues: [] });
    expect(orphanGates(circuit)).toEqual([]);
  });

  it('shares structure between the outputs and is not larger than two independent solutions', () => {
    const { circuit } = solved();
    const best = result.candidates[0]!;
    expect(best.gateCount).toBe(circuit.gates.length);
    expect(best.gateCount).toBeLessThanOrEqual(objective.maxGates);

    // Sharing as it actually appears in the circuit.
    const fan = fanOut(circuit);
    const inputIds = new Set(circuit.inputs.map((input) => input.id));
    const sharedInputs = [...fan].filter(([id, count]) => inputIds.has(id) && count > 1);
    expect(sharedInputs.length).toBeGreaterThan(0);
    const sharedGates = [...fan].filter(([id, count]) => !inputIds.has(id) && count > 1);
    if (testCase.sharedGate) expect(sharedGates.length).toBeGreaterThan(0);
    // Some gate lies in the cone of both outputs only when a gate signal is shared.
    const cones = circuit.outputs.map((output) => coneGates(circuit, output.source));
    const inBoth = [...cones[0]!].filter((id) => cones[1]!.has(id));
    if (testCase.sharedGate) expect(inBoth.length).toBeGreaterThan(0);

    // Baseline: the cheapest solution of each output alone under the same bounds
    // (recovery-dependent when that is feasible, otherwise primitive-only; an
    // output that cannot use the recovered fragment is simply built from primitives).
    let independentSum = 0;
    for (const name of objective.outputs) {
      const single = (mode: SynthesisMode): SynthesisObjective => ({
        ...objective,
        outputs: [name],
        truthTable: objective.truthTable.map((row) => ({ inputs: row.inputs, outputs: { [name]: row.outputs[name]! } })),
        mode,
      });
      let run = synthesize(single('recovery-dependent'));
      if (run.outcome !== 'success') run = synthesize(single('primitive-only'));
      expect(run.outcome).toBe('success');
      const cheapest = run.candidates[0]!;
      // The baseline is itself verified against the independent formula.
      expect(circuitTable(cheapest.circuit, objective.inputs, [name])).toStrictEqual(
        expectedTable(objective.inputs, { [name]: formulas.outputs[name]! }),
      );
      independentSum += cheapest.gateCount;
    }
    expect(best.gateCount).toBeLessThanOrEqual(independentSum);
  });

  it('traces every recovered gate to a real rejected source circuit in data/', () => {
    const { circuit } = solved();
    const library = objective.library;
    const claimedGateIds: string[] = [];
    let functionalInstances = 0;

    for (const candidate of result.candidates) {
      expect(candidate.fragmentInstances.length).toBeGreaterThan(0);
      const circuitGates = new Map(candidate.circuit.gates.map((gate) => [gate.id, gate]));
      for (const instance of candidate.fragmentInstances) {
        const fragment = library.getById(instance.fragmentId);
        expect(fragment).toBeDefined();
        const source = SOURCE_CIRCUITS.get(instance.provenance.sourceCircuitId);
        expect(source).toBeDefined();
        expect(instance.provenance.sourceCircuitId).toBe(testCase.source);

        // The source really is a rejected design with matching recovery evidence.
        const analysis = analyses.find((item) => item.circuitId === source!.id);
        expect(analysis).toBeDefined();
        expect(analysis!.outcome).toBe('functionally-incorrect');
        expect(instance.provenance.recoveryEvidence).toMatchObject({
          basis: 'functional-failure',
          analysisId: analysis!.analysisId,
          circuitId: source!.id,
        });
        expect(instance.provenance.recoveryEvidence?.sourceCircuit).toEqual(source);

        // Every fragment gate is mapped, traces to an original gate of that source, and keeps its type.
        const mapping = instance.gateMapping;
        const originals = Object.keys(mapping);
        expect(sorted(originals)).toEqual(sorted(instance.provenance.originalGateIds));
        expect(sorted(originals)).toEqual(sorted(fragment!.circuit.gates.map((gate) => gate.id)));
        for (const original of originals) {
          const instantiatedId = mapping[original]!;
          const sourceGate = source!.gates.find((gate) => gate.id === original);
          expect(sourceGate).toBeDefined();
          const instantiated = circuitGates.get(instantiatedId);
          expect(instantiated).toBeDefined();
          expect(instantiated!.type).toBe(sourceGate!.type);
          claimedGateIds.push(instantiatedId);
        }
        const rootOriginal = instance.provenance.outputRootId;
        expect(mapping[rootOriginal]).toBe(instance.outputSignal);

        // Internal connectivity and boundary wiring were carried over port for port.
        const boundaryOf = new Map(instance.provenance.boundaryMappings.map((entry) => [entry.sourceNodeId, entry.fragmentInputId]));
        for (const original of instance.provenance.originalConnections) {
          const fromBoundary = boundaryOf.get(original.from);
          const from = fromBoundary === undefined ? mapping[original.from] : instance.boundaryMapping[fromBoundary];
          expect(from).toBeDefined();
          expect(candidate.circuit.connections).toContainEqual({
            from,
            to: { gateId: mapping[original.to.gateId], port: original.to.port },
          });
        }

        // Contribution claim, verified by traversing the circuit.
        const instantiatedIds = originals.map((original) => mapping[original]!);
        expect(instance.contributesToOutputs).toEqual(outputsDependingOn(candidate.circuit, instantiatedIds));
        if (instance.contributesToOutputs.length > 0) functionalInstances++;
        for (const name of instance.contributesToOutputs) {
          expect(objective.outputs).toContain(name);
        }
      }
    }
    // Generated gate ids are unique per candidate: no two instances claim the same gate.
    for (const candidate of result.candidates) {
      const ids = candidate.fragmentInstances.flatMap((instance) => Object.values(instance.gateMapping));
      expect(new Set(ids).size).toBe(ids.length);
    }
    expect(claimedGateIds.length).toBeGreaterThan(0);
    expect(functionalInstances).toBeGreaterThan(0);
    // The returned circuit is the first-ranked candidate and carries its provenance.
    expect(circuit).toEqual(result.candidates[0]!.circuit);
  });

  it('keeps effort within budget and records the termination in the trace', () => {
    solved();
    const { statistics, trace } = result;
    expect(statistics.searchEffortExpended).toBeLessThanOrEqual(objective.searchBudget);
    expect(statistics.budgetRemaining).toBe(objective.searchBudget - statistics.searchEffortExpended);
    for (const candidate of result.candidates) {
      expect(candidate.searchEffort).toBeLessThanOrEqual(statistics.searchEffortExpended);
    }
    // The trace is bounded by design (requirement 7.3): the full-adder search offers far more
    // entries than the cap, so some are dropped, but terminal entries are reserved and kept.
    expect(trace.entries.length).toBeLessThanOrEqual(DEFAULT_MAX_TRACE_ENTRIES);
    const types = trace.entries.map((entry) => entry.type);
    expect(types[0]).toBe('objective-accepted');
    expect(types).toContain('success');
    const terminated = trace.entries.find((entry) => entry.type === 'search-terminated');
    expect(terminated).toMatchObject({ effort: statistics.searchEffortExpended });
  });

  it('ranks verified candidates by (gate count, depth) non-decreasing', () => {
    solved();
    const keys = result.candidates.map((candidate: SynthesisCandidate) => [candidate.gateCount, candidate.depth] as const);
    for (let i = 1; i < keys.length; i++) {
      const [previousGates, previousDepth] = keys[i - 1]!;
      const [gates, depth] = keys[i]!;
      expect(gates > previousGates || (gates === previousGates && depth >= previousDepth)).toBe(true);
    }
    for (const candidate of result.candidates) {
      expect(candidate.gateCount).toBe(candidate.circuit.gates.length);
      expect(candidate.depth).toBeLessThanOrEqual(objective.maxDepth);
      expect(candidate.gateCount).toBeLessThanOrEqual(objective.maxGates);
      // Every returned candidate is independently correct, not just the first.
      expect(circuitTable(candidate.circuit, objective.inputs, objective.outputs)).toStrictEqual(objective.truthTable);
      expect(validateTransformedCircuit(candidate.circuit).valid).toBe(true);
    }
  });

  it('is deterministic and leaves the library serialization unchanged', () => {
    solved();
    expect(objective.library.serialize()).toBe(librarySnapshot);
    // A second run on freshly rebuilt (not shared) material gives the identical result.
    const again = loadDemoObjectives(buildDemoLibraries()).find((item) => item.id === testCase.id)!;
    const second = synthesize(again.objective);
    expect(second).toStrictEqual(result);
    expect(JSON.stringify(second)).toBe(JSON.stringify(result));
    // And a repeat on the shared library does not change it either.
    expect(synthesize(objective)).toStrictEqual(result);
    expect(objective.library.serialize()).toBe(librarySnapshot);
  });

  describe('mutation resistance', () => {
    it('accepts the unmodified circuit (control)', () => {
      const { circuit } = solved();
      expect(verifyAgainstObjective(circuit, objective).correct).toBe(true);
    });

    it('detects swapped output sources', () => {
      const { circuit } = solved();
      const mutated = withSwappedOutputSources(circuit);
      expect(mutated).not.toEqual(circuit);
      // Still structurally valid, so the rejection is functional, not structural.
      expect(validateCircuit(mutated).valid).toBe(true);
      const verdict = verifyAgainstObjective(mutated, objective);
      expect(verdict.structurallyValid).toBe(true);
      expect(verdict.correct).toBe(false);
      expect(verdict.mismatches.length).toBeGreaterThan(0);
      // The independent evaluator disagrees as well.
      expect(circuitTable(mutated, objective.inputs, objective.outputs)).not.toStrictEqual(objective.truthTable);
    });

    it('detects a wrong gate in place of every recovered instance root that drives an output', () => {
      const { circuit, result: solvedResult } = solved();
      const best = solvedResult.candidates[0]!;
      const outputSources = new Set(circuit.outputs.map((output) => output.source));
      const roots = best.fragmentInstances.filter((instance: FragmentInstance) => outputSources.has(instance.outputSignal));
      expect(roots.length).toBeGreaterThan(0);
      for (const instance of roots) {
        const mutated = withComplementedGate(circuit, instance.outputSignal);
        expect(validateCircuit(mutated).valid).toBe(true);
        const verdict = verifyAgainstObjective(mutated, objective);
        expect(verdict.structurallyValid).toBe(true);
        expect(verdict.correct).toBe(false);
        expect(verdict.mismatches.length).toBeGreaterThan(0);
        expect(circuitTable(mutated, objective.inputs, objective.outputs)).not.toStrictEqual(objective.truthTable);
      }
    });
  });
});
