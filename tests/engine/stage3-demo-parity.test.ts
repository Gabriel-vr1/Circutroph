/**
 * Stage 3 demonstration 6.4: parity / XOR-composition objectives synthesised
 * from the REAL Stage 2 recovery pipeline (rejected fixtures ->
 * `analyzeAgainstSpec` -> recovery evidence -> `extractFragments` ->
 * `FragmentLibrary`) by the REAL `synthesize` entry point.
 *
 * Objectives (data/synthesis-demo.json, defined independently of any solution):
 *   - `parity3`             a XOR b XOR c, only the recovered four-gate XOR available
 *   - `xor-plus-primitive`  (a XOR b) AND c, only the recovered four-gate XOR available
 *   - `two-fragments`       a XOR b XOR c XOR d, only the recovered single-gate XOR available
 *
 * Verification never trusts the engine's own judgement alone: the circuit is
 * cross-checked with the independent evaluator from `stage3-demo-support`
 * (plain JS booleans) as well as with `generateTruthTable`, and every recovered
 * gate is traced back to the rejected design it came from.
 *
 * Requirements: 6.1-6.4, 6.8, 8.1-8.3, 8.8-8.11.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  calculateMetrics,
  generateTruthTable,
  parseCircuitJson,
  synthesize,
  validateCircuit,
} from '../../src/engine';
import type { Circuit, FragmentInstance, SynthesisResult } from '../../src/engine';
import { computeStructuralKey } from '../../src/engine/fragment';
import {
  buildDemoLibrary,
  buildDemoLibraries,
  circuitTable,
  DEMO_FORMULAS,
  expectedTable,
  loadDemoObjectives,
} from './stage3-demo-support';
import type { DemoObjective } from './stage3-demo-support';

const DATA_DIR = resolve(import.meta.dirname, '../../data');
const OBJECTIVE_IDS = ['parity3', 'xor-plus-primitive', 'two-fragments'] as const;

// ---------------------------------------------------------------------------
// Fixtures and helpers
// ---------------------------------------------------------------------------

/** Every circuit fixture in `data/` (spec, library and malformed files are skipped), by circuit id. */
function loadAllFixtureCircuits(): ReadonlyMap<string, Circuit> {
  const circuits = new Map<string, Circuit>();
  for (const name of readdirSync(DATA_DIR).sort()) {
    if (!name.endsWith('.json') || name.endsWith('.spec.json')) continue;
    const parsed = parseCircuitJson(readFileSync(resolve(DATA_DIR, name), 'utf-8'));
    if (parsed.ok) circuits.set(parsed.value.id, parsed.value);
  }
  return circuits;
}

/** Canonical structure (names of nodes erased, port order kept) of every output cone. */
function canonicalStructure(circuit: Circuit): string {
  const cones = circuit.outputs
    .map((output) => computeStructuralKey(circuit.gates, circuit.connections, output.source))
    .sort();
  return `${circuit.inputs.length}in/${circuit.gates.length}g/${cones.join('|')}`;
}

