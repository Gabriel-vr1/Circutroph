import { MAX_TRUTH_TABLE_INPUTS, isRecord } from './runtime';
import { gateTopologicalOrder, simulateCircuit } from './simulate';
import { validateCircuit } from './validate';
import type { Counterexample } from './analysis';
import type { SynthesisCandidate, SynthesisObjective } from './synthesis-types';
import type { Circuit, EngineResult, NodeId, ValidationIssue } from './types';

/**
 * Candidate evaluation and ranking for Stage 3 synthesis.
 *
 * Pure and deterministic: nothing here mutates its arguments.
 */

// --- verifyAgainstObjective ---------------------------------------------------

/** Maximum number of mismatch counterexamples stored per verification. */
export const MAX_STORED_MISMATCHES = 16;

/** The part of a {@link SynthesisObjective} that defines required behaviour. */
export type ObjectiveBehaviour = Pick<SynthesisObjective, 'inputs' | 'outputs' | 'truthTable'>;

export interface ObjectiveVerification {
  /** True only if structurally valid, interface-compatible and free of mismatches. */
  readonly correct: boolean;
  readonly structurallyValid: boolean;
  /** Structural diagnostics, interface incompatibilities or objective defects. */
  readonly issues: readonly ValidationIssue[];
  /** Rows with at least one wrong output, capped at {@link MAX_STORED_MISMATCHES}. */
  readonly mismatches: readonly Counterexample[];
  /** Truth-table rows actually simulated (0 if verification stopped before simulation). */
  readonly rowsChecked: number;
}

function booleanMap(pairs: readonly (readonly [string, boolean])[]): Record<string, boolean> {
  const map: Record<string, boolean> = Object.create(null);
  for (const [key, value] of pairs) map[key] = value;
  return map;
}

function sameIdSet(declared: readonly string[], actual: readonly string[]): boolean {
  const expected = new Set(declared);
  if (expected.size !== declared.length) return false; // duplicates in the objective
  const found = new Set(actual);
  if (found.size !== expected.size) return false;
  for (const id of found) if (!expected.has(id)) return false;
  return true;
}

function ownBoolean(record: unknown, key: string): boolean | undefined {
  if (!isRecord(record) || !Object.hasOwn(record, key)) return undefined;
  const value = record[key];
  return typeof value === 'boolean' ? value : undefined;
}

/**
 * Verify a circuit against the complete truth table of a synthesis objective.
 *
 * Deviation from design.md: the design sketches `verifyAgainstObjective(candidate:
 * SynthesisCandidate, objective)`. This function takes the candidate's `Circuit`
 * instead, so that candidate construction (which needs verified metrics) can call
 * it without a circular dependency. Callers pass `candidate.circuit`.
 *
 * Behaviour:
 * 1. Structural validation first; an invalid circuit is never simulated.
 * 2. The circuit's input ids and output ids must equal the objective's as sets
 *    (declaration order is irrelevant); otherwise the result is incorrect with
 *    interface issues.
 * 3. The truth table must be complete (one distinct row per input combination);
 *    an incomplete table cannot certify correctness, so it is reported as an
 *    objective defect rather than passing vacuously.
 * 4. Every row is simulated and every required output compared with strict
 *    boolean equality (no coercion). All rows are checked even after a mismatch;
 *    at most {@link MAX_STORED_MISMATCHES} counterexamples are stored, while
 *    `rowsChecked` still counts every row.
 *
 * This is a direct implementation rather than a wrapper over
 * `analyzeAgainstSpec`, which stores unbounded counterexamples, coerces absent
 * values to `false`, and snapshots recovery evidence on failure.
 */
