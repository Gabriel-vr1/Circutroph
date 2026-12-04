import { isRecord } from './runtime';
import { validateCircuit } from './validate';
import { validateSpec } from './spec';
import type { Circuit, CircuitSpec, EngineResult } from './types';

export const CIRCUIT_FORMAT = 'circutroph-circuit';
export const CIRCUIT_VERSION = 1;
export const SPEC_FORMAT = 'circutroph-spec';
export const SPEC_VERSION = 1;

function invalidJson(message: string): EngineResult<never> {
  return { ok: false, issues: [{ code: 'invalid-input', message }] };
}

function parseEnvelope(text: string, format: string, version: number, key: string): EngineResult<unknown> {
  if (typeof text !== 'string') return invalidJson('JSON input must be a string');

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return invalidJson(error instanceof Error ? `malformed JSON: ${error.message}` : 'malformed JSON');
  }
  if (!isRecord(parsed)) return invalidJson('top-level JSON value must be an object');
  if (parsed.format !== format) return invalidJson(`unexpected format, expected '${format}'`);
  if (parsed.version !== version) return invalidJson(`unsupported version, expected ${version}`);
  if (!Object.hasOwn(parsed, key) || !isRecord(parsed[key])) {
    return invalidJson(`envelope is missing a '${key}' object`);
  }
  return { ok: true, value: parsed[key] };
}

/** Parse and validate a versioned circuit envelope. */
export function parseCircuitJson(text: string): EngineResult<Circuit> {
  const envelope = parseEnvelope(text, CIRCUIT_FORMAT, CIRCUIT_VERSION, 'circuit');
  if (!envelope.ok) return envelope;
  const result = validateCircuit(envelope.value);
  if (!result.valid) return { ok: false, issues: result.issues };
  return { ok: true, value: envelope.value as Circuit };
}

/** Parse and validate a versioned engineering specification envelope. */
export function parseSpecJson(text: string): EngineResult<CircuitSpec> {
  const envelope = parseEnvelope(text, SPEC_FORMAT, SPEC_VERSION, 'spec');
  if (!envelope.ok) return envelope;
  const result = validateSpec(envelope.value);
  if (!result.valid) return { ok: false, issues: result.issues };
  return { ok: true, value: envelope.value as CircuitSpec };
}
