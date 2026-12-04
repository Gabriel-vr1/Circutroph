/**
 * Stage 3 graph transformation operations.
 *
 * Pure, deterministic helpers used to assemble synthesized circuits from
 * recovered fragments and primitive gates. Nothing here mutates its inputs.
 */

import type { Fragment } from './fragment';
import { isIdentifier, isRecord } from './runtime';
import { validateCircuit } from './validate';
import type {
  Circuit,
  CircuitInput,
  CircuitOutput,
  Connection,
  EngineResult,
  GateNode,
  ValidationIssue,
  ValidationResult,
} from './types';

/**
 * Generate a collision-free node identifier of the form `${prefix}_${n}`,
 * where `n` is the smallest non-negative integer such that the result is not
 * a member of `existing`.
 *
 * - Deterministic: the same `prefix` and `existing` contents always yield the
 *   same result, independent of set insertion order.
 * - Pure: `existing` is only read, never modified. The caller is responsible
 *   for adding the returned id to its own set.
 * - Safe for prototype-like names (`__proto__`, `constructor`): only `Set`
 *   membership is used, never property lookup on a plain object.
 * - Invalid prefixes are rejected, not repaired: if `prefix` does not satisfy
 *   `isIdentifier`, a `RangeError` is thrown. A silent fallback would hide
 *   caller bugs and could break the provenance link between ids and prefixes.
 *   Because `_` and digits are valid identifier characters, a valid prefix
 *   always produces a valid result.
 */
export function generateNodeId(prefix: string, existing: ReadonlySet<string>): string {
  if (!isIdentifier(prefix)) {
    throw new RangeError(
      `generateNodeId: invalid identifier prefix ${JSON.stringify(prefix)}; ` +
        'expected a string matching /^[A-Za-z_][A-Za-z0-9_-]*$/',
    );
  }
  let counter = 0;
  let candidate = `${prefix}_${counter}`;
  while (existing.has(candidate)) {
    counter += 1;
    candidate = `${prefix}_${counter}`;
  }
  return candidate;
}

/** A fragment copied into a host circuit under fresh identifiers. */
export interface InstantiatedFragment {
  /** Fragment gates with generated ids, in fragment gate order. */
  gates: GateNode[];
  /** Fragment connections rewritten to generated ids and host signal ids. */
  connections: Connection[];
  /** Id of the instantiated root gate: the signal carrying the fragment output. */
  outputSignal: string;
  /** Original fragment gate id -> generated gate id. Null-prototype record. */
  gateMapping: Readonly<Record<string, string>>;
  /** Fragment input id -> host signal id. Null-prototype copy of the request. */
  boundaryMapping: Readonly<Record<string, string>>;
  /** Number of primitive gates instantiated (equals the fragment gate count). */
  gateCount: number;
}

function fail(issue: ValidationIssue): EngineResult<never> {
  return { ok: false, issues: [issue] };
}

/**
 * Copy a fragment into a host circuit with fresh, collision-free gate ids.
 *
 * - `boundaryMapping` must map every fragment input id to a host signal id,
 *   with no missing or extra keys. Keys are read as own properties only.
 * - Fresh gate ids come from {@link generateNodeId}. They avoid `existingIds`,
 *   the mapped host signal ids, and ids generated earlier in this call.
 * - Gate type, label, gate order and connection ports are preserved. Only
 *   identifiers change, so the instance is isomorphic to the fragment.
 * - Pure: the fragment, mapping and `existingIds` are never mutated, and the
 *   result shares no object references with them.
 * - Failures are returned as structured issues; this function does not throw
 *   for invalid arguments.
 */