export function verifyAgainstObjective(
  circuit: Circuit,
  objective: ObjectiveBehaviour,
): ObjectiveVerification {
  const structural = validateCircuit(circuit);
  if (!structural.valid) {
    return {
      correct: false,
      structurallyValid: false,
      issues: structural.issues,
      mismatches: [],
      rowsChecked: 0,
    };
  }

  const fail = (issues: readonly ValidationIssue[]): ObjectiveVerification => ({
    correct: false,
    structurallyValid: true,
    issues,
    mismatches: [],
    rowsChecked: 0,
  });

  const objectiveInputs: readonly string[] = Array.isArray(objective?.inputs) ? objective.inputs : [];
  const objectiveOutputs: readonly string[] = Array.isArray(objective?.outputs) ? objective.outputs : [];
  const rows = Array.isArray(objective?.truthTable) ? objective.truthTable : null;

  const interfaceIssues: ValidationIssue[] = [];
  if (!sameIdSet(objectiveInputs, circuit.inputs.map((input) => input.id))) {
    interfaceIssues.push({
      code: 'invalid-input',
      message: 'objective inputs do not match circuit inputs (as sets of identifiers)',
      subject: 'inputs',
    });
  }
  if (!sameIdSet(objectiveOutputs, circuit.outputs.map((output) => output.id))) {
    interfaceIssues.push({
      code: 'invalid-output',
      message: 'objective outputs do not match circuit outputs (as sets of identifiers)',
      subject: 'outputs',
    });
  }
  if (interfaceIssues.length > 0) return fail(interfaceIssues);

  // Objective completeness: an incomplete table must not certify a circuit.
  if (rows === null || objectiveInputs.length > MAX_TRUTH_TABLE_INPUTS ||
      rows.length !== 2 ** objectiveInputs.length) {
    return fail([{
      code: 'invalid-input',
      message: `objective truth table must be an array of exactly 2^${objectiveInputs.length} rows (at most ${MAX_TRUTH_TABLE_INPUTS} inputs)`,
      subject: 'truthTable',
    }]);
  }

  // Validate every row's data and coverage before simulating anything.
  const seenVectors = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const subject = `truthTable[${index}]`;
    const bits: string[] = [];
    let wellFormed = isRecord(row);
    for (const id of objectiveInputs) {
      const value = wellFormed ? ownBoolean(row.inputs, id) : undefined;
      if (value === undefined) wellFormed = false;
      else bits.push(value ? '1' : '0');
    }
    for (const id of objectiveOutputs) {
      if (!wellFormed || ownBoolean(row.outputs, id) === undefined) wellFormed = false;
    }
    if (!wellFormed) {
      return fail([{
        code: 'invalid-input',
        message: `${subject} must define a boolean value for every declared input and output`,
        subject,
      }]);
    }
    const vector = bits.join('');
    if (seenVectors.has(vector)) {
      return fail([{
        code: 'invalid-input',
        message: `${subject} duplicates the input vector ${vector}`,
        subject,
      }]);
    }
    seenVectors.add(vector);
  }

  const mismatches: Counterexample[] = [];
  let mismatchRows = 0;
  let rowsChecked = 0;
  for (const row of rows) {
    const assignment: Record<string, boolean> = Object.create(null);
    for (const id of objectiveInputs) assignment[id] = ownBoolean(row.inputs, id) === true;

    const simulated = simulateCircuit(circuit, assignment);
    if (!simulated.ok) {
      // Defensive: structure was validated and the assignment is exact.
      return {
        correct: false,
        structurallyValid: false,
        issues: simulated.issues,
        mismatches,
        rowsChecked,
      };
    }
    rowsChecked++;

    const mismatchedOutputs: string[] = [];
    const expectedPairs: (readonly [string, boolean])[] = [];
    const actualPairs: (readonly [string, boolean])[] = [];
    for (const id of objectiveOutputs) {
      const expected = ownBoolean(row.outputs, id) as boolean;
      const actual: unknown = Object.hasOwn(simulated.value.values, id)
        ? simulated.value.values[id]
        : undefined;
      expectedPairs.push([id, expected]);
      // A missing or non-boolean actual value is a mismatch, never coerced.
      if (actual !== expected) mismatchedOutputs.push(id);
      actualPairs.push([id, actual === true]);
    }
    if (mismatchedOutputs.length > 0) {
      mismatchRows++;
      if (mismatches.length < MAX_STORED_MISMATCHES) {
        mismatches.push({
          inputs: booleanMap(objectiveInputs.map((id) => [id, assignment[id] === true] as const)),
          expected: booleanMap(expectedPairs),
          actual: booleanMap(actualPairs),
          mismatchedOutputs,
        });
      }
    }
  }

  return {
    correct: mismatchRows === 0,
    structurallyValid: true,
    issues: [],
    mismatches,
    rowsChecked,
  };
}

// --- calculateMetrics ---------------------------------------------------------

export interface CircuitMetrics {
  /** Expanded primitive gate count: every gate in the circuit, reachable or not. */
  readonly gateCount: number;
  /**
   * Combinational depth: the longest path, counted in gates, from a primary
   * input to an output source. Outputs tapping primary inputs have depth 0.
   * Gates that do not feed any output never contribute.
   */
  readonly depth: number;
  /** Gates with a transitive path to at least one output. */
  readonly reachableGateCount: number;
}

/**
 * Compute gate count, combinational depth and reachable gate count.
 *
 * The circuit must be structurally valid; otherwise the validator's issues are
 * returned and nothing is computed. Depth is a dynamic program over the
 * topological gate order: an input has level 0 and a gate has level
 * 1 + the maximum level of the sources driving its ports. The depth is the
 * maximum level over output sources. The circuit is never mutated.
 */
