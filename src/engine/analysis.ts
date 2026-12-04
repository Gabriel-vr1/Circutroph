import { cloneJson, snapshotCircuit } from './snapshot';
import { MAX_TRUTH_TABLE_INPUTS, isRecord } from './runtime';
import { simulateCircuit } from './simulate';
import { validateCircuit } from './validate';
import { validateSpec } from './spec';
import type { Circuit, CircuitSpec, EngineResult, ValidationIssue } from './types';

/**
 * Functional failure analysis: compares a structurally valid circuit
 * against an independent engineering specification. Structural invalidity,
 * specification invalidity, interface incompatibility, missing
 * specifications, contextual rejection and functional failure are distinct
 * outcomes. A contextually rejected circuit that is functionally correct
 * still reports its verdict.
 */

export type AnalysisOutcome =
  | 'structurally-invalid'
  | 'spec-invalid'
  | 'interface-incompatible'
  | 'missing-specification'
  | 'invalid-rejection'
  | 'functionally-incorrect'
  | 'functionally-correct'
  | 'contextually-rejected';

export interface ContextualRejection {
  readonly reason: string;
}

export type FunctionalVerdict = 'correct' | 'incorrect';

export interface Counterexample {
  readonly inputs: Readonly<Record<string, boolean>>;
  readonly expected: Readonly<Record<string, boolean>>;
  readonly actual: Readonly<Record<string, boolean>>;
  readonly mismatchedOutputs: readonly string[];
}

export interface OutputStatistic {
  readonly outputId: string;
  readonly mismatchCount: number;
  readonly rowCount: number;
}

export interface FailureAnalysis {
  readonly analysisId: string;
  readonly circuitId: string;
  readonly specId: string;
  readonly outcome: AnalysisOutcome;
  readonly issues: readonly ValidationIssue[];
  readonly rowsCompared: number;
  readonly counterexamples: readonly Counterexample[];
  readonly outputStatistics: readonly OutputStatistic[];
  readonly matchedOutputs: readonly string[];
  readonly mismatchCount: number;
  readonly functionalVerdict: FunctionalVerdict | null;
  readonly rejectionReason?: string;
}

function booleanMap(pairs: readonly (readonly [string, boolean])[]): Record<string, boolean> {
  const map: Record<string, boolean> = Object.create(null);
  for (const [key, value] of pairs) map[key] = value;
  return map;
}

