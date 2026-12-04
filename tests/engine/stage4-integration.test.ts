/**
 * Stage 4: integration of the evaluation framework with real Stage 2/3 results.
 *
 * Libraries come from the real Stage 2 pipeline (failure analysis, extraction,
 * admission) via the Stage 3 demo support. Every assertion is unconditional.
 */

import { describe, expect, it } from 'vitest';
import { evaluateComparison, FragmentLibrary, synthesize } from '../../src/engine';
import type { Circuit, CircuitSpec, GateType, SynthesisObjective } from '../../src/engine';
import { buildDemoLibrary, expectedTable } from './stage3-demo-support';

function specOf(id: string, inputs: readonly string[], formulas: Parameters<typeof expectedTable>[1]): CircuitSpec {
  return { id, inputs, outputs: Object.keys(formulas), truthTable: expectedTable(inputs, formulas) };
}

function objectiveOf(
  spec: CircuitSpec,
  library: FragmentLibrary,
  mode: SynthesisObjective['mode'],
  bounds: { maxGates: number; maxDepth: number; searchBudget: number },
): SynthesisObjective {
  return { inputs: spec.inputs, outputs: spec.outputs, truthTable: spec.truthTable!, library, mode, ...bounds };
}

const parity3 = specOf('parity3', ['a', 'b', 'c'], { parity: (v) => v.a! !== v.b! !== v.c! });

/** Hand-built correct 3-input parity from five NOT/AND/OR gates would be wasteful; use two XORs. */
const gate = (id: string, type: GateType) => ({ id, type });
const handParity3: Circuit = {
  id: 'hand-parity3',
  inputs: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
  gates: [gate('x1', 'XOR'), gate('x2', 'XOR'), gate('pad', 'NOT')],
  outputs: [{ id: 'parity', source: 'x2' }],
  connections: [
    { from: 'a', to: { gateId: 'x1', port: 0 } },
    { from: 'b', to: { gateId: 'x1', port: 1 } },
    { from: 'x1', to: { gateId: 'x2', port: 0 } },
    { from: 'c', to: { gateId: 'x2', port: 1 } },
    { from: 'c', to: { gateId: 'pad', port: 0 } },
  ],
};

describe('Stage 4 integration with real synthesis results', () => {
  it('evaluates a primitive-only synthesis result', () => {
    const objective = objectiveOf(parity3, new FragmentLibrary(), 'primitive-only', {
      maxGates: 2, maxDepth: 2, searchBudget: 5000,
    });
    const result = synthesize(objective);
    expect(result.outcome).toBe('success');
    expect(result.recoveryRequirement).toBe('not-required');

    const evaluation = evaluateComparison({ circuit: result.circuit!, specification: parity3, synthesisResult: result });
    expect(evaluation.synthesized.correct).toBe(true);
    expect(evaluation.synthesized.metrics.gateCount).toBeLessThanOrEqual(2);
    expect(evaluation.synthesized.fragmentContribution).toBeUndefined();
    expect(evaluation.synthesized.synthesisEffort).toBe(result.statistics.searchEffortExpended);
  });

  it('reports fragment contribution for a result built from genuinely recovered material', () => {
    const { library } = buildDemoLibrary({ only: 'xor4' });
    expect(library.listAll()).toHaveLength(1);
    const objective = objectiveOf(parity3, library, 'recovery-dependent', {
      maxGates: 5, maxDepth: 4, searchBudget: 100_000,
    });
    const result = synthesize(objective);
    expect(result.outcome).toBe('success');
    expect(result.recoveryRequirement).toBe('satisfied');

    const evaluation = evaluateComparison({ circuit: result.circuit!, specification: parity3, synthesisResult: result });
    expect(evaluation.synthesized.correct).toBe(true);
    const contribution = evaluation.synthesized.fragmentContribution;
    expect(contribution).toBeDefined();
    expect(contribution!.fragmentCount).toBeGreaterThan(0);
    expect(contribution!.fragmentGateCount).toBeGreaterThan(0);
    // Sources come from the rejected designs used for recovery, not from a synthetic label.
    expect(contribution!.sources.length).toBeGreaterThan(0);
    expect(contribution!.fragmentGateCount).toBeLessThanOrEqual(contribution!.totalGateCount);
  });

  it('ranks a synthesized circuit against a hand-built baseline carrying a dead gate', () => {
    const objective = objectiveOf(parity3, new FragmentLibrary(), 'primitive-only', {
      maxGates: 2, maxDepth: 2, searchBudget: 5000,
    });
    const result = synthesize(objective);
    const evaluation = evaluateComparison({
      circuit: result.circuit!,
      specification: parity3,
      synthesisResult: result,
      baselines: [{ circuit: handParity3, name: 'hand-built' }],
    });
    expect(evaluation.baselines[0]!.correct).toBe(true);
    expect(evaluation.baselines[0]!.metrics.gateCount).toBe(3);
    expect(evaluation.ranking[0]!.isSynthesized).toBe(true);
    expect(evaluation.summary.synthesizedWins).toBe(true);
    expect(evaluation.summary.improvementOverBaseline).toBeGreaterThan(0);
  });

  it('marks an unsuccessful synthesis honestly: no circuit, no fabricated assessment', () => {
    const { library } = buildDemoLibrary({ only: 'xor4' });
    const objective = objectiveOf(parity3, library, 'recovery-dependent', {
      maxGates: 3, maxDepth: 3, searchBudget: 5000,
    });
    const result = synthesize(objective);
    expect(result.outcome).not.toBe('success');
    expect(result.circuit).toBeUndefined();
    expect(result.recoveryRequirement).toBe('unmet');
  });
});
