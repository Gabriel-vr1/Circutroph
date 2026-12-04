import { GATE_ARITY, gateTruthTable } from '../../src/engine/gates';
import type { GateType } from '../../src/engine/types';

const GATE_TYPES: GateType[] = ['AND', 'OR', 'XOR', 'NAND', 'NOR', 'XNOR', 'NOT'];

describe('gate truth tables', () => {
  // Canonical rows: first input is the most significant bit.
  const EXPECTED: Record<GateType, boolean[][]> = {
    AND: [
      [false, false, false],
      [false, true, false],
      [true, false, false],
      [true, true, true],
    ],
    OR: [
      [false, false, false],
      [false, true, true],
      [true, false, true],
      [true, true, true],
    ],
    XOR: [
      [false, false, false],
      [false, true, true],
      [true, false, true],
      [true, true, false],
    ],
    NAND: [
      [false, false, true],
      [false, true, true],
      [true, false, true],
      [true, true, false],
    ],
    NOR: [
      [false, false, true],
      [false, true, false],
      [true, false, false],
      [true, true, false],
    ],
    XNOR: [
      [false, false, true],
      [false, true, false],
      [true, false, false],
      [true, true, true],
    ],
    NOT: [
      [false, true],
      [true, false],
    ],
  };

  for (const type of GATE_TYPES) {
    it(`generates the exhaustive truth table for ${type}`, () => {
      const table = gateTruthTable(type);
      expect(table).toEqual(EXPECTED[type]);
      expect(table[0]).toHaveLength(GATE_ARITY[type] + 1);
    });
  }

  it('returns 2^arity rows', () => {
    for (const type of GATE_TYPES) {
      expect(gateTruthTable(type)).toHaveLength(1 << GATE_ARITY[type]);
    }
  });
});
