import type { GateType } from './types';

/** Fixed arity per gate type: NOT is unary, the rest are binary. */
export const GATE_ARITY: Readonly<Record<GateType, number>> = {
  AND: 2,
  OR: 2,
  XOR: 2,
  NAND: 2,
  NOR: 2,
  XNOR: 2,
  NOT: 1,
};

export const GATE_TYPES: readonly GateType[] = [
  'AND',
  'OR',
  'XOR',
  'NAND',
  'NOR',
  'XNOR',
  'NOT',
];

export function isGateType(value: unknown): value is GateType {
  return typeof value === 'string' && (GATE_TYPES as readonly string[]).includes(value);
}

/** Pure evaluation of a gate over its ordered input values. */
export function evaluateGate(type: GateType, values: readonly boolean[]): boolean {
  const a = values[0] ?? false;
  const b = values[1] ?? false;
  switch (type) {
    case 'AND':
      return a && b;
    case 'OR':
      return a || b;
    case 'XOR':
      return a !== b;
    case 'NAND':
      return !(a && b);
    case 'NOR':
      return !(a || b);
    case 'XNOR':
      return a === b;
    case 'NOT':
      return !a;
  }
}

/**
 * Canonical truth table for one gate: rows ordered with the first gate
 * input as the most significant bit, ascending from 0..2^arity-1.
 */
export function gateTruthTable(type: GateType): boolean[][] {
  const arity = GATE_ARITY[type];
  const rows: boolean[][] = [];
  const count = 2 ** arity;
  for (let i = 0; i < count; i++) {
    const inputs: boolean[] = [];
    for (let j = 0; j < arity; j++) {
      inputs.push(((i >> (arity - 1 - j)) & 1) === 1);
    }
    rows.push([...inputs, evaluateGate(type, inputs)]);
  }
  return rows;
}