export function instantiateFragment(params: {
  readonly fragment: Fragment;
  readonly boundaryMapping: Readonly<Record<string, string>>;
  readonly existingIds: ReadonlySet<string>;
  readonly idPrefix: string;
}): EngineResult<InstantiatedFragment> {
  if (!isRecord(params)) {
    return fail({ code: 'invalid-input', message: 'instantiation parameters must be an object' });
  }
  const { fragment, boundaryMapping, existingIds, idPrefix } = params;

  if (!isIdentifier(idPrefix)) {
    return fail({
      code: 'invalid-identifier',
      message: `id prefix ${JSON.stringify(idPrefix)} is not a valid identifier`,
      subject: 'idPrefix',
    });
  }
  if (!(existingIds instanceof Set)) {
    return fail({ code: 'invalid-input', message: 'existingIds must be a Set', subject: 'existingIds' });
  }
  if (!isRecord(fragment) || !isRecord(fragment.circuit) || !isIdentifier(fragment.rootGateId)) {
    return fail({ code: 'invalid-input', message: 'fragment must have a circuit and a root gate id', subject: 'fragment' });
  }
  const validation = validateCircuit(fragment.circuit);
  if (!validation.valid) return { ok: false, issues: validation.issues };
  const { inputs, gates, connections } = fragment.circuit;
  if (!gates.some((gate) => gate.id === fragment.rootGateId)) {
    return fail({
      code: 'unknown-node',
      message: `fragment root '${fragment.rootGateId}' is not a gate of the fragment circuit`,
      subject: 'rootGateId',
    });
  }

  // Boundary mapping: exact key coverage, valid host signal ids.
  if (!isRecord(boundaryMapping)) {
    return fail({ code: 'invalid-input', message: 'boundaryMapping must be an object', subject: 'boundaryMapping' });
  }
  const issues: ValidationIssue[] = [];
  const inputIds = new Set(inputs.map((input) => input.id));
  for (const id of inputIds) {
    if (!Object.hasOwn(boundaryMapping, id)) {
      issues.push({
        code: 'missing-connection',
        message: `boundary mapping does not cover fragment input '${id}'`,
        subject: id,
      });
    }
  }
  for (const key of Reflect.ownKeys(boundaryMapping)) {
    if (typeof key !== 'string' || !inputIds.has(key)) {
      issues.push({
        code: 'unknown-node',
        message: `boundary mapping key '${String(key)}' is not a fragment input`,
        subject: String(key),
      });
    }
  }
  const hostSignals = new Map<string, string>();
  for (const id of inputIds) {
    if (!Object.hasOwn(boundaryMapping, id)) continue;
    const target: unknown = boundaryMapping[id];
    if (!isIdentifier(target)) {
      issues.push({
        code: 'invalid-identifier',
        message: `boundary mapping for '${id}' is not a valid identifier`,
        subject: id,
      });
    } else {
      hostSignals.set(id, target);
    }
  }
  if (issues.length > 0) return { ok: false, issues };

  // Fresh gate ids, in gate order.
  const taken = new Set<string>(existingIds);
  for (const signal of hostSignals.values()) taken.add(signal);
  const generated = new Map<string, string>();
  for (const gate of gates) {
    const fresh = generateNodeId(idPrefix, taken);
    taken.add(fresh);
    generated.set(gate.id, fresh);
  }

  const newGates: GateNode[] = gates.map((gate) => ({
    id: generated.get(gate.id) as string,
    type: gate.type,
    ...(gate.label === undefined ? {} : { label: gate.label }),
  }));
  const newConnections: Connection[] = [];
  for (const conn of connections) {
    const from = generated.get(conn.from) ?? hostSignals.get(conn.from);
    const gateId = generated.get(conn.to.gateId);
    if (from === undefined || gateId === undefined) {
      // validateCircuit guarantees endpoints exist; this guards the invariant.
      return fail({ code: 'unknown-node', message: 'fragment connection endpoint could not be mapped', subject: conn.from });
    }
    newConnections.push({ from, to: { gateId, port: conn.to.port } });
  }

  const gateMapping: Record<string, string> = Object.create(null);
  for (const [original, fresh] of generated) gateMapping[original] = fresh;
  const boundaryCopy: Record<string, string> = Object.create(null);
  for (const [input, signal] of hostSignals) boundaryCopy[input] = signal;

  return {
    ok: true,
    value: {
      gates: newGates,
      connections: newConnections,
      outputSignal: generated.get(fragment.rootGateId) as string,
      gateMapping,
      boundaryMapping: boundaryCopy,
      gateCount: newGates.length,
    },
  };
}

