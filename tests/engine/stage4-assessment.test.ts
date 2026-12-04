/**
 * Stage 4: Circuit Assessment Tests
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

/** Correct XOR using 4 NAND gates */
const correctXorCircuit: Circuit = {
  id: 'xor-circuit',
  inputs: [{ id: 'a' }, { id: 'b' }],
  gates: [
    { id: 'nand1', type: 'NAND' },
    { id: 'nand2', type: 'NAND' },
    { id: 'nand3', type: 'NAND' },
    { id: 'nand4', type: 'NAND' },
  ],
  outputs: [{ id: 'y', source: 'nand4' }],
  connections: [
    { from: 'a', to: { gateId: 'nand1', port: 0 } },
    { from: 'b', to: { gateId: 'nand1', port: 1 } },
    { from: 'a', to: { gateId: 'nand2', port: 0 } },
    { from: 'nand1', to: { gateId: 'nand2', port: 1 } },
    { from: 'b', to: { gateId: 'nand3', port: 0 } },
    { from: 'nand1', to: { gateId: 'nand3', port: 1 } },
    { from: 'nand2', to: { gateId: 'nand4', port: 0 } },
    { from: 'nand3', to: { gateId: 'nand4', port: 1 } },
  ],
};

/** Incorrect circuit (returns constant false) */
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

/** Simple AND circuit */
const andCircuit: Circuit = {
  id: 'and-circuit',
  inputs: [{ id: 'a' }, { id: 'b' }],
  gates: [{ id: 'and1', type: 'AND' }],
  outputs: [{ id: 'y', source: 'and1' }],
  connections: [
    { from: 'a', to: { gateId: 'and1', port: 0 } },
    { from: 'b', to: { gateId: 'and1', port: 1 } },
  ],
};

const andSpec: CircuitSpec = {
  id: 'and-spec',
  inputs: ['a', 'b'],
  outputs: ['y'],
  truthTable: [
    { inputs: { a: false, b: false }, outputs: { y: false } },
    { inputs: { a: false, b: true }, outputs: { y: false } },
    { inputs: { a: true, b: false }, outputs: { y: false } },
    { inputs: { a: true, b: true }, outputs: { y: true } },
  ],
};

// =============================================================================
// Assessment Tests
// =============================================================================

describe('Circuit Assessment', () => {
  describe('correct circuit evaluation', () => {
    it('verifies a correct XOR circuit against its spec', () => {
      const result = evaluateComparison({
        circuit: correctXorCircuit,
        specification: xorSpec,
      });

      expect(result.synthesized.correct).toBe(true);
      expect(result.synthesized.counterexamples).toBeUndefined();
      expect(result.synthesized.metrics.gateCount).toBe(4);
    });

    it('computes correct depth for the circuit', () => {
      const result = evaluateComparison({
        circuit: correctXorCircuit,
        specification: xorSpec,
      });

      // XOR from NANDs: nand1 (depth 1) -> nand2/nand3 (depth 2) -> nand4 (depth 3)
      expect(result.synthesized.metrics.depth).toBe(3);
    });

    it('counts gate types correctly', () => {
      const result = evaluateComparison({
        circuit: correctXorCircuit,
        specification: xorSpec,
      });

      expect(result.synthesized.gateTypeCounts.NAND).toBe(4);
      expect(result.synthesized.gateTypeCounts.AND).toBe(0);
      expect(result.synthesized.gateTypeCounts.OR).toBe(0);
    });
  });

  describe('incorrect circuit evaluation', () => {
    it('detects an incorrect circuit', () => {
      const result = evaluateComparison({
        circuit: incorrectCircuit,
        specification: xorSpec,
      });

      expect(result.synthesized.correct).toBe(false);
      expect(result.synthesized.counterexamples).toBeDefined();
      expect(result.synthesized.counterexamples!.length).toBeGreaterThan(0);
    });

    it('provides specific counterexamples', () => {
      const result = evaluateComparison({
        circuit: incorrectCircuit,
        specification: xorSpec,
      });

      const counterexamples = result.synthesized.counterexamples!;
      // The AND gate gives wrong output for XOR: a=0,b=1 should give y=1 but AND gives 0
      const wrongCase = counterexamples.find(
        (c) => c.inputs.a === false && c.inputs.b === true,
      );
      expect(wrongCase).toBeDefined();
      expect(wrongCase!.expected.y).toBe(true);
      expect(wrongCase!.actual.y).toBe(false);
    });
  });

  describe('fragment contribution', () => {
    it('reports fragment contribution when metadata is provided', () => {
      const result = evaluateComparison({
        circuit: correctXorCircuit,
        specification: xorSpec,
        synthesisResult: {
          statistics: {
            candidatesEvaluated: 5,
            fragmentsConsidered: 2,
            searchEffortExpended: 42,
            budgetRemaining: 100,
            rejectedCandidates: 3,
          },
          candidates: [
            {
              fragmentInstances: [
                {
                  fragmentId: 'frag-1',
                  provenance: {
                    sourceCircuitId: 'source-circuit',
                    originalGateIds: ['nand1', 'nand2'],
                    extractionMethod: 'full-cone',
                    originalConnections: [],
                    boundaryMappings: [],
                    outputRootId: 'nand2',
                    structuralKey: 'synthetic-key',
                    signature: '2:0110',
                    boundarySlots: [],
                  },
                  gateMapping: { nand1: 'nand1', nand2: 'nand2' },
                  boundaryMapping: { a: 'a', b: 'b' },
                  outputSignal: 'nand2',
                  contributesToOutputs: ['y'],
                },
              ],
            },
          ],
        },
      });

      expect(result.synthesized.fragmentContribution).toBeDefined();
      const fc = result.synthesized.fragmentContribution!;
      expect(fc.fragmentCount).toBe(1);
      expect(fc.fragmentGateCount).toBe(2);
      expect(fc.contributionRatio).toBeCloseTo(0.5);
      expect(fc.sources).toContain('source-circuit');
    });

    it('reports no fragment contribution when none provided', () => {
      const result = evaluateComparison({
        circuit: andCircuit,
        specification: andSpec,
      });

      expect(result.synthesized.fragmentContribution).toBeUndefined();
    });
  });

  describe('effort tracking', () => {
    it('records synthesis effort when provided', () => {
      const result = evaluateComparison({
        circuit: correctXorCircuit,
        specification: xorSpec,
        synthesisResult: {
          statistics: {
            candidatesEvaluated: 10,
            fragmentsConsidered: 5,
            searchEffortExpended: 42,
            budgetRemaining: 158,
            rejectedCandidates: 8,
          },
        },
      });

      expect(result.synthesized.synthesisEffort).toBe(42);
    });

    it('computes effort efficiency in summary', () => {
      const result = evaluateComparison({
        circuit: correctXorCircuit,
        specification: xorSpec,
        synthesisResult: {
          statistics: {
            candidatesEvaluated: 10,
            fragmentsConsidered: 5,
            searchEffortExpended: 40,
            budgetRemaining: 160,
            rejectedCandidates: 8,
          },
        },
      });

      // 40 effort / 4 gates = 10 per gate
      expect(result.summary.effortEfficiency).toBe(10);
    });
  });
});
