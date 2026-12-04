/**
 * Stage 3 bounded-search infrastructure.
 *
 * This module defines the immutable `CandidateState` value used by the search,
 * the helpers that build the initial state and the target output vectors, the
 * expansion operations (primitive gates, fragments), candidate assembly, and
 * the main bounded search loop `runSearch`.
 *
 * Immutability contract: a `CandidateState` is never modified after creation.
 * Every expansion must build a new state with new arrays, a new `Map` and a new
 * `Set`, so branches of the search never share mutable structures. Plain
 * arrays/records are authoritative for provenance; a `ProvenanceAccumulator`
 * may be built from `fragmentInstances` at export time only.
 */

import { isIdentifier, isRecord, MAX_TRUTH_TABLE_INPUTS } from './runtime';
import { GATE_ARITY, isGateType } from './gates';
import type { Fragment, FragmentProvenance } from './fragment';
import { calculateMetrics, verifyAgainstObjective } from './evaluate';
import { ProvenanceAccumulator } from './provenance';
import {
  computeFragmentVector,
  computeGateVector,
  computeVectorFromSignature,
  inputSignalVectors,
  vectorKey,
  vectorMatches,
  type SignalVector,
} from './signals';
import { gateTopologicalOrder } from './simulate';
import { computeSignature } from './signature';
import type { TraceBuilder } from './trace';
import { validateCircuit } from './validate';
import { cloneJson, freezeSnapshot } from './snapshot';
import type {
  FragmentInstance, SearchAccounting, SearchPolicy, SearchStop, SearchStopReason, SearchTerminationReason, SynthesisObjective,
} from './synthesis-types';
import {
  combineCircuits,
  generateNodeId,
  instantiateFragment,
  pruneUnused,
  validateTransformedCircuit,
} from './transform';
import type {
  Circuit,
  CircuitOutput,
  Connection,
  EngineResult,
  GateNode,
  GateType,
  ValidationIssue,
} from './types';

/** Where a signal in a search state comes from. */
export type SignalOrigin = 'input' | 'primitive' | 'fragment';

/** One available signal: its response across all input assignments. */
export interface SignalEntry {
  readonly vector: SignalVector;
  /** Combinational depth: 0 for primary inputs, 1 + max source depth for gates. */
  readonly depth: number;
  readonly origin: SignalOrigin;
}

/** Immutable snapshot of a partially assembled candidate circuit. */
export interface CandidateState {
  /** Gates assembled so far, in creation order. */
  readonly gates: readonly GateNode[];
  /** Connections assembled so far, in creation order. */
  readonly connections: readonly Connection[];
  /**
   * Available signals keyed by signal id. Insertion order is deterministic:
   * primary inputs in declared order, then each new gate or fragment output
   * in creation order.
   */
  readonly signals: ReadonlyMap<string, SignalEntry>;
  /** Expanded primitive gates, counting every gate inside fragment instances. */
  readonly expandedGates: number;
  /** Fragment instances with provenance, in instantiation order. */
  readonly fragmentInstances: readonly FragmentInstance[];
  /** All node ids in use (primary inputs and gates) for collision-free id generation. */
  readonly usedIds: ReadonlySet<string>;
  /** Deterministic serial: number of expansions applied since initialization. */
  readonly order: number;
}

function fail<T>(issue: ValidationIssue): EngineResult<T> {
  return { ok: false, issues: [issue] };
}

/**
 * Create the initial search state: one signal per primary input using the
 * canonical vectors (input 0 is the most significant bit), depth 0,
 * no gates, connections or fragment instances, and `order` 0.
 *
 * Never throws; invalid input (non-array, more than 12 inputs, duplicate or
 * invalid identifiers) is reported as structured issues.
 */
export function initializeSearch(
  objective: Pick<SynthesisObjective, 'inputs'>,
): EngineResult<CandidateState> {
  try {
    const inputs: unknown = isRecord(objective) && Object.hasOwn(objective, 'inputs') ? objective.inputs : undefined;
    if (!Array.isArray(inputs)) {
      return fail({ code: 'invalid-input', message: 'objective.inputs must be an array', subject: 'inputs' });
    }
    for (const [index, id] of (inputs as unknown[]).entries()) {
      if (!isIdentifier(id)) {
        const subject = `inputs[${index}]`;
        return fail({ code: 'invalid-identifier', message: `${subject} must be a valid identifier`, subject });
      }
    }
    const vectors = inputSignalVectors(inputs as string[]);
    if (!vectors.ok) return vectors;

    const signals = new Map<string, SignalEntry>();
    for (const [id, vector] of vectors.value) {
      signals.set(id, { vector, depth: 0, origin: 'input' });
    }
    return {
      ok: true,
      value: Object.freeze({
        gates: Object.freeze([] as GateNode[]),
        connections: Object.freeze([] as Connection[]),
        signals,
        expandedGates: 0,
        fragmentInstances: Object.freeze([] as FragmentInstance[]),
        usedIds: new Set<string>(signals.keys()),
        order: 0,
      }),
    };
  } catch {
    return fail({ code: 'invalid-input', message: 'objective could not be read safely' });
  }
}

/** Limits that bound the search; mirrors the objective's bound fields. */
export interface SearchBounds {
  /** Maximum number of expanded primitive gates (counts gates inside fragments too). */
  readonly searchBudget: number;
  /** Maximum number of gates in a candidate circuit. */
  readonly maxGates: number;
  /** Maximum combinational depth of any signal. */
  readonly maxDepth: number;
}

/** Expansions still allowed by the search budget (may be negative if already exceeded). */
export function budgetRemaining(state: CandidateState, bounds: SearchBounds): number {
  return bounds.searchBudget - state.expandedGates;
}

/**
 * Add one primitive gate to a state, driven by existing signals.
 *
 * `inputSignalIds[port]` drives input port `port`. The same signal may drive
 * several ports. Returns a new state and never modifies `state`; returns
 * `null` when:
 * - the number of input ids differs from the gate arity;
 * - an input id is not a signal in `state.signals`;
 * - the new gate would exceed `searchBudget` or `maxGates` (both counted by
 *   expanded gates), or the new signal's depth would exceed `maxDepth`;
 * - the gate vector cannot be computed.
 */
export function expandWithPrimitive(
  state: CandidateState,
  gateType: GateType,
  inputSignalIds: readonly string[],
  bounds: SearchBounds,
): CandidateState | null {
  if (!isGateType(gateType) || !Array.isArray(inputSignalIds)) return null;
  if (inputSignalIds.length !== GATE_ARITY[gateType]) return null;

  const entries: SignalEntry[] = [];
  for (const id of inputSignalIds) {
    const entry = typeof id === 'string' ? state.signals.get(id) : undefined;
    if (entry === undefined) return null;
    entries.push(entry);
  }

  const nextExpanded = state.expandedGates + 1;
  if (nextExpanded > bounds.searchBudget || nextExpanded > bounds.maxGates) return null;
  const depth = 1 + entries.reduce((max, entry) => Math.max(max, entry.depth), 0);
  if (depth > bounds.maxDepth) return null;

  const vector = computeGateVector(gateType, entries.map((entry) => entry.vector));
  if (!vector.ok) return null;

  const gateId = generateNodeId('g', state.usedIds);
  const gate: GateNode = Object.freeze({ id: gateId, type: gateType });
  const added: Connection[] = inputSignalIds.map((from, port) =>
    Object.freeze({ from, to: Object.freeze({ gateId, port }) }),
  );

  const signals = new Map<string, SignalEntry>(state.signals);
  signals.set(gateId, Object.freeze({ vector: Object.freeze([...vector.value]), depth, origin: 'primitive' as const }));
  const usedIds = new Set<string>(state.usedIds);
  usedIds.add(gateId);

  return Object.freeze({
    gates: Object.freeze([...state.gates, gate]),
    connections: Object.freeze([...state.connections, ...added]),
    signals,
    expandedGates: nextExpanded,
    fragmentInstances: Object.freeze([...state.fragmentInstances]),
    usedIds,
    order: state.order + 1,
  });
}

/** Order-independent connection key; identifiers cannot contain `>` or `:`. */
function connectionKey(from: string, gateId: string, port: number): string {
  return `${from}>${gateId}:${port}`;
}

/**
 * Select the source-specific provenance record that describes the actual
 * representative circuit of `fragment`: same gate id set, same connections
 * (including ports) and the same root. Returns `null` when none matches;
 * a record is never fabricated. When several records describe an identical
 * circuit, the one whose source/root names the circuit id is preferred,
 * otherwise the first in library order.
 */
function selectProvenance(fragment: Fragment): FragmentProvenance | null {
  const { gates, connections } = fragment.circuit;
  const gateIds = new Set<string>(gates.map((gate) => gate.id));
  const connectionKeys = new Set<string>(
    connections.map((conn) => connectionKey(conn.from, conn.to.gateId, conn.to.port)),
  );
  const matching: FragmentProvenance[] = [];
  for (const origin of fragment.provenance as readonly unknown[]) {
    if (!isRecord(origin) || origin.outputRootId !== fragment.rootGateId) continue;
    const ids: unknown = origin.originalGateIds;
    const conns: unknown = origin.originalConnections;
    if (!Array.isArray(ids) || !Array.isArray(conns)) continue;
    if (ids.length !== gateIds.size || new Set<unknown>(ids).size !== gateIds.size) continue;
    if (!ids.every((id) => typeof id === 'string' && gateIds.has(id))) continue;
    if (conns.length !== connectionKeys.size) continue;
    const sameConnections = (conns as unknown[]).every((conn) => {
      if (!isRecord(conn) || !isRecord(conn.to)) return false;
      const { from, to } = conn;
      return typeof from === 'string' && typeof to.gateId === 'string' && typeof to.port === 'number' &&
        connectionKeys.has(connectionKey(from, to.gateId, to.port));
    });
    if (sameConnections) matching.push(origin as unknown as FragmentProvenance);
  }
  return matching.find((origin) => fragment.circuit.id === `${origin.sourceCircuitId}__${origin.outputRootId}`) ??
    matching[0] ?? null;
}

