/**
 * Stage 3 provenance accumulation.
 *
 * `ProvenanceAccumulator` collects one `FragmentInstance` record per fragment
 * instantiation in a candidate circuit. Search states branch, so the class
 * supports independent `clone()` copies; records are always deep-copied on the
 * way in and on the way out so callers cannot alter stored provenance.
 */

import { isIdentifier, isRecord } from './runtime';
import { cloneJson } from './snapshot';
import type { FragmentInstance } from './synthesis-types';
import { rootInfluence } from './influence';
import type { Circuit } from './types';

/** Validate an identifier-to-identifier map; returns a problem description or null. */
function checkIdMap(value: unknown, label: string): string | null {
  if (!isRecord(value)) return `${label} must be an object`;
  for (const key of Object.keys(value)) {
    if (!isIdentifier(key)) return `${label} has invalid identifier key ${JSON.stringify(key)}`;
    const mapped = Object.getOwnPropertyDescriptor(value, key)?.value as unknown;
    if (!isIdentifier(mapped)) return `${label}[${JSON.stringify(key)}] must be a valid identifier`;
  }
  return null;
}

/** Copy an id map into a prototype-less object so ids like `__proto__` stay plain data. */
function copyIdMap(value: Readonly<Record<string, string>>): Record<string, string> {
  const copy: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const key of Object.keys(value)) {
    copy[key] = Object.getOwnPropertyDescriptor(value, key)?.value as string;
  }
  return copy;
}

/** Deep copy of an already validated instance, independent of the source. */
function copyInstance(instance: FragmentInstance): FragmentInstance {
  return {
    fragmentId: instance.fragmentId,
    provenance: cloneJson(instance.provenance),
    gateMapping: copyIdMap(instance.gateMapping),
    boundaryMapping: copyIdMap(instance.boundaryMapping),
    outputSignal: instance.outputSignal,
    contributesToOutputs: [...instance.contributesToOutputs],
    ...(instance.reachableOutputs === undefined ? {} : { reachableOutputs: [...instance.reachableOutputs] }),
  };
}

/** Describe why an instance is malformed, or return null when it is well-formed. */
function checkInstance(instance: unknown): string | null {
  if (!isRecord(instance)) return 'instance must be an object';
  if (!isIdentifier(instance.fragmentId)) return 'fragmentId must be a valid identifier';
  if (!isIdentifier(instance.outputSignal)) return 'outputSignal must be a valid identifier';

  const gateProblem = checkIdMap(instance.gateMapping, 'gateMapping');
  if (gateProblem !== null) return gateProblem;
  const boundaryProblem = checkIdMap(instance.boundaryMapping, 'boundaryMapping');
  if (boundaryProblem !== null) return boundaryProblem;

  const generated = Object.values(instance.gateMapping as Record<string, string>);
  if (generated.length === 0) return 'gateMapping must not be empty';
  if (new Set(generated).size !== generated.length) return 'gateMapping values must be unique';
  if (!generated.includes(instance.outputSignal)) return 'outputSignal must be one of the gateMapping values';

  if (!isRecord(instance.provenance) || !isIdentifier(instance.provenance.sourceCircuitId)) {
    return 'provenance must be a record with a valid sourceCircuitId';
  }
  const outputs = instance.contributesToOutputs;
  if (!Array.isArray(outputs) || !outputs.every((name) => typeof name === 'string')) {
    return 'contributesToOutputs must be an array of strings';
  }
  return null;
}

export class ProvenanceAccumulator {
  /** Instances keyed by output signal; Map preserves insertion order. */
  #records = new Map<string, FragmentInstance>();
  /** Generated gate id -> output signal of the instance that owns it. */
  #gateOwners = new Map<string, string>();

  /** Number of recorded instances. */
  get size(): number {
    return this.#records.size;
  }

