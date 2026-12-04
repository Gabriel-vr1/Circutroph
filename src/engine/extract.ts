/**
 * Bounded, deterministic structural fragment extraction.
 *
 * For each gate as a candidate output root (in declaration order) the
 * upstream closure is enumerated breadth-first under a step budget, and
 * prefixes of that closure yield single-gate, partial-cone and full-cone
 * fragments. Prefixes keep the induced subgraph connected to the root.
 * Larger prefixes can internalise dependencies (shrinking the boundary), so
 * enumeration continues past boundary-limit violations.
 *
 * Extraction is general-purpose and works on any structurally valid circuit;
 * fragments extracted without recovery evidence are usable for analysis but
 * are NOT admissible to the failure-derived recovery library.
 *
 * The source circuit is never mutated. All traversal and candidate counts
 * are bounded, validated and reported, including whether the result was
 * truncated.
 */

import { GATE_ARITY } from './gates';
import { buildFragment, type Fragment } from './fragment';
import { validateCircuit } from './validate';
import { verifyRecoveryEvidence, type RecoveryEvidence } from './analysis';
import { isRecord } from './runtime';
import { freezeSnapshot } from './snapshot';
import type { Circuit, Connection, EngineResult, ValidationIssue } from './types';

export interface ExtractionLimits {
  /** Maximum gates in one fragment. */
  readonly maxGates: number;
  /** Maximum distinct boundary inputs of one fragment. */
  readonly maxBoundaryInputs: number;
  /** Maximum fragments accepted per extraction run. */
  readonly maxFragments: number;
  /** Maximum indexed graph, traversal and candidate work units. */
  readonly maxTraversalSteps: number;
}

export const DEFAULT_EXTRACTION_LIMITS: ExtractionLimits = Object.freeze({
  maxGates: 8,
  maxBoundaryInputs: 6,
  maxFragments: 64,
  maxTraversalSteps: 2000,
});

const LIMIT_RANGES: Readonly<Record<keyof ExtractionLimits, readonly [number, number]>> = {
  maxGates: [1, 32],
  maxBoundaryInputs: [0, 8],
  maxFragments: [1, 256],
  maxTraversalSteps: [1, 100000],
};

function validateLimits(limits: ExtractionLimits): readonly ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const key of Object.keys(LIMIT_RANGES) as (keyof ExtractionLimits)[]) {
    const value = limits[key];
    const [min, max] = LIMIT_RANGES[key] as readonly [number, number];
    if (typeof value !== 'number' || !Number.isInteger(value) || !Number.isFinite(value) || value < min || value > max) {
      issues.push({
        code: 'invalid-input',
        message: `extraction limit ${key} must be a finite integer between ${min} and ${max}`,
        subject: key,
      });
    }
  }
  return issues;
}

export interface ExtractionReport {
  readonly fragments: readonly Fragment[];
  readonly truncated: boolean;
  readonly truncationReasons: readonly string[];
  readonly candidatesConsidered: number;
  readonly stepsUsed: number;
  /** Candidate subsets rejected because they exceeded limits. */
  readonly skippedForLimits: number;
}