/** Runtime shape check for `combineCircuits` arguments. Never throws. */
function checkCombineShape(raw: unknown): ValidationIssue[] {
  if (!isRecord(raw)) {
    return [{ code: 'invalid-input', message: 'components must be an object' }];
  }
  const issues: ValidationIssue[] = [];
  const bad = (message: string, subject: string): void => {
    issues.push({ code: 'invalid-input', message, subject });
  };
  if (!isIdentifier(raw.id)) {
    issues.push({ code: 'invalid-identifier', message: 'combined circuit id must be a valid identifier', subject: 'id' });
  }
  for (const field of ['name', 'description'] as const) {
    if (raw[field] !== undefined && typeof raw[field] !== 'string') bad(`${field} must be a string`, field);
  }
  for (const field of ['inputs', 'outputs'] as const) {
    const list = raw[field];
    if (!Array.isArray(list)) {
      bad(`${field} must be an array`, field);
      continue;
    }
    for (const [index, item] of (list as unknown[]).entries()) {
      if (!isRecord(item)) bad(`${field}[${index}] must be an object`, `${field}[${index}]`);
    }
  }
  for (const field of ['gateLists', 'connectionLists'] as const) {
    const lists = raw[field];
    if (!Array.isArray(lists)) {
      bad(`${field} must be an array`, field);
      continue;
    }
    for (const [i, list] of (lists as unknown[]).entries()) {
      if (!Array.isArray(list)) {
        bad(`${field}[${i}] must be an array`, `${field}[${i}]`);
        continue;
      }
      for (const [j, item] of (list as unknown[]).entries()) {
        const subject = `${field}[${i}][${j}]`;
        if (!isRecord(item)) bad(`${subject} must be an object`, subject);
        else if (field === 'connectionLists' && !isRecord(item.to)) bad(`${subject} must define a target`, subject);
      }
    }
  }
  return issues;
}

/**
 * Combine inputs, gate lists, connection lists and outputs into one circuit.
 *
 * - Inputs, gates (in list order), connections (in list order) and outputs are
 *   concatenated into fresh objects; the result shares no references with the
 *   arguments, and the arguments are never mutated.
 * - Optional properties are copied only when defined, so `undefined` is never
 *   assigned to an optional property.
 * - Identifier collisions (duplicate input/gate ids, or an output id that
 *   equals any node id or an earlier output id) are reported as
 *   `duplicate-identifier` issues. The combined circuit is then checked with
 *   {@link validateCircuit}; its remaining issues are appended.
 * - Failures are returned as structured issues; this function does not throw.
 */
