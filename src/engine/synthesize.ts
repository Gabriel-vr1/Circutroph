/**
 * Stage 3 synthesis entry points.
 *
 * Layout (kept stable so later tasks can extend this file):
 *   1. Limits and constants
 *   2. Objective validation (`validateObjective`)
 *   3. Execution (`executeSynthesis`) and the public `synthesize` function
 */

import { rankVerifiedCandidates } from './evaluate';
import { FragmentLibrary } from './library';
import { isRecord, MAX_TRUTH_TABLE_INPUTS } from './runtime';
import { runSearch } from './search';
import { validateSpec } from './spec';
import { TraceBuilder } from './trace';
import type {
  RecoveryRequirement,
  SynthesisCandidate,
  SynthesisObjective,
  SynthesisOutcome,
  SynthesisResult,
} from './synthesis-types';
import type { ValidationIssue, ValidationResult } from './types';

// ---------------------------------------------------------------------------
// 1. Limits and constants
// ---------------------------------------------------------------------------

/** Upper cap for `maxGates`: largest accepted expanded primitive gate count. */
export const MAX_SYNTHESIS_GATES = 16;
/** Upper cap for `maxDepth`: largest accepted combinational depth bound. */
export const MAX_SYNTHESIS_DEPTH = 16;
/** Upper cap for `searchBudget`: largest accepted number of expanded gates. */
export const MAX_SEARCH_BUDGET = 100_000;

/** Accepted synthesis modes. */
export const SYNTHESIS_MODES: readonly string[] = ['recovery-dependent', 'primitive-only'];

/** Supported search policies; the first is the default when `searchPolicy` is omitted. */
export const SEARCH_POLICIES: readonly string[] = ['bounded-optimisation', 'first-verified'];

// ---------------------------------------------------------------------------
// 2. Objective validation
// ---------------------------------------------------------------------------

/** Outcome of `validateObjective`; `valid` is true exactly when `issues` is empty. */
export type ObjectiveValidation = ValidationResult;

/** Read an own data property; inherited properties (e.g. via `__proto__`) are ignored. */
function readOwn(source: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(source, key) ? source[key] : undefined;
}

/**
 * Validate a numeric bound: a positive safe integer no larger than `cap`.
 * No coercion is applied; strings, floats, NaN, and Infinity are rejected.
 */
function checkBound(value: unknown, field: string, cap: number, issues: ValidationIssue[]): void {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    issues.push({
      code: 'invalid-input',
      message: `objective.${field} must be a positive safe integer`,
      subject: field,
    });
  } else if (value > cap) {
    issues.push({
      code: 'invalid-input',
      message: `objective.${field} must be at most ${cap}`,
      subject: field,
    });
  }
}