/** Combinational depth of the instantiated root, by dynamic programming over its gates. */
function instantiatedDepth(
  gates: readonly GateNode[],
  connections: readonly Connection[],
  hostDepth: ReadonlyMap<string, number>,
  outputSignal: string,
): number | null {
  const drivers = new Map<string, string[]>();
  for (const conn of connections) {
    const list = drivers.get(conn.to.gateId);
    if (list === undefined) drivers.set(conn.to.gateId, [conn.from]);
    else list.push(conn.from);
  }
  const depth = new Map<string, number>();
  let pending = gates.map((gate) => gate.id);
  while (pending.length > 0) {
    const remaining: string[] = [];
    for (const id of pending) {
      let deepest = 0;
      let ready = true;
      for (const source of drivers.get(id) ?? []) {
        const known = depth.get(source) ?? hostDepth.get(source);
        if (known === undefined) {
          ready = false;
          break;
        }
        deepest = Math.max(deepest, known);
      }
      if (ready) depth.set(id, deepest + 1);
      else remaining.push(id);
    }
    if (remaining.length === pending.length) return null; // cycle or unmapped source
    pending = remaining;
  }
  return depth.get(outputSignal) ?? null;
}

/** Frozen, prototype-less copy of an identifier map. */
function frozenIdMap(source: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  const copy: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const key of Object.keys(source)) copy[key] = Object.getOwnPropertyDescriptor(source, key)?.value as string;
  return Object.freeze(copy);
}

/**
 * Add one recovered fragment instance to a state, driven by existing signals.
 *
 * `boundaryMapping` maps every fragment input id (and nothing else) to a
 * signal id in `state.signals`. Only the fragment's root output becomes a new
 * signal (origin `'fragment'`); internal gates are not exposed. Returns a new
 * frozen state and never modifies `state` or `fragment`; returns `null`
 * (never throws) when:
 * - the mapping is incomplete, has extra keys, or names an unknown signal;
 * - the fragment's expanded gate count would exceed `searchBudget` or
 *   `maxGates` (a fragment counts all its primitive gates, not 1);
 * - the root's depth would exceed `maxDepth`;
 * - instantiation, the vector computation, or provenance selection fails.
 *
 * Generated ids use the prefix `f<n>` where `n` is the number of fragment
 * instances already in the state, avoiding every id in `state.usedIds`.
 * `contributesToOutputs` is left empty and is computed at final assembly.
 */
export function expandWithFragment(
  state: CandidateState,
  fragment: Fragment,
  boundaryMapping: Readonly<Record<string, string>>,
  bounds: SearchBounds,
): CandidateState | null {
  try {
    if (!isRecord(fragment) || !isRecord(fragment.circuit) || !Array.isArray(fragment.circuit.gates) ||
        !Array.isArray(fragment.circuit.inputs) || !isRecord(boundaryMapping)) {
      return null;
    }

    // Budget first: it is cheap and rejects before any copying.
    const nextExpanded = state.expandedGates + fragment.circuit.gates.length;
    if (nextExpanded > bounds.searchBudget || nextExpanded > bounds.maxGates) return null;

    // Mapping must cover exactly the fragment inputs and name existing signals.
    const inputIds = fragment.circuit.inputs.map((input) => input.id);
    const keys = Reflect.ownKeys(boundaryMapping);
    if (keys.length !== inputIds.length || new Set<string>(inputIds).size !== inputIds.length) return null;
    const entries: SignalEntry[] = [];
    for (const id of inputIds) {
      if (!Object.hasOwn(boundaryMapping, id)) return null;
      const target: unknown = boundaryMapping[id];
      const entry = typeof target === 'string' ? state.signals.get(target) : undefined;
      if (entry === undefined) return null;
      entries.push(entry);
    }

    const instantiated = instantiateFragment({
      fragment,
      boundaryMapping,
      existingIds: state.usedIds,
      idPrefix: `f${state.fragmentInstances.length}`,
    });
    if (!instantiated.ok) return null;
    const instance = instantiated.value;
    if (instance.gateCount !== fragment.circuit.gates.length) return null;

    const hostDepth = new Map<string, number>();
    for (const [id, signal] of state.signals) hostDepth.set(id, signal.depth);
    const depth = instantiatedDepth(instance.gates, instance.connections, hostDepth, instance.outputSignal);
    if (depth === null || depth > bounds.maxDepth) return null;

    const vector = computeFragmentVector(fragment, entries.map((entry) => entry.vector));
    if (!vector.ok) return null;

    const origin = selectProvenance(fragment);
    if (origin === null) return null;

    const gates = instance.gates.map((gate) => Object.freeze({ ...gate }));
    const added = instance.connections.map((conn) =>
      Object.freeze({ from: conn.from, to: Object.freeze({ gateId: conn.to.gateId, port: conn.to.port }) }),
    );
    const record: FragmentInstance = Object.freeze({
      fragmentId: fragment.id,
      provenance: freezeSnapshot(cloneJson(origin)),
      gateMapping: frozenIdMap(instance.gateMapping),
      boundaryMapping: frozenIdMap(instance.boundaryMapping),
      outputSignal: instance.outputSignal,
      contributesToOutputs: Object.freeze([] as string[]),
    });

    const signals = new Map<string, SignalEntry>(state.signals);
    signals.set(
      instance.outputSignal,
      Object.freeze({ vector: Object.freeze([...vector.value]), depth, origin: 'fragment' as const }),
    );
    const usedIds = new Set<string>(state.usedIds);
    for (const gate of gates) usedIds.add(gate.id);

    return Object.freeze({
      gates: Object.freeze([...state.gates, ...gates]),
      connections: Object.freeze([...state.connections, ...added]),
      signals,
      expandedGates: nextExpanded,
      fragmentInstances: Object.freeze([...state.fragmentInstances, record]),
      usedIds,
      order: state.order + 1,
    });
  } catch {
    return null;
  }
}

/** Own data property read; inherited properties are ignored. */
function readOwn(source: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(source, key) ? source[key] : undefined;
}

/** Check that `value` is a record whose own keys are exactly `ids`, all boolean. */
function hasExactBooleans(value: unknown, ids: readonly string[]): value is Record<string, boolean> {
  if (!isRecord(value)) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== ids.length) return false;
  return ids.every((id) => Object.hasOwn(value, id) && typeof value[id] === 'boolean');
}

/** Read an array of unique identifiers; reports problems under `field`. */
function readIds(value: unknown, field: 'inputs' | 'outputs', issues: ValidationIssue[]): string[] | null {
  const code = field === 'inputs' ? 'invalid-input' : 'invalid-output';
  if (!Array.isArray(value)) {
    issues.push({ code, message: `objective.${field} must be an array`, subject: field });
    return null;
  }
  const seen = new Set<string>();
  const ids: string[] = [];
  let ok = true;
  for (const [index, id] of (value as unknown[]).entries()) {
    const subject = `${field}[${index}]`;
    if (!isIdentifier(id)) {
      issues.push({ code, message: `${subject} must be a valid identifier`, subject });
      ok = false;
    } else if (seen.has(id)) {
      issues.push({ code: 'duplicate-identifier', message: `${subject} duplicates '${id}'`, subject });
      ok = false;
    } else {
      seen.add(id);
      ids.push(id);
    }
  }
  return ok ? ids : null;
}

/**
 * Convert the objective truth table into one target vector per output id, in
 * `objective.outputs` order.
 *
 * Row order in the table is not assumed: each row is placed at the canonical
 * index computed from its input values (input 0 is the most significant bit,
 * the same ordering as `inputSignalVectors`). Duplicate rows, missing
 * combinations, wrong row counts, and rows with missing, extra or non-boolean
 * values are rejected with issues. The table is only walked when its length is
 * exactly 2^inputs and inputs are limited to 12, so work is bounded.
 */
