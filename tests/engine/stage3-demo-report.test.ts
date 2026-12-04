/**
 * Stage 3 end-to-end demonstration report (task 7.5).
 *
 * Runs the REAL pipeline with no mocks:
 *   rejected designs (data/*.json + specs) -> analyzeAgainstSpec
 *   -> evidenceFromAnalysis -> extractFragments -> FragmentLibrary
 *   -> synthesize for every objective in data/synthesis-demo.json
 *   -> independent oracle check (plain JS booleans, tests/engine/stage3-demo-support.ts).
 *
 * Asserts the key results and prints the report with console.info:
 *   npx vitest run tests/engine/stage3-demo-report.test.ts
 */

import { evidenceFromAnalysis, synthesize } from '../../src/engine';
import type { Circuit, SynthesisResult } from '../../src/engine';
import {
  buildDemoLibraries,
  buildDemoLibrary,
  circuitTable,
  expectedTable,
  loadDemoObjectives,
  DEMO_FORMULAS,
} from './stage3-demo-support';
import type { DemoObjective } from './stage3-demo-support';
import { unwrap } from './fixtures';

const ORDER = [
  'parity3',
  'xor-plus-primitive',
  'half-adder-two-output',
  'full-adder-two-output',
  'two-fragments',
  'budget-limited',
  'unsuccessful-bounded',
  'primitive-only-parity3',
] as const;

/** `g1:XOR(a,b)` for every gate, ports in order. */
function compactGates(circuit: Circuit): string[] {
  return circuit.gates.map((gate) => {
    const drivers: string[] = [];
    for (const connection of circuit.connections) {
      if (connection.to.gateId === gate.id) drivers[connection.to.port] = connection.from;
    }
    return `${gate.id}:${gate.type}(${drivers.join(',')})`;
  });
}

const lines: string[] = [];
const say = (line: string): void => { lines.push(line); };
let totalEffort = 0;

const build = buildDemoLibrary({ only: 'all' });
const libraries = buildDemoLibraries();
const objectives = loadDemoObjectives(libraries);
const byId = new Map<string, DemoObjective>(objectives.map((entry) => [entry.id, entry]));

afterAll(() => {
  say('');
  say(`TOTAL SEARCH EFFORT over ${ORDER.length} objectives: ${totalEffort} expanded primitive gates`);
  console.info(`\n===== STAGE 3 END-TO-END DEMONSTRATION REPORT =====\n${lines.join('\n')}\n===== END REPORT =====`);
});

describe('Stage 3 report: recovery pipeline from rejected designs', () => {
  it('analyses, extracts and builds libraries from real rejected fixtures', () => {
    say('--- STAGE 2 RECOVERY PIPELINE ---');
    expect(build.analyses).toHaveLength(4);
    expect(build.extractionReports).toHaveLength(4);
    build.analyses.forEach((analysis, index) => {
      const evidence = unwrap(evidenceFromAnalysis(analysis));
      const report = build.extractionReports[index]!;
      say(
        `rejected ${analysis.circuitId}: outcome=${analysis.outcome} mismatchCount=${analysis.mismatchCount}` +
        ` evidence=${evidence.basis} fragments=${report.fragments.length} truncated=${report.truncated}`,
      );
      expect(analysis.outcome).not.toBe('functionally-correct');
      expect(report.fragments.length).toBeGreaterThan(0);
    });
    const sizes = {
      all: libraries.all.listAll().length,
      xor4: libraries.xor4.listAll().length,
      xor1: libraries.xor1.listAll().length,
      empty: libraries.empty.listAll().length,
    };
    say(`FragmentLibrary sizes: all=${sizes.all} xor4=${sizes.xor4} xor1=${sizes.xor1} empty=${sizes.empty}`);
    expect(sizes.xor4).toBe(1);
    expect(sizes.xor1).toBe(1);
    expect(sizes.empty).toBe(0);
    expect(sizes.all).toBe(build.library.listAll().length);
    expect(sizes.all).toBeGreaterThan(2);
  });
});

