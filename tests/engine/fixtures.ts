import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseCircuitJson, parseSpecJson } from '../../src/engine';
import type { Circuit, CircuitSpec, EngineResult } from '../../src/engine';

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

export function unwrap<T>(result: EngineResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.value;
}

export function asymmetric(reverse: boolean): Circuit {
  const a = reverse ? 'z' : 'a';
  const b = 'b';
  return {
    id: reverse ? 'renamed' : 'original',
    inputs: [{ id: a }, { id: b }],
    gates: [{ id: 'invert', type: 'NOT' }, { id: 'root', type: 'AND' }],
    outputs: [{ id: 'out', source: 'root' }],
    connections: [
      { from: a, to: { gateId: 'invert', port: 0 } },
      { from: 'invert', to: { gateId: 'root', port: 0 } },
      { from: b, to: { gateId: 'root', port: 1 } },
    ],
  };
}
