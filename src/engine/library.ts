import { verifyRecoveryEvidence } from './analysis';
import { buildFragment, computeStructure, fragmentIdFromKey, type Fragment, type FragmentProvenance } from './fragment';
import { isIdentifier, isRecord } from './runtime';
import { computeSignature } from './signature';
import { cloneJson, snapshotCircuit } from './snapshot';
import type { Circuit, EngineResult } from './types';

export const LIBRARY_FORMAT = 'circutroph-library';
export const LIBRARY_VERSION = 1;

function invalid(subject: string, message: string): EngineResult<never> {
  return { ok: false, issues: [{ code: 'invalid-input', subject, message }] };
}

/** Compare an untrusted JSON record with a verified model, independent of property order. */
function matches(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length &&
      expected.every((value, index) => Object.hasOwn(actual, index) && matches(actual[index], value));
  }
  if (isRecord(expected)) {
    const keys = Object.keys(expected);
    return isRecord(actual) && Reflect.ownKeys(actual).length === keys.length &&
      keys.every((key) => Object.hasOwn(actual, key) && matches(actual[key], expected[key]));
  }
  return actual === expected;
}

function verifyOrigin(origin: unknown, structuralKey: string): EngineResult<Fragment> {
  if (!isRecord(origin) || !isIdentifier(origin.outputRootId) || !Array.isArray(origin.originalGateIds)) {
    return invalid('provenance', 'expected a source root and original gate ids');
  }
  if (!Array.isArray(origin.boundaryMappings)) {
    return invalid('provenance.boundaryMappings', 'expected ordered source boundary mappings');
  }
  const inputOrder: string[] = [];
  for (const mapping of origin.boundaryMappings as unknown[]) {
    if (!isRecord(mapping) || !isIdentifier(mapping.fragmentInputId)) {
      return invalid('provenance.boundaryMappings', 'invalid source boundary mapping');
    }
    inputOrder.push(mapping.fragmentInputId);
  }
  const evidence = verifyRecoveryEvidence(origin.recoveryEvidence);
  if (!evidence.ok) return evidence;
  const source = evidence.value.sourceCircuit;
  const gateIds = new Set<unknown>(origin.originalGateIds);
  const selected = source.gates.filter((gate) => gateIds.has(gate.id));
  if (selected.length !== gateIds.size || !gateIds.has(origin.outputRootId)) {
    return invalid('provenance.originalGateIds', 'fragment gates must exist in the verified source and include the root');
  }
  const connections = source.connections.filter((conn) => gateIds.has(conn.to.gateId));
  const sourceGateIds = new Set(source.gates.map((gate) => gate.id));
  const partial = connections.some(({ from }) => sourceGateIds.has(from) && !gateIds.has(from));
  const rebuilt = buildFragment({
    sourceCircuitId: source.id,
    ...(source.name === undefined ? {} : { sourceCircuitName: source.name }),
    allSourceGates: selected,
    allSourceConnections: connections,
    gateIds: new Set(selected.map((gate) => gate.id)),
    rootGateId: origin.outputRootId,
    extractionMethod: selected.length === 1 ? 'single-gate' : partial ? 'partial-cone' : 'full-cone',
    boundaryInputOrder: inputOrder,
    recoveryEvidence: evidence.value,
  });
  if (!rebuilt.ok) return rebuilt;
  const expected = rebuilt.value.provenance[0]!;
  // Extraction uses BFS order for selected gates and port order for connections.
  // Compare origin membership and endpoints independent of source declaration order.
  const sortedConnections = (entries: readonly unknown[]) => [...entries].sort((a, b) => {
    const key = (entry: unknown) => isRecord(entry) && isRecord(entry.to) &&
      typeof entry.to.gateId === 'string' && typeof entry.to.port === 'number'
      ? `${entry.to.gateId}:${entry.to.port}` : '';
    return compareIds(key(a), key(b));
  });
  if (!Array.isArray(origin.originalConnections) || !origin.originalGateIds.every(isIdentifier) ||
      rebuilt.value.structuralKey !== structuralKey ||
      !matches({
        ...origin,
        originalGateIds: [...origin.originalGateIds].sort(),
        originalConnections: sortedConnections(origin.originalConnections),
      }, {
        ...expected,
        originalGateIds: [...expected.originalGateIds].sort(),
        originalConnections: sortedConnections(expected.originalConnections),
      })) {
    return invalid('provenance', 'provenance does not match the fragment reconstructed from its verified source');
  }
  return { ok: true, value: { ...rebuilt.value, provenance: [{
    ...expected,
    originalGateIds: [...expected.originalGateIds].sort(),
    originalConnections: [...expected.originalConnections].sort((a, b) =>
      compareIds(a.to.gateId, b.to.gateId) || a.to.port - b.to.port),
  }] } };
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sameSourceFragment(actual: Circuit, expected: Circuit): boolean {
  return matches({
    ...actual,
    gates: [...actual.gates].sort((a, b) => compareIds(a.id, b.id)),
    connections: [...actual.connections].sort((a, b) => compareIds(a.to.gateId, b.to.gateId) || a.to.port - b.to.port),
  }, {
    ...expected,
    gates: [...expected.gates].sort((a, b) => compareIds(a.id, b.id)),
    connections: [...expected.connections].sort((a, b) => compareIds(a.to.gateId, b.to.gateId) || a.to.port - b.to.port),
  });
}

function verifyFragment(input: unknown): EngineResult<Fragment> {
  if (!isRecord(input) || !isIdentifier(input.id) || !isIdentifier(input.rootGateId) ||
      !Array.isArray(input.provenance) || input.provenance.length === 0) {
    return invalid('fragment', 'a recovery fragment requires an id, a root gate and verified provenance');
  }
  const signature = computeSignature(input.circuit as Circuit);
  if (!signature.ok) return signature;
  const circuit = snapshotCircuit(input.circuit as Circuit);
  const structure = computeStructure(circuit.gates, circuit.connections, input.rootGateId);
  const boundary = Object.fromEntries(circuit.inputs.map(({ id }) => [id, id]));
  if (circuit.outputs[0]?.source !== input.rootGateId || structure.gateCount !== circuit.gates.length ||
      structure.gateCount === 0 || structure.boundaryIds.length !== circuit.inputs.length ||
      !matches(input.boundary, boundary) || input.structuralKey !== structure.key ||
      input.signature !== signature.value.key) {
    return invalid('fragment', 'fragment root, boundary, structural key or signature is inconsistent with the circuit');
  }

  const provenance: FragmentProvenance[] = [];
  let representativeVerified = false;
  for (const origin of input.provenance as unknown[]) {
    const verified = verifyOrigin(origin, structure.key);
    if (!verified.ok) return verified;
    provenance.push(verified.value.provenance[0]!);
    representativeVerified ||= sameSourceFragment(circuit, verified.value.circuit);
  }
  if (!representativeVerified) return invalid('fragment.circuit', 'representative circuit must match one verified origin');
  return {
    ok: true,
    value: { id: input.id, rootGateId: input.rootGateId, circuit, boundary, provenance,
      structuralKey: structure.key, signature: signature.value.key },
  };
}

/** In-memory recovery library with defensive copies at its public boundary. */
export class FragmentLibrary {
  readonly #entries = new Map<string, Fragment>();
  readonly #structures = new Map<string, string>();

  addFragment(input: unknown): EngineResult<Fragment> {
    const checked = verifyFragment(input);
    if (!checked.ok) return checked;
    const fragment = checked.value;
    const id = this.#structures.get(fragment.structuralKey) ??
      fragmentIdFromKey(fragment.structuralKey, (candidate) => this.#entries.has(candidate));
    const existing = this.#entries.get(id);
    const provenance = new Map<string, FragmentProvenance>();
    for (const origin of [...(existing?.provenance ?? []), ...fragment.provenance]) {
      provenance.set(JSON.stringify(origin), origin);
    }
    const stored = { ...(existing ?? fragment), id, provenance: [...provenance.values()] };
    this.#entries.set(id, stored);
    this.#structures.set(stored.structuralKey, id);
    return { ok: true, value: cloneJson(stored) };
  }

  getById(id: string): Fragment | undefined {
    const fragment = this.#entries.get(id);
    return fragment === undefined ? undefined : cloneJson(fragment);
  }

  listAll(): readonly Fragment[] {
    return [...this.#entries.values()].sort((a, b) => compareIds(a.id, b.id)).map(cloneJson);
  }

  /** Search representative and source-ordered signatures, whose mappings are retained in provenance. */
  findBySignature(signature: string, inputCount: number): readonly Fragment[] {
    return this.findByInputCount(inputCount).filter((fragment) => fragment.signature === signature ||
      fragment.provenance.some((origin) => origin.signature === signature));
  }

  findByInputCount(inputCount: number): readonly Fragment[] {
    return this.listAll().filter((fragment) => fragment.circuit.inputs.length === inputCount);
  }

  serialize(): string {
    return JSON.stringify({ format: LIBRARY_FORMAT, version: LIBRARY_VERSION, fragments: [...this.#entries.values()] });
  }

  static restore(json: string): EngineResult<FragmentLibrary> {
    if (typeof json !== 'string') return invalid('library', 'library must be JSON text');
    let envelope: unknown;
    try {
      envelope = JSON.parse(json);
    } catch {
      return invalid('library', 'invalid library JSON');
    }
    if (!isRecord(envelope) || envelope.format !== LIBRARY_FORMAT ||
        envelope.version !== LIBRARY_VERSION || !Array.isArray(envelope.fragments)) {
      return invalid('library', 'invalid library format, version or entries');
    }
    const library = new FragmentLibrary();
    for (const entry of envelope.fragments as unknown[]) {
      const added = library.addFragment(entry);
      if (!added.ok) return added;
      if (!isRecord(entry) || added.value.id !== entry.id || !matches(entry, added.value)) {
        return invalid('library.fragments', 'library contains a duplicate or inconsistent entry');
      }
    }
    if (library.#entries.size !== envelope.fragments.length) {
      return invalid('library.fragments', 'library contains duplicate entries');
    }
    return { ok: true, value: library };
  }
}