export function combineCircuits(components: {
  readonly id: string;
  readonly inputs: readonly CircuitInput[];
  readonly gateLists: readonly (readonly GateNode[])[];
  readonly connectionLists: readonly (readonly Connection[])[];
  readonly outputs: readonly CircuitOutput[];
  readonly name?: string;
  readonly description?: string;
}): EngineResult<Circuit> {
  const shapeIssues = checkCombineShape(components);
  if (shapeIssues.length > 0) return { ok: false, issues: shapeIssues };

  const inputs: CircuitInput[] = components.inputs.map((input) => ({
    id: input.id,
    ...(input.name === undefined ? {} : { name: input.name }),
  }));
  const gates: GateNode[] = components.gateLists.flatMap((list) =>
    list.map((gate) => ({
      id: gate.id,
      type: gate.type,
      ...(gate.label === undefined ? {} : { label: gate.label }),
    })),
  );
  const connections: Connection[] = components.connectionLists.flatMap((list) =>
    list.map((conn) => ({ from: conn.from, to: { gateId: conn.to.gateId, port: conn.to.port } })),
  );
  const outputs: CircuitOutput[] = components.outputs.map((output) => ({
    id: output.id,
    ...(output.name === undefined ? {} : { name: output.name }),
    source: output.source,
  }));

  const collisions: ValidationIssue[] = [];
  const nodeIds = new Set<string>();
  const noteNode = (id: unknown, subject: string): void => {
    if (typeof id !== 'string') return;
    if (nodeIds.has(id)) {
      collisions.push({
        code: 'duplicate-identifier',
        message: `node identifier '${id}' is used more than once`,
        subject,
      });
    } else {
      nodeIds.add(id);
    }
  };
  for (const [index, input] of inputs.entries()) noteNode(input.id, `inputs[${index}]`);
  for (const [index, gate] of gates.entries()) noteNode(gate.id, `gates[${index}]`);
  const allIds = new Set(nodeIds);
  for (const [index, output] of outputs.entries()) {
    if (typeof output.id !== 'string') continue;
    if (allIds.has(output.id)) {
      collisions.push({
        code: 'duplicate-identifier',
        message: `node identifier '${output.id}' is used more than once`,
        subject: `outputs[${index}]`,
      });
    } else {
      allIds.add(output.id);
    }
  }

  const circuit: Circuit = {
    id: components.id,
    ...(components.name === undefined ? {} : { name: components.name }),
    ...(components.description === undefined ? {} : { description: components.description }),
    inputs,
    gates,
    outputs,
    connections,
  };

  const validation = validateCircuit(circuit);
  const issues = [
    ...collisions,
    ...validation.issues.filter((issue) => issue.code !== 'duplicate-identifier'),
  ];
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: circuit };
}

/** Result of {@link pruneUnused}. */
export interface PruneResult {
  /** The pruned circuit: fresh objects, valid, functionally identical to the input. */
  circuit: Circuit;
  /** Ids of the gates that were removed, in original declaration order. */
  removedGateIds: readonly string[];
  /** Ids of the gates that were kept, in original declaration order. */
  remainingGateIds: readonly string[];
}

/**
 * Remove every gate that has no transitive path to a circuit output, together
 * with the connections that drive those gates.
 *
 * - A gate is kept if it is an output source, or if it drives (through any
 *   chain of connections) a kept gate. Marks are propagated backward from the
 *   output sources through connections.
 * - A connection is kept exactly when its target gate is kept. A kept gate's
 *   drivers are always kept too, and a removed gate only drives removed
 *   gates, so the result has no dangling connection.
 * - Deviation from design.md: the design says to preserve only the inputs
 *   referenced by remaining connections. This implementation keeps ALL
 *   primary inputs and ALL outputs unchanged, even if unused, because the
 *   circuit's declared interface (input ids and outputs) must stay compatible
 *   with the objective the circuit is meant to satisfy. Pruning therefore
 *   never changes the circuit's function on any assignment.
 * - Relative order of kept gates, connections, inputs and outputs is
 *   preserved. Optional properties are copied only when defined.
 * - Pure: the input is validated with {@link validateCircuit} first and its
 *   issues are returned if invalid. The input is never mutated and the result
 *   shares no object references with it.
 */
