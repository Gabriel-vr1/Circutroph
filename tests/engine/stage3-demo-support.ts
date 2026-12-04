/**
 * Test support for the Stage 3 demonstrations (tasks 6.3 - 6.6, 7.x).
 * NOT part of `src/engine`. Never calls `synthesize`/`executeSynthesis`.
 *
 * Exports (kept stable; later tasks import them):
 *
 * - `buildDemoLibrary({ only })`  real Stage 2 pipeline over the rejected
 *   fixtures in `data/`: parse circuit and spec JSON -> `analyzeAgainstSpec`
 *   -> `evidenceFromAnalysis` -> `extractFragments` (with recovery evidence)
 *   -> `FragmentLibrary.addFragment`. `only: 'xor4'` adds just the verified
 *   four-gate recovered XOR; `only: 'xor1'` adds just the single-gate recovered
 *   XOR (sum path of wrong-carry-adder); `only: 'all'` (default) adds every
 *   fragment. Returns `{ library, analyses, extractionReports }` (analyses/reports always
 *   cover all four sources, whatever was added).
 * - `buildDemoLibraries()`         the libraries objectives refer to:
 *   `{ xor4, xor1, all, empty }`, each a fresh instance.
 * - `loadDemoObjectives(libraries?)`  reads `data/synthesis-demo.json`, strictly
 *   validates the envelope, and returns `DemoObjective[]`: the ready-to-run
 *   `SynthesisObjective` (right library attached per objective), the `expected`
 *   block, and the raw description/library kind. Order follows the file.
 * - `parseDemoEnvelope(text)`      strict envelope parser (throws on any
 *   deviation); `readDemoEnvelope()` reads the data file through it.
 * - Independent oracle: `expectedTable`, `DEMO_FORMULAS`, `evaluateCircuit`,
 *   `circuitTable`. They use plain JS boolean operators only and never touch
 *   the engine's gate evaluator or simulator, so a synthesized circuit can be
 *   cross-checked against a formula without trusting the engine.
 *
 * Envelope (`data/synthesis-demo.json`):
 *   { format: 'circutroph-synthesis-demo', version: 1, objectives: [ {
 *       id, description, library: 'xor4' | 'xor1' | 'all' | 'empty', mode, inputs,
 *       outputs, truthTable, maxGates, maxDepth, searchBudget,
 *       expected: { outcome, recoveryRequirement, note } } ] }
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  analyzeAgainstSpec,
  evidenceFromAnalysis,
  extractFragments,
  FragmentLibrary,
  SYNTHESIS_MODES,
} from '../../src/engine';
import type {
  Circuit,
  ContextualRejection,
  ExtractionReport,
  FailureAnalysis,
  Fragment,
  SpecTruthTableRow,
  SynthesisMode,
  SynthesisObjective,
  SynthesisOutcome,
  RecoveryRequirement,
} from '../../src/engine';
import { loadCircuit, loadSpec, unwrap } from './fixtures';

// ---------------------------------------------------------------------------
// Library construction (real Stage 2 pipeline)
// ---------------------------------------------------------------------------

/** Rejected designs used as recovery sources, with their intended specs. */
const SOURCES: readonly {
  readonly circuit: string;
  readonly spec: string;
  readonly rejection?: ContextualRejection;
}[] = [
  { circuit: 'mixed-fragment-source.json', spec: 'mixed-fragment-source.spec.json' },
  { circuit: 'wrong-carry-adder.json', spec: 'wrong-carry-adder.spec.json' },
  { circuit: 'broken-adder.json', spec: 'broken-adder.spec.json' },
  // Functionally correct, rejected for a contextual reason (as in the Stage 2 tests).
  { circuit: 'contextual-reject.json', spec: 'mux2.spec.json', rejection: { reason: 'Contextual gate allowance' } },
];

export interface DemoLibraryOptions {
  /**
   * `'xor4'`: only the recovered four-gate XOR (2 inputs, signature 2:0110).
   * `'xor1'`: only the recovered single-gate XOR (2 inputs, signature 2:0110).
   * `'all'` (default): every extracted fragment.
   */
  readonly only?: 'xor4' | 'xor1' | 'all';
}

