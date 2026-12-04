import demoData from '../../data/synthesis-demo.json?raw';
import benchmarkReport from '../../.kiro/specs/stage-4-comparative-evaluation/benchmark-results.md?raw';
import {
  DEFAULT_EXTRACTION_LIMITS, FragmentLibrary, MAX_ENUMERATION_STEPS, analyzeAgainstSpec, evidenceFromAnalysis,
  extractFragments, parseCircuitJson, parseSpecJson,
} from '../engine';
import type {
  Circuit, CircuitSpec, EngineResult, ExtractionLimits, ExtractionReport, FailureAnalysis,
  Fragment, SearchPolicy, SignalMap, SynthesisObjective, SynthesisResult, SpecTruthTableRow,
} from '../engine';

const fixtures = import.meta.glob<string>('../../data/*.json', { eager: true, query: '?raw', import: 'default' });

export type Workspace = 'Material' | 'Extraction' | 'Synthesis' | 'Evaluation';
export type Objective = Omit<SynthesisObjective, 'library'>;
export interface Source {
  circuit: Circuit;
  spec: CircuitSpec | null;
  rejection: string;
}
export interface Extraction {
  analysis: FailureAnalysis | null;
  report: ExtractionReport;
  fragments: readonly Fragment[];
  refusals: readonly string[];
}
export interface Material {
  key: string;
  sourceId: string;
  fragment: Fragment;
}
export interface ExperimentInput {
  label: string;
  objective: Objective;
  library: string;
  sources: readonly Source[];
}
export interface Experiment extends ExperimentInput {
  id: number;
  status: 'running' | 'complete' | 'cancelled' | 'error';
  result?: SynthesisResult;
  runtime?: number;
  error?: string;
}
export interface Preset extends Objective {
  id: string;
  description: string;
  library: 'all' | 'empty' | 'xor1' | 'xor4';
}
export const presets = (JSON.parse(demoData) as { objectives: Preset[] }).objectives;
export const defaultPreset = presets.find((preset) => preset.id === 'full-adder-two-output')!;
export const benchmarkHeadings = (benchmarkReport.split('\n').find((line) => line.startsWith('| objective |')) ?? '')
  .split('|').slice(1, -1).map((value) => value.trim());
export const benchmarkRows = benchmarkReport.split('\n').filter((line) => /^\| [a-z0-9-]+ \| [ABC] \|/.test(line))
  .map((line) => line.split('|').slice(1, -1).map((value) => value.trim()));
export { benchmarkReport };

/**
 * Why the engine stopped. Prefers the engine's structured stop (reason, policy
 * and hard limits reached); falls back to the legacy terminal trace entry for a
 * result that carries none (for example a result stored before structured stops).
 */
export function terminationOf(result: SynthesisResult | undefined): string | null {
  if (result?.searchStop) return result.searchStop.reason;
  const entry = result?.trace.entries.find(({ type }) => type === 'search-terminated');
  return entry?.type === 'search-terminated' ? entry.reason : null;
}

/** Hard limits the engine reports having reached, e.g. `enumeration-cap`. Empty when none or unknown. */
export function limitsReachedOf(result: SynthesisResult | undefined): readonly string[] {
  return result?.searchStop?.limitsReached ?? [];
}

export const searchPolicyLabels: Record<SearchPolicy, string> = {
  'bounded-optimisation': 'Bounded optimisation',
  'first-verified': 'First verified candidate',
};

/** True when the engine's hard enumeration cap truncated operand enumeration. */
export function enumerationCapReached(result: SynthesisResult | undefined): boolean {
  return (result?.searchAccounting?.enumerationSteps ?? 0) > MAX_ENUMERATION_STEPS;
}

/** Problem with the configured limits, or null. Synthesis limits must be positive integers. */
export function limitProblem(objective: Objective): string | null {
  const bad = (['maxGates', 'maxDepth', 'searchBudget'] as const).filter((key) =>
    !Number.isSafeInteger(objective[key]) || objective[key] < 1);
  return bad.length ? 'Gate, depth and effort limits must be positive whole numbers.' : null;
}

export function textOfIssues(issues: readonly { message: string }[]): string {
  return issues.map(({ message }) => message).join(' · ');
}

export function requireValue<T>(result: EngineResult<T>): T {
  if (!result.ok) throw new Error(textOfIssues(result.issues));
  return result.value;
}

export function fixtureCircuit(id: string): Circuit {
  return requireValue(parseCircuitJson(fixtures[`../../data/${id}.json`] ?? ''));
}

