/**
 * Functional influence of a fragment instance, by two-constant intervention.
 *
 * Structural reach (a root lies in an output's cone) does not show that the
 * root matters: a branch can be masked, cancelled or redundant. This module
 * tests it directly. For one root signal and one circuit output, the output
 * is influenced only if BOTH constant replacements of the root change it:
 * some input row exists where forcing the root to 1 changes the output, and
 * some (possibly different) row exists where forcing it to 0 does.
 *
 * Method: exhaustive over all 2^n input rows (n is at most 12). The root is
 * forced to the opposite of the value it naturally takes on that row, and the
 * circuit is re-evaluated so every fan-out of the root sees the forced value.
 * An output that differs is a witness against the constant equal to the forced
 * value.
 *
 * Scope: a single root, one intervention at a time. It is not a global proof
 * that a fragment is necessary, not a joint intervention over several
 * instances, and says nothing about whether recovered material made the
 * search cheaper. Pure: the circuit is never modified.
 */

import { evaluateGate, GATE_ARITY } from './gates';
import { MAX_TRUTH_TABLE_INPUTS } from './runtime';
import { gateTopologicalOrder } from './simulate';
import type { Circuit } from './types';

export interface RootInfluence {
  /** Output ids with a witness against constant 0 (forcing the root low changed them on some row). */
  readonly againstZero: ReadonlySet<string>;
  /** Output ids with a witness against constant 1. */
  readonly againstOne: ReadonlySet<string>;
  /** Output ids with witnesses against both constants: the verified influence. Sorted. */
  readonly influenced: readonly string[];
}

const NONE: RootInfluence = Object.freeze({ againstZero: new Set<string>(), againstOne: new Set<string>(), influenced: Object.freeze([]) });

/**
 * Influence of the node `rootId` on each of `outputIds` (circuit output ids).
 * Returns no influence, rather than throwing, for anything unreadable: an
 * unknown root, a cyclic circuit, or more than 12 primary inputs.
 */
export function rootInfluence(circuit: Circuit, rootId: string, outputIds: readonly string[]): RootInfluence {
  const order = gateTopologicalOrder(circuit);
  const inputs = circuit.inputs.map((input) => input.id);
  if (order === null || inputs.length > MAX_TRUTH_TABLE_INPUTS) return NONE;
  if (!order.some((gate) => gate.id === rootId)) return NONE;

  const wanted = circuit.outputs.filter((output) => outputIds.includes(output.id));
  if (wanted.length === 0) return NONE;

  // Driver ids per gate, in port order.
  const drivers = new Map<string, string[]>();
  for (const connection of circuit.connections) {
    const list = drivers.get(connection.to.gateId) ?? [];
    list[connection.to.port] = connection.from;
    drivers.set(connection.to.gateId, list);
  }

  const againstZero = new Set<string>();
  const againstOne = new Set<string>();
  const rows = 2 ** inputs.length;
  for (let row = 0; row < rows; row++) {
    const evaluate = (forced: boolean | null): Map<string, boolean> => {
      const values = new Map<string, boolean>();
      inputs.forEach((id, index) => values.set(id, Math.floor(row / 2 ** (inputs.length - 1 - index)) % 2 === 1));
      for (const gate of order) {
        if (forced !== null && gate.id === rootId) { values.set(gate.id, forced); continue; }
        const ports = drivers.get(gate.id) ?? [];
        const operands: boolean[] = [];
        for (let port = 0; port < GATE_ARITY[gate.type]; port++) operands.push(values.get(ports[port] as string) === true);
        values.set(gate.id, evaluateGate(gate.type, operands));
      }
      return values;
    };
    const natural = evaluate(null);
    const forced = !(natural.get(rootId) === true);
    const changed = evaluate(forced);
    for (const output of wanted) {
      if (natural.get(output.source) !== changed.get(output.source)) (forced ? againstOne : againstZero).add(output.id);
    }
  }
  const influenced = wanted.map((output) => output.id).filter((id) => againstZero.has(id) && againstOne.has(id)).sort();
  return Object.freeze({ againstZero, againstOne, influenced: Object.freeze(influenced) });
}
