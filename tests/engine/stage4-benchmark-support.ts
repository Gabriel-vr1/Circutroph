/**
 * Test support for the Stage 4 comparative benchmark. NOT part of `src/engine`.
 *
 * Objectives are defined once from plain-JS formulas (never from a known
 * circuit) and applied with identical limits to every condition.
 *
 * Conditions:
 *   A  primitive-only, empty library.
 *   B  conventional reuse: fragments extracted from valid, non-rejected circuits.
 *      Admission is genuinely attempted through `FragmentLibrary.addFragment`
 *      with no recovery evidence. No evidence is fabricated. If the library
 *      refuses them, B is reported blocked with the refusals actually returned.
 *   C  radiotrophic recovery: the real Stage 2 pipeline over the rejected
 *      designs in `data/` (failure analysis -> evidence -> extraction -> admission).
 */

import {
  extractFragments,
  FragmentLibrary,
} from '../../src/engine';
import type {
  BenchmarkCondition,
  BenchmarkObjective,
  BenchmarkRun,
  CircuitSpec,
  ExecutedRun,
} from '../../src/engine';
import { loadCircuit, unwrap } from './fixtures';
import { buildDemoLibrary, expectedTable, type Assignment } from './stage3-demo-support';

// ---------------------------------------------------------------------------
// Objectives
// ---------------------------------------------------------------------------

function specOf(
  id: string,
  inputs: readonly string[],
  formulas: Readonly<Record<string, (values: Assignment) => boolean>>,
): CircuitSpec {
  return { id, inputs, outputs: Object.keys(formulas), truthTable: expectedTable(inputs, formulas) };
}

const xor = (...bits: boolean[]): boolean => bits.reduce((acc, bit) => acc !== bit, false);

export const BENCHMARK_OBJECTIVES: readonly BenchmarkObjective[] = [
  {
    id: 'parity3',
    description: 'three-input odd parity',
    specification: specOf('parity3', ['a', 'b', 'c'], { parity: (v) => xor(v.a!, v.b!, v.c!) }),
    maxGates: 5, maxDepth: 4, searchBudget: 100_000,
  },
  {
    id: 'half-adder',
    description: 'half adder: sum and carry',
    specification: specOf('half-adder', ['a', 'b'], { sum: (v) => v.a! !== v.b!, carry: (v) => v.a! && v.b! }),
    maxGates: 5, maxDepth: 3, searchBudget: 10_000,
  },
  {
    id: 'full-adder',
    description: 'full adder: sum and carry-out',
    specification: specOf('full-adder', ['a', 'b', 'cin'], {
      sum: (v) => xor(v.a!, v.b!, v.cin!),
      cout: (v) => [v.a!, v.b!, v.cin!].filter(Boolean).length >= 2,
    }),
    maxGates: 5, maxDepth: 3, searchBudget: 100_000,
  },
  {
    id: 'mux2',
    description: '2:1 multiplexer (out = sel ? d1 : d0)',
    specification: specOf('mux2', ['sel', 'd0', 'd1'], { out: (v) => (v.sel! ? v.d1! : v.d0!) }),
    maxGates: 4, maxDepth: 3, searchBudget: 100_000,
  },
  {
    id: 'equality2',
    description: '2-bit equality comparator',
    specification: specOf('equality2', ['a1', 'a0', 'b1', 'b0'], { eq: (v) => v.a1! === v.b1! && v.a0! === v.b0! }),
    maxGates: 3, maxDepth: 2, searchBudget: 100_000,
  },
  {
    id: 'parity4',
    description: 'four-input odd parity',
    specification: specOf('parity4', ['a', 'b', 'c', 'd'], { parity: (v) => xor(v.a!, v.b!, v.c!, v.d!) }),
    maxGates: 3, maxDepth: 2, searchBudget: 100_000,
  },
  {
    id: 'parity5-limited',
    description: 'five-input parity with a deliberately tiny search budget (resource-limited case)',
    specification: specOf('parity5', ['a', 'b', 'c', 'd', 'e'], { parity: (v) => xor(v.a!, v.b!, v.c!, v.d!, v.e!) }),
    maxGates: 10, maxDepth: 8, searchBudget: 6,
  },
];

// ---------------------------------------------------------------------------
// Conditions and library composition
// ---------------------------------------------------------------------------

/** Valid, functionally correct, non-rejected designs offered as conventional sources. */
export const VALID_SOURCES: readonly string[] = ['full-adder.json', 'half-adder.json', 'mux2.json'];

export interface LibraryComposition {
  readonly label: string;
  readonly fragments: number;
  readonly sourceCircuits: readonly string[];
  readonly gateCounts: readonly number[];
  readonly signatures: readonly string[];
}

export interface ConventionalAdmission {
  readonly extracted: number;
  readonly admitted: number;
  /** Distinct refusal messages exactly as returned by the library. */
  readonly refusals: readonly string[];
}