export function calculateMetrics(circuit: Circuit): EngineResult<CircuitMetrics> {
  const structural = validateCircuit(circuit);
  if (!structural.valid) return { ok: false, issues: structural.issues };

  const order = gateTopologicalOrder(circuit);
  if (order === null) {
    // Defensive: the validator should have caught this.
    return {
      ok: false,
      issues: [{ code: 'circular-dependency', message: 'circuit contains a dependency cycle' }],
    };
  }

  // Driving sources per gate, from the (validated, single-driver) connections.
  const sourcesOf = new Map<NodeId, NodeId[]>();
  for (const connection of circuit.connections) {
    const list = sourcesOf.get(connection.to.gateId) ?? [];
    list.push(connection.from);
    sourcesOf.set(connection.to.gateId, list);
  }

  // Forward pass: level of every node (inputs are 0).
  const level = new Map<NodeId, number>();
  for (const input of circuit.inputs) level.set(input.id, 0);
  for (const gate of order) {
    let deepest = 0;
    for (const source of sourcesOf.get(gate.id) ?? []) {
      deepest = Math.max(deepest, level.get(source) ?? 0);
    }
    level.set(gate.id, deepest + 1);
  }

  let depth = 0;
  for (const output of circuit.outputs) {
    depth = Math.max(depth, level.get(output.source) ?? 0);
  }

  // Backward pass: mark gates with a transitive path to an output.
  const gateIds = new Set<NodeId>(circuit.gates.map((gate) => gate.id));
  const reachable = new Set<NodeId>();
  const pending: NodeId[] = [];
  for (const output of circuit.outputs) pending.push(output.source);
  while (pending.length > 0) {
    const id = pending.pop() as NodeId;
    if (!gateIds.has(id) || reachable.has(id)) continue;
    reachable.add(id);
    for (const source of sourcesOf.get(id) ?? []) pending.push(source);
  }

  return {
    ok: true,
    value: { gateCount: circuit.gates.length, depth, reachableGateCount: reachable.size },
  };
}

// --- rankCandidates -----------------------------------------------------------

/**
 * Stable textual form of a circuit, used only as the final ranking tiebreak.
 * Built from the circuit id and its gates, connections and outputs in their
 * declared order, so equal circuits always produce equal text.
 */
function circuitText(circuit: Circuit): string {
  return JSON.stringify([
    circuit.id,
    circuit.inputs.map((input) => input.id),
    circuit.gates.map((gate) => [gate.id, gate.type]),
    circuit.connections.map((c) => [c.from, c.to.gateId, c.to.port]),
    circuit.outputs.map((output) => [output.id, output.source]),
  ]);
}

/** Code-unit string comparison: locale-independent and therefore deterministic. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Rank candidates that have ALREADY been verified correct. Returns a new array;
 * the input array and its candidates are never mutated.
 *
 * This function does not check correctness: `SynthesisCandidate` carries no
 * correctness flag, so a caller holding unverified candidates must use
 * {@link rankVerifiedCandidates}, which excludes incorrect ones before ranking.
 *
 * Ordering criteria, applied in this order (smaller ranks first):
 * 1. fewer expanded primitive gates (`gateCount`);
 * 2. lower combinational `depth`;
 * 3. lower `searchEffort` (earlier discovery);
 * 4. final deterministic tiebreak: the lexicographic order of the candidate
 *    circuit's stable text (id, inputs, gates, connections, outputs).
 *
 * Candidates equal under all four criteria keep their relative input order
 * (stable sort), so the result depends on the input order only for candidates
 * that are indistinguishable by these criteria.
 *
 * Recovered material is never rewarded: the number or size of fragment
 * instances plays no part in the ordering.
 */
export function rankCandidates(
  candidates: readonly SynthesisCandidate[],
): readonly SynthesisCandidate[] {
  const keyed = candidates.map((candidate) => ({ candidate, text: circuitText(candidate.circuit) }));
  // Array.prototype.sort is stable (ES2019), which gives the documented tie semantics.
  keyed.sort((a, b) =>
    (a.candidate.gateCount - b.candidate.gateCount) ||
    (a.candidate.depth - b.candidate.depth) ||
    (a.candidate.searchEffort - b.candidate.searchEffort) ||
    compareText(a.text, b.text),
  );
  return keyed.map((entry) => entry.candidate);
}

export interface RankedCandidates {
  /** Verified-correct candidates, ordered by {@link rankCandidates}. */
  readonly ranked: readonly SynthesisCandidate[];
  /** Number of input candidates excluded (incorrect, invalid or misreported). */
  readonly rejected: number;
}

/**
 * Verify every candidate against the objective, drop the ones that fail, and
 * rank the rest with {@link rankCandidates}.
 *
 * A candidate is rejected (counted in `rejected`, absent from `ranked`) when:
 * - `verifyAgainstObjective(candidate.circuit, objective)` is not `correct`
 *   (structurally invalid, interface mismatch, or any truth-table mismatch); or
 * - `calculateMetrics` fails, or its `gateCount` or `depth` differs from the
 *   values the candidate reports.
 *
 * Because incorrect candidates are excluded before ranking, an incorrect
 * candidate can never outrank a correct one, whatever its reported metrics.
 * Inputs are never mutated.
 */
export function rankVerifiedCandidates(
  candidates: readonly SynthesisCandidate[],
  objective: ObjectiveBehaviour,
): RankedCandidates {
  const accepted: SynthesisCandidate[] = [];
  for (const candidate of candidates) {
    if (!verifyAgainstObjective(candidate.circuit, objective).correct) continue;
    const metrics = calculateMetrics(candidate.circuit);
    if (!metrics.ok) continue;
    if (metrics.value.gateCount !== candidate.gateCount || metrics.value.depth !== candidate.depth) continue;
    accepted.push(candidate);
  }
  return { ranked: rankCandidates(accepted), rejected: candidates.length - accepted.length };
}