export function extractFragments(
  circuit: Circuit,
  options: {
    readonly limits?: Partial<ExtractionLimits>;
    readonly recoveryEvidence?: RecoveryEvidence;
  } = {},
): EngineResult<ExtractionReport> {
  if (!isRecord(options) || (options.limits !== undefined && !isRecord(options.limits))) {
    return { ok: false, issues: [{ code: 'invalid-input', message: 'extraction options and limits must be objects' }] };
  }
  if (options.limits !== undefined && Reflect.ownKeys(options.limits).some((key) => !Object.hasOwn(LIMIT_RANGES, key))) {
    return { ok: false, issues: [{ code: 'invalid-input', message: 'unknown extraction limit', subject: 'limits' }] };
  }
  const limits: ExtractionLimits = { ...DEFAULT_EXTRACTION_LIMITS, ...options.limits };
  const limitIssues = validateLimits(limits);
  if (limitIssues.length > 0) return { ok: false, issues: limitIssues };

  const structural = validateCircuit(circuit);
  if (!structural.valid) {
    return {
      ok: false,
      issues: structural.issues.map((issue) => ({
        ...issue,
        message: `extraction refused: ${issue.message}`,
      })),
    };
  }

  const verified = options.recoveryEvidence === undefined
    ? undefined
    : verifyRecoveryEvidence(options.recoveryEvidence, circuit);
  if (verified && !verified.ok) return verified;
  const recoveryEvidence = verified?.ok ? freezeSnapshot(verified.value) : undefined;

  const fragments: Fragment[] = [];
  const reasons = new Set<string>();
  let steps = 0;
  let candidates = 0;
  let skippedForLimits = 0;

  const charge = (cost: number): boolean => {
    if (steps + cost <= limits.maxTraversalSteps) {
      steps += cost;
      return true;
    }
    reasons.add('traversal step budget');
    return false;
  };

  if (!charge(circuit.gates.length + circuit.connections.length)) {
    return { ok: true, value: {
      fragments, truncated: true, truncationReasons: [...reasons],
      candidatesConsidered: candidates, stepsUsed: steps, skippedForLimits,
    } };
  }
  // One index pass. Candidate construction reads only the selected gates and their ports.
  const incoming = new Map<string, Connection>();
  for (const conn of circuit.connections) incoming.set(`${conn.to.gateId}:${conn.to.port}`, conn);
  const gates = new Map(circuit.gates.map((gate) => [gate.id, gate]));
  roots: for (const root of circuit.gates) {
    const queue = [root];
    const seen = new Set([root.id]);
    let exceedsGateLimit = false;
    for (let index = 0; index < queue.length; index++) {
      const gate = queue[index]!;
      if (!charge(1 + GATE_ARITY[gate.type])) break roots;
      for (let port = 0; port < GATE_ARITY[gate.type]; port++) {
        const driver = gates.get(incoming.get(`${gate.id}:${port}`)!.from);
        if (!driver || seen.has(driver.id)) continue;
        if (queue.length === limits.maxGates) {
          exceedsGateLimit = true;
          reasons.add('gate limit');
          continue;
        }
        seen.add(driver.id);
        queue.push(driver);
      }
    }

    for (let size = 1; size <= queue.length; size++) {
      if (!charge(1 + 3 * size)) break roots;
      candidates++;
      const selected = queue.slice(0, size);
      const gateIds = new Set(selected.map((gate) => gate.id));
      const connections = selected.flatMap((gate) => Array.from({ length: GATE_ARITY[gate.type] },
        (_, port) => incoming.get(`${gate.id}:${port}`)!));
      const boundarySize = new Set(connections.filter((conn) => !gateIds.has(conn.from)).map((conn) => conn.from)).size;
      if (boundarySize > limits.maxBoundaryInputs) {
        skippedForLimits++;
        reasons.add('boundary input limit');
        continue;
      }
      if (fragments.length === limits.maxFragments) {
        reasons.add('fragment limit');
        break roots;
      }
      // Bound signature work by rows times the size of the graph each row simulates.
      if (!charge((2 ** boundarySize + 1) * (size + connections.length + boundarySize + 1))) break roots;

      const built = buildFragment({
        sourceCircuitId: circuit.id,
        ...(circuit.name === undefined ? {} : { sourceCircuitName: circuit.name }),
        allSourceGates: selected,
        allSourceConnections: connections,
        gateIds,
        rootGateId: root.id,
        extractionMethod: size === 1 ? 'single-gate'
          : size === queue.length && !exceedsGateLimit ? 'full-cone' : 'partial-cone',
        ...(recoveryEvidence === undefined ? {} : { recoveryEvidence }),
      });
      if (!built.ok) return built;
      fragments.push(built.value);
    }
  }
  const truncationReasons = [...reasons];
  return {
    ok: true,
    value: {
      fragments,
      truncated: truncationReasons.length > 0,
      truncationReasons,
      candidatesConsidered: candidates,
      stepsUsed: steps,
      skippedForLimits,
    },
  };
}
