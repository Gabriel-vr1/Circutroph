import { isRecord, MAX_TRUTH_TABLE_INPUTS } from './runtime';
import { simulateCircuit } from './simulate';
import { validateCircuit } from './validate';
import type { Circuit, EngineResult, ValidationIssue } from './types';

/**
 * Safety limit on truth-table input count. 12 inputs = 4096 rows; beyond
 * that, exhaustive enumeration risks accidental exponential resource
 * consumption. Callers may pass a lower integer limit per call.
 */
export const DEFAULT_MAX_TRUTH_TABLE_INPUTS = MAX_TRUTH_TABLE_INPUTS;

export interface TruthTableRow {
  /** Input values in declared input order. */
  readonly inputs: readonly boolean[];
  /** Output values in declared output order. */
  readonly outputs: readonly boolean[];
}

export interface TruthTable {
  readonly inputIds: readonly string[];
  readonly outputIds: readonly string[];
  /** 2^n rows, ascending: input 0 is the most significant bit of the index. */
  readonly rows: readonly TruthTableRow[];
}

export function generateTruthTable(
  circuit: Circuit,
  options: { readonly maxInputs?: number } = {},
): EngineResult<TruthTable> {
  const configuredLimit = isRecord(options) ? options.maxInputs : null;
  const maxInputs = configuredLimit === undefined ? DEFAULT_MAX_TRUTH_TABLE_INPUTS : configuredLimit;
  if (typeof maxInputs !== 'number' || !Number.isInteger(maxInputs) ||
      maxInputs < 0 || maxInputs > MAX_TRUTH_TABLE_INPUTS) {
    return {
      ok: false,
      issues: [{
        code: 'invalid-input',
        message: `maxInputs must be an integer from 0 to ${MAX_TRUTH_TABLE_INPUTS}`,
        subject: 'maxInputs',
      }],
    };
  }
  const structural = validateCircuit(circuit);
  if (!structural.valid) return { ok: false, issues: structural.issues };

  if (circuit.inputs.length > maxInputs) {
    const issue: ValidationIssue = {
      code: 'invalid-input',
      message: `truth-table generation refused: circuit has ${circuit.inputs.length} inputs, limit is ${maxInputs} (2^n rows)`,
      subject: 'inputs',
    };
    return { ok: false, issues: [issue] };
  }

  const inputIds = circuit.inputs.map((input) => input.id);
  const outputIds = circuit.outputs.map((output) => output.id);
  const count = 2 ** inputIds.length;
  const rows: TruthTableRow[] = [];
  for (let i = 0; i < count; i++) {
    const assignment: Record<string, boolean> = Object.create(null);
    const inputs = inputIds.map((id, index) => {
      const value = Math.floor(i / 2 ** (inputIds.length - 1 - index)) % 2 === 1;
      assignment[id] = value;
      return value;
    });
    const result = simulateCircuit(circuit, assignment);
    if (!result.ok) return result; // Defensive; structure was validated.
    rows.push({ inputs, outputs: outputIds.map((id) => result.value.values[id] as boolean) });
  }

  return {
    ok: true,
    value: { inputIds, outputIds, rows },
  };
}