function own(record: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

const fixtureCircuits = loadAllFixtureCircuits();
/** Rejected designs (sources of the recovery libraries) in `buildDemoLibrary` order. */
const REJECTED_SOURCES = ['mixed-fragment-source', 'wrong-carry-adder', 'broken-adder', 'contextual-reject'];

// ---------------------------------------------------------------------------
// Shared real pipeline (built once, reused by all objectives)
// ---------------------------------------------------------------------------

const build = buildDemoLibrary({ only: 'all' });
const libraries = buildDemoLibraries();
const demoObjectives = loadDemoObjectives(libraries);
const report: Record<string, unknown>[] = [];

afterAll(() => {
  console.info(`stage3 parity demonstration report: ${JSON.stringify(report)}`);
});

describe('Stage 3 pipeline inputs are real rejected designs', () => {
  it('analyses every source as rejected and the objectives pick the intended libraries', () => {
    expect(build.analyses.map((analysis) => analysis.circuitId)).toEqual(REJECTED_SOURCES);
    for (const analysis of build.analyses) expect(analysis.outcome).not.toBe('functionally-correct');
    expect(demoObjectives.filter((entry) => (OBJECTIVE_IDS as readonly string[]).includes(entry.id))).toHaveLength(3);
  });
});

describe.each(OBJECTIVE_IDS)('demonstration objective %s', (id) => {
  const entry: DemoObjective = demoObjectives.find((candidate) => candidate.id === id)!;
  const { objective } = entry;
  const formulas = DEMO_FORMULAS[id]!;
  const library = objective.library;
  const librarySnapshot = library.serialize();
  const result: SynthesisResult = synthesize(objective);
  const candidate = result.candidates[0];

  it('is defined independently of the synthesised circuit', () => {
    // The truth table in the data file equals the oracle formula table.
    expect(objective.inputs).toEqual(formulas.inputs);
    expect(objective.truthTable).toEqual(expectedTable(formulas.inputs, formulas.outputs));
    expect(objective.mode).toBe('recovery-dependent');
    expect(entry.expected).toMatchObject({ outcome: 'success', recoveryRequirement: 'satisfied' });
  });

  it('succeeds with the recovery requirement satisfied (checked before anything else)', () => {
    expect(result.outcome).toBe('success');
    expect(result.recoveryRequirement).toBe('satisfied');
    expect(result.circuit).toBeDefined();
    expect(candidate).toBeDefined();
    expect(candidate!.circuit).toEqual(result.circuit);
  });

  it('produces a circuit whose full truth table matches, verified independently and by the engine', () => {
    const circuit = result.circuit!;
    const inputNames = objective.inputs;
    const outputNames = objective.outputs;

    // Independent evaluator (plain JS booleans, own recursion).
    expect(circuitTable(circuit, inputNames, outputNames)).toEqual(objective.truthTable);
    expect(circuitTable(circuit, inputNames, outputNames)).toEqual(expectedTable(formulas.inputs, formulas.outputs));

    // Engine truth table generator against the expected table.
    const generated = generateTruthTable(circuit);
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(generated.value.inputIds).toEqual(inputNames);
    expect(generated.value.outputIds).toEqual(outputNames);
    expect(generated.value.rows).toHaveLength(2 ** inputNames.length);
    generated.value.rows.forEach((row, index) => {
      const expected = objective.truthTable[index]!;
      expect(row.inputs).toEqual(inputNames.map((name) => expected.inputs[name]));
      expect(row.outputs).toEqual(outputNames.map((name) => expected.outputs[name]));
    });
  });

  it('is a valid circuit with exactly the objective inputs and outputs', () => {
    const circuit = result.circuit!;
    expect(validateCircuit(circuit)).toEqual({ valid: true, issues: [] });
    expect(circuit.inputs.map((input) => input.id)).toEqual(objective.inputs);
    expect(circuit.outputs.map((output) => output.id)).toEqual(objective.outputs);
  });

  it('uses at least one recovered fragment instance that contributes to an output', () => {
    const instances = candidate!.fragmentInstances;
    expect(instances.length).toBeGreaterThanOrEqual(1);
    for (const instance of instances) {
      expect(instance.contributesToOutputs.length).toBeGreaterThan(0);
      for (const name of instance.contributesToOutputs) expect(objective.outputs).toContain(name);
    }
    // Recovery-dependent: the library only offers the recovered material.
    const libraryIds = new Set(library.listAll().map((fragment) => fragment.id));
    for (const instance of instances) expect(libraryIds.has(instance.fragmentId)).toBe(true);
  });

  it('traces every recovered gate to the rejected source design (requirements 6, 8.11)', () => {
    const circuit = result.circuit!;
    const gatesById = new Map(circuit.gates.map((gate) => [gate.id, gate]));
    const connectionsInto = new Map<string, Map<number, string>>();
    for (const connection of circuit.connections) {
      const ports = connectionsInto.get(connection.to.gateId) ?? new Map<number, string>();
      expect(ports.has(connection.to.port)).toBe(false); // one driver per port
      ports.set(connection.to.port, connection.from);
      connectionsInto.set(connection.to.gateId, ports);
    }
    const circuitSignals = new Set<string>([
      ...circuit.inputs.map((input) => input.id),
      ...circuit.gates.map((gate) => gate.id),
    ]);

    const claimedGates = new Set<string>();
    for (const instance of candidate!.fragmentInstances) {
      const origin = instance.provenance;

      // Real rejected design with real recovery evidence.
      expect(REJECTED_SOURCES).toContain(origin.sourceCircuitId);
      const evidence = origin.recoveryEvidence;
      expect(evidence).toBeDefined();
      expect(['functional-failure', 'contextual-rejection']).toContain(evidence!.basis);
      const analysis = build.analyses.find((candidateAnalysis) => candidateAnalysis.analysisId === evidence!.analysisId);
      expect(analysis).toBeDefined();
      expect(analysis!.circuitId).toBe(origin.sourceCircuitId);

      const sourceCircuit = fixtureCircuits.get(origin.sourceCircuitId);
      expect(sourceCircuit).toBeDefined();
      const sourceGates = new Map(sourceCircuit!.gates.map((gate) => [gate.id, gate]));

      const mapping = Object.entries(instance.gateMapping);
      expect(mapping.length).toBeGreaterThan(0);
      for (const [originalId, generatedId] of mapping) {
        // Original gate really is part of the extracted fragment and of the source design.
        expect(origin.originalGateIds).toContain(originalId);
        const sourceGate = sourceGates.get(originalId);
        expect(sourceGate).toBeDefined();
        // Generated gate exists in the circuit, same type, not claimed twice.
        const generated = gatesById.get(generatedId);
        expect(generated).toBeDefined();
        expect(generated!.type).toBe(sourceGate!.type);
        expect(claimedGates.has(generatedId)).toBe(false);
        claimedGates.add(generatedId);
      }

      // Connection structure up to id mapping and boundary mapping.
      const mapped = new Set(mapping.map(([originalId]) => originalId));
      const relevant = origin.originalConnections.filter((connection) => mapped.has(connection.to.gateId));
      let generatedInboundCount = 0;
      for (const [, generatedId] of mapping) generatedInboundCount += connectionsInto.get(generatedId)?.size ?? 0;
      expect(generatedInboundCount).toBe(relevant.length);
      for (const connection of relevant) {
        // The recorded original connection exists in the source circuit.
        expect(sourceCircuit!.connections).toContainEqual({
          from: connection.from,
          to: { gateId: connection.to.gateId, port: connection.to.port },
        });
        const target = own(instance.gateMapping, connection.to.gateId)!;
        const expectedDriver = mapped.has(connection.from)
          ? own(instance.gateMapping, connection.from)
          : own(instance.boundaryMapping, connection.from);
        expect(expectedDriver).toBeDefined();
        expect(circuitSignals.has(expectedDriver!)).toBe(true);
        expect(connectionsInto.get(target)?.get(connection.to.port)).toBe(expectedDriver);
      }

      // The instance output is the mapped root gate.
      expect(own(instance.gateMapping, origin.outputRootId)).toBe(instance.outputSignal);
    }
  });

  it('is constructed, not copied from a fixture', () => {
    const circuit = result.circuit!;
    expect(fixtureCircuits.size).toBeGreaterThan(5);
    const structure = canonicalStructure(circuit);
    const gateIds = [...circuit.gates.map((gate) => gate.id)].sort().join(',');
    for (const fixture of fixtureCircuits.values()) {
      expect(circuit.id).not.toBe(fixture.id);
      expect([...fixture.gates.map((gate) => gate.id)].sort().join(',')).not.toBe(gateIds);
      expect(canonicalStructure(fixture)).not.toBe(structure);
    }
  });

  it('accounts for gates consistently', () => {
    const circuit = result.circuit!;
    const metrics = calculateMetrics(circuit);
    expect(metrics.ok).toBe(true);
    if (!metrics.ok) return;
    expect(candidate!.gateCount).toBe(circuit.gates.length);
    expect(candidate!.gateCount).toBe(metrics.value.gateCount);
    expect(candidate!.depth).toBe(metrics.value.depth);
    expect(candidate!.gateCount).toBeLessThanOrEqual(objective.maxGates);
    expect(candidate!.depth).toBeLessThanOrEqual(objective.maxDepth);

    const recoveredGates = candidate!.fragmentInstances.reduce(
      (total: number, instance: FragmentInstance) => total + Object.keys(instance.gateMapping).length,
      0,
    );
    expect(recoveredGates).toBeGreaterThan(0);
    expect(recoveredGates).toBeLessThanOrEqual(candidate!.gateCount);
    const primitiveGates = candidate!.gateCount - recoveredGates;

    report.push({
      objective: id,
      library: entry.libraryKind,
      gateCount: candidate!.gateCount,
      depth: candidate!.depth,
      fragmentInstances: candidate!.fragmentInstances.length,
      distinctFragments: new Set(candidate!.fragmentInstances.map((instance) => instance.fragmentId)).size,
      recoveredGates,
      primitiveGates,
      sources: [...new Set(candidate!.fragmentInstances.map((instance) => instance.provenance.sourceCircuitId))],
      candidatesFound: result.candidates.length,
      effort: result.statistics.searchEffortExpended,
      budget: objective.searchBudget,
    });
  });

  it('matches the expected structure of this objective', () => {
    const instances = candidate!.fragmentInstances;
    const recoveredGates = instances.reduce((total, instance) => total + Object.keys(instance.gateMapping).length, 0);
    if (id === 'parity3') {
      // One recovered four-gate XOR plus one primitive XOR.
      expect(candidate!.gateCount).toBe(5);
      expect(instances).toHaveLength(1);
      expect(recoveredGates).toBe(4);
      expect(instances[0]!.provenance.sourceCircuitId).toBe('mixed-fragment-source');
      expect(instances[0]!.provenance.recoveryEvidence!.basis).toBe('functional-failure');
    } else if (id === 'xor-plus-primitive') {
      // Recovered XOR on (a, b) feeding at least one primitive gate outside every instance.
      expect(candidate!.gateCount).toBe(5);
      expect(recoveredGates).toBe(4);
      expect(candidate!.gateCount - recoveredGates).toBeGreaterThanOrEqual(1);
      expect(instances[0]!.provenance.sourceCircuitId).toBe('mixed-fragment-source');
    } else {
      // Three XOR operations; a recovered XOR provides at least one of them.
      expect(candidate!.gateCount).toBe(3);
      expect(candidate!.depth).toBe(2);
      expect(instances.length).toBeGreaterThanOrEqual(1);
      for (const instance of instances) {
        expect(instance.provenance.sourceCircuitId).toBe('wrong-carry-adder');
        expect(instance.provenance.originalGateIds).toEqual(['sum-xor']);
      }
    }
  });

  it('is deterministic, leaves the library untouched, and records a bounded trace', () => {
    // Same objective object, and a freshly rebuilt pipeline, give identical results.
    expect(synthesize(objective)).toEqual(result);
    const rebuilt = loadDemoObjectives(buildDemoLibraries()).find((candidateEntry) => candidateEntry.id === id)!;
    expect(synthesize(rebuilt.objective)).toEqual(result);

    // Library serialization unchanged by synthesis.
    expect(library.serialize()).toBe(librarySnapshot);

    const types = result.trace.entries.map((traceEntry) => traceEntry.type);
    expect(types[0]).toBe('objective-accepted');
    expect(types).toContain('success');
    expect(types).toContain('fragment-selected');
    const terminated = result.trace.entries.filter((traceEntry) => traceEntry.type === 'search-terminated');
    expect(terminated.length).toBeGreaterThanOrEqual(1);
    expect(terminated[terminated.length - 1]).toMatchObject({ reason: 'success' });
    expect(result.trace.terminationReason).toMatch(/^success/);

    expect(result.statistics.searchEffortExpended).toBeGreaterThan(0);
    expect(result.statistics.searchEffortExpended).toBeLessThanOrEqual(objective.searchBudget);
    expect(result.statistics.budgetRemaining).toBe(objective.searchBudget - result.statistics.searchEffortExpended);
  });
});