export interface DemoLibraryBuild {
  readonly library: FragmentLibrary;
  /** One analysis per source in `SOURCES` order (all four, regardless of `only`). */
  readonly analyses: readonly FailureAnalysis[];
  /** One extraction report per source, same order. */
  readonly extractionReports: readonly ExtractionReport[];
}

/** Recovered XOR structure: 2 inputs, `gates` gates, functional signature 2:0110. */
function isRecoveredXor(fragment: Fragment, gates: number): boolean {
  return fragment.circuit.inputs.length === 2 && fragment.circuit.gates.length === gates && fragment.signature === '2:0110';
}

export function buildDemoLibrary(options: DemoLibraryOptions = {}): DemoLibraryBuild {
  const only = options.only ?? 'all';
  const analyses: FailureAnalysis[] = [];
  const extractionReports: ExtractionReport[] = [];
  for (const source of SOURCES) {
    const circuit = loadCircuit(source.circuit);
    const spec = loadSpec(source.spec);
    const analysis = analyzeAgainstSpec(circuit, spec, source.rejection === undefined ? {} : { rejection: source.rejection });
    const recoveryEvidence = unwrap(evidenceFromAnalysis(analysis));
    analyses.push(analysis);
    extractionReports.push(unwrap(extractFragments(circuit, { recoveryEvidence })));
  }

  const candidates = extractionReports.flatMap((report) => report.fragments);
  let selected: readonly Fragment[] = candidates;
  if (only !== 'all') {
    const gates = only === 'xor4' ? 4 : 1;
    selected = candidates.filter((fragment) => isRecoveredXor(fragment, gates));
    // The same structure may be extracted more than once; it must collapse to one library entry.
    const probe = new FragmentLibrary();
    for (const fragment of selected) unwrap(probe.addFragment(fragment));
    if (probe.listAll().length !== 1) {
      throw new Error(`expected exactly one recovered ${gates}-gate XOR, found ${probe.listAll().length}`);
    }
  }
  const library = new FragmentLibrary();
  for (const fragment of selected) unwrap(library.addFragment(fragment));
  return { library, analyses, extractionReports };
}

/** Libraries referenced by `library` in the demo file. */
export interface DemoLibraries {
  readonly xor4: FragmentLibrary;
  readonly xor1: FragmentLibrary;
  readonly all: FragmentLibrary;
  readonly empty: FragmentLibrary;
}

export function buildDemoLibraries(): DemoLibraries {
  return {
    xor4: buildDemoLibrary({ only: 'xor4' }).library,
    xor1: buildDemoLibrary({ only: 'xor1' }).library,
    all: buildDemoLibrary({ only: 'all' }).library,
    empty: new FragmentLibrary(),
  };
}

// ---------------------------------------------------------------------------
// Demo file: strict envelope validation
// ---------------------------------------------------------------------------

export const DEMO_FORMAT = 'circutroph-synthesis-demo';
export const DEMO_VERSION = 1;
export type DemoLibraryKind = keyof DemoLibraries;

export interface DemoExpectation {
  readonly outcome: Exclude<SynthesisOutcome, 'invalid'>;
  readonly recoveryRequirement: RecoveryRequirement;
  readonly note: string;
}

/** One objective as stored in the file (no library instance yet). */
export interface DemoObjectiveSpec {
  readonly id: string;
  readonly description: string;
  readonly library: DemoLibraryKind;
  readonly mode: SynthesisMode;
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  readonly truthTable: readonly SpecTruthTableRow[];
  readonly maxGates: number;
  readonly maxDepth: number;
  readonly searchBudget: number;
  readonly expected: DemoExpectation;
}

/** A demo objective ready to run, with its expectation. */
export interface DemoObjective {
  readonly id: string;
  readonly description: string;
  readonly libraryKind: DemoLibraryKind;
  readonly objective: SynthesisObjective;
  readonly expected: DemoExpectation;
}

