import { GATE_ARITY, evaluateGate } from './gates';
import { isRecord } from './runtime';
import { validateCircuit } from './validate';
import type {
  Circuit,
  EngineResult,
  GateNode,
  NodeId,
  SignalMap,
  ValidationIssue,
} from './types';

/**
 * Kahn topological order over gates. Primary inputs need no ordering.
 * Deterministic for a fixed circuit: initial gates follow declaration order
 * and later gates are queued as their last dependency is processed.
 */
export function gateTopologicalOrder(circuit: Circuit): GateNode[] | null {
  const gateIndex = new Map<NodeId, number>();
  for (const [i, gate] of circuit.gates.entries()) gateIndex.set(gate.id, i);

  const indegree = new Map<NodeId, number>();
  for (const gate of circuit.gates) indegree.set(gate.id, 0);
  const outgoing = new Map<NodeId, { gateId: NodeId; port: number }[]>();

  for (const connection of circuit.connections) {
    const { to } = connection;
    if (!indegree.has(to.gateId)) continue;
    // Only gate-to-gate edges block ordering; primary inputs are always ready.
    if (indegree.has(connection.from)) {
      indegree.set(to.gateId, (indegree.get(to.gateId) ?? 0) + 1);
      const list = outgoing.get(connection.from) ?? [];
      list.push(to);
      outgoing.set(connection.from, list);
    }
  }

  const ready: number[] = [];
  for (const [i, gate] of circuit.gates.entries()) {
    if ((indegree.get(gate.id) ?? 0) === 0) ready.push(i);
  }

  const order: GateNode[] = [];
  while (ready.length > 0) {
    const i = ready.shift() as number;
    const gate = circuit.gates[i];
    if (!gate) continue;
    order.push(gate);
    for (const edge of outgoing.get(gate.id) ?? []) {
      const left = (indegree.get(edge.gateId) ?? 0) - 1;
      indegree.set(edge.gateId, left);
      if (left === 0) {
        const idx = gateIndex.get(edge.gateId);
        if (idx !== undefined) ready.push(idx);
      }
    }
  }

  if (order.length !== circuit.gates.length) return null; // cycle
  return order;
}

export interface SimulationOutputs {
  /** Output values keyed by output id, in declared output order. */
  readonly values: Readonly<Record<string, boolean>>;
  /** Every node value (inputs and gates), keyed by node id. */
  readonly nodeValues: SignalMap;
}

/**
 * Simulate a combinational circuit for a given input assignment.
 *
 * The circuit and the assignment are never mutated. Structurally invalid
 * circuits are rejected with the validator's diagnostics; functionally
 * incorrect but structurally valid circuits simulate normally.
 */
export function simulateCircuit(
  circuit: Circuit,
  assignment: Readonly<Record<string, boolean>>,
): EngineResult<SimulationOutputs> {
  const structural = validateCircuit(circuit);
  if (!structural.valid) return { ok: false, issues: structural.issues };

  if (!isRecord(assignment)) {
    return { ok: false, issues: [{ code: 'invalid-input', message: 'assignment must be an object' }] };
  }

  // Assignment must define exactly the declared inputs as own properties.
  const declared = new Set(circuit.inputs.map((input) => input.id));
  const issues: ValidationIssue[] = [];
  for (const id of Reflect.ownKeys(assignment)) {
    if (typeof id !== 'string' || !declared.has(id)) {
      issues.push({
        code: 'invalid-input',
        message: `assignment provides unknown input '${String(id)}'`,
        subject: String(id),
      });
    }
  }
  const values = new Map<NodeId, boolean>();
  for (const id of declared) {
    const value = Object.hasOwn(assignment, id) ? assignment[id] : undefined;
    if (typeof value !== 'boolean') {
      issues.push({
        code: 'invalid-input',
        message: `assignment is missing a boolean value for input '${id}'`,
        subject: id,
      });
    } else {
      values.set(id, value);
    }
  }
  if (issues.length > 0) return { ok: false, issues };

  const order = gateTopologicalOrder(circuit);
  if (order === null) {
    // Defensive: the validator should have caught this.
    return {
      ok: false,
      issues: [
        {
          code: 'circular-dependency',
          message: 'circuit contains a dependency cycle',
        },
      ],
    };
  }

  // Index connections per gate input port for O(V+E) evaluation.
  const portSources = new Map<string, NodeId>();
  for (const connection of circuit.connections) {
    portSources.set(`${connection.to.gateId}:${connection.to.port}`, connection.from);
  }

  for (const gate of order) {
    const arity = GATE_ARITY[gate.type];
    const args: boolean[] = [];
    for (let port = 0; port < arity; port++) {
      const source = portSources.get(`${gate.id}:${port}`);
      // Validator guarantees source exists; guard for type safety.
      const value = source !== undefined ? (values.get(source) ?? false) : false;
      args.push(value);
    }
    values.set(gate.id, evaluateGate(gate.type, args));
  }

  const nodeValues: Record<string, boolean> = Object.create(null);
  for (const [id, value] of values) nodeValues[id] = value;

  const outputValues: Record<string, boolean> = Object.create(null);
  for (const output of circuit.outputs) {
    outputValues[output.id] = values.get(output.source) ?? false;
  }

  return {
    ok: true,
    value: {
      values: outputValues,
      nodeValues,
    },
  };
}