export function outputTargets(
  objective: Pick<SynthesisObjective, 'inputs' | 'outputs' | 'truthTable'>,
): EngineResult<ReadonlyMap<string, SignalVector>> {
  try {
    if (!isRecord(objective)) {
      return fail({ code: 'invalid-input', message: 'objective must be an object' });
    }
    const issues: ValidationIssue[] = [];
    const inputs = readIds(readOwn(objective, 'inputs'), 'inputs', issues);
    const outputs = readIds(readOwn(objective, 'outputs'), 'outputs', issues);
    const table = readOwn(objective, 'truthTable');
    if (outputs !== null && outputs.length === 0) {
      issues.push({ code: 'invalid-output', message: 'objective.outputs must declare at least one output', subject: 'outputs' });
    }
    if (!Array.isArray(table)) {
      issues.push({ code: 'invalid-input', message: 'objective.truthTable must be an array of rows', subject: 'truthTable' });
    }
    if (inputs !== null && inputs.length > MAX_TRUTH_TABLE_INPUTS) {
      issues.push({
        code: 'invalid-input',
        message: `objective.inputs supports at most ${MAX_TRUTH_TABLE_INPUTS} inputs`,
        subject: 'inputs',
      });
    }
    if (issues.length > 0 || inputs === null || outputs === null || !Array.isArray(table)) {
      return { ok: false, issues };
    }

    const rows = 2 ** inputs.length;
    if (table.length !== rows) {
      return fail({
        code: 'invalid-input',
        message: `objective.truthTable has ${table.length} rows, expected ${rows} (2^${inputs.length})`,
        subject: 'truthTable',
      });
    }

    const columns = outputs.map(() => new Array<boolean>(rows).fill(false));
    const seen = new Array<boolean>(rows).fill(false);
    for (const [position, row] of (table as unknown[]).entries()) {
      const subject = `truthTable[${position}]`;
      if (!isRecord(row)) {
        issues.push({ code: 'invalid-input', message: `${subject} must be an object`, subject });
        continue;
      }
      const rowInputs = readOwn(row, 'inputs');
      const rowOutputs = readOwn(row, 'outputs');
      const inputsOk = hasExactBooleans(rowInputs, inputs);
      const outputsOk = hasExactBooleans(rowOutputs, outputs);
      if (!inputsOk) {
        issues.push({
          code: 'invalid-input',
          message: `${subject}.inputs must contain exactly the declared keys with boolean values`,
          subject,
        });
      }
      if (!outputsOk) {
        issues.push({
          code: 'invalid-output',
          message: `${subject}.outputs must contain exactly the declared keys with boolean values`,
          subject,
        });
      }
      if (!inputsOk || !outputsOk) continue;

      // Canonical index: input k carries weight 2^(N-1-k).
      let index = 0;
      inputs.forEach((id, k) => {
        if (rowInputs[id] === true) index += 2 ** (inputs.length - 1 - k);
      });
      if (seen[index] === true) {
        issues.push({
          code: 'invalid-input',
          message: `${subject} duplicates the input combination at canonical row ${index}`,
          subject,
        });
        continue;
      }
      seen[index] = true;
      outputs.forEach((id, column) => {
        const values = columns[column];
        if (values !== undefined) values[index] = rowOutputs[id] === true;
      });
    }
    if (issues.length > 0) return { ok: false, issues };

    // Row count equals 2^N and there are no duplicates, so no row is missing.
    // Verify anyway so the invariant is explicit rather than assumed.
    const missing = seen.findIndex((present) => !present);
    if (missing !== -1) {
      return fail({
        code: 'invalid-input',
        message: `objective.truthTable is missing canonical row ${missing}`,
        subject: 'truthTable',
      });
    }

    const targets = new Map<string, SignalVector>();
    outputs.forEach((id, column) => targets.set(id, columns[column] ?? []));
    return { ok: true, value: targets };
  } catch {
    return fail({ code: 'invalid-input', message: 'objective could not be read safely' });
  }
}

// ---------------------------------------------------------------------------
// Output satisfaction and candidate assembly (task 3.7)
// ---------------------------------------------------------------------------

/**
 * For each target output id (in `targets` order), list the ids of ALL signals
 * in `state` (in signal insertion order) whose vector exactly equals the
 * target vector (`vectorMatches`). An output with no matching signal maps to
 * an empty list. Pure: neither argument is modified; the returned lists are
 * fresh frozen arrays.
 */
export function checkOutputSatisfaction(
  state: CandidateState,
  targets: ReadonlyMap<string, SignalVector>,
): ReadonlyMap<string, readonly string[]> {
  const result = new Map<string, readonly string[]>();
  for (const [outputId, target] of targets) {
    const matching: string[] = [];
    for (const [signalId, entry] of state.signals) {
      if (vectorMatches(entry.vector, target)) matching.push(signalId);
    }
    result.set(outputId, Object.freeze(matching));
  }
  return result;
}

/** True iff every target output has at least one matching signal in `state`. */
export function allOutputsSatisfied(
  state: CandidateState,
  targets: ReadonlyMap<string, SignalVector>,
): boolean {
  for (const matching of checkOutputSatisfaction(state, targets).values()) {
    if (matching.length === 0) return false;
  }
  return true;
}

/** A fully assembled, pruned, validated candidate circuit. */
export interface AssembledCandidate {
  readonly circuit: Circuit;
  /** Expanded primitive gate count of the pruned circuit (fragment gates counted individually). */
  readonly gateCount: number;
  /** Combinational depth of the pruned circuit. */
  readonly depth: number;
  /**
   * Instances that survive pruning and structurally reach at least one output.
   * `contributesToOutputs` lists the outputs each verifiably influences (it may
   * be empty); `reachableOutputs` lists what it structurally reaches.
   */
  readonly fragmentInstances: readonly FragmentInstance[];
  /** Ids of gates removed by pruning, in declaration order. */
  readonly removedGateIds: readonly string[];
  /** Objective output id -> id of the signal chosen to drive it. */
  readonly outputSources: Readonly<Record<string, string>>;
}

/**
 * Turn a search state whose signals satisfy every objective output into a
 * circuit.
 *
 * Steps: choose a source signal per output; build the circuit with
 * `combineCircuits` (inputs in `objective.inputs` order, ids as given);
 * remove gates without a path to an output with `pruneUnused` (all inputs are
 * kept); validate with `validateTransformedCircuit`; measure with
 * `calculateMetrics`; rebuild provenance so only fragment instances that
 * survive pruning and reach an output are reported, with `gateMapping`
 * limited to surviving gates and `contributesToOutputs` set to the objective
 * outputs they feed.
 *
 * Source choice is deterministic: among all signals that match an output's
 * target, the one with the lowest depth wins, ties going to the earliest in
 * signal insertion order. So an output equal to a primary input taps that
 * input directly. `options.sourceChoice` (output id -> signal id) overrides
 * this for every output; each named signal must satisfy its output, otherwise
 * a structured issue is returned.
 *
 * Documented limitation: circuit output ids must differ from node ids
 * (`validateCircuit`). An objective output named like an input or like a
 * generated gate is reported as a `duplicate-identifier` issue; outputs are
 * never renamed.
 *
 * Failures (unsatisfied output, interface mismatch with the state, collision,
 * invalid id, validation failure) are returned as structured issues and this
 * function does not throw. `state`, `objective` and `targets` are never
 * modified.
 */