function validateObjectiveUnsafe(objective: unknown): ObjectiveValidation {
  if (!isRecord(objective)) {
    return {
      valid: false,
      issues: [{ code: 'invalid-input', message: 'objective must be an object' }],
    };
  }

  const issues: ValidationIssue[] = [];
  const inputs = readOwn(objective, 'inputs');
  const outputs = readOwn(objective, 'outputs');
  const table = readOwn(objective, 'truthTable');

  // Structure of the Boolean interface.
  if (!Array.isArray(inputs)) {
    issues.push({ code: 'invalid-input', message: 'objective.inputs must be an array', subject: 'inputs' });
  }
  if (!Array.isArray(outputs)) {
    issues.push({ code: 'invalid-output', message: 'objective.outputs must be an array', subject: 'outputs' });
  } else if (outputs.length === 0) {
    issues.push({
      code: 'invalid-output',
      message: 'objective.outputs must declare at least one output',
      subject: 'outputs',
    });
  }
  if (!Array.isArray(table)) {
    issues.push({ code: 'invalid-input', message: 'objective.truthTable must be an array of rows', subject: 'truthTable' });
  }

  const inputsTooMany = Array.isArray(inputs) && inputs.length > MAX_TRUTH_TABLE_INPUTS;
  if (inputsTooMany) {
    issues.push({
      code: 'invalid-input',
      message: `objective.inputs supports at most ${MAX_TRUTH_TABLE_INPUTS} inputs`,
      subject: 'inputs',
    });
  }

  // Identifier, duplicate, row-count, and row-shape checks are delegated to
  // validateSpec. Inputs and outputs live in separate namespaces there (a
  // truth-table row keeps them in separate records), so validateSpec accepts an
  // input and an output sharing a name. Synthesis cannot: circuit node ids and
  // output ids are disjoint and outputs are never renamed, so that case is
  // rejected separately below. The spec is built only from own properties so
  // inherited values never leak in.
  if (Array.isArray(inputs) && Array.isArray(outputs) && Array.isArray(table) && !inputsTooMany) {
    const expectedRows = 2 ** inputs.length;
    const rowCountMatches = table.length === expectedRows;
    // Rows are only walked when the count is right, so an oversized table is
    // never iterated. When the count is wrong the table is left out of the spec
    // and the mismatch is reported here.
    const spec = rowCountMatches
      ? {
          id: 'objective',
          inputs: [...inputs],
          outputs: [...outputs],
          truthTable: (table as unknown[]).map((row) =>
            isRecord(row) ? { inputs: readOwn(row, 'inputs'), outputs: readOwn(row, 'outputs') } : row,
          ),
        }
      : { id: 'objective', inputs: [...inputs], outputs: [...outputs] };
    for (const issue of validateSpec(spec).issues) {
      issues.push({ ...issue, message: issue.message.replace(/\bspec\./g, 'objective.') });
    }
    if (!rowCountMatches) {
      issues.push({
        code: 'invalid-input',
        message: `objective.truthTable has ${table.length} rows, expected ${expectedRows} (2^${inputs.length})`,
        subject: 'truthTable',
      });
    }
  }

  // An output named like an input can never be assembled into a circuit.
  if (Array.isArray(inputs) && Array.isArray(outputs)) {
    const inputIds = new Set<unknown>(inputs);
    (outputs as unknown[]).forEach((id, index) => {
      if (typeof id === 'string' && inputIds.has(id)) {
        const subject = `outputs[${index}]`;
        issues.push({
          code: 'duplicate-identifier',
          message: `${subject} '${id}' has the same id as an input; circuit node ids and output ids must be disjoint, so this objective cannot be assembled`,
          subject,
        });
      }
    });
  }

  checkBound(readOwn(objective, 'maxGates'), 'maxGates', MAX_SYNTHESIS_GATES, issues);
  checkBound(readOwn(objective, 'maxDepth'), 'maxDepth', MAX_SYNTHESIS_DEPTH, issues);
  checkBound(readOwn(objective, 'searchBudget'), 'searchBudget', MAX_SEARCH_BUDGET, issues);

  if (!(readOwn(objective, 'library') instanceof FragmentLibrary)) {
    issues.push({
      code: 'invalid-input',
      message: 'objective.library must be a FragmentLibrary instance',
      subject: 'library',
    });
  }

  const policy = readOwn(objective, 'searchPolicy');
  if (policy !== undefined && (typeof policy !== 'string' || !SEARCH_POLICIES.includes(policy))) {
    issues.push({
      code: 'invalid-input',
      message: `objective.searchPolicy must be one of: ${SEARCH_POLICIES.join(', ')}`,
      subject: 'searchPolicy',
    });
  }

  const mode = readOwn(objective, 'mode');
  if (typeof mode !== 'string' || !SYNTHESIS_MODES.includes(mode)) {
    issues.push({
      code: 'invalid-input',
      message: `objective.mode must be one of: ${SYNTHESIS_MODES.join(', ')}`,
      subject: 'mode',
    });
  }

  return { valid: issues.length === 0, issues };
}

/**
 * Validate an untrusted synthesis objective without throwing.
 *
 * Reads only own properties, performs no type coercion, and never walks a
 * truth table whose row count is wrong. All problems are reported together.
 */
export function validateObjective(objective: unknown): ObjectiveValidation {
  try {
    return validateObjectiveUnsafe(objective);
  } catch {
    // Hostile input (throwing getters or proxies) must not escape as an exception.
    return {
      valid: false,
      issues: [{ code: 'invalid-input', message: 'objective could not be read safely' }],
    };
  }
}

// ---------------------------------------------------------------------------
// 3. Execution and the public entry point
// ---------------------------------------------------------------------------

/** Message of an unknown thrown value, without ever throwing itself. */
function errorMessage(error: unknown): string {
  return error instanceof Error && typeof error.message === 'string' ? error.message : 'unknown error';
}

/**
 * Result for an objective that was rejected (or could not be processed):
 * outcome `invalid`, the issues, a trace with one `objective-rejected` entry,
 * zeroed statistics, recovery requirement `not-required`, and no circuit.
 */