export function loadDemonstration(): Source[] {
  return [
    ['wrong-carry-adder', 'wrong-carry-adder', ''],
    ['broken-adder', 'broken-adder', ''],
    ['mixed-fragment-source', 'mixed-fragment-source', ''],
    ['contextual-reject', 'mux2', 'Contextual gate allowance'],
    ['half-adder', 'half-adder', ''],
    ['mux2', 'mux2', ''],
    ['full-adder', '', ''],
    ['gates', '', ''],
  ].map(([id, spec, rejection]) => ({
    circuit: fixtureCircuit(id!), spec: spec ? requireValue(parseSpecJson(fixtures[`../../data/${spec}.spec.json`] ?? '')) : null,
    rejection: rejection ?? '',
  }));
}

/**
 * Specification after the expected outputs of `source` were edited. An existing
 * specification keeps every other field (id, name, description, target); only
 * the truth table changes.
 */
export function specWithTable(source: Source, truthTable: readonly SpecTruthTableRow[]): CircuitSpec {
  if (source.spec) return { ...source.spec, truthTable };
  return {
    id: source.circuit.id + '-spec',
    inputs: source.circuit.inputs.map(({ id }) => id),
    outputs: source.circuit.outputs.map(({ id }) => id),
    truthTable,
  };
}

export function inspectSource(source: Source): FailureAnalysis | null {
  if (!source.spec && !source.rejection.trim()) return null;
  const spec = source.spec ?? {
    id: 'context-only',
    inputs: source.circuit.inputs.map(({ id }) => id),
    outputs: source.circuit.outputs.map(({ id }) => id),
  };
  return analyzeAgainstSpec(source.circuit, spec, source.rejection.trim() ? { rejection: { reason: source.rejection.trim() } } : {});
}

export function extractSource(source: Source, limits: ExtractionLimits): Extraction {
  const analysis = inspectSource(source);
  const evidence = analysis && evidenceFromAnalysis(analysis);
  const report = requireValue(extractFragments(source.circuit, {
    limits, ...(evidence?.ok ? { recoveryEvidence: evidence.value } : {}),
  }));
  const verification = new FragmentLibrary();
  const fragments: Fragment[] = [];
  const refusals: string[] = [];
  for (const fragment of report.fragments) {
    const admission = verification.addFragment(fragment);
    if (admission.ok) fragments.push(fragment);
    else refusals.push(`${fragment.rootGateId} · ${textOfIssues(admission.issues)}`);
  }
  return { analysis, report, fragments, refusals };
}

export function seedExtractions(sources: readonly Source[]): Record<string, Extraction> {
  return Object.fromEntries(sources.slice(0, 4).map((source) => [
    source.circuit.id, extractSource(source, DEFAULT_EXTRACTION_LIMITS),
  ]));
}

export function materialFrom(extractions: Readonly<Record<string, Extraction>>): Material[] {
  return Object.entries(extractions).flatMap(([sourceId, extraction]) =>
    extraction.fragments.map((fragment) => ({
      sourceId, fragment,
      key: JSON.stringify([sourceId, fragment.rootGateId, fragment.circuit.gates.map(({ id }) => id), fragment.structuralKey]),
    })));
}

export function presetMaterial(preset: Preset, material: readonly Material[]): string[] {
  return material.filter(({ fragment, sourceId }) => {
    if (preset.library === 'all') return true;
    if (preset.library === 'empty') return false;
    return fragment.signature === '2:0110' && (preset.library === 'xor1'
      ? fragment.circuit.gates.length === 1 && sourceId === 'wrong-carry-adder'
      : fragment.circuit.gates.length === 4 && sourceId === 'mixed-fragment-source');
  }).map(({ key }) => key);
}

export function presetObjective(preset: Preset): Objective {
  const { inputs, outputs, truthTable, maxGates, maxDepth, searchBudget, mode } = preset;
  return { inputs, outputs, truthTable, maxGates, maxDepth, searchBudget, mode };
}

export function buildLibrary(material: readonly Material[], keys: readonly string[]): FragmentLibrary {
  const selected = new Set(keys);
  const library = new FragmentLibrary();
  for (const { key, fragment } of material) {
    if (selected.has(key)) requireValue(library.addFragment(fragment));
  }
  return library;
}

export function bitsFor(ids: readonly string[], state: SignalMap): SignalMap {
  return Object.fromEntries(ids.map((id) => [id, state[id] === true]));
}

export function emptyTruthTable(inputs: readonly string[], outputs: readonly string[]): SpecTruthTableRow[] {
  return Array.from({ length: 2 ** inputs.length }, (_, row) => ({
    inputs: Object.fromEntries(inputs.map((id, bit) => [id, Boolean(row & (1 << (inputs.length - 1 - bit)))])),
    outputs: bitsFor(outputs, {}),
  }));
}

export function exportJson(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
