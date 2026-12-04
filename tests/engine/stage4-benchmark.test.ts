/**
 * Stage 4 comparative benchmark: conditions A (primitive-only), B (conventional
 * reuse) and C (radiotrophic recovery) on identical objectives and limits.
 *
 * Asserts invariants of the methodology, not performance claims. Prints the
 * results with console.info. Reproduce the report with:
 *   npx vitest run tests/engine/stage4-benchmark.test.ts
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { MAX_ENUMERATION_STEPS, runBenchmark } from '../../src/engine';
import type { BenchmarkRun, ExecutedRun } from '../../src/engine';
import { circuitTable } from './stage3-demo-support';
import {
  BENCHMARK_OBJECTIVES,
  buildBenchmarkSetup,
  formatReport,
  type BenchmarkSetup,
} from './stage4-benchmark-support';

let setup: BenchmarkSetup;
let runs: readonly BenchmarkRun[];

beforeAll(() => {
  setup = buildBenchmarkSetup();
  runs = runBenchmark({
    objectives: BENCHMARK_OBJECTIVES,
    conditions: setup.conditions,
    now: () => performance.now(),
  });
  console.info(`\n===== STAGE 4 COMPARATIVE BENCHMARK =====\n${formatReport(setup, runs)}\n===== END =====`);
}, 600_000);

const executed = (): ExecutedRun[] => runs.filter((run): run is ExecutedRun => run.executed);

describe('Stage 4 comparative benchmark', () => {
  it('runs every objective under every condition, in a stable order', () => {
    expect(runs).toHaveLength(BENCHMARK_OBJECTIVES.length * setup.conditions.length);
    const expectedOrder = BENCHMARK_OBJECTIVES.flatMap((o) => setup.conditions.map((c) => `${o.id}/${c.id}`));
    expect(runs.map((r) => `${r.objectiveId}/${r.conditionId}`)).toEqual(expectedOrder);
  });

  it('applies identical limits to every executed condition of an objective', () => {
    for (const objective of BENCHMARK_OBJECTIVES) {
      const limits = executed().filter((r) => r.objectiveId === objective.id).map((r) => r.limits);
      expect(limits.length).toBeGreaterThan(0);
      for (const l of limits) {
        expect(l).toEqual({ maxGates: objective.maxGates, maxDepth: objective.maxDepth, searchBudget: objective.searchBudget });
      }
    }
  });

  it('makes condition A executable and condition C use a genuinely recovered library', () => {
    expect(executed().filter((r) => r.conditionId === 'A')).toHaveLength(BENCHMARK_OBJECTIVES.length);
    const c = setup.compositions.find((x) => x.label === 'C')!;
    expect(c.fragments).toBeGreaterThan(0);
    // Every recovered fragment's provenance names one of the rejected source designs.
    const rejectedSources = ['mixed-fragment-source', 'wrong-carry-adder', 'broken-adder', 'contextual-reject'];
    for (const source of c.sourceCircuits) expect(rejectedSources).toContain(source);
    expect(executed().filter((r) => r.conditionId === 'C')).toHaveLength(BENCHMARK_OBJECTIVES.length);
  });

  it('reports condition B from a real admission attempt, never from fabricated evidence', () => {
    const { extracted, admitted, refusals } = setup.conventional;
    expect(extracted).toBeGreaterThan(0);
    const bRuns = runs.filter((r) => r.conditionId === 'B');
    if (admitted === 0) {
      expect(refusals.length).toBeGreaterThan(0);
      for (const run of bRuns) expect(run.executed).toBe(false);
    } else {
      for (const run of bRuns) expect(run.executed).toBe(true);
    }
  });

  it('independently verifies every returned circuit against the objective formulas', () => {
    for (const run of executed()) {
      if (run.outcome !== 'success') {
        expect(run.correct).toBeNull();
        expect(run.resultKind).toBe('no-success');
        continue;
      }
      expect(run.correct).toBe(true);
      const objective = BENCHMARK_OBJECTIVES.find((o) => o.id === run.objectiveId)!;
      expect(run.gateCount!).toBeLessThanOrEqual(objective.maxGates);
      expect(run.depth!).toBeLessThanOrEqual(objective.maxDepth);
    }
  });

  it('separates success from success with actual functional fragment reuse', () => {
    for (const run of executed()) {
      if (run.resultKind === 'success-with-reuse') {
        expect(run.reuse.functionalInstances).toBeGreaterThan(0);
        expect(run.reuse.gates).toBeGreaterThan(0);
        expect(run.reuse.distinctSources.length).toBeGreaterThan(0);
      }
      if (run.resultKind === 'success-without-reuse') expect(run.reuse.functionalInstances).toBe(0);
      // Condition A never uses fragments; recovery-dependent success always does.
      if (run.conditionId === 'A') expect(run.reuse.instances).toBe(0);
      if (run.conditionId !== 'A' && run.outcome === 'success') expect(run.resultKind).toBe('success-with-reuse');
    }
  });

  it('reports enumeration truncation consistently, including for successful runs', () => {
    for (const run of executed()) {
      expect(run.enumerationCapReached).toBe(run.enumerationSteps! > MAX_ENUMERATION_STEPS);
      // A candidate-limit stop is always a truncated search.
      if (run.termination === 'candidate-limit') expect(run.enumerationCapReached || run.outcome !== 'success').toBe(true);
    }
  });

  it('retains a resource-limited case that ends in budget exhaustion without a circuit', () => {
    const limited = executed().filter((r) => r.objectiveId === 'parity5-limited');
    expect(limited.length).toBeGreaterThan(0);
    for (const run of limited) {
      expect(run.outcome).toBe('budget-exhausted');
      expect(run.resultKind).toBe('no-success');
      expect(run.totalEffort!).toBeLessThanOrEqual(run.limits.searchBudget);
    }
  });

  it('is deterministic apart from runtime', () => {
    const cheap = BENCHMARK_OBJECTIVES.filter((o) => o.id === 'half-adder' || o.id === 'parity5-limited');
    const strip = (rs: readonly BenchmarkRun[]) =>
      rs.map((r) => (r.executed ? { ...r, runtimeMs: 0 } : r));
    const again = runBenchmark({ objectives: cheap, conditions: setup.conditions, now: () => 0 });
    const original = runs.filter((r) => cheap.some((o) => o.id === r.objectiveId));
    expect(strip(again)).toEqual(strip(original));
  });

  it('never mutates the objectives or the libraries it was given', () => {
    const before = setup.conditions.map((c) => c.library.serialize());
    runBenchmark({ objectives: BENCHMARK_OBJECTIVES.slice(1, 2), conditions: setup.conditions, now: () => 0 });
    expect(setup.conditions.map((c) => c.library.serialize())).toEqual(before);
  });

  it('cross-checks every returned circuit with the plain-JS oracle outside the engine', () => {
    let checked = 0;
    for (const run of executed()) {
      if (run.circuit === null) continue;
      const { specification } = BENCHMARK_OBJECTIVES.find((o) => o.id === run.objectiveId)!;
      expect(circuitTable(run.circuit, specification.inputs, specification.outputs)).toEqual(specification.truthTable);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });
});