function invalidResult(issues: readonly ValidationIssue[]): SynthesisResult {
  const trace = new TraceBuilder();
  trace.add({ type: 'objective-rejected', issues });
  return {
    outcome: 'invalid',
    recoveryRequirement: 'not-required',
    candidates: [],
    trace: trace.build('invalid'),
    statistics: trace.getStatistics({ searchBudget: 0, searchEffortExpended: 0 }),
    issues,
  };
}

/** True when the candidate has an instance that is present in the circuit and feeds an output. */
function usesRecoveredMaterial(candidate: SynthesisCandidate): boolean {
  const gateIds = new Set<string>(candidate.circuit.gates.map((gate) => gate.id));
  return candidate.fragmentInstances.some(
    (instance) => instance.contributesToOutputs.length > 0 && gateIds.has(instance.outputSignal),
  );
}

/**
 * Run synthesis for an objective that has already passed `validateObjective`.
 * Exported for tests; callers should normally use {@link synthesize}.
 *
 * Steps:
 * 1. Record `objective-accepted` and run the bounded search (`runSearch`),
 *    which records its own trace entries and reports the effort it spent.
 * 2. Do not trust the search: every returned candidate is verified again
 *    against the full truth table (`verifyAgainstObjective`), its reported
 *    gate count and depth are recomputed (`calculateMetrics`) and compared,
 *    and the objective's `maxGates` / `maxDepth` are re-checked. This is done
 *    by `rankVerifiedCandidates`, which also ranks the survivors by gate
 *    count, depth, discovery effort and circuit text. Candidates that fail
 *    are dropped and recorded as `functional-rejection` trace entries; they
 *    are not counted as `candidate-evaluated` again.
 * 3. In `recovery-dependent` mode, only candidates with at least one fragment
 *    instance that is present in the circuit and contributes to an output are
 *    kept. Primitive-only candidates are dropped.
 *
 * Outcome:
 * - `success`: at least one verified (and, if required, recovery-using) candidate.
 * - `budget-exhausted`: no such candidate and the search ended by
 *   `budget-exhausted` or `candidate-limit` (a hard search cap).
 * - `unsuccessful`: otherwise (`exhausted-search-space`, `recovery-unmet`, or
 *   a search success that did not survive verification).
 *
 * `recoveryRequirement` is `not-required` in primitive-only mode; in
 * recovery-dependent mode it is `satisfied` on success and `unmet` otherwise.
 *
 * Deliberately NOT implemented: the optional fallback of requirement 4.6
 * (switching to primitive-only synthesis when recovery-dependent synthesis
 * finds nothing). A recovery-dependent run never returns a circuit without
 * functional recovered material, so a result can never be mistaken for
 * recovery-dependent success. `recoveryRequirement: 'unmet'` reports the
 * limitation instead; a caller may re-run in `primitive-only` mode.
 *
 * `result.circuit` is the rank-1 candidate's circuit and is omitted when there
 * is no candidate. `statistics.searchEffortExpended` equals the search effort.
 * The objective and its library are never modified.
 */