const DEMO_FILE = resolve(import.meta.dirname, '../../data/synthesis-demo.json');
const OBJECTIVE_KEYS = [
  'id', 'description', 'library', 'mode', 'inputs', 'outputs', 'truthTable',
  'maxGates', 'maxDepth', 'searchBudget', 'expected',
] as const;
const EXPECTED_KEYS = ['outcome', 'recoveryRequirement', 'note'] as const;
const LIBRARY_KINDS: readonly string[] = ['xor4', 'xor1', 'all', 'empty'];
const OUTCOMES: readonly string[] = ['success', 'budget-exhausted', 'unsuccessful'];
const REQUIREMENTS: readonly string[] = ['satisfied', 'not-required', 'unmet'];

function fail(path: string, problem: string): never {
  throw new Error(`synthesis-demo: ${path} ${problem}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Require a plain object with exactly the given own keys. */
function exactObject(value: unknown, keys: readonly string[], path: string): Record<string, unknown> {
  if (!isObject(value)) return fail(path, 'must be an object');
  const own = Object.keys(value);
  for (const key of keys) if (!Object.hasOwn(value, key)) fail(path, `is missing '${key}'`);
  for (const key of own) if (!keys.includes(key)) fail(path, `has unexpected property '${key}'`);
  return value;
}

function text(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) return fail(path, 'must be a non-empty string');
  return value;
}

function stringList(value: unknown, path: string): readonly string[] {
  if (!Array.isArray(value)) return fail(path, 'must be an array');
  return (value as unknown[]).map((item, index) => text(item, `${path}[${index}]`));
}

function boolRecord(value: unknown, names: readonly string[], path: string): Readonly<Record<string, boolean>> {
  const record = exactObject(value, names, path);
  const result: Record<string, boolean> = {};
  for (const name of names) {
    const entry = record[name];
    if (typeof entry !== 'boolean') fail(`${path}.${name}`, 'must be a boolean');
    result[name] = entry as boolean;
  }
  return result;
}

function oneOf<T extends string>(value: unknown, allowed: readonly string[], path: string): T {
  if (typeof value !== 'string' || !allowed.includes(value)) return fail(path, `must be one of: ${allowed.join(', ')}`);
  return value as T;
}

function integer(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return fail(path, 'must be an integer');
  return value;
}

function parseObjective(value: unknown, path: string): DemoObjectiveSpec {
  const record = exactObject(value, OBJECTIVE_KEYS, path);
  const inputs = stringList(record.inputs, `${path}.inputs`);
  const outputs = stringList(record.outputs, `${path}.outputs`);
  if (!Array.isArray(record.truthTable)) fail(`${path}.truthTable`, 'must be an array');
  const truthTable = (record.truthTable as unknown[]).map((row, index): SpecTruthTableRow => {
    const rowPath = `${path}.truthTable[${index}]`;
    const parsed = exactObject(row, ['inputs', 'outputs'], rowPath);
    return {
      inputs: boolRecord(parsed.inputs, inputs, `${rowPath}.inputs`),
      outputs: boolRecord(parsed.outputs, outputs, `${rowPath}.outputs`),
    };
  });
  const expected = exactObject(record.expected, EXPECTED_KEYS, `${path}.expected`);
  return {
    id: text(record.id, `${path}.id`),
    description: text(record.description, `${path}.description`),
    library: oneOf<DemoLibraryKind>(record.library, LIBRARY_KINDS, `${path}.library`),
    mode: oneOf<SynthesisMode>(record.mode, SYNTHESIS_MODES, `${path}.mode`),
    inputs,
    outputs,
    truthTable,
    maxGates: integer(record.maxGates, `${path}.maxGates`),
    maxDepth: integer(record.maxDepth, `${path}.maxDepth`),
    searchBudget: integer(record.searchBudget, `${path}.searchBudget`),
    expected: {
      outcome: oneOf<DemoExpectation['outcome']>(expected.outcome, OUTCOMES, `${path}.expected.outcome`),
      recoveryRequirement: oneOf<RecoveryRequirement>(
        expected.recoveryRequirement, REQUIREMENTS, `${path}.expected.recoveryRequirement`,
      ),
      note: text(expected.note, `${path}.expected.note`),
    },
  };
}

/**
 * Strictly parse demo-file text: exact property sets, own properties only,
 * primitive types, known enums, unique objective ids. Throws `Error` with the
 * offending path on any deviation. Bounds (caps) and truth-table completeness
 * are left to `validateObjective`.
 */
export function parseDemoEnvelope(source: string): readonly DemoObjectiveSpec[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return fail('file', 'is not valid JSON');
  }
  const envelope = exactObject(parsed, ['format', 'version', 'objectives'], 'envelope');
  if (envelope.format !== DEMO_FORMAT) fail('envelope.format', `must be '${DEMO_FORMAT}'`);
  if (envelope.version !== DEMO_VERSION) fail('envelope.version', `must be ${DEMO_VERSION}`);
  if (!Array.isArray(envelope.objectives) || envelope.objectives.length === 0) {
    fail('envelope.objectives', 'must be a non-empty array');
  }
  const objectives = (envelope.objectives as unknown[]).map((item, index) => parseObjective(item, `objectives[${index}]`));
  const ids = new Set<string>();
  for (const objective of objectives) {
    if (ids.has(objective.id)) fail('objectives', `contains duplicate id '${objective.id}'`);
    ids.add(objective.id);
  }
  return objectives;
}

/** Read and strictly parse `data/synthesis-demo.json`. */
export function readDemoEnvelope(): readonly DemoObjectiveSpec[] {
  return parseDemoEnvelope(readFileSync(DEMO_FILE, 'utf-8'));
}

/**
 * Load every demo objective with its library attached. `libraries` defaults to
 * freshly built ones; pass your own to share instances across a test file.
 */
export function loadDemoObjectives(libraries: DemoLibraries = buildDemoLibraries()): readonly DemoObjective[] {
  return readDemoEnvelope().map((spec) => ({
    id: spec.id,
    description: spec.description,
    libraryKind: spec.library,
    expected: spec.expected,
    objective: {
      inputs: spec.inputs,
      outputs: spec.outputs,
      truthTable: spec.truthTable,
      maxGates: spec.maxGates,
      maxDepth: spec.maxDepth,
      searchBudget: spec.searchBudget,
      library: libraries[spec.library],
      mode: spec.mode,
    },
  }));
}

// ---------------------------------------------------------------------------
// Independent oracle (plain JS booleans; no engine evaluation)
// ---------------------------------------------------------------------------

export type Assignment = Readonly<Record<string, boolean>>;

/**
 * Full truth table from per-output formulas. Row i assigns input k the bit
 * `(i >> (n - 1 - k)) & 1` (first input is the most significant bit), matching
 * the row order of `SynthesisObjective.truthTable`.
 */
export function expectedTable(
  inputs: readonly string[],
  formulas: Readonly<Record<string, (values: Assignment) => boolean>>,
): SpecTruthTableRow[] {
  const n = inputs.length;
  const rows: SpecTruthTableRow[] = [];
  for (let i = 0; i < 2 ** n; i++) {
    const values: Record<string, boolean> = {};
    inputs.forEach((name, k) => { values[name] = ((i >> (n - 1 - k)) & 1) === 1; });
    const outputs: Record<string, boolean> = {};
    for (const [name, formula] of Object.entries(formulas)) outputs[name] = formula(values);
    rows.push({ inputs: values, outputs });
  }
  return rows;
}

/** Odd parity of any number of bits. */
function parity(...bits: boolean[]): boolean {
  return bits.reduce((acc, bit) => acc !== bit, false);
}

/** Reference formulas of every demo objective, keyed by objective id. */
export const DEMO_FORMULAS: Readonly<Record<string, {
  readonly inputs: readonly string[];
  readonly outputs: Readonly<Record<string, (v: Assignment) => boolean>>;
}>> = {
  parity3: {
    inputs: ['a', 'b', 'c'],
    outputs: { parity: (v) => parity(v.a!, v.b!, v.c!) },
  },
  'xor-plus-primitive': {
    inputs: ['a', 'b', 'c'],
    outputs: { out: (v) => (v.a! !== v.b!) && v.c! },
  },
  'two-fragments': {
    inputs: ['a', 'b', 'c', 'd'],
    outputs: { parity: (v) => parity(v.a!, v.b!, v.c!, v.d!) },
  },
  'full-adder-two-output': {
    inputs: ['a', 'b', 'cin'],
    outputs: {
      sum: (v) => parity(v.a!, v.b!, v.cin!),
      // Majority: at least two of the three inputs are true.
      cout: (v) => [v.a!, v.b!, v.cin!].filter((bit) => bit).length >= 2,
    },
  },
  'half-adder-two-output': {
    inputs: ['a', 'b'],
    outputs: { sum: (v) => v.a! !== v.b!, carry: (v) => v.a! && v.b! },
  },
  'budget-limited': {
    inputs: ['a', 'b', 'c', 'd', 'e'],
    outputs: { parity: (v) => parity(v.a!, v.b!, v.c!, v.d!, v.e!) },
  },
  'unsuccessful-bounded': {
    inputs: ['a', 'b', 'c'],
    outputs: { parity: (v) => parity(v.a!, v.b!, v.c!) },
  },
  'primitive-only-parity3': {
    inputs: ['a', 'b', 'c'],
    outputs: { parity: (v) => parity(v.a!, v.b!, v.c!) },
  },
};

/**
 * Evaluate a circuit under an assignment using plain JS operators and its own
 * recursion; never calls the engine's gate evaluator or simulator. Returns the
 * value of every circuit output. Throws on structural problems (unknown source,
 * missing port, cycle), so a malformed circuit cannot pass silently.
 */
export function evaluateCircuit(circuit: Circuit, assignment: Assignment): Record<string, boolean> {
  const gates = new Map(circuit.gates.map((gate) => [gate.id, gate]));
  const drivers = new Map<string, (string | undefined)[]>();
  for (const connection of circuit.connections) {
    const list = drivers.get(connection.to.gateId) ?? [];
    list[connection.to.port] = connection.from;
    drivers.set(connection.to.gateId, list);
  }
  const memo = new Map<string, boolean>();
  const visiting = new Set<string>();
  const value = (id: string): boolean => {
    const given = assignment[id];
    if (circuit.inputs.some((input) => input.id === id)) {
      if (typeof given !== 'boolean') throw new Error(`no value for input '${id}'`);
      return given;
    }
    const known = memo.get(id);
    if (known !== undefined) return known;
    const gate = gates.get(id);
    if (gate === undefined) throw new Error(`unknown signal '${id}'`);
    if (visiting.has(id)) throw new Error(`cycle through '${id}'`);
    visiting.add(id);
    const ports = drivers.get(id) ?? [];
    const operand = (port: number): boolean => {
      const from = ports[port];
      if (from === undefined) throw new Error(`gate '${id}' has no driver on port ${port}`);
      return value(from);
    };
    let result: boolean;
    switch (gate.type) {
      case 'NOT': result = !operand(0); break;
      case 'AND': result = operand(0) && operand(1); break;
      case 'OR': result = operand(0) || operand(1); break;
      case 'NAND': result = !(operand(0) && operand(1)); break;
      case 'NOR': result = !(operand(0) || operand(1)); break;
      case 'XOR': result = operand(0) !== operand(1); break;
      case 'XNOR': result = operand(0) === operand(1); break;
      default: throw new Error(`unsupported gate type '${String(gate.type)}'`);
    }
    visiting.delete(id);
    memo.set(id, result);
    return result;
  };
  const outputs: Record<string, boolean> = {};
  for (const output of circuit.outputs) outputs[output.id] = value(output.source);
  return outputs;
}

/**
 * Truth table of a circuit over `inputs` (first input is the most significant
 * bit), computed with {@link evaluateCircuit}. Compare against
 * `expectedTable(...)` or an objective's `truthTable` with `toEqual`.
 */
export function circuitTable(circuit: Circuit, inputs: readonly string[], outputs: readonly string[]): SpecTruthTableRow[] {
  const formulas: Record<string, (values: Assignment) => boolean> = {};
  for (const name of outputs) {
    formulas[name] = (values) => {
      const result = evaluateCircuit(circuit, values)[name];
      if (typeof result !== 'boolean') throw new Error(`circuit has no output '${name}'`);
      return result;
    };
  }
  return expectedTable(inputs, formulas);
}
