import { isIdentifier, isRecord, MAX_TRUTH_TABLE_INPUTS } from './runtime';
import type { ValidationIssue, ValidationResult } from './types';

/** Validate an engineering specification independently of any circuit. */
export function validateSpec(spec: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];
  if (!isRecord(spec)) {
    return { valid: false, issues: [{ code: 'invalid-input', message: 'spec must be an object' }] };
  }

  for (const field of ['id', 'targetCircuitId'] as const) {
    if ((field === 'id' || spec[field] !== undefined) && !isIdentifier(spec[field])) {
      issues.push({ code: 'invalid-identifier', message: `spec.${field} must be a valid identifier`, subject: field });
    }
  }
  for (const field of ['name', 'description'] as const) {
    if (spec[field] !== undefined && typeof spec[field] !== 'string') {
      issues.push({ code: 'invalid-input', message: `spec.${field} must be a string`, subject: field });
    }
  }

  const readIds = (field: 'inputs' | 'outputs'): Set<string> => {
    const code = field === 'inputs' ? 'invalid-input' : 'invalid-output';
    const ids = new Set<string>();
    const values = spec[field];
    if (!Array.isArray(values)) {
      issues.push({ code, message: `spec.${field} must be an array`, subject: field });
      return ids;
    }
    for (const [index, id] of (values as unknown[]).entries()) {
      const subject = `${field}[${index}]`;
      if (!isIdentifier(id)) {
        issues.push({ code, message: `${subject} must be a valid identifier`, subject });
      } else if (ids.has(id)) {
        issues.push({ code: 'duplicate-identifier', message: `${subject} duplicates '${id}'`, subject });
      } else {
        ids.add(id);
      }
    }
    return ids;
  };

  const inputs = readIds('inputs');
  const outputs = readIds('outputs');
  const table = spec.truthTable;
  if (table === undefined) return { valid: issues.length === 0, issues };
  if (!Array.isArray(table)) {
    issues.push({ code: 'invalid-input', message: 'spec.truthTable must be an array of rows', subject: 'truthTable' });
    return { valid: false, issues };
  }
  if (Array.isArray(spec.inputs) && spec.inputs.length > MAX_TRUTH_TABLE_INPUTS) {
    issues.push({
      code: 'invalid-input',
      message: `spec.truthTable supports at most ${MAX_TRUTH_TABLE_INPUTS} inputs`,
      subject: 'truthTable',
    });
  }
  if (issues.length > 0) return { valid: false, issues };

  const expectedRows = 2 ** inputs.size;
  if (table.length !== expectedRows) {
    issues.push({
      code: 'invalid-input',
      message: `spec.truthTable has ${table.length} rows, expected ${expectedRows} (2^${inputs.size})`,
      subject: 'truthTable',
    });
    return { valid: false, issues };
  }

  const checkSignals = (signals: unknown, ids: Set<string>, field: 'inputs' | 'outputs', subject: string): boolean => {
    const keys = isRecord(signals) ? Reflect.ownKeys(signals) : [];
    if (!isRecord(signals) || keys.length !== ids.size ||
        keys.some((key) => typeof key !== 'string' || !ids.has(key) || typeof signals[key] !== 'boolean')) {
      issues.push({
        code: field === 'inputs' ? 'invalid-input' : 'invalid-output',
        message: `${subject}.${field} must contain exactly the declared keys with boolean values`,
        subject,
      });
      return false;
    }
    return true;
  };

  const seenVectors = new Set<string>();
  for (const [index, row] of (table as unknown[]).entries()) {
    const subject = `truthTable[${index}]`;
    if (!isRecord(row)) {
      issues.push({ code: 'invalid-input', message: `${subject} must be an object`, subject });
      continue;
    }
    const rowInputs = row.inputs;
    const validInputs = checkSignals(rowInputs, inputs, 'inputs', subject);
    checkSignals(row.outputs, outputs, 'outputs', subject);
    if (!validInputs || !isRecord(rowInputs)) continue;
    const vector = [...inputs].map((id) => rowInputs[id] === true ? '1' : '0').join('');
    if (seenVectors.has(vector)) {
      issues.push({ code: 'invalid-input', message: `${subject} duplicates the input vector ${vector}`, subject });
    }
    seenVectors.add(vector);
  }
  return { valid: issues.length === 0, issues };
}
