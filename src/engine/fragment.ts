/**
 * Fragment model, canonical structural key, and safe identifier construction.
 *
 * A Fragment is a validated, independently simulatable Circuit (using the
 * existing engine) derived from a subset of a source circuit's gates, with:
 * - a single output root gate
 * - boundary inputs preserving original source-node identifiers, so repeated
 *   references to the same external signal remain consistent by construction
 * - explicit structural provenance (never fabricated)
 * - a canonical structural key computed from actual graph connectivity and
 *   port semantics (not gate-type multisets or functional signatures alone)
 * - a deterministic functional signature key
 */

import { GATE_ARITY } from './gates';
import { validateCircuit } from './validate';
import { computeSignature } from './signature';
import type { RecoveryEvidence } from './analysis';
import type {
  Circuit,
  Connection,
  EngineResult,
  GateNode,
} from './types';

// ---------------------------------------------------------------------------
// Identifier generation
// ---------------------------------------------------------------------------

/** FNV-1a 32-bit. Used for structural-key hashing only. */
export function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = (Math.imul(hash, 0x01000193) | 0) >>> 0;
  }
  return hash;
}

/**
 * Derive a deterministic fragment id from a structural key. `taken` lets the
 * caller (the library) resolve hash collisions: if the base id is already
 * occupied by a *different* structure, the id is extended with a secondary
 * hash of the full key and, if needed, a numeric suffix.
 */
export function fragmentIdFromKey(structuralKey: string, taken: (id: string) => boolean): string {
  const hash = fnv1a32(structuralKey).toString(16).padStart(8, '0');
  const base = `frag_${hash}`;
  if (!taken(base)) return base;
  const secondary = fnv1a32(`${structuralKey}:${hash}`).toString(16).padStart(8, '0');
  const extended = `frag_${hash}_${secondary}`;
  let candidate = extended;
  for (let i = 2; taken(candidate); i++) candidate = `${extended}_${i}`;
  return candidate;
}