  /**
   * Record one fragment instantiation. Throws an `Error` for malformed
   * instances, a duplicate output signal, or a generated gate id already
   * owned by another instance. Nothing is stored when it throws.
   */
  recordInstantiation(instance: FragmentInstance): void {
    const problem = checkInstance(instance);
    if (problem !== null) throw new Error(`ProvenanceAccumulator: malformed fragment instance: ${problem}`);

    if (this.#records.has(instance.outputSignal)) {
      throw new Error(`ProvenanceAccumulator: duplicate output signal ${JSON.stringify(instance.outputSignal)}`);
    }
    const stored = copyInstance(instance);
    const generated = Object.values(stored.gateMapping);
    for (const gateId of generated) {
      if (this.#gateOwners.has(gateId)) {
        throw new Error(
          `ProvenanceAccumulator: generated gate ${JSON.stringify(gateId)} already belongs to another instance`,
        );
      }
    }
    this.#records.set(stored.outputSignal, stored);
    for (const gateId of generated) this.#gateOwners.set(gateId, stored.outputSignal);
  }

  /**
   * Reconcile the records with a pruned circuit whose gates are exactly
   * `remainingGateIds`. Mutates this accumulator.
   *
   * For each instance, `gateMapping` keeps only entries whose generated gate is
   * in `remainingGateIds`. An instance is dropped entirely when no generated
   * gate remains or when its `outputSignal` gate was removed (a fragment whose
   * output root was pruned is not reported, and neither are partial remnants).
   * `fragmentId`, `provenance`, `boundaryMapping` and `contributesToOutputs` of
   * surviving instances are unchanged, and insertion order is preserved. The
   * gate-owner index is updated so removed gate ids can be recorded again.
   *
   * Throws an `Error` when the argument is not a `Set` of valid identifiers;
   * in that case nothing is changed. The update is otherwise all-or-nothing.
   */
  updateAfterPruning(remainingGateIds: ReadonlySet<string>): void {
    if (!(remainingGateIds instanceof Set)) {
      throw new Error('ProvenanceAccumulator: remainingGateIds must be a Set of gate identifiers');
    }
    for (const gateId of remainingGateIds as ReadonlySet<unknown>) {
      if (!isIdentifier(gateId)) {
        throw new Error(
          `ProvenanceAccumulator: remainingGateIds contains an invalid identifier ${JSON.stringify(gateId)}`,
        );
      }
    }

    const records = new Map<string, FragmentInstance>();
    const owners = new Map<string, string>();
    for (const [signal, record] of this.#records) {
      if (!remainingGateIds.has(record.outputSignal)) continue;
      const copy = copyInstance(record);
      const kept: Record<string, string> = Object.create(null) as Record<string, string>;
      for (const key of Object.keys(record.gateMapping)) {
        const mapped = Object.getOwnPropertyDescriptor(record.gateMapping, key)?.value as string;
        if (remainingGateIds.has(mapped)) kept[key] = mapped;
      }
      records.set(signal, { ...copy, gateMapping: kept });
      for (const gateId of Object.values(kept)) owners.set(gateId, signal);
    }
    this.#records = records;
    this.#gateOwners = owners;
  }