export interface BenchmarkSetup {
  readonly conditions: readonly BenchmarkCondition[];
  readonly compositions: readonly LibraryComposition[];
  readonly conventional: ConventionalAdmission;
}

export function describeLibrary(label: string, library: FragmentLibrary): LibraryComposition {
  const fragments = library.listAll();
  return {
    label,
    fragments: fragments.length,
    sourceCircuits: [...new Set(fragments.flatMap((f) => f.provenance.map((p) => p.sourceCircuitId)))].sort(),
    gateCounts: fragments.map((f) => f.circuit.gates.length),
    signatures: [...new Set(fragments.map((f) => f.signature))].sort(),
  };
}

/** Extract from valid circuits and try real admission with no recovery evidence. */
export function attemptConventionalAdmission(): { library: FragmentLibrary; admission: ConventionalAdmission } {
  const library = new FragmentLibrary();
  let extracted = 0;
  let admitted = 0;
  const refusals = new Set<string>();
  for (const name of VALID_SOURCES) {
    const report = unwrap(extractFragments(loadCircuit(name)));
    for (const fragment of report.fragments) {
      extracted++;
      const result = library.addFragment(fragment);
      if (result.ok) admitted++;
      else for (const issue of result.issues) refusals.add(`${issue.code}: ${issue.message}`);
    }
  }
  return { library, admission: { extracted, admitted, refusals: [...refusals].sort() } };
}

export function buildBenchmarkSetup(): BenchmarkSetup {
  const conventional = attemptConventionalAdmission();
  const recovered = buildDemoLibrary({ only: 'all' }).library;
  const empty = new FragmentLibrary();

  const blocker = conventional.admission.admitted === 0
    ? `FragmentLibrary admitted 0 of ${conventional.admission.extracted} fragments extracted from valid sources ` +
      `(${VALID_SOURCES.join(', ')}): ${conventional.admission.refusals.join(' | ')}`
    : undefined;

  const conditions: BenchmarkCondition[] = [
    { id: 'A', label: 'primitive-only', mode: 'primitive-only', library: empty },
    {
      id: 'B',
      label: 'conventional reuse (valid sources)',
      mode: 'recovery-dependent',
      library: conventional.library,
      ...(blocker === undefined ? {} : { blocker }),
    },
    { id: 'C', label: 'radiotrophic recovery (rejected sources)', mode: 'recovery-dependent', library: recovered },
  ];
  return {
    conditions,
    conventional: conventional.admission,
    compositions: [
      describeLibrary('A', empty),
      describeLibrary('B', conventional.library),
      describeLibrary('C', recovered),
    ],
  };
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const cell = (value: number | string | null): string => (value === null ? '-' : String(value));

export function formatReport(setup: BenchmarkSetup, runs: readonly BenchmarkRun[]): string {
  const lines: string[] = [];
  lines.push('### Library composition');
  for (const c of setup.compositions) {
    lines.push(`- ${c.label}: ${c.fragments} fragment(s); gates per fragment [${c.gateCounts.join(', ')}]; ` +
      `signatures [${c.signatures.join(', ')}]; sources [${c.sourceCircuits.join(', ')}]`);
  }
  lines.push(`- B admission attempt: extracted ${setup.conventional.extracted}, admitted ${setup.conventional.admitted}` +
    (setup.conventional.refusals.length > 0 ? `; refusals: ${setup.conventional.refusals.join(' | ')}` : ''));
  lines.push('');
  lines.push('### Runs');
  lines.push('| objective | cond | limits (gates/depth/budget) | outcome | result kind | correct | gates | depth | first-found effort | total effort | enum steps | duplicate evals | ms | reuse inst (functional) | reuse gates | sources | termination | trace dropped |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const run of runs) {
    if (!run.executed) {
      lines.push(`| ${run.objectiveId} | ${run.conditionId} | - | BLOCKED | - | - | - | - | - | - | - | - | - | - | - | - | - | - |`);
      continue;
    }
    const r: ExecutedRun = run;
    lines.push(`| ${r.objectiveId} | ${r.conditionId} | ${r.limits.maxGates}/${r.limits.maxDepth}/${r.limits.searchBudget} | ` +
      `${r.outcome} | ${r.resultKind} | ${cell(r.correct === null ? null : String(r.correct))} | ${cell(r.gateCount)} | ${cell(r.depth)} | ` +
      `${cell(r.discoveryEffort)} | ${cell(r.totalEffort)} | ${cell(r.enumerationSteps)} | ${cell(r.duplicateEvaluations)} | ` +
      `${Math.round(r.runtimeMs)} | ${r.reuse.instances} (${r.reuse.functionalInstances}) | ${r.reuse.gates} | ` +
      `${r.reuse.distinctSources.join(',') || '-'} | ${cell(r.termination)}${r.enumerationCapReached ? ' [enum cap]' : ''} | ${r.traceEntriesDropped} |`);
  }
  return lines.join('\n');
}