describe.each(ORDER)('Stage 3 report: objective %s', (id) => {
  const entry = byId.get(id);

  it('runs through the real engine and matches its expectation', () => {
    expect(entry).toBeDefined();
    const { objective, expected } = entry!;
    const result: SynthesisResult = synthesize(objective);
    const candidate = result.candidates[0];
    const effort = result.statistics.searchEffortExpended;
    totalEffort += effort;

    say('');
    say(`--- OBJECTIVE ${id} (mode=${objective.mode}, library=${entry!.libraryKind}, size=${objective.library.listAll().length}) ---`);
    say(
      `outcome=${result.outcome} recoveryRequirement=${result.recoveryRequirement}` +
      ` (expected ${expected.outcome}/${expected.recoveryRequirement})`,
    );
    say(
      `bounds: maxGates=${objective.maxGates} maxDepth=${objective.maxDepth} effort=${effort}/${objective.searchBudget}` +
      ` evaluated=${result.statistics.candidatesEvaluated} fragmentsConsidered=${result.statistics.fragmentsConsidered}`,
    );
    say(`termination: ${result.trace.terminationReason} (trace entries=${result.trace.entries.length}${result.trace.droppedEntries === undefined ? '' : `, dropped=${result.trace.droppedEntries}`})`);

    expect(result.outcome).toBe(expected.outcome);
    expect(result.recoveryRequirement).toBe(expected.recoveryRequirement);
    expect(effort).toBeLessThanOrEqual(objective.searchBudget);
    expect(result.statistics.budgetRemaining).toBe(objective.searchBudget - effort);

    if (result.outcome !== 'success') {
      say('circuit: none (a primitive-only circuit is never reported as recovery-dependent success)');
      expect(result.circuit).toBeUndefined();
      expect(result.candidates).toHaveLength(0);
      return;
    }

    const circuit = result.circuit!;
    expect(candidate).toBeDefined();
    expect(candidate!.circuit).toEqual(circuit);

    const recoveredGates = candidate!.fragmentInstances.reduce(
      (total, instance) => total + Object.keys(instance.gateMapping).length,
      0,
    );
    say(
      `circuit: gateCount=${candidate!.gateCount} depth=${candidate!.depth} recoveredGates=${recoveredGates}` +
      ` primitiveGates=${candidate!.gateCount - recoveredGates} fragmentInstances=${candidate!.fragmentInstances.length}` +
      ` candidates=${result.candidates.length} discoveryEffort=${candidate!.searchEffort}`,
    );
    candidate!.fragmentInstances.forEach((instance, index) => {
      const mapping = Object.entries(instance.gateMapping).map(([original, generated]) => `${original}->${generated}`);
      say(
        `  instance#${index} fragment=${instance.fragmentId.slice(0, 24)} source=${instance.provenance.sourceCircuitId}` +
        ` evidence=${instance.provenance.recoveryEvidence?.basis ?? 'none'} gates[original->generated]=${mapping.join(',')}` +
        ` output=${instance.outputSignal} contributesTo=${instance.contributesToOutputs.join(',')}`,
      );
    });

    // Independent oracle: plain JS booleans, never the engine's evaluator.
    const formulas = DEMO_FORMULAS[id]!;
    const table = circuitTable(circuit, objective.inputs, objective.outputs);
    const matchesObjective = JSON.stringify(table) === JSON.stringify(objective.truthTable);
    const matchesFormulas = JSON.stringify(table) === JSON.stringify(expectedTable(formulas.inputs, formulas.outputs));
    say(`oracle truth table (${table.length} rows, outputs ${objective.outputs.join(',')}): objective=${matchesObjective ? 'MATCH' : 'MISMATCH'} formula=${matchesFormulas ? 'MATCH' : 'MISMATCH'}`);
    expect(table).toEqual(objective.truthTable);
    expect(table).toEqual(expectedTable(formulas.inputs, formulas.outputs));

    if (objective.mode === 'recovery-dependent') {
      expect(candidate!.fragmentInstances.length).toBeGreaterThanOrEqual(1);
      expect(recoveredGates).toBeGreaterThan(0);
    } else {
      expect(candidate!.fragmentInstances).toHaveLength(0);
    }

    if (id === 'parity3') {
      say(`  gates: ${compactGates(circuit).join('  ')}`);
      say(`  outputs: ${circuit.outputs.map((output) => `${output.id}<-${output.source}`).join(', ')}`);
      say('  per-recovered-gate trace (generated -> original [TYPE] @ source circuit):');
      const typeOf = new Map(circuit.gates.map((gate) => [gate.id, gate.type]));
      for (const instance of candidate!.fragmentInstances) {
        for (const [original, generated] of Object.entries(instance.gateMapping)) {
          say(`    ${generated} -> ${original} [${typeOf.get(generated)}] @ ${instance.provenance.sourceCircuitId}`);
        }
      }
      expect(candidate!.gateCount).toBe(5);
      expect(recoveredGates).toBe(4);
      expect(candidate!.fragmentInstances).toHaveLength(1);
      expect(candidate!.fragmentInstances[0]!.provenance.sourceCircuitId).toBe('mixed-fragment-source');
    }
  });
});