export function assembleCandidate(
  state: CandidateState,
  objective: Pick<SynthesisObjective, 'inputs' | 'outputs'>,
  targets: ReadonlyMap<string, SignalVector>,
  options?: { readonly circuitId?: string; readonly sourceChoice?: Readonly<Record<string, string>> },
): EngineResult<AssembledCandidate> {
  try {
    const circuitIdOption: unknown = isRecord(options) ? readOwn(options, 'circuitId') : undefined;
    const circuitId: unknown = circuitIdOption === undefined ? 'synthesized' : circuitIdOption;
    if (!isIdentifier(circuitId)) {
      return fail({ code: 'invalid-identifier', message: 'circuitId must be a valid identifier', subject: 'circuitId' });
    }

    const declaredInputs: unknown = isRecord(objective) ? readOwn(objective, 'inputs') : undefined;
    const declaredOutputs: unknown = isRecord(objective) ? readOwn(objective, 'outputs') : undefined;
    const issues: ValidationIssue[] = [];
    if (!Array.isArray(declaredInputs) || !(declaredInputs as unknown[]).every((id) => typeof id === 'string')) {
      issues.push({ code: 'invalid-input', message: 'objective.inputs must be an array of identifiers', subject: 'inputs' });
    }
    if (!Array.isArray(declaredOutputs) || !(declaredOutputs as unknown[]).every((id) => typeof id === 'string')) {
      issues.push({ code: 'invalid-output', message: 'objective.outputs must be an array of identifiers', subject: 'outputs' });
    }
    if (issues.length > 0) return { ok: false, issues };
    const inputIds = declaredInputs as readonly string[];
    const outputIds = declaredOutputs as readonly string[];

    // The state's primary inputs must be exactly the objective inputs.
    const stateInputs = new Set<string>();
    for (const [id, entry] of state.signals) if (entry.origin === 'input') stateInputs.add(id);
    for (const id of inputIds) {
      if (!stateInputs.has(id)) {
        issues.push({ code: 'unknown-node', message: `objective input '${id}' is not a primary input of the state`, subject: id });
      }
    }
    if (stateInputs.size !== new Set(inputIds).size) {
      issues.push({
        code: 'invalid-input',
        message: 'objective inputs do not match the primary inputs of the state',
        subject: 'inputs',
      });
    }

    // Outputs: known target, no node-id collision, satisfied.
    const satisfaction = checkOutputSatisfaction(state, targets);
    // Node ids of the circuit being built: inputs and the gates actually in the
    // state. `state.usedIds` is deliberately not used here: a search may reserve
    // objective output ids there so generated gate ids never equal an output id.
    const nodeIds = new Set<string>(inputIds);
    for (const gate of state.gates) nodeIds.add(gate.id);
    for (const id of outputIds) {
      if (nodeIds.has(id)) {
        issues.push({
          code: 'duplicate-identifier',
          message: `objective output '${id}' has the same id as an input or gate; outputs are not renamed`,
          subject: id,
        });
      }
      if (!targets.has(id)) {
        issues.push({ code: 'invalid-output', message: `output '${id}' has no target vector`, subject: id });
      } else if ((satisfaction.get(id) ?? []).length === 0) {
        issues.push({ code: 'invalid-output', message: `output '${id}' is not satisfied by any signal`, subject: id });
      }
    }
    if (issues.length > 0) return { ok: false, issues };

    // Forced choice, if any: it must name a signal that satisfies that output.
    const forced: unknown = isRecord(options) ? readOwn(options, 'sourceChoice') : undefined;
    if (forced !== undefined && !isRecord(forced)) {
      return fail({ code: 'invalid-input', message: 'sourceChoice must be an object', subject: 'sourceChoice' });
    }

    // Default: lowest depth first, then earliest insertion (the lists are in insertion order).
    const outputSources: Record<string, string> = Object.create(null) as Record<string, string>;
    const outputs: CircuitOutput[] = [];
    for (const id of outputIds) {
      let chosen: string | undefined;
      let chosenDepth = Infinity;
      if (forced !== undefined) {
        const wanted: unknown = readOwn(forced, id);
        if (typeof wanted !== 'string' || !(satisfaction.get(id) ?? []).includes(wanted)) {
          return fail({
            code: 'invalid-output',
            message: `sourceChoice for output '${id}' must name a signal that satisfies it`,
            subject: id,
          });
        }
        chosen = wanted;
      } else {
        for (const signalId of satisfaction.get(id) ?? []) {
          const depth = state.signals.get(signalId)?.depth ?? Infinity;
          if (depth < chosenDepth) {
            chosen = signalId;
            chosenDepth = depth;
          }
        }
      }
      if (chosen === undefined) {
        return fail({ code: 'invalid-output', message: `output '${id}' is not satisfied by any signal`, subject: id });
      }
      outputSources[id] = chosen;
      outputs.push({ id, source: chosen });
    }

    const combined = combineCircuits({
      id: circuitId,
      inputs: inputIds.map((id) => ({ id })),
      gateLists: [state.gates],
      connectionLists: [state.connections],
      outputs,
    });
    if (!combined.ok) return combined;

    const pruned = pruneUnused(combined.value);
    if (!pruned.ok) return pruned;
    const circuit = pruned.value.circuit;

    const validation = validateTransformedCircuit(circuit);
    if (!validation.valid) return { ok: false, issues: validation.issues };

    const metrics = calculateMetrics(circuit);
    if (!metrics.ok) return metrics;

    // Provenance: keep only surviving, contributing instances.
    const accumulator = new ProvenanceAccumulator();
    for (const instance of state.fragmentInstances) accumulator.recordInstantiation(instance);
    accumulator.updateAfterPruning(new Set<string>(pruned.value.remainingGateIds));
    const fragmentInstances = accumulator.analyzeInstances(circuit);

    return {
      ok: true,
      value: Object.freeze({
        circuit,
        gateCount: metrics.value.gateCount,
        depth: metrics.value.depth,
        fragmentInstances,
        removedGateIds: pruned.value.removedGateIds,
        outputSources: Object.freeze(outputSources),
      }),
    };
  } catch (error) {
    return fail({
      code: 'invalid-input',
      message: `candidate could not be assembled: ${error instanceof Error ? error.message : 'unknown error'}`,
    });
  }
}

// ---------------------------------------------------------------------------
// Main search loop (task 3.8)
// ---------------------------------------------------------------------------
//
// Strategy: bottom-up enumerative synthesis with observational-equivalence
// pruning over ONE growing signal pool, driven by a deterministic priority
// agenda.
//
// - The pool is a single immutable `CandidateState`, replaced by each committed
//   expansion. Side tables record, for every signal, its cone (the set of gates
//   it depends on, shared gates counted once), cone cost (= cone size), depth,
//   and the sorted ids of library fragments whose instances are in its cone.
// - The agenda holds candidate expansions (primitive gate + operands, or
//   fragment + boundary assignment) keyed by estimated cone cost, then by a
//   sequence number. An entry is pushed when the later of its operand signals
//   is created, so each operand combination is considered exactly once.
//   Pushed costs are always larger than the cost of the signal whose creation
//   triggered them, so pops are monotone in cost (Dijkstra-like) and the first
//   signal reaching a vector is the cheapest one.
// - The vector of an entry is computed lazily when it is popped. A signal is
//   committed only if its dedupe key (vector + fragment-id set) is new.
//   Signals with the same vector but different fragment-id sets are both kept
//   so materially different provenance is not lost.
// - Effort counts expanded primitive gates of every evaluated (popped) entry:
//   1 for a primitive, the fragment gate count for a fragment instance.
//
// Documented limits of the search (these make it bounded, not complete):
// - Observational-equivalence pruning keeps the cheapest signal per
//   (vector, fragment-id set). A costlier equivalent signal that would share
//   more gates with other outputs of a multi-output circuit is not explored,
//   so the gate count of a multi-output result is not guaranteed minimal.
// - `exhausted-search-space` means no solution exists within the bounds
//   (maxGates, maxDepth, MAX_FRAGMENT_INPUTS, the pruning above). It is not a
//   proof that no solution exists beyond them.
// - An objective output whose id equals an input id cannot be assembled
//   (circuit node ids and output ids are disjoint, outputs are not renamed),
//   so such an objective ends without a candidate.

/** Maximum agenda size; once reached, further expansions are not pushed. */
export const MAX_AGENDA_ENTRIES = 200_000;
/** Maximum number of signals (primary inputs included) in the pool. */
export const MAX_POOL_SIGNALS = 2_000;
/** Maximum number of candidates returned; reaching it stops the search. */
export const MAX_RETURNED_CANDIDATES = 8;
/** Maximum number of output-source combinations assembled per goal event. */
export const MAX_SOURCE_VARIANTS = 32;
/** Library fragments with more boundary inputs than this are ignored. */
export const MAX_FRAGMENT_INPUTS = 4;
/** Bound on enumeration work (operand combinations examined) per search. */
export const MAX_ENUMERATION_STEPS = 5_000_000;
/** Bound on source combinations generated before sorting down to MAX_SOURCE_VARIANTS. */
const MAX_VARIANT_ENUMERATION = 4_096;
/**
 * Joint-output alternatives retained per (vector, fragment-id set) key, in
 * addition to the pool representative. Only keys that match an objective
 * output are eligible, and only alternatives that are not dominated and can
 * still fit the gate bound together with the other outputs are admitted, so
 * this is a ceiling and not a target.
 */
export const MAX_ALTERNATIVES_PER_KEY = 8;
/**
 * Distinct recovered-fragment sets kept per vector in the enumeration pool, in
 * addition to the cheapest signal without recovered material. Whether a signal
 * depends on recovered material matters for the recovery requirement; which
 * fragment combination it depends on matters only for provenance diversity.
 * Keying the pool on every exact combination filled it with copies of the same
 * function (1,710 of 1,997 pool slots on the 17-entry demo library) and left no room
 * for the signals the circuit needs.
 */
export const MAX_FRAGMENT_SETS_PER_VECTOR = 2;

/**
 * Fixed enumeration order of primitive gate types. Binary gates are all
 * commutative (see `evaluateGate`), so each binary gate is enumerated over
 * unordered operand pairs, with the earlier pool signal on port 0. Ordered
 * pairs would only add duplicates of the same vector that novelty pruning
 * discards while still costing effort.
 */
export const PRIMITIVE_EXPANSION_ORDER: readonly GateType[] = Object.freeze([
  'NOT', 'AND', 'OR', 'NAND', 'NOR', 'XOR', 'XNOR',
] as GateType[]);

/** A candidate circuit found by the search, with the effort spent when it was found. */
export type SearchCandidate = AssembledCandidate & { readonly searchEffort: number };

/** Result of {@link runSearch}. */
export interface SearchOutcome {
  /** Why the search stopped. */
  readonly termination: SearchTerminationReason;
  /** Expanded primitive gates consumed; never above `objective.searchBudget`. */
  readonly effort: number;
  /**
   * Acceptable candidates, all with the minimum gate count found, ranked by
   * gate count, depth, discovery effort, then discovery order. Empty unless
   * `termination` is `success`.
   */
  readonly candidates: readonly SearchCandidate[];
  /** True when a hard cap (agenda, pool, enumeration, variants, candidates) limited the search. */
  readonly truncated: boolean;
  /** True when the mode is recovery-dependent and the library offered at least one usable fragment. */
  readonly recoveryMaterialAvailable: boolean;
  /**
   * True when a verified-correct circuit without recovered material was
   * assembled. It is never returned in recovery-dependent mode.
   */
  readonly primitiveOnlySolutionSeen: boolean;
  /** Where the effort went; see {@link SearchAccounting}. */
  readonly accounting: SearchAccounting;
  /** Structured stop reason, governing policy and hard limits reached. */
  readonly stop: SearchStop;
}