export function pruneUnused(circuit: Circuit): EngineResult<PruneResult> {
  const validation = validateCircuit(circuit);
  if (!validation.valid) return { ok: false, issues: validation.issues };

  const gateIds = new Set(circuit.gates.map((gate) => gate.id));
  const driversOf = new Map<string, string[]>();
  for (const conn of circuit.connections) {
    const list = driversOf.get(conn.to.gateId);
    if (list === undefined) driversOf.set(conn.to.gateId, [conn.from]);
    else list.push(conn.from);
  }

  const marked = new Set<string>();
  const pending: string[] = [];
  const mark = (id: string): void => {
    if (gateIds.has(id) && !marked.has(id)) {
      marked.add(id);
      pending.push(id);
    }
  };
  for (const output of circuit.outputs) mark(output.source);
  while (pending.length > 0) {
    const current = pending.pop() as string;
    for (const driver of driversOf.get(current) ?? []) mark(driver);
  }

  const keptGates = circuit.gates.filter((gate) => marked.has(gate.id));
  const removedGateIds = circuit.gates.filter((gate) => !marked.has(gate.id)).map((gate) => gate.id);

  const pruned: Circuit = {
    id: circuit.id,
    ...(circuit.name === undefined ? {} : { name: circuit.name }),
    ...(circuit.description === undefined ? {} : { description: circuit.description }),
    inputs: circuit.inputs.map((input) => ({
      id: input.id,
      ...(input.name === undefined ? {} : { name: input.name }),
    })),
    gates: keptGates.map((gate) => ({
      id: gate.id,
      type: gate.type,
      ...(gate.label === undefined ? {} : { label: gate.label }),
    })),
    outputs: circuit.outputs.map((output) => ({
      id: output.id,
      ...(output.name === undefined ? {} : { name: output.name }),
      source: output.source,
    })),
    connections: circuit.connections
      .filter((conn) => marked.has(conn.to.gateId))
      .map((conn) => ({ from: conn.from, to: { gateId: conn.to.gateId, port: conn.to.port } })),
  };

  return {
    ok: true,
    value: {
      circuit: pruned,
      removedGateIds,
      remainingGateIds: keptGates.map((gate) => gate.id),
    },
  };
}

/**
 * Validate a circuit assembled by graph transformation.
 *
 * Runs the Stage 1 {@link validateCircuit} first. If the circuit is
 * structurally invalid, that result is returned unchanged. Otherwise two
 * additional rules for assembled candidates are checked:
 *
 * - The circuit must declare at least one output (`invalid-output`, subject
 *   `outputs`), reported first.
 * - Every gate must have a transitive path to some circuit output. Each gate
 *   without one is reported as an orphan (`invalid-input`, subject
 *   `gates/<id>`), in gate declaration order. Reachability is computed by
 *   propagating marks backward from the output sources through connections,
 *   the same rule {@link pruneUnused} applies, so a pruned circuit always
 *   passes the orphan check.
 *
 * Pure and deterministic: the input is never mutated, and malformed input
 * yields issues instead of an exception.
 */
export function validateTransformedCircuit(circuit: unknown): ValidationResult {
  const base = validateCircuit(circuit);
  if (!base.valid) return base;

  // validateCircuit guarantees the structure below.
  const { gates, outputs, connections } = circuit as Circuit;
  const issues: ValidationIssue[] = [];
  if (outputs.length === 0) {
    issues.push({
      code: 'invalid-output',
      message: 'circuit has no outputs, so every gate is orphaned',
      subject: 'outputs',
    });
  }

  const gateIds = new Set(gates.map((gate) => gate.id));
  const driversOf = new Map<string, string[]>();
  for (const conn of connections) {
    const list = driversOf.get(conn.to.gateId);
    if (list === undefined) driversOf.set(conn.to.gateId, [conn.from]);
    else list.push(conn.from);
  }
  const reached = new Set<string>();
  const pending: string[] = [];
  const mark = (id: string): void => {
    if (gateIds.has(id) && !reached.has(id)) {
      reached.add(id);
      pending.push(id);
    }
  };
  for (const output of outputs) mark(output.source);
  while (pending.length > 0) {
    const current = pending.pop() as string;
    for (const driver of driversOf.get(current) ?? []) mark(driver);
  }

  for (const gate of gates) {
    if (!reached.has(gate.id)) {
      issues.push({
        code: 'invalid-input',
        message: `gate '${gate.id}' is an orphan: it has no path to any circuit output`,
        subject: `gates/${gate.id}`,
      });
    }
  }
  return { valid: issues.length === 0, issues };
}
