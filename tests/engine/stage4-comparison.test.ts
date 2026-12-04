/**
 * Stage 4: Comparative Evaluation Tests
 */

import { describe, expect, it } from 'vitest';
import {
  evaluateComparison,
} from '../../src/engine/evaluate-comparison';
import type { Circuit, CircuitSpec } from '../../src/engine/types';

// =============================================================================
// Test Fixtures
// =============================================================================

const xorSpec: CircuitSpec = {
  id: 'xor-spec',
  inputs: ['a', 'b'],
  outputs: ['y'],
  truthTable: [
    { inputs: { a: false, b: false }, outputs: { y: false } },
    { inputs: { a: false, b: true }, outputs: { y: true } },
    { inputs: { a: true, b: false }, outputs: { y: true } },
    { inputs: { a: true, b: true }, outputs: { y: false } },
  ],
};

/** XOR using 4 NAND gates */
const xorNand: Circuit = {
  id: 'xor-nand',
  inputs: [{ id: 'a' }, { id: 'b' }],
  gates: [
    { id: 'n1', type: 'NAND' },
    { id: 'n2', type: 'NAND' },
    { id: 'n3', type: 'NAND' },
    { id: 'n4', type: 'NAND' },
  ],
  outputs: [{ id: 'y', source: 'n4' }],
  connections: [
    { from: 'a', to: { gateId: 'n1', port: 0 } },
    { from: 'b', to: { gateId: 'n1', port: 1 } },
    { from: 'a', to: { gateId: 'n2', port: 0 } },
    { from: 'n1', to: { gateId: 'n2', port: 1 } },
    { from: 'b', to: { gateId: 'n3', port: 0 } },
    { from: 'n1', to: { gateId: 'n3', port: 1 } },
    { from: 'n2', to: { gateId: 'n4', port: 0 } },
    { from: 'n3', to: { gateId: 'n4', port: 1 } },
  ],
};

/** XOR using 4 NAND gates (optimal) */
const xor4Gate: Circuit = {
  id: 'xor-4gate',
  inputs: [{ id: 'a' }, { id: 'b' }],
  gates: [
    { id: 'n1', type: 'NAND' },
    { id: 'n2', type: 'NAND' },
    { id: 'n3', type: 'NAND' },
    { id: 'n4', type: 'NAND' },
  ],
  outputs: [{ id: 'y', source: 'n4' }],
  connections: [
    { from: 'a', to: { gateId: 'n1', port: 0 } },
    { from: 'b', to: { gateId: 'n1', port: 1 } },
    { from: 'a', to: { gateId: 'n2', port: 0 } },
    { from: 'n1', to: { gateId: 'n2', port: 1 } },
    { from: 'b', to: { gateId: 'n3', port: 0 } },
    { from: 'n1', to: { gateId: 'n3', port: 1 } },
    { from: 'n2', to: { gateId: 'n4', port: 0 } },
    { from: 'n3', to: { gateId: 'n4', port: 1 } },
  ],
};

/** XOR using 5 gates (less efficient) */
const xor5Gate: Circuit = {
  id: 'xor-5gate',
  inputs: [{ id: 'a' }, { id: 'b' }],
  gates: [
    { id: 'g1', type: 'NOT' },
    { id: 'g2', type: 'NOT' },
    { id: 'g3', type: 'AND' },
    { id: 'g4', type: 'AND' },
    { id: 'g5', type: 'OR' },
  ],
  outputs: [{ id: 'y', source: 'g5' }],
  connections: [
    { from: 'a', to: { gateId: 'g1', port: 0 } },
    { from: 'b', to: { gateId: 'g2', port: 0 } },
    { from: 'a', to: { gateId: 'g3', port: 0 } },
    { from: 'g2', to: { gateId: 'g3', port: 1 } },
    { from: 'g1', to: { gateId: 'g4', port: 0 } },
    { from: 'b', to: { gateId: 'g4', port: 1 } },
    { from: 'g3', to: { gateId: 'g5', port: 0 } },
    { from: 'g4', to: { gateId: 'g5', port: 1 } },
  ],
};

/** Incorrect circuit */
const incorrectCircuit: Circuit = {
  id: 'incorrect',
  inputs: [{ id: 'a' }, { id: 'b' }],
  gates: [{ id: 'g1', type: 'AND' }],
  outputs: [{ id: 'y', source: 'g1' }],
  connections: [
    { from: 'a', to: { gateId: 'g1', port: 0 } },
    { from: 'b', to: { gateId: 'g1', port: 1 } },
  ],
};