/** Search-side description of one pool signal. */
interface PoolSignal {
  readonly id: string;
  /** Position in the enumeration pool; -1 for a retained joint-output alternative (not in the pool). */
  readonly index: number;
  /** Creation order over pool signals and alternatives; used for deterministic tie-breaks. */
  readonly serial: number;
  /** Indices (into the state's gate list) of the gates this signal depends on. */
  readonly cone: ReadonlySet<number>;
  /** The cone without the gates this signal itself added: what its operands already depend on. */
  readonly support: ReadonlySet<number>;
  /** Gates this signal itself adds (1 for a primitive, the gate count for a fragment). */
  readonly ownCost: number;
  readonly depth: number;
  /** Sorted ids of library fragments instantiated in the cone. */
  readonly fragmentIds: readonly string[];
  /** Source circuit of the fragment that directly produced this signal; null for inputs and primitives. */
  readonly sourceTag: string | null;
}

/** A library fragment the search can instantiate, with precomputed profile data. */
interface UsableFragment {
  readonly fragment: Fragment;
  readonly inputCount: number;
  readonly gateCount: number;
  /** Longest gate path from each boundary input (in fragment input order) to the root. */
  readonly relativeDepth: readonly number[];
  /** Verified truth vector in the fragment's own input order (MSB first); see `computeSignature`. */
  readonly bits: readonly boolean[];
  /** Number of true rows in `bits`. */
  readonly weight: number;
  /**
   * Per boundary input: the nearest preceding input it is interchangeable with
   * (swapping the two leaves the verified response unchanged and their
   * input-to-root depths are equal), or -1. Bindings that differ only by such a
   * swap are the same candidate, so only the ascending order is enumerated.
   */
  readonly interchangeable: readonly number[];
  /** Source circuit named by the provenance record that matches the actual fragment graph. */
  readonly source: string;
}

interface AgendaEntry {
  /** Estimated cone cost: exact size of the union of all gates the new signal depends on. */
  readonly cost: number;
  /** Insertion serial; breaks cost ties deterministically. */
  readonly seq: number;
  /** Expanded primitive gates this entry costs when evaluated. */
  readonly effort: number;
  readonly gateType: GateType | null;
  readonly fragment: UsableFragment | null;
  /** Operand pool indices, in port order (primitive) or fragment input order. */
  readonly operands: readonly number[];
  /**
   * True for a fragment binding that directly consumes a signal produced by a
   * fragment of a different source circuit. Used only as a tie preference.
   */
  readonly serialReuse?: boolean;
}

/** Binary min-heap ordered by (cost, direct cross-source reuse first, seq). */
class Agenda {
  readonly #heap: AgendaEntry[] = [];

  get size(): number {
    return this.#heap.length;
  }

  peek(): AgendaEntry | undefined {
    return this.#heap[0];
  }