/** Produce a valid, collision-free output identifier for a fragment. */
export function fragmentOutputId(rootGateId: string, taken: ReadonlySet<string>): string {
  const base = `${rootGateId}__fragout`;
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${rootGateId}__fragout${i}`;
    if (!taken.has(candidate)) return candidate;
  }
}

// ---------------------------------------------------------------------------
// Canonical structural key
// ---------------------------------------------------------------------------

/**
 * Canonical structural key: DFS from the output root, visiting each gate's
 * input ports in order (port 0 first); boundary inputs are numbered by first
 * appearance. Each DFS node contributes `TYPE(portrefs)` where a port
 * reference is `D<i>` (internal driver, canonical index) or `B<j>`
 * (boundary ordinal). The key also records the root's canonical index and
 * the boundary size. This is an isomorphism-invariant encoding for
 * port-ordered rooted DAGs and captures gate types, internal connectivity,
 * boundary relationships and port semantics.
 */
export function computeStructure(
  gates: readonly GateNode[],
  connections: readonly Connection[],
  rootGateId: string,
): { key: string; boundaryIds: readonly string[]; gateCount: number } {
  const gateIndex = new Map<string, number>();
  for (const [i, gate] of gates.entries()) gateIndex.set(gate.id, i);

  const portSource = new Map<string, string>(); // "gateId:port" -> sourceId
  for (const conn of connections) portSource.set(`${conn.to.gateId}:${conn.to.port}`, conn.from);

  const boundaryIds: string[] = []; // ordered by first DFS appearance
  const boundaryIndex = new Map<string, number>();

  const postOrder: string[] = [];
  const visited = new Set<string>();

  const stack = [{ gateId: rootGateId, port: 0 }];
  visited.add(rootGateId);
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    const gate = gates[gateIndex.get(frame.gateId) ?? -1];
    if (!gate || frame.port === GATE_ARITY[gate.type]) {
      if (gate) postOrder.push(frame.gateId);
      stack.pop();
      continue;
    }
    const source = portSource.get(`${frame.gateId}:${frame.port++}`);
    if (source === undefined) continue;
    if (gateIndex.has(source)) {
      if (!visited.has(source)) {
        visited.add(source);
        stack.push({ gateId: source, port: 0 });
      }
    } else if (!boundaryIndex.has(source)) {
      boundaryIndex.set(source, boundaryIds.length);
      boundaryIds.push(source);
    }
  }

  const canonIndex = new Map<string, number>();
  for (const [i, id] of postOrder.entries()) canonIndex.set(id, i);

  const parts: string[] = [];
  for (const gateId of postOrder) {
    const gate = gates[gateIndex.get(gateId) ?? -1];
    if (!gate) continue;
    const arity = GATE_ARITY[gate.type];
    const portRefs: string[] = [];
    for (let port = 0; port < arity; port++) {
      const source = portSource.get(`${gateId}:${port}`);
      if (source === undefined) {
        portRefs.push('?');
      } else if (canonIndex.has(source)) {
        portRefs.push(`D${canonIndex.get(source)}`);
      } else if (boundaryIndex.has(source)) {
        portRefs.push(`B${boundaryIndex.get(source)}`);
      } else {
        portRefs.push('X');
      }
    }
    parts.push(`${gate.type}(${portRefs.join(',')})`);
  }
  return {
    key: `${parts.join(';')}/r:${canonIndex.get(rootGateId) ?? '?'}/b:${boundaryIds.length}`,
    boundaryIds,
    gateCount: postOrder.length,
  };
}

export function computeStructuralKey(
  gates: readonly GateNode[],
  connections: readonly Connection[],
  rootGateId: string,
): string {
  return computeStructure(gates, connections, rootGateId).key;
}

// ---------------------------------------------------------------------------
// Fragment types
// ---------------------------------------------------------------------------

export interface BoundaryMapping {
  /** Identifier of the boundary input within the fragment circuit. */
  readonly fragmentInputId: string;
  /** Identifier of the original node in the source circuit. */
  readonly sourceNodeId: string;
}

export type ExtractionMethod = 'single-gate' | 'partial-cone' | 'full-cone';

export interface FragmentProvenance {
  readonly sourceCircuitId: string;
  readonly sourceCircuitName?: string;
  /** Demonstrated failure or contextual rejection evidence for library admission. */
  readonly recoveryEvidence?: RecoveryEvidence;
  readonly extractionMethod: ExtractionMethod;
  readonly originalGateIds: readonly string[];
  /** Original connection endpoints as extracted, including port numbers. */
  readonly originalConnections: readonly {
    readonly from: string;
    readonly to: { readonly gateId: string; readonly port: number };
  }[];
  readonly boundaryMappings: readonly BoundaryMapping[];
  readonly outputRootId: string;
  /** Structural key of the fragment at extraction time. */
  readonly structuralKey: string;
  /** Signature in the order of boundaryMappings. */
  readonly signature: string;
  /** Canonical structural boundary slot for each ordered boundary mapping. */
  readonly boundarySlots: readonly number[];
}

export interface Fragment {
  readonly id: string;
  /** The fragment as a standalone, validatable Circuit using original gate ids. */
  readonly circuit: Circuit;
  /** The gate whose output the fragment exposes. */
  readonly rootGateId: string;
  /** Fragment input id -> original source node id. */
  readonly boundary: Readonly<Record<string, string>>;
  readonly provenance: readonly FragmentProvenance[];
  /** Canonical structural identity key. */
  readonly structuralKey: string;
  /** Functional signature key (input-count-qualified vector encoding). */
  readonly signature: string;
}

// ---------------------------------------------------------------------------
// Fragment building
// ---------------------------------------------------------------------------

/**
 * Build and validate a fragment from an explicit gate subset of a source
 * circuit. All material comes from the source: gate nodes, connections
 * (endpoints and ports) and boundary node ids. The source is not mutated.
 */
export function buildFragment(params: {
  readonly sourceCircuitId: string;
  readonly sourceCircuitName?: string;
  readonly allSourceGates: readonly GateNode[];
  readonly allSourceConnections: readonly Connection[];
  readonly gateIds: ReadonlySet<string>;
  readonly rootGateId: string;
  readonly extractionMethod: ExtractionMethod;
  readonly boundaryInputOrder?: readonly string[];
  readonly recoveryEvidence?: RecoveryEvidence;
}): EngineResult<Fragment> {
  const {
    sourceCircuitId,
    sourceCircuitName,
    allSourceGates,
    allSourceConnections,
    gateIds,
    rootGateId,
    extractionMethod,
    recoveryEvidence,
  } = params;

  if (!gateIds.has(rootGateId)) {
    return {
      ok: false,
      issues: [{ code: 'invalid-input', message: `root gate '${rootGateId}' is not part of the gate subset`, subject: 'rootGateId' }],
    };
  }

  const fragmentGates = allSourceGates.filter((gate) => gateIds.has(gate.id))
    .map(({ id, type, label }) => ({ id, type, ...(label === undefined ? {} : { label }) }));
  const fragmentConnections = allSourceConnections.filter((conn) => gateIds.has(conn.to.gateId))
    .map(({ from, to }) => ({ from, to: { gateId: to.gateId, port: to.port } }));
  const externalSourceIds = new Set(fragmentConnections.map((conn) => conn.from).filter((id) => !gateIds.has(id)));

  // Boundary inputs are the external source nodes, sorted for determinism.
  // Each keeps its original identifier, so repeated references stay consistent.
  const boundaryInputIds = params.boundaryInputOrder ?? [...externalSourceIds].sort();
  if (boundaryInputIds.length !== externalSourceIds.size ||
      new Set(boundaryInputIds).size !== externalSourceIds.size ||
      !boundaryInputIds.every((id) => externalSourceIds.has(id))) {
    return { ok: false, issues: [{ code: 'invalid-input', message: 'boundary order must include every external source exactly once' }] };
  }
  const inputs = boundaryInputIds.map((id) => ({ id }));
  const boundary: Record<string, string> = Object.create(null);
  const boundaryMappings: BoundaryMapping[] = [];
  for (const id of boundaryInputIds) {
    boundary[id] = id;
    boundaryMappings.push({ fragmentInputId: id, sourceNodeId: id });
  }

  const nodeIds = new Set<string>([...gateIds, ...externalSourceIds]);
  const outputId = fragmentOutputId(rootGateId, nodeIds);

  const fragmentCircuit: Circuit = {
    id: `${sourceCircuitId}__${rootGateId}`,
    description: `Fragment rooted at '${rootGateId}' extracted from '${sourceCircuitId}'`,
    inputs,
    gates: fragmentGates,
    outputs: [{ id: outputId, source: rootGateId }],
    connections: fragmentConnections,
  };

  const validation = validateCircuit(fragmentCircuit);
  if (!validation.valid) return { ok: false, issues: validation.issues };

  const structure = computeStructure(fragmentGates, fragmentConnections, rootGateId);
  if (structure.gateCount !== gateIds.size || structure.boundaryIds.length !== inputs.length) {
    return { ok: false, issues: [{ code: 'invalid-input', message: 'fragment must be connected to its root' }] };
  }
  const structuralKey = structure.key;

  const signatureResult = computeSignature(fragmentCircuit);
  if (!signatureResult.ok) return { ok: false, issues: signatureResult.issues };

  const provenance: FragmentProvenance = {
    sourceCircuitId,
    ...(sourceCircuitName !== undefined ? { sourceCircuitName } : {}),
    ...(recoveryEvidence === undefined ? {} : { recoveryEvidence }),
    extractionMethod,
    originalGateIds: fragmentGates.map((gate) => gate.id),
    originalConnections: fragmentConnections.map((conn) => ({
      from: conn.from,
      to: { gateId: conn.to.gateId, port: conn.to.port },
    })),
    boundaryMappings,
    outputRootId: rootGateId,
    structuralKey,
    signature: signatureResult.value.key,
    boundarySlots: boundaryInputIds.map((id) => structure.boundaryIds.indexOf(id)),
  };

  const fragmentId = fragmentIdFromKey(structuralKey, () => false);

  return {
    ok: true,
    value: {
      id: fragmentId,
      circuit: fragmentCircuit,
      rootGateId,
      boundary,
      provenance: [provenance],
      structuralKey,
      signature: signatureResult.value.key,
    },
  };
}