  /** Deep copies of all records in insertion order. */
  export(): readonly FragmentInstance[] {
    return [...this.#records.values()].map(copyInstance);
  }

  /** Independent copy; later changes to either accumulator do not affect the other. */
  clone(): ProvenanceAccumulator {
    const copy = new ProvenanceAccumulator();
    for (const [signal, instance] of this.#records) copy.#records.set(signal, copyInstance(instance));
    for (const [gateId, owner] of this.#gateOwners) copy.#gateOwners.set(gateId, owner);
    return copy;
  }

  /**
   * Recorded instances that verifiably influence `circuit`, as deep copies in
   * insertion order. This is the strict query: an instance that is merely
   * present and structurally reachable, but whose root can be replaced by
   * constant 0 or constant 1 without changing an output, is not returned. Use
   * {@link analyzeInstances} to see those as well.
   *
   * In each returned copy `contributesToOutputs` is the sorted list of circuit
   * output ids the instance influences (see `rootInfluence`), `reachableOutputs`
   * the sorted list it structurally reaches, and `gateMapping` keeps only
   * entries whose generated gate is still present in the circuit.
   *
   * Takes the full `Circuit` (the original design sketch took outputs and
   * connections) so gate presence and influence can be checked against it.
   * Pure: neither the circuit nor the stored records are modified.
   */
  getContributingInstances(circuit: Circuit): readonly FragmentInstance[] {
    return this.#analyze(circuit).filter((entry) => entry.instance.contributesToOutputs.length > 0).map((entry) => entry.instance);
  }

  /**
   * Every recorded instance that is present in `circuit` and structurally
   * reaches an output, with three separate facts per copy: the generated gates
   * that survive (`gateMapping`), the outputs structurally reached
   * (`reachableOutputs`) and the outputs verifiably influenced
   * (`contributesToOutputs`, possibly empty). Reach and influence differ for
   * redundant, masked or cancelled branches. Pure.
   */
  analyzeInstances(circuit: Circuit): readonly FragmentInstance[] {
    return this.#analyze(circuit).map((entry) => entry.instance);
  }

  /**
   * Reachable generated gate ids per contributing instance, keyed by the
   * instance's `outputSignal` (which is unique per instance). Values are sorted.
   * Instances that do not verifiably contribute (see {@link getContributingInstances})
   * have no entry. Pure.
   */
  contributingGateIds(circuit: Circuit): ReadonlyMap<string, readonly string[]> {
    const result = new Map<string, readonly string[]>();
    for (const entry of this.#analyze(circuit)) {
      if (entry.instance.contributesToOutputs.length > 0) result.set(entry.instance.outputSignal, entry.reachableGates);
    }
    return result;
  }

  #analyze(circuit: Circuit): readonly ContributionEntry[] {
    const presentGates = new Set<string>();
    for (const gate of circuit.gates) presentGates.add(gate.id);

    const drivers = new Map<string, string[]>();
    for (const connection of circuit.connections) {
      const list = drivers.get(connection.to.gateId);
      if (list === undefined) drivers.set(connection.to.gateId, [connection.from]);
      else list.push(connection.from);
    }

    // Backward cone (gates only) of each circuit output.
    const cones: { readonly outputId: string; readonly gates: ReadonlySet<string> }[] = [];
    const reachable = new Set<string>();
    for (const output of circuit.outputs) {
      const gates = new Set<string>();
      const seen = new Set<string>([output.source]);
      const stack = [output.source];
      for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
        if (presentGates.has(node)) gates.add(node);
        for (const from of drivers.get(node) ?? []) {
          if (!seen.has(from)) {
            seen.add(from);
            stack.push(from);
          }
        }
      }
      for (const gateId of gates) reachable.add(gateId);
      cones.push({ outputId: output.id, gates });
    }

    const entries: ContributionEntry[] = [];
    for (const record of this.#records.values()) {
      if (!presentGates.has(record.outputSignal)) continue;
      const generated = Object.values(record.gateMapping).filter((gateId) => presentGates.has(gateId));
      const reachableGates = generated.filter((gateId) => reachable.has(gateId)).sort();
      if (reachableGates.length === 0) continue;

      const outputIds = new Set<string>();
      for (const cone of cones) {
        if (reachableGates.some((gateId) => cone.gates.has(gateId))) outputIds.add(cone.outputId);
      }
      const reach = [...outputIds].sort();
      const influenced = rootInfluence(circuit, record.outputSignal, reach).influenced;

      const copy = copyInstance(record);
      const keptMapping: Record<string, string> = Object.create(null) as Record<string, string>;
      for (const key of Object.keys(record.gateMapping)) {
        const mapped = Object.getOwnPropertyDescriptor(record.gateMapping, key)?.value as string;
        if (presentGates.has(mapped)) keptMapping[key] = mapped;
      }
      entries.push({
        instance: { ...copy, gateMapping: keptMapping, contributesToOutputs: [...influenced], reachableOutputs: reach },
        reachableGates,
      });
    }
    return entries;
  }
}

interface ContributionEntry {
  readonly instance: FragmentInstance;
  readonly reachableGates: readonly string[];
}