  push(entry: AgendaEntry): void {
    const heap = this.#heap;
    let child = heap.length;
    heap.push(entry);
    while (child > 0) {
      const parent = (child - 1) >> 1;
      const above = heap[parent] as AgendaEntry;
      if (!Agenda.#before(entry, above)) break;
      heap[child] = above;
      child = parent;
    }
    heap[child] = entry;
  }

  pop(): AgendaEntry | undefined {
    const heap = this.#heap;
    const top = heap[0];
    const last = heap.pop();
    if (top === undefined || last === undefined) return top;
    if (heap.length === 0) return top;
    let hole = 0;
    for (;;) {
      let child = 2 * hole + 1;
      if (child >= heap.length) break;
      const right = child + 1;
      if (right < heap.length && Agenda.#before(heap[right] as AgendaEntry, heap[child] as AgendaEntry)) child = right;
      const smaller = heap[child] as AgendaEntry;
      if (!Agenda.#before(smaller, last)) break;
      heap[hole] = smaller;
      hole = child;
    }
    heap[hole] = last;
    return top;
  }

  static #before(a: AgendaEntry, b: AgendaEntry): boolean {
    if (a.cost !== b.cost) return a.cost < b.cost;
    if (!!a.serialReuse !== !!b.serialReuse) return !!a.serialReuse;
    return a.seq < b.seq;
  }
}

/** Size of the union of two gate-index sets. */
function unionSize(a: ReadonlySet<number>, b: ReadonlySet<number>): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let shared = 0;
  for (const gate of small) if (large.has(gate)) shared++;
  return a.size + b.size - shared;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Sorted union of fragment-id lists plus optional extra id. */
function mergeFragmentIds(lists: readonly (readonly string[])[], extra?: string): readonly string[] {
  const merged = new Set<string>();
  for (const list of lists) for (const id of list) merged.add(id);
  if (extra !== undefined) merged.add(extra);
  return Object.freeze([...merged].sort(compareText));
}

/**
 * Profile a library fragment for the search, or return `null` when it cannot
 * be used: wrong shape, more than {@link MAX_FRAGMENT_INPUTS} inputs, more
 * gates than `maxGates`, deeper than `maxDepth`, no matching provenance
 * record, or not a connected single-root circuit.
 *
 * The profile is built from the fragment's own verified signature
 * (`computeSignature` of its circuit, which the library already required to
 * equal the stored key): its truth vector, weight, which boundary inputs are
 * interchangeable, and the longest path from each input to the root.
 * `profile.rows` accumulates the truth-table rows examined doing so.
 */
function describeFragment(
  fragment: Fragment, maxGates: number, maxDepth: number, profile: { rows: number },
): UsableFragment | null {
  try {
    if (!isRecord(fragment) || !isRecord(fragment.circuit) || !validateCircuit(fragment.circuit).valid) return null;
    const { inputs, gates, outputs, connections } = fragment.circuit;
    if (inputs.length < 1 || inputs.length > MAX_FRAGMENT_INPUTS) return null;
    if (gates.length < 1 || gates.length > maxGates || outputs.length !== 1) return null;
    if (outputs[0]?.source !== fragment.rootGateId || !gates.some((gate) => gate.id === fragment.rootGateId)) return null;
    const provenance = selectProvenance(fragment);
    if (provenance === null) return null;
    const order = gateTopologicalOrder(fragment.circuit);
    if (order === null) return null;

    const sources = new Map<string, string[]>();
    for (const conn of connections) {
      const list = sources.get(conn.to.gateId);
      if (list === undefined) sources.set(conn.to.gateId, [conn.from]);
      else list.push(conn.from);
    }
    const relativeDepth: number[] = [];
    for (const input of inputs) {
      const level = new Map<string, number>([[input.id, 0]]);
      for (const gate of order) {
        let best = -1;
        for (const source of sources.get(gate.id) ?? []) best = Math.max(best, level.get(source) ?? -1);
        if (best >= 0) level.set(gate.id, best + 1);
      }
      const toRoot = level.get(fragment.rootGateId);
      if (toRoot === undefined) return null; // input does not reach the root
      relativeDepth.push(toRoot);
    }
    // A fragment deeper than maxDepth can never be placed.
    if (Math.max(...relativeDepth) > maxDepth) return null;

    const signature = computeSignature(fragment.circuit);
    if (!signature.ok || signature.value.key !== fragment.signature) return null;
    const bits = signature.value.vector;
    profile.rows += bits.length;

    // Interchangeable inputs: swapping inputs p and q leaves every row's output unchanged.
    const count = inputs.length;
    const interchangeable: number[] = new Array<number>(count).fill(-1);
    for (let q = 1; q < count; q++) {
      for (let p = q - 1; p >= 0; p--) {
        if (relativeDepth[p] !== relativeDepth[q]) continue;
        const bitP = 2 ** (count - 1 - p);
        const bitQ = 2 ** (count - 1 - q);
        let same = true;
        for (let row = 0; row < bits.length && same; row++) {
          const hasP = Math.floor(row / bitP) % 2 === 1;
          const hasQ = Math.floor(row / bitQ) % 2 === 1;
          if (hasP === hasQ) continue;
          const swapped = hasP ? row - bitP + bitQ : row + bitP - bitQ;
          if (bits[row] !== bits[swapped]) same = false;
        }
        profile.rows += bits.length;
        if (same) { interchangeable[q] = p; break; }
      }
    }
    return {
      fragment, inputCount: count, gateCount: gates.length, relativeDepth, bits,
      weight: bits.filter(Boolean).length, interchangeable, source: provenance.sourceCircuitId,
    };
  } catch {
    return null;
  }
}

/** Stable text form of an assembled circuit, used to drop structural duplicates. */
function circuitFingerprint(circuit: Circuit): string {
  return JSON.stringify([
    circuit.gates.map((gate) => [gate.id, gate.type]),
    circuit.connections.map((conn) => [conn.from, conn.to.gateId, conn.to.port]),
    circuit.outputs.map((output) => [output.id, output.source]),
  ]);
}

/** Terminal outcome used when the objective cannot be read at all. */
function unreadable(trace: TraceBuilder): SearchOutcome {
  trace.add({ type: 'search-terminated', reason: 'exhausted-search-space', effort: 0 });
  return Object.freeze({
    termination: 'exhausted-search-space' as const,
    effort: 0,
    candidates: Object.freeze([] as SearchCandidate[]),
    truncated: false,
    recoveryMaterialAvailable: false,
    primitiveOnlySolutionSeen: false,
    accounting: Object.freeze(emptyAccounting()),
    stop: Object.freeze({ policy: 'bounded-optimisation' as const, reason: 'invalid-input' as const, limitsReached: Object.freeze([] as string[]) }),
  });
}

function emptyAccounting(): SearchAccounting {
  return {
    effort: 0, evaluations: 0, novelExpansions: 0, duplicateEvaluations: 0, alternativesRetained: 0,
    failedEvaluations: 0, novelEffort: 0, alternativeEffort: 0, duplicateEffort: 0, failedEffort: 0,
    enumerationSteps: 0, discoveryEffort: null, profileRowsExamined: 0, terminalFragmentsScreened: 0,
  };
}

/**
 * Run the bounded, deterministic synthesis search for a validated objective
 * (see `validateObjective`) and record what it does in `trace`.
 *
 * Pool, agenda, pruning and effort rules are described in the section comment
 * above. Termination:
 * - `success`: at least one acceptable candidate was found. The search then
 *   continues only while the next agenda cost does not exceed the best
 *   candidate's gate count (collecting equal-or-cheaper alternatives), the
 *   budget allows, and fewer than {@link MAX_RETURNED_CANDIDATES} were found.
 * - `budget-exhausted`: the next entry would push effort above
 *   `objective.searchBudget` and no candidate exists.
 * - `candidate-limit`: the agenda, pool or enumeration cap stopped the search
 *   without a candidate.
 * - `recovery-unmet`: recovery-dependent mode, no candidate, and either a
 *   verified-correct primitive-only circuit exists (not returned), or the
 *   library offered no usable fragment.
 * - `exhausted-search-space`: nothing is left to enumerate within the bounds
 *   and no solution was found. Not a proof of impossibility beyond the bounds.
 *
 * Acceptable candidates are verified with `verifyAgainstObjective`, satisfy
 * `maxGates` and `maxDepth`, and, in recovery-dependent mode, contain at least
 * one fragment instance that contributes to an output. In `primitive-only`
 * mode the library is never read. The objective, the library and its fragments
 * are never modified.
 */
export function runSearch(objective: SynthesisObjective, trace: TraceBuilder): SearchOutcome {
  const targetsResult = outputTargets(objective);
  const initial = initializeSearch(objective);
  if (!targetsResult.ok || !initial.ok) return unreadable(trace);
  const targets = targetsResult.value;
  const { maxGates, maxDepth, searchBudget } = objective;
  const recoveryMode = objective.mode === 'recovery-dependent';

  // Reserve output ids so generated gate ids can never equal an output id.
  let state: CandidateState = Object.freeze({
    ...initial.value,
    usedIds: new Set<string>([...initial.value.usedIds, ...objective.outputs]),
  });
  const bounds: SearchBounds = { searchBudget, maxGates: searchBudget, maxDepth };

  const policy: SearchPolicy = objective.searchPolicy ?? 'bounded-optimisation';
  const profile = { rows: 0 };
  let terminalFragmentsScreened = 0;
  const usable: UsableFragment[] = [];
  let profiled = 0;
  if (recoveryMode) {
    // True-row weights of the objective outputs, for the terminal screen below.
    const targetWeights = new Set<number>();
    for (const target of targets.values()) targetWeights.add(target.filter(Boolean).length);
    for (const fragment of objective.library.listAll()) {
      const described = describeFragment(fragment, maxGates, maxDepth, profile);
      if (described === null) continue;
      profiled++;
      // Terminal fragment: its gates alone use the whole gate allowance, so every operand must be a
      // distinct primary input and its root must itself satisfy an output. A fragment with more inputs
      // than the objective, or a true-row weight no output has (scaled for the objective inputs it
      // ignores), can never complete a circuit. Intermediate fragments are never screened here.
      if (described.gateCount === maxGates) {
        const extraInputs = objective.inputs.length - described.inputCount;
        profile.rows += described.bits.length;
        if (extraInputs < 0 || !targetWeights.has(described.weight * 2 ** extraInputs)) {
          terminalFragmentsScreened++;
          continue;
        }
      }
      usable.push(described);
    }
  }
  // Material was offered if any fragment was usable before screening; screened fragments still count.
  const recoveryMaterialAvailable = profiled > 0;
  const limitsReached = new Set<string>();
  let stopReason: SearchStopReason | null = null;

  // Pool side tables, parallel to the state's signal insertion order.
  const pool: PoolSignal[] = [];
  const vectors: SignalVector[] = [];
  const byId = new Map<string, PoolSignal>();
  const seen = new Set<string>();
  /** Tagged (recovered-material) pool signals per vector; see MAX_FRAGMENT_SETS_PER_VECTOR. */
  const taggedPerVector = new Map<string, number>();
  let serial = 0;
  const dedupeKey = (vector: SignalVector, fragmentIds: readonly string[], text: string = vectorKey(vector)): string =>
    `${text}|${fragmentIds.join(',')}`;
  for (const [id, entry] of state.signals) {
    const signal: PoolSignal = {
      id, index: pool.length, serial: serial++, cone: new Set<number>(), support: new Set<number>(),
      ownCost: 0, depth: 0, fragmentIds: [], sourceTag: null,
    };
    pool.push(signal);
    vectors.push(entry.vector);
    byId.set(id, signal);
    seen.add(dedupeKey(entry.vector, signal.fragmentIds));
  }

  // Joint-output bookkeeping. `satisfiers` lists every signal (pool or retained
  // alternative) whose vector equals an output's target; `retained` lists, per
  // dedupe key of such a vector, the signals kept so far (pool representative first).
  const targetKeys = new Map<string, string[]>();
  for (const [outputId, target] of targets) {
    const list = targetKeys.get(vectorKey(target)) ?? [];
    list.push(outputId);
    targetKeys.set(vectorKey(target), list);
  }
  const satisfiers = new Map<string, PoolSignal[]>([...targets.keys()].map((id) => [id, []]));
  const retained = new Map<string, PoolSignal[]>();
  const recordSatisfier = (signal: PoolSignal, vector: SignalVector, key: string): void => {
    if (targets.size < 2) return;
    const outputs = targetKeys.get(vectorKey(vector));
    if (outputs === undefined) return;
    for (const outputId of outputs) satisfiers.get(outputId)?.push(signal);
    const list = retained.get(key);
    if (list === undefined) retained.set(key, [signal]);
    else list.push(signal);
  };
  for (const signal of pool) recordSatisfier(signal, vectors[signal.index] as SignalVector, dedupeKey(vectors[signal.index] as SignalVector, signal.fragmentIds));
  // Alternatives only pay off when outputs can share gates: a single output is
  // always best served by its cheapest signal, which the pool already holds.
  const jointOutputs = targets.size >= 2;
  const tried = new Set<string>();
  const accounting = { ...emptyAccounting() } as { -readonly [K in keyof SearchAccounting]: SearchAccounting[K] };

  type SettleKind = 'novel' | 'alternative' | 'duplicate' | 'failed';
  /** Attribute one evaluation's effort to what it produced. */
  const settleEvaluation = (kind: SettleKind, units: number): void => {
    if (kind === 'novel') { accounting.novelExpansions++; accounting.novelEffort += units; }
    else if (kind === 'alternative') { accounting.alternativesRetained++; accounting.alternativeEffort += units; }
    else if (kind === 'duplicate') { accounting.duplicateEvaluations++; accounting.duplicateEffort += units; }
    else { accounting.failedEvaluations++; accounting.failedEffort += units; }
  };

  /** Size of the union of two gate sets. */
  const unionWith = (a: ReadonlySet<number>, b: ReadonlySet<number>): number => unionSize(a, b);

  /**
   * Decide whether a duplicate evaluation is kept as a joint-output alternative.
   * Only vectors that match an objective output qualify. An alternative is
   * rejected when
   * - a retained signal with the same key is at least as shallow, adds no more
   *   gates and depends on a subset of the gates it depends on (dominance: any
   *   joint circuit using it could use the retained signal at no greater cost);
   * - for some other output that already has satisfiers, every satisfier
   *   together with it exceeds the gate bound (the pairwise union is a lower
   *   bound on the joint circuit size); or
   * - the per-key ceiling is reached.
   * The check uses only gate-set structure, not signal names or gate types.
   */
  const admitAlternative = (
    key: string, vector: SignalVector, support: ReadonlySet<number>, ownCost: number, depth: number,
  ): boolean => {
    if (!jointOutputs) return false;
    const outputs = targetKeys.get(vectorKey(vector));
    if (outputs === undefined) return false;
    const kept = retained.get(key) ?? [];
    if (kept.length - 1 >= MAX_ALTERNATIVES_PER_KEY) return false;
    for (const other of kept) {
      if (other.depth <= depth && other.ownCost <= ownCost && [...other.support].every((gate) => support.has(gate))) return false;
    }
    const limit = costLimit();
    for (const [outputId, list] of satisfiers) {
      if (outputs.includes(outputId) || list.length === 0) continue;
      let fits = false;
      for (const signal of list) {
        if (unionWith(support, signal.cone) + ownCost <= limit) { fits = true; break; }
      }
      if (!fits) return false;
    }
    return true;
  };

  const agenda = new Agenda();
  let seq = 0;
  let steps = 0;
  let effort = 0;
  let truncated = false;
  let agendaTruncated = false;
  let enumerationStopped = false;
  let primitiveOnlySolutionSeen = false;
  let bestGateCount = Infinity;
  const candidates: SearchCandidate[] = [];
  const fingerprints = new Set<string>();

  const costLimit = (): number => Math.min(maxGates, bestGateCount);

  const pushEntry = (entry: Omit<AgendaEntry, 'seq'>): void => {
    if (agenda.size >= MAX_AGENDA_ENTRIES) {
      truncated = true;
      agendaTruncated = true;
      limitsReached.add('agenda-cap');
      return;
    }
    agenda.push({ ...entry, seq: seq++ });
  };

  /** Count one examined combination; false once the enumeration cap is hit. */
  const step = (): boolean => {
    if (enumerationStopped) return false;
    steps++;
    if (steps > MAX_ENUMERATION_STEPS) {
      enumerationStopped = true;
      truncated = true;
      agendaTruncated = true;
      limitsReached.add('enumeration-cap');
      return false;
    }
    return true;
  };

  const enumerateFragment = (usableFragment: UsableFragment, newest: number): void => {
    const count = usableFragment.inputCount;
    if (newest + 1 < count) return;
    const chosen: number[] = [];
    const extend = (position: number, union: ReadonlySet<number>, usedNewest: boolean): void => {
      if (position === count) {
        // Direct serial reuse: an operand was produced by a fragment of a different source circuit.
        const serialReuse = chosen.some((index) => {
          const tag = (pool[index] as PoolSignal).sourceTag;
          return tag !== null && tag !== usableFragment.source;
        });
        pushEntry({
          cost: union.size + usableFragment.gateCount,
          effort: usableFragment.gateCount,
          gateType: null,
          fragment: usableFragment,
          operands: [...chosen],
          ...(serialReuse ? { serialReuse: true } : {}),
        });
        return;
      }
      // Every assignment must include the newest signal; the last slot is forced to it if not yet used.
      let from = !usedNewest && position === count - 1 ? newest : 0;
      // Interchangeable inputs are bound in ascending pool order only: the swapped binding is the same candidate.
      const partner = usableFragment.interchangeable[position] ?? -1;
      if (partner >= 0) from = Math.max(from, (chosen[partner] as number) + 1);
      for (let index = from; index <= newest; index++) {
        if (chosen.includes(index)) continue;
        if (!step()) return;
        const signal = pool[index] as PoolSignal;
        // Pool cone sizes never decrease with the index (signals are committed in cost order), and the
        // merged cone contains this signal's cone, so once that alone is too large every later
        // signal is too. Exact pruning: nothing feasible is skipped.
        if (signal.cone.size + usableFragment.gateCount > costLimit()) break;
        if (signal.depth + (usableFragment.relativeDepth[position] ?? 0) > maxDepth) continue;
        const merged = new Set<number>(union);
        for (const gate of signal.cone) merged.add(gate);
        if (merged.size + usableFragment.gateCount > costLimit()) continue;
        chosen.push(index);
        extend(position + 1, merged, usedNewest || index === newest);
        chosen.pop();
        if (enumerationStopped) return;
      }
    };
    extend(0, new Set<number>(), false);
  };

  /** Push every expansion whose later operand is the newly created signal `newest`. */
  const enumerateFor = (newest: number): void => {
    const latest = pool[newest] as PoolSignal;
    for (const gateType of PRIMITIVE_EXPANSION_ORDER) {
      if (GATE_ARITY[gateType] === 1) {
        if (!step()) return;
        if (latest.depth + 1 > maxDepth || latest.cone.size + 1 > costLimit()) continue;
        pushEntry({ cost: latest.cone.size + 1, effort: 1, gateType, fragment: null, operands: [newest] });
      } else {
        for (let earlier = 0; earlier < newest; earlier++) {
          if (!step()) return;
          const other = pool[earlier] as PoolSignal;
          if (other.cone.size + 1 > costLimit()) break; // cone sizes are non-decreasing in pool order
          if (Math.max(other.depth, latest.depth) + 1 > maxDepth) continue;
          const cost = unionSize(other.cone, latest.cone) + 1;
          if (cost > costLimit()) continue;
          pushEntry({ cost, effort: 1, gateType, fragment: null, operands: [earlier, newest] });
        }
      }
    }
    for (const fragment of usable) {
      enumerateFragment(fragment, newest);
      if (enumerationStopped) return;
    }
  };

  /**
   * Assemble, verify and record candidates for every combination of output
   * sources in the current pool. Returns true when the candidate cap is hit.
   */
  const harvest = (): boolean => {
    const matching = checkOutputSatisfaction(state, targets);
    const order = (a: string, b: string): number => {
      const x = byId.get(a) as PoolSignal;
      const y = byId.get(b) as PoolSignal;
      return (x.cone.size - y.cone.size) || (x.depth - y.depth) || (x.serial - y.serial);
    };
    const outputIds = [...targets.keys()];
    const lists = outputIds.map((id) => [...(matching.get(id) ?? [])].sort(order));

    interface Variant {
      readonly choice: Record<string, string>;
      readonly cost: number;
      readonly depth: number;
      readonly indices: readonly number[];
    }
    const variants: Variant[] = [];
    let complete = true;
    const limitNow = costLimit();
    const walk = (position: number, picked: readonly string[], union: ReadonlySet<number>): void => {
      if (!complete) return;
      // Branch and bound: the union of the chosen cones only grows, so a partial
      // choice already over the gate bound cannot lead to an acceptable circuit.
      if (union.size > limitNow) return;
      if (position === outputIds.length) {
        if (variants.length >= MAX_VARIANT_ENUMERATION) {
          complete = false;
          return;
        }
        const infos = picked.map((id) => byId.get(id) as PoolSignal);
        const cone = new Set<number>();
        for (const info of infos) for (const gate of info.cone) cone.add(gate);
        const choice: Record<string, string> = Object.create(null) as Record<string, string>;
        outputIds.forEach((id, i) => { choice[id] = picked[i] as string; });
        variants.push({
          choice,
          cost: cone.size,
          depth: infos.reduce((deepest, info) => Math.max(deepest, info.depth), 0),
          indices: infos.map((info) => info.serial),
        });
        return;
      }
      for (const id of lists[position] ?? []) {
        const merged = new Set<number>(union);
        for (const gate of (byId.get(id) as PoolSignal).cone) merged.add(gate);
        walk(position + 1, [...picked, id], merged);
      }
    };
    walk(0, [], new Set<number>());
    variants.sort((a, b) => {
      if (a.cost !== b.cost) return a.cost - b.cost;
      if (a.depth !== b.depth) return a.depth - b.depth;
      for (let i = 0; i < a.indices.length; i++) {
        const difference = (a.indices[i] ?? 0) - (b.indices[i] ?? 0);
        if (difference !== 0) return difference;
      }
      return 0;
    });
    if (!complete || variants.length > MAX_SOURCE_VARIANTS) {
      truncated = true;
      limitsReached.add('variant-cap');
    }

    for (const variant of variants.slice(0, MAX_SOURCE_VARIANTS)) {
      // The same source choice is never assembled twice across harvests.
      const choiceKey = outputIds.map((id) => variant.choice[id]).join('|');
      if (tried.has(choiceKey)) continue;
      tried.add(choiceKey);
      const assembled = assembleCandidate(
        state,
        { inputs: objective.inputs, outputs: objective.outputs },
        targets,
        { sourceChoice: variant.choice },
      );
      if (!assembled.ok) continue;
      const candidate = assembled.value;
      const fingerprint = circuitFingerprint(candidate.circuit);
      if (fingerprints.has(fingerprint)) continue;
      fingerprints.add(fingerprint);

      trace.add({
        type: 'candidate-composed',
        gateCount: candidate.gateCount,
        depth: candidate.depth,
        fragmentInstances: candidate.fragmentInstances.length,
      });
      if (candidate.gateCount > maxGates || candidate.depth > maxDepth) {
        trace.add({
          type: 'functional-rejection',
          mismatchedOutputs: candidate.gateCount > maxGates ? 'exceeds-maxGates' : 'exceeds-maxDepth',
        });
        continue;
      }

      const verdict = verifyAgainstObjective(candidate.circuit, objective);
      trace.add({ type: 'candidate-evaluated', correct: verdict.correct, gateCount: candidate.gateCount });
      if (!verdict.correct) {
        const wrong = new Set<string>(verdict.mismatches.flatMap((mismatch) => mismatch.mismatchedOutputs));
        trace.add({
          type: 'functional-rejection',
          mismatchedOutputs: wrong.size > 0 ? wrong.size : (verdict.issues[0]?.code ?? 'invalid'),
        });
        continue;
      }
      if (candidate.fragmentInstances.length === 0) primitiveOnlySolutionSeen = true;
      if (recoveryMode && !candidate.fragmentInstances.some((instance) => instance.contributesToOutputs.length > 0)) {
        trace.add({ type: 'functional-rejection', mismatchedOutputs: 'recovered-material-required' });
        continue;
      }

      // Only circuits at the best gate count are kept: a smaller one evicts the rest, and a
      // full set of equal-cost circuits never blocks the search from finding a smaller one.
      if (candidate.gateCount > bestGateCount) continue;
      if (candidates.length >= MAX_RETURNED_CANDIDATES && candidate.gateCount === bestGateCount) {
        truncated = true;
        limitsReached.add('candidate-cap');
        continue;
      }
      candidates.push(Object.freeze({ ...candidate, searchEffort: effort }));
      if (accounting.discoveryEffort === null) accounting.discoveryEffort = effort;
      if (candidate.gateCount < bestGateCount) {
        bestGateCount = candidate.gateCount;
        for (let index = candidates.length - 1; index >= 0; index--) {
          if ((candidates[index] as SearchCandidate).gateCount > bestGateCount) candidates.splice(index, 1);
        }
      }
      // first-verified: the candidate passed the bounds, whole-circuit verification and the recovery mode; stop here.
      if (policy === 'first-verified') {
        stopReason = 'first-verified';
        return true;
      }
    }
    return false;
  };

  // Seed: the primary inputs may already satisfy every output.
  let candidateCapReached = false;
  if (allOutputsSatisfied(state, targets)) candidateCapReached = harvest();
  for (let index = 0; index < pool.length && !candidateCapReached; index++) enumerateFor(index);

  let termination: SearchTerminationReason | null = candidateCapReached ? 'success' : null;
  while (termination === null) {
    const next = agenda.peek();
    if (next === undefined) break;
    // Equal-cost alternatives stop at the cap; anything cheaper than the best must still be tried.
    if (candidates.length > 0 &&
        (next.cost > bestGateCount || (candidates.length >= MAX_RETURNED_CANDIDATES && next.cost >= bestGateCount))) {
      termination = 'success';
      stopReason = next.cost > bestGateCount ? 'cost-frontier' : 'candidate-cap';
      if (stopReason === 'candidate-cap') limitsReached.add('candidate-cap');
      break;
    }
    if (recoveryMode && !recoveryMaterialAvailable && primitiveOnlySolutionSeen) {
      stopReason = 'no-recovery-material';
      break;
    }
    if (effort + next.effort > searchBudget) {
      termination = candidates.length > 0 ? 'success' : 'budget-exhausted';
      stopReason = 'budget';
      limitsReached.add('budget');
      break;
    }
    agenda.pop();
    effort += next.effort;
    accounting.evaluations++;
    const settle = (kind: SettleKind): void => settleEvaluation(kind, next.effort);

    const operands = next.operands.map((index) => pool[index] as PoolSignal);
    const inputVectors = next.operands.map((index) => vectors[index] as SignalVector);
    let vector: SignalVector;
    let fragmentIds: readonly string[];
    if (next.fragment !== null) {
      trace.add({ type: 'fragment-considered', fragmentId: next.fragment.fragment.id, mappingCount: 1 });
      // The fragment's verified signature bits give its response without simulating its gates per row.
      const computed = computeVectorFromSignature(next.fragment.bits, inputVectors);
      if (!computed.ok) { settle('failed'); continue; }
      vector = computed.value;
      fragmentIds = mergeFragmentIds(operands.map((signal) => signal.fragmentIds), next.fragment.fragment.id);
    } else {
      const computed = computeGateVector(next.gateType as GateType, inputVectors);
      if (!computed.ok) { settle('failed'); continue; }
      vector = computed.value;
      fragmentIds = mergeFragmentIds(operands.map((signal) => signal.fragmentIds));
    }

    // Novelty pruning: the first (cheapest) signal per vector and fragment-id set
    // joins the enumeration pool. A later equivalent evaluation is still counted
    // as work. It is dropped unless it is a joint-output alternative (see admitAlternative).
    const vectorText = vectorKey(vector);
    const key = dedupeKey(vector, fragmentIds, vectorText);
    // Gate-set bookkeeping is only built when it can matter: for a novel signal,
    // or for a duplicate that matches an output (a possible joint-output alternative).
    const unionOfOperands = (): Set<number> => {
      const union = new Set<number>();
      for (const signal of operands) for (const gate of signal.cone) union.add(gate);
      return union;
    };
    let support: Set<number> | null = null;
    let asAlternative = false;
    const fragmentSetsFull = fragmentIds.length > 0 && (taggedPerVector.get(vectorText) ?? 0) >= MAX_FRAGMENT_SETS_PER_VECTOR;
    if (seen.has(key) || fragmentSetsFull) {
      if (!jointOutputs || !targetKeys.has(vectorText)) { settle('duplicate'); continue; }
      support = unionOfOperands();
      const depth = next.fragment !== null
        ? operands.reduce((deepest, signal, position) =>
          Math.max(deepest, signal.depth + (next.fragment?.relativeDepth[position] ?? 0)), 0)
        : 1 + operands.reduce((deepest, signal) => Math.max(deepest, signal.depth), 0);
      if (!admitAlternative(key, vector, support, next.effort, depth)) { settle('duplicate'); continue; }
      asAlternative = true;
    } else if (pool.length >= MAX_POOL_SIGNALS) {
      settle('failed');
      truncated = true;
      agendaTruncated = true;
      stopReason = 'pool-cap';
      limitsReached.add('pool-cap');
      break;
    }

    // Commit through the tested expansion code so ids and provenance are generated there.
    const gatesBefore = state.gates.length;
    let committed: CandidateState | null;
    if (next.fragment !== null) {
      const fragment = next.fragment.fragment;
      const mapping: Record<string, string> = Object.create(null) as Record<string, string>;
      fragment.circuit.inputs.forEach((input, position) => {
        mapping[input.id] = (operands[position] as PoolSignal).id;
      });
      committed = expandWithFragment(state, fragment, mapping, bounds);
      if (committed !== null) {
        trace.add({
          type: 'fragment-selected',
          fragmentId: fragment.id,
          gateCount: next.effort,
          boundaryMapping: { ...mapping },
        });
        trace.add({ type: 'fragment-instantiated', fragmentId: fragment.id, gateCount: next.effort });
      }
    } else {
      const gateType = next.gateType as GateType;
      committed = expandWithPrimitive(state, gateType, operands.map((signal) => signal.id), bounds);
      if (committed !== null) trace.add({ type: 'primitive-expanded', gateType, signalCount: committed.signals.size });
    }
    if (committed === null || committed.gates.length !== gatesBefore + next.effort) { settle('failed'); continue; }

    const newId = next.fragment !== null
      ? (committed.fragmentInstances[committed.fragmentInstances.length - 1] as FragmentInstance).outputSignal
      : (committed.gates[gatesBefore] as GateNode).id;
    const entry = committed.signals.get(newId);
    if (entry === undefined) { settle('failed'); continue; }

    const ownSupport = support ?? unionOfOperands();
    const cone = new Set<number>(ownSupport);
    for (let offset = 0; offset < next.effort; offset++) cone.add(gatesBefore + offset);
    const created: PoolSignal = {
      id: newId, index: asAlternative ? -1 : pool.length, serial: serial++, cone, support: ownSupport,
      ownCost: next.effort, depth: entry.depth, fragmentIds, sourceTag: next.fragment !== null ? next.fragment.source : null,
    };
    state = committed;
    byId.set(newId, created);
    recordSatisfier(created, entry.vector, key);
    if (asAlternative) {
      // Kept for output assembly only: not enumerated further, so the pool does not grow.
      settle('alternative');
      if (allOutputsSatisfied(state, targets) && harvest()) {
        termination = 'success';
        break;
      }
      continue;
    }
    settle('novel');
    pool.push(created);
    vectors.push(entry.vector);
    seen.add(key);
    if (fragmentIds.length > 0) taggedPerVector.set(vectorText, (taggedPerVector.get(vectorText) ?? 0) + 1);

    // Goal test: only a signal that matches some target can complete a new solution.
    let matchesTarget = false;
    for (const target of targets.values()) if (vectorMatches(entry.vector, target)) matchesTarget = true;
    if (matchesTarget && allOutputsSatisfied(state, targets) && harvest()) {
      termination = 'success';
      break;
    }
    enumerateFor(created.index);
  }

  if (termination === null) {
    if (candidates.length > 0) termination = 'success';
    else if (recoveryMode && !recoveryMaterialAvailable) termination = 'recovery-unmet';
    else if (agendaTruncated) termination = 'candidate-limit';
    else if (recoveryMode && primitiveOnlySolutionSeen) termination = 'recovery-unmet';
    else termination = 'exhausted-search-space';
  } else if (termination === 'budget-exhausted' && recoveryMode && !recoveryMaterialAvailable) {
    termination = 'recovery-unmet';
  }

  const best = candidates.reduce((lowest, candidate) => Math.min(lowest, candidate.gateCount), Infinity);
  const ranked = candidates
    .map((candidate, discovery) => ({ candidate, discovery }))
    .filter(({ candidate }) => candidate.gateCount === best)
    .sort((a, b) =>
      (a.candidate.gateCount - b.candidate.gateCount) ||
      (a.candidate.depth - b.candidate.depth) ||
      (a.candidate.searchEffort - b.candidate.searchEffort) ||
      (a.discovery - b.discovery))
    .map(({ candidate }) => candidate);

  if (stopReason === null) stopReason = recoveryMode && !recoveryMaterialAvailable ? 'no-recovery-material' : 'agenda-drained';
  const stop: SearchStop = Object.freeze({ policy, reason: stopReason, limitsReached: Object.freeze([...limitsReached].sort()) });

  trace.add({ type: 'search-terminated', reason: termination, effort });
  return Object.freeze({
    termination,
    effort,
    candidates: Object.freeze(ranked),
    truncated,
    recoveryMaterialAvailable,
    primitiveOnlySolutionSeen,
    accounting: Object.freeze({
      ...accounting, effort, enumerationSteps: steps, profileRowsExamined: profile.rows, terminalFragmentsScreened,
    }),
    stop,
  });
}
