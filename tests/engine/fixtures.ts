import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseCircuitJson, parseSpecJson } from '../../src/engine';
import type { Circuit, CircuitSpec } from '../../src/engine';

const DATA_DIR = resolve(import.meta.dirname, '../../data');

export function readFixture(name: string): string {
  return readFileSync(resolve(DATA_DIR, name), 'utf-8');
}

export function loadCircuit(name: string): Circuit {
  const result = parseCircuitJson(readFixture(name));
  if (!result.ok) {
    throw new Error(`fixture '${name}' failed to parse: ${result.issues.map((i) => i.message).join('; ')}`);
  }
  return result.value;
}

export function loadSpec(name: string): CircuitSpec {
  const result = parseSpecJson(readFixture(name));
  if (!result.ok) {
    throw new Error(`spec fixture '${name}' failed to parse: ${result.issues.map((i) => i.message).join('; ')}`);
  }
  return result.value;
}