function setOf(ids: readonly string[]): Set<string> {
  const set = new Set<string>();
  for (const id of ids) set.add(id);
  return set;
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

function readBoolean(record: Readonly<Record<string, boolean>> | undefined, key: string): boolean | undefined {
  if (!isRecord(record)) return undefined;
  return Object.hasOwn(record, key) && typeof record[key] === 'boolean' ? record[key] : undefined;
}

export function analyzeAgainstSpec(
  circuit: Circuit,
  spec: CircuitSpec,
  options: { readonly rejection?: ContextualRejection } = {},
): FailureAnalysis {
  const circuitId = typeof circuit?.id === 'string' ? circuit.id : '<unknown-circuit>';
  const specId = typeof spec?.id === 'string' ? spec.id : '<unknown-spec>';
  const analysisId = `an_${circuitId}_${specId}`;

  const structural = validateCircuit(circuit);
  if (!structural.valid) {
    return {
      analysisId,
      circuitId,
      specId,
      outcome: 'structurally-invalid',
      issues: structural.issues,
      rowsCompared: 0,
      counterexamples: [],
      outputStatistics: [],
      matchedOutputs: [],
      mismatchCount: 0,
      functionalVerdict: null,
    };
  }

  const specValidation = validateSpec(spec);
  if (!specValidation.valid) {
    return {
      analysisId,
      circuitId,
      specId,
      outcome: 'spec-invalid',
      issues: specValidation.issues,
      rowsCompared: 0,
      counterexamples: [],
      outputStatistics: [],
      matchedOutputs: [],
      mismatchCount: 0,
      functionalVerdict: null,
    };
  }

  const rejection = options?.rejection;
  if (!isRecord(options) || (rejection !== undefined &&
      (!isRecord(rejection) || !Object.hasOwn(rejection, 'reason') ||
        typeof rejection.reason !== 'string' || rejection.reason.trim() === ''))) {
    return {
      analysisId,
      circuitId,
      specId,
      outcome: 'invalid-rejection',
      issues: [{ code: 'invalid-input', message: 'contextual rejection requires a nonempty reason', subject: 'rejection.reason' }],
      rowsCompared: 0,
      counterexamples: [],
      outputStatistics: [],
      matchedOutputs: [],
      mismatchCount: 0,
      functionalVerdict: null,
    };
  }

  // Interface compatibility: identity-based, declaration-order independent.
  const circuitInputs = setOf(circuit.inputs.map((input) => input.id));
  const specInputs = setOf(spec.inputs);
  const circuitOutputs = setOf(circuit.outputs.map((output) => output.id));
  const specOutputs = setOf(spec.outputs);
  const interfaceIssues: ValidationIssue[] = [];
  if (!setsEqual(circuitInputs, specInputs)) {
    interfaceIssues.push({
      code: 'invalid-input',
      message: 'spec inputs do not match circuit inputs (as sets of identifiers)',
      subject: 'inputs',
    });
  }
  if (!setsEqual(circuitOutputs, specOutputs)) {
    interfaceIssues.push({
      code: 'invalid-output',
      message: 'spec outputs do not match circuit outputs (as sets of identifiers)',
      subject: 'outputs',
    });
  }
  if (interfaceIssues.length > 0) {
    return {
      analysisId,
      circuitId,
      specId,
      outcome: 'interface-incompatible',
      issues: interfaceIssues,
      rowsCompared: 0,
      counterexamples: [],
      outputStatistics: [],
      matchedOutputs: [],
      mismatchCount: 0,
      functionalVerdict: null,
    };
  }

  if (spec.truthTable === undefined && rejection === undefined) {
    return {
      analysisId,
      circuitId,
      specId,
      outcome: 'missing-specification',
      issues: [{ code: 'invalid-input', message: 'spec declares no truth table; functional behaviour is undefined', subject: 'truthTable' }],
      rowsCompared: 0,
      counterexamples: [],
      outputStatistics: [],
      matchedOutputs: [],
      mismatchCount: 0,
      functionalVerdict: null,
    };
  }

  // Exhaustive comparison across the specification's rows.
  const rows = spec.truthTable ?? [];
  const counterexamples: Counterexample[] = [];
  const mismatchTotals = new Map<string, number>();
  for (const outputId of spec.outputs) mismatchTotals.set(outputId, 0);

  for (const [index, row] of rows.entries()) {
    const assignment: Record<string, boolean> = Object.create(null);
    for (const id of spec.inputs) {
      const value = readBoolean(row.inputs, id);
      assignment[id] = value === true;
    }
    const simulated = simulateCircuit(circuit, assignment);
    if (!simulated.ok) {
      // Defensive: structure was validated; refuse to guess.
      return {
        analysisId,
        circuitId,
        specId,
        outcome: 'structurally-invalid',
        issues: simulated.issues,
        rowsCompared: index,
        counterexamples,
        outputStatistics: [],
        matchedOutputs: [],
        mismatchCount: 0,
        functionalVerdict: null,
      };
    }
    const mismatchedOutputs: string[] = [];
    for (const outputId of spec.outputs) {
      const expected = readBoolean(row.outputs, outputId);
      const actual = simulated.value.values[outputId];
      if (expected !== undefined && expected !== actual) {
        mismatchedOutputs.push(outputId);
        mismatchTotals.set(outputId, (mismatchTotals.get(outputId) ?? 0) + 1);
      }
    }
    if (mismatchedOutputs.length > 0) {
      const expectedPairs: (readonly [string, boolean])[] = [];
      const actualPairs: (readonly [string, boolean])[] = [];
      for (const outputId of spec.outputs) {
        const expected = readBoolean(row.outputs, outputId);
        if (expected !== undefined) expectedPairs.push([outputId, expected]);
        actualPairs.push([outputId, simulated.value.values[outputId] === true]);
      }
      const inputPairs: (readonly [string, boolean])[] = spec.inputs.map((id) => [id, assignment[id] === true]);
      counterexamples.push({
        inputs: booleanMap(inputPairs),
        expected: booleanMap(expectedPairs),
        actual: booleanMap(actualPairs),
        mismatchedOutputs,
      });
    }
  }

  const mismatchCount = [...mismatchTotals.values()].reduce((sum, count) => sum + count, 0);
  const verdict: FunctionalVerdict | null = rows.length === 0 ? null : mismatchCount === 0 ? 'correct' : 'incorrect';
  const outputStatistics: OutputStatistic[] = (rows.length > 0 ? spec.outputs : []).map((outputId) => ({
    outputId,
    mismatchCount: mismatchTotals.get(outputId) ?? 0,
    rowCount: rows.length,
  }));
  const matchedOutputs = outputStatistics.filter(({ mismatchCount }) => mismatchCount === 0).map(({ outputId }) => outputId);

  const analysis: FailureAnalysis = {
    analysisId,
    circuitId,
    specId,
    outcome: rejection !== undefined ? 'contextually-rejected' : verdict === 'correct' ? 'functionally-correct' : 'functionally-incorrect',
    issues: [],
    rowsCompared: rows.length,
    counterexamples,
    outputStatistics,
    matchedOutputs,
    mismatchCount,
    functionalVerdict: verdict,
    ...(rejection !== undefined ? { rejectionReason: rejection.reason } : {}),
  };
  if (rejection !== undefined || mismatchCount > 0) {
    const sourceCircuit = snapshotCircuit(circuit);
    const specification = {
      id: spec.id,
      ...(spec.targetCircuitId === undefined ? {} : { targetCircuitId: spec.targetCircuitId }),
      ...(spec.name === undefined ? {} : { name: spec.name }),
      ...(spec.description === undefined ? {} : { description: spec.description }),
      inputs: [...spec.inputs],
      outputs: [...spec.outputs],
      ...(spec.truthTable === undefined ? {} : { truthTable: rows.map((row) => ({
        inputs: booleanMap(spec.inputs.map((id) => [id, row.inputs[id] === true])),
        outputs: booleanMap(spec.outputs.map((id) => [id, row.outputs[id] === true])),
      })) }),
    };
    const evidence: RecoveryEvidence = {
      basis: rejection === undefined ? 'functional-failure' : 'contextual-rejection',
      analysisId,
      circuitId,
      mismatchCount,
      ...(rejection !== undefined ? { rejectionReason: rejection.reason } : {}),
      sourceCircuit,
      sourceKey: JSON.stringify(sourceCircuit),
      specification,
      assessmentKey: JSON.stringify([specification, rejection?.reason ?? null]),
    };
    Object.defineProperty(analysis, evidenceReceipt, {
      value(this: FailureAnalysis) { return this === analysis ? cloneJson(evidence) : undefined; },
    });
  }
  return analysis;
}

// --- Internal functional analysis ------------------------------------------

export interface GateCharacter {
  readonly gateId: string;
  readonly type: string;
  /** Gate value across the canonical primary-input enumeration. */
  readonly response: readonly boolean[];
}

/**
 * Characterise every gate's behaviour over the canonical enumeration of the
 * circuit's primary inputs. A gate feeding a wrong output is not assumed
 * defective: its response vector is recorded regardless of correctness.
 */
export function characteriseGates(circuit: Circuit): EngineResult<readonly GateCharacter[]> {
  const structural = validateCircuit(circuit);
  if (!structural.valid) return { ok: false, issues: structural.issues };
  const inputIds = circuit.inputs.map((input) => input.id);
  if (inputIds.length > MAX_TRUTH_TABLE_INPUTS) {
    return {
      ok: false,
      issues: [{ code: 'invalid-input', message: `gate characterisation is limited to ${MAX_TRUTH_TABLE_INPUTS} inputs`, subject: 'inputs' }],
    };
  }
  const vectors = new Map<string, boolean[]>();
  for (const gate of circuit.gates) vectors.set(gate.id, []);
  for (let i = 0; i < 2 ** inputIds.length; i++) {
    const assignment: Record<string, boolean> = Object.create(null);
    inputIds.forEach((id, index) => {
      assignment[id] = Math.floor(i / 2 ** (inputIds.length - 1 - index)) % 2 === 1;
    });
    const simulated = simulateCircuit(circuit, assignment);
    if (!simulated.ok) return simulated;
    for (const gate of circuit.gates) {
      vectors.get(gate.id)?.push(simulated.value.nodeValues[gate.id] === true);
    }
  }
  return {
    ok: true,
    value: circuit.gates.map((gate) => ({
      gateId: gate.id,
      type: gate.type,
      response: vectors.get(gate.id) ?? [],
    })),
  };
}

// --- Recovery evidence -------------------------------------------------------

export interface RecoveryEvidence {
  readonly basis: 'functional-failure' | 'contextual-rejection';
  readonly analysisId: string;
  readonly circuitId: string;
  readonly mismatchCount: number;
  readonly rejectionReason?: string;
  readonly sourceCircuit: Circuit;
  readonly sourceKey: string;
  readonly specification: CircuitSpec;
  readonly assessmentKey: string;
}

const evidenceReceipt = Symbol('recovery evidence receipt');
type AnalysisWithReceipt = FailureAnalysis & {
  readonly [evidenceReceipt]?: () => RecoveryEvidence | undefined;
};

export function evidenceFromAnalysis(analysis: FailureAnalysis): EngineResult<RecoveryEvidence> {
  const receipt = (analysis as AnalysisWithReceipt | undefined)?.[evidenceReceipt];
  const evidence = typeof receipt === 'function' ? receipt.call(analysis) : undefined;
  if (evidence === undefined) return invalidEvidence();
  return { ok: true, value: evidence };
}

/** Replay the independent specification or explicit rejection against the recorded source. */
export function verifyRecoveryEvidence(evidence: unknown, circuit?: Circuit): EngineResult<RecoveryEvidence> {
  if (!isRecord(evidence) || !validateCircuit(evidence.sourceCircuit).valid ||
      !validateSpec(evidence.specification).valid) return invalidEvidence();

  const source = evidence.sourceCircuit as Circuit;
  const sourceKey = JSON.stringify(snapshotCircuit(source));
  if (evidence.sourceKey !== sourceKey ||
      (circuit !== undefined && sourceKey !== JSON.stringify(snapshotCircuit(circuit)))) {
    return invalidEvidence();
  }

  const analysis = analyzeAgainstSpec(source, evidence.specification as CircuitSpec,
    evidence.basis === 'contextual-rejection'
      ? { rejection: { reason: evidence.rejectionReason as string } }
      : {});
  const replay = evidenceFromAnalysis(analysis);
  if (!replay.ok) return replay;
  const verified = replay.value;
  if (evidence.assessmentKey !== verified.assessmentKey || evidence.basis !== verified.basis ||
      evidence.analysisId !== verified.analysisId || evidence.circuitId !== verified.circuitId ||
      evidence.mismatchCount !== verified.mismatchCount || evidence.rejectionReason !== verified.rejectionReason) {
    return invalidEvidence();
  }
  return { ok: true, value: verified };
}

function invalidEvidence(): EngineResult<never> {
  return {
    ok: false,
    issues: [{
      code: 'invalid-input',
      message: 'recovery evidence must substantiate failure or explicit rejection of the analysed source',
      subject: 'recoveryEvidence',
    }],
  };
}