export function executeSynthesis(objective: SynthesisObjective): SynthesisResult {
  const trace = new TraceBuilder();
  trace.add({ type: 'objective-accepted' });
  const recoveryMode = objective.mode === 'recovery-dependent';
  const { searchBudget } = objective;

  const search = runSearch(objective, trace);

  const reported: SynthesisCandidate[] = search.candidates.map((candidate) => ({
    circuit: candidate.circuit,
    gateCount: candidate.gateCount,
    depth: candidate.depth,
    fragmentInstances: candidate.fragmentInstances,
    searchEffort: candidate.searchEffort,
  }));

  // Independent verification and ranking (same object identities are returned).
  const verified = rankVerifiedCandidates(reported, objective).ranked;
  const verifiedSet = new Set<SynthesisCandidate>(verified);
  for (const candidate of reported) {
    if (!verifiedSet.has(candidate)) trace.add({ type: 'functional-rejection', mismatchedOutputs: 'reverification-failed' });
  }

  const accepted: SynthesisCandidate[] = [];
  for (const candidate of verified) {
    if (candidate.gateCount > objective.maxGates || candidate.depth > objective.maxDepth) {
      trace.add({
        type: 'functional-rejection',
        mismatchedOutputs: candidate.gateCount > objective.maxGates ? 'exceeds-maxGates' : 'exceeds-maxDepth',
      });
    } else if (recoveryMode && !usesRecoveredMaterial(candidate)) {
      trace.add({ type: 'functional-rejection', mismatchedOutputs: 'recovered-material-required' });
    } else {
      accepted.push(candidate);
    }
  }

  const best = accepted[0];
  let outcome: SynthesisOutcome;
  let terminationReason: string;
  if (best !== undefined) {
    outcome = 'success';
    const recovered = best.fragmentInstances.map((instance) => instance.fragmentId);
    terminationReason =
      `success: ${accepted.length} verified candidate(s); best has ${best.gateCount} gate(s) and depth ${best.depth}` +
      `${recovered.length > 0 ? ` using recovered fragment(s) ${recovered.join(', ')}` : ''}; ` +
      `effort ${search.effort} of ${searchBudget}`;
  } else if (search.termination === 'budget-exhausted') {
    outcome = 'budget-exhausted';
    terminationReason = `budget-exhausted after effort ${search.effort} of ${searchBudget}`;
  } else if (search.termination === 'candidate-limit') {
    outcome = 'budget-exhausted';
    terminationReason =
      `candidate-limit: a search cap was reached after effort ${search.effort} of ${searchBudget}; ` +
      'no verified candidate found';
  } else if (search.termination === 'exhausted-search-space') {
    outcome = 'unsuccessful';
    terminationReason =
      `exhausted-search-space within maxGates=${objective.maxGates}, maxDepth=${objective.maxDepth}` +
      `${search.truncated ? ' (search was truncated by a hard cap)' : ''}; ` +
      'this is not proof that no solution exists';
  } else if (search.termination === 'recovery-unmet' || recoveryMode) {
    outcome = 'unsuccessful';
    let detail: string;
    if (!search.recoveryMaterialAvailable) detail = 'the fragment library offers no usable recovered fragment';
    else if (search.primitiveOnlySolutionSeen) {
      detail = 'a correct primitive-only circuit exists but is not returned in recovery-dependent mode';
    } else detail = 'no correct circuit with functional recovered material was found';
    // Bounded result: state the bounds so the reason is never read as a proof of impossibility.
    terminationReason =
      `recovery-unmet: ${detail} (within maxGates=${objective.maxGates}, maxDepth=${objective.maxDepth}, ` +
      `searchBudget=${searchBudget}; a bounded search result, not proof that no recovery-using circuit exists)`;
  } else {
    outcome = 'unsuccessful';
    terminationReason = 'unverified: the search reported success but no candidate passed verification';
  }

  trace.add({ type: 'search-complete', candidatesFound: accepted.length });
  if (best !== undefined) trace.add({ type: 'success', gateCount: best.gateCount, depth: best.depth });
  if (search.termination === 'budget-exhausted' && outcome === 'budget-exhausted') {
    trace.add({ type: 'budget-exhausted', effort: search.effort });
  }

  let recoveryRequirement: RecoveryRequirement = 'not-required';
  if (recoveryMode) recoveryRequirement = outcome === 'success' ? 'satisfied' : 'unmet';

  return {
    outcome,
    recoveryRequirement,
    ...(best !== undefined ? { circuit: best.circuit } : {}),
    candidates: accepted,
    trace: trace.build(terminationReason),
    statistics: trace.getStatistics({ searchBudget, searchEffortExpended: search.effort }),
    searchAccounting: search.accounting,
    searchStop: search.stop,
  };
}

/**
 * Synthesize a circuit for an untrusted objective. Never throws.
 *
 * The objective is checked with {@link validateObjective} first. A rejected
 * objective yields outcome `invalid`, the validation issues, a trace holding a
 * single `objective-rejected` entry, zeroed statistics, recovery requirement
 * `not-required` and no circuit; no search runs. A valid objective is passed
 * to {@link executeSynthesis}. If that throws unexpectedly, the failure is not
 * hidden as an ordinary outcome: it is reported as an `invalid` result whose
 * single issue (`invalid-input`) message starts with `internal error:`.
 */
export function synthesize(objective: unknown): SynthesisResult {
  const validation = validateObjective(objective);
  if (!validation.valid) return invalidResult(validation.issues);
  try {
    return executeSynthesis(objective as SynthesisObjective);
  } catch (error) {
    return invalidResult([{ code: 'invalid-input', message: `internal error: ${errorMessage(error)}` }]);
  }
}
