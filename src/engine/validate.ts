import { GATE_ARITY, isGateType } from './gates';
import { isIdentifier, isRecord } from './runtime';
import type {
  NodeId,
  ValidationIssue,
  ValidationResult,
} from './types';

/**
 * Structural validation of a circuit. Collects every defect it can find
 * (rather than failing fast) and returns machine-readable diagnostics.
 *
 * Note: this validates *structure only*. A structurally valid circuit that
 * computes the wrong function is still valid and still simulatable — such
 * circuits are the input material of the Circutroph recovery mechanism.
 */
export function validateCircuit(circuit: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];
  const nodeIds = new Set<NodeId>();
  if (!isRecord(circuit)) {
    return { valid: false, issues: [{ code: 'invalid-input', message: 'circuit must be an object' }] };
  }
  if (!isIdentifier(circuit.id)) {
    issues.push({ code: 'invalid-identifier', message: 'circuit.id must be a valid identifier', subject: 'id' });
  }
  for (const field of ['name', 'description'] as const) {
    if (circuit[field] !== undefined && typeof circuit[field] !== 'string') {
      issues.push({ code: 'invalid-input', message: `circuit.${field} must be a string`, subject: field });
    }
  }
  const { inputs, gates, outputs, connections } = circuit;
  if (!Array.isArray(inputs) || !Array.isArray(gates) || !Array.isArray(outputs) || !Array.isArray(connections)) {
    for (const [field, value] of Object.entries({ inputs, gates, outputs, connections })) {
      if (!Array.isArray(value)) {
        issues.push({ code: 'invalid-input', message: `circuit.${field} must be an array`, subject: field });
      }
    }
    return { valid: false, issues };
  }

  const checkMetadata = (node: Record<string, unknown>, field: string, subject: string): void => {
    if (node[field] !== undefined && typeof node[field] !== 'string') {
      issues.push({ code: 'invalid-input', message: `${subject}.${field} must be a string`, subject });
    }
  };

  const checkIdentifier = (id: string, subject: string, kind: string): void => {
    if (!id || !isIdentifier(id)) {
      issues.push({
        code: 'invalid-identifier',
        message: `${kind} identifier '${id}' is empty or malformed`,
        subject,
      });
    }
  };

  // --- Inputs -------------------------------------------------------------
  for (const [index, input] of (inputs as unknown[]).entries()) {
    const subject = `inputs[${index}]`;
    if (!isRecord(input) || typeof input.id !== 'string') {
      issues.push({
        code: 'invalid-input',
        message: `inputs[${index}] is missing a string id`,
        subject,
      });
      continue;
    }
    checkMetadata(input, 'name', subject);
    checkIdentifier(input.id, subject, 'input');
    if (nodeIds.has(input.id)) {
      issues.push({
        code: 'duplicate-identifier',
        message: `node identifier '${input.id}' is used more than once`,
        subject,
      });
    } else {
      nodeIds.add(input.id);
    }
  }

  // --- Gates --------------------------------------------------------------
  const gateIds = new Set<NodeId>();
  const gateArities = new Map<NodeId, number>();
  for (const [index, gate] of (gates as unknown[]).entries()) {
    const subject = `gates[${index}]`;
    if (!isRecord(gate) || typeof gate.id !== 'string') {
      issues.push({
        code: 'invalid-input',
        message: `gates[${index}] is missing a string id`,
        subject,
      });
      continue;
    }
    checkMetadata(gate, 'label', subject);
    checkIdentifier(gate.id, subject, 'gate');
    if (nodeIds.has(gate.id)) {
      issues.push({
        code: 'duplicate-identifier',
        message: `node identifier '${gate.id}' is used more than once`,
        subject,
      });
    } else {
      nodeIds.add(gate.id);
      gateIds.add(gate.id);
    }
    if (!isGateType(gate.type)) {
      issues.push({
        code: 'unsupported-gate-type',
        message: `gate '${gate.id}' has an unsupported type`,
        subject,
      });
    } else if (!gateArities.has(gate.id)) {
      gateArities.set(gate.id, GATE_ARITY[gate.type]);
    }
  }

  // --- Outputs ------------------------------------------------------------
  const allIds = new Set(nodeIds);
  for (const [index, output] of (outputs as unknown[]).entries()) {
    const subject = `outputs[${index}]`;
    if (!isRecord(output) || typeof output.id !== 'string' || output.id === '') {
      issues.push({
        code: 'invalid-output',
        message: `outputs[${index}] is missing a string id`,
        subject,
      });
      continue;
    }
    checkMetadata(output, 'name', subject);
    checkIdentifier(output.id, subject, 'output');
    if (allIds.has(output.id)) {
      issues.push({
        code: 'duplicate-identifier',
        message: `node identifier '${output.id}' is used more than once`,
        subject,
      });
    } else {
      allIds.add(output.id);
    }
    if (typeof output.source !== 'string' || !nodeIds.has(output.source)) {
      issues.push({
        code: 'unknown-node',
        message: `output '${output.id}' references an unknown source`,
        subject,
      });
    }
  }

  // --- Connections --------------------------------------------------------
  const portDrivers = new Map<string, number>();
  const indegree = new Map([...gateIds].map((id) => [id, 0]));
  const outgoing = new Map<NodeId, NodeId[]>();
  for (const [index, connection] of (connections as unknown[]).entries()) {
    const subject = `connections[${index}]`;
    if (!isRecord(connection) || !isRecord(connection.to)) {
      issues.push({ code: 'invalid-input', message: `${subject} must define a connection and target`, subject });
      continue;
    }
    const { from, to } = connection;
    if (typeof from !== 'string' || !nodeIds.has(from)) {
      issues.push({ code: 'unknown-node', message: `${subject} references an unknown source`, subject });
      continue;
    }
    const { gateId, port } = to;
    if (typeof gateId !== 'string' || !gateIds.has(gateId)) {
      issues.push({ code: 'unknown-node', message: `${subject} targets an unknown gate`, subject });
      continue;
    }
    const arity = gateArities.get(gateId);
    if (arity === undefined) continue;
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 0 || port >= arity) {
      issues.push({
        code: 'invalid-arity',
        message: `${subject} targets an invalid port on gate '${gateId}', which has arity ${arity}`,
        subject,
      });
      continue;
    }
    const key = `${gateId}:${port}`;
    portDrivers.set(key, (portDrivers.get(key) ?? 0) + 1);
    if (gateIds.has(from)) {
      indegree.set(gateId, (indegree.get(gateId) ?? 0) + 1);
      const list = outgoing.get(from) ?? [];
      list.push(gateId);
      outgoing.set(from, list);
    }
  }

  for (const gateId of gateIds) {
    const arity = gateArities.get(gateId);
    if (arity === undefined) continue;
    for (let port = 0; port < arity; port++) {
      const drivers = portDrivers.get(`${gateId}:${port}`) ?? 0;
      if (drivers !== 1) {
        issues.push({
          code: drivers === 0 ? 'missing-connection' : 'multiple-drivers',
          message: `gate '${gateId}' input port ${port} has ${drivers} drivers`,
          subject: `gates/${gateId}:${port}`,
        });
      }
    }
  }

  // Only gate-to-gate edges block ordering.
  const queue = [...gateIds].filter((id) => indegree.get(id) === 0);
  let ordered = 0;
  const remaining = new Map(indegree);
  while (queue.length > 0) {
    const current = queue.pop() as NodeId;
    ordered++;
    for (const next of outgoing.get(current) ?? []) {
      const left = (remaining.get(next) ?? 0) - 1;
      remaining.set(next, left);
      if (left === 0) queue.push(next);
    }
  }
  if (ordered < gateIds.size) {
    const stuck = [...gateIds].filter((id) => (remaining.get(id) ?? 0) > 0);
    issues.push({
      code: 'circular-dependency',
      message: `dependency cycle prevents ordering these gates: ${stuck.join(', ')}`,
      subject: 'gates',
    });
  }

  return { valid: issues.length === 0, issues };
}