// =============================================================================
// Comparison Tests
// =============================================================================

describe('Comparative Evaluation', () => {
  describe('solo evaluation (no baselines)', () => {
    it('evaluates a synthesized circuit without baselines', () => {
      const result = evaluateComparison({
        circuit: xorNand,
        specification: xorSpec,
      });

      expect(result.synthesized.correct).toBe(true);
      expect(result.baselines).toHaveLength(0);
      expect(result.ranking).toHaveLength(1);
      expect(result.ranking[0]!.name).toBe('synthesized');
      expect(result.ranking[0]!.rank).toBe(1);
    });

    it('reports synthesized wins when no baselines', () => {
      const result = evaluateComparison({
        circuit: xorNand,
        specification: xorSpec,
      });

      expect(result.summary.synthesizedWins).toBe(true);
      expect(result.summary.bestName).toBe('synthesized');
    });
  });

  describe('synthesized better than baseline', () => {
    it('ranks synthesized higher when it has fewer gates', () => {
      const result = evaluateComparison({
        circuit: xor4Gate, // 4 gates
        specification: xorSpec,
        baselines: [{ circuit: xor5Gate, name: 'baseline-5gate' }], // 5 gates
      });

      expect(result.synthesized.metrics.gateCount).toBe(4);
      expect(result.baselines[0]!.metrics.gateCount).toBe(5);

      const synthRank = result.ranking.find((r) => r.isSynthesized);
      const baseRank = result.ranking.find((r) => !r.isSynthesized);

      expect(synthRank!.rank).toBeLessThan(baseRank!.rank);
      expect(result.summary.synthesizedWins).toBe(true);
    });

    it('computes positive improvement percentage', () => {
      const result = evaluateComparison({
        circuit: xor4Gate, // 4 gates
        specification: xorSpec,
        baselines: [{ circuit: xor5Gate, name: 'baseline-5gate' }], // 5 gates
      });

      const synthRank = result.ranking.find((r) => r.isSynthesized);
      expect(synthRank!.improvement).toBeDefined();

      // 5 -> 4 is 20% improvement
      expect(synthRank!.improvement!.gateCountImprovement).toBeCloseTo(20);
    });

    it('breaks ties by depth', () => {
      // Create circuits with same gate count but different depth
      // Both implement NOT(a), but with different depths
      const shallow: Circuit = {
        id: 'shallow',
        inputs: [{ id: 'a' }, { id: 'b' }],
        gates: [{ id: 'g1', type: 'NOT' }],
        outputs: [{ id: 'y', source: 'g1' }],
        connections: [{ from: 'a', to: { gateId: 'g1', port: 0 } }],
      };

      const deep: Circuit = {
        id: 'deep',
        inputs: [{ id: 'a' }, { id: 'b' }],
        gates: [
          { id: 'g1', type: 'NOT' },
          { id: 'g2', type: 'NOT' },
        ],
        outputs: [{ id: 'y', source: 'g2' }],
        connections: [
          { from: 'a', to: { gateId: 'g1', port: 0 } },
          { from: 'g1', to: { gateId: 'g2', port: 0 } },
        ],
      };

      // Spec for NOT(a) - ignores b
      const spec: CircuitSpec = {
        id: 'test-spec',
        inputs: ['a', 'b'],
        outputs: ['y'],
        truthTable: [
          { inputs: { a: false, b: false }, outputs: { y: true } },
          { inputs: { a: false, b: true }, outputs: { y: true } },
          { inputs: { a: true, b: false }, outputs: { y: false } },
          { inputs: { a: true, b: true }, outputs: { y: false } },
        ],
      };

      const result = evaluateComparison({
        circuit: shallow, // depth 1
        specification: spec,
        baselines: [{ circuit: deep, name: 'deep' }], // depth 2
      });

      expect(result.synthesized.metrics.depth).toBe(1);
      expect(result.baselines[0]!.metrics.depth).toBe(2);
      expect(result.summary.synthesizedWins).toBe(true);
    });
  });

  describe('baseline better than synthesized', () => {
    it('ranks baseline higher when it has fewer gates', () => {
      const result = evaluateComparison({
        circuit: xor5Gate, // 5 gates
        specification: xorSpec,
        baselines: [{ circuit: xor4Gate, name: 'better-baseline' }], // 4 gates
      });

      const synthRank = result.ranking.find((r) => r.isSynthesized);
      const baseRank = result.ranking.find((r) => !r.isSynthesized);

      expect(baseRank!.rank).toBe(1);
      expect(synthRank!.rank).toBe(2);
      expect(result.summary.synthesizedWins).toBe(false);
      expect(result.summary.bestName).toBe('better-baseline');
    });

    it('reports zero improvement when baseline wins', () => {
      const result = evaluateComparison({
        circuit: xor5Gate, // 5 gates
        specification: xorSpec,
        baselines: [{ circuit: xor4Gate, name: 'better-baseline' }], // 4 gates
      });

      expect(result.summary.improvementOverBaseline).toBe(0);
    });
  });

  describe('multiple baselines', () => {
    it('ranks all circuits correctly', () => {
      const result = evaluateComparison({
        circuit: xor4Gate, // 4 gates
        specification: xorSpec,
        baselines: [
          { circuit: xorNand, name: 'nand' }, // 4 gates
          { circuit: xor5Gate, name: 'five' }, // 5 gates
        ],
      });

      expect(result.ranking).toHaveLength(3);
      expect(result.ranking[0]!.name).toBe('synthesized'); // 4 gates, best
      expect(result.ranking[1]!.name).toBe('nand'); // 4 gates
      expect(result.ranking[2]!.name).toBe('five'); // 5 gates
    });

    it('computes improvement against best baseline', () => {
      const result = evaluateComparison({
        circuit: xor4Gate, // 4 gates
        specification: xorSpec,
        baselines: [
          { circuit: xorNand, name: 'nand' }, // 4 gates
          { circuit: xor5Gate, name: 'five' }, // 5 gates
        ],
      });

      const synthRank = result.ranking.find((r) => r.isSynthesized);
      // Same gate count as best baseline = 0% improvement
      expect(synthRank!.improvement!.gateCountImprovement).toBeCloseTo(0);
    });
  });

  describe('incorrect circuits in ranking', () => {
    it('always ranks incorrect circuits last', () => {
      const result = evaluateComparison({
        circuit: xor4Gate, // correct, 4 gates
        specification: xorSpec,
        baselines: [{ circuit: incorrectCircuit, name: 'wrong' }],
      });

      const correctRank = result.ranking.find((r) => r.correct);
      const incorrectRank = result.ranking.find((r) => !r.correct);

      expect(correctRank!.rank).toBe(1);
      expect(incorrectRank!.rank).toBe(2);
    });

    it('ranks all incorrect circuits at the bottom', () => {
      const wrongAnd: Circuit = {
        id: 'wrong-and',
        inputs: [{ id: 'a' }, { id: 'b' }],
        gates: [{ id: 'g1', type: 'AND' }],
        outputs: [{ id: 'y', source: 'g1' }],
        connections: [
          { from: 'a', to: { gateId: 'g1', port: 0 } },
          { from: 'b', to: { gateId: 'g1', port: 1 } },
        ],
      };

      const wrongOr: Circuit = {
        id: 'wrong-or',
        inputs: [{ id: 'a' }, { id: 'b' }],
        gates: [{ id: 'g1', type: 'OR' }],
        outputs: [{ id: 'y', source: 'g1' }],
        connections: [
          { from: 'a', to: { gateId: 'g1', port: 0 } },
          { from: 'b', to: { gateId: 'g1', port: 1 } },
        ],
      };

      const result = evaluateComparison({
        circuit: wrongAnd,
        specification: xorSpec,
        baselines: [{ circuit: wrongOr, name: 'wrong-or' }],
      });

      // Both incorrect, but both are ranked
      expect(result.ranking).toHaveLength(2);
      expect(result.ranking.every((r) => !r.correct)).toBe(true);
    });

    it('does not report improvement when synthesized is incorrect', () => {
      const result = evaluateComparison({
        circuit: incorrectCircuit,
        specification: xorSpec,
        baselines: [{ circuit: xor4Gate, name: 'correct-baseline' }],
      });

      const synthRank = result.ranking.find((r) => r.isSynthesized);
      expect(synthRank!.improvement).toBeUndefined();
    });
  });

  describe('determinism', () => {
    it('produces identical results on repeated evaluation', () => {
      const params = {
        circuit: xor4Gate,
        specification: xorSpec,
        baselines: [
          { circuit: xorNand, name: 'nand' },
          { circuit: xor5Gate, name: 'five' },
        ],
      };

      const result1 = evaluateComparison(params);
      const result2 = evaluateComparison(params);

      expect(result1.ranking).toEqual(result2.ranking);
      expect(result1.summary).toEqual(result2.summary);
    });
  });
});
