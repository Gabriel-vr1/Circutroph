import { useMemo, useState } from 'react';
import { DEFAULT_EXTRACTION_LIMITS, FragmentLibrary, parseCircuitJson, validateObjective, validateSpec } from '../engine';
import type { CircuitSpec, FragmentInstance, SignalMap } from '../engine';
import type { Selection } from './CircuitView';
import {
  buildLibrary, defaultPreset, extractSource, fixtureCircuit, inspectSource, loadDemonstration, materialFrom,
  presetMaterial, presetObjective, presets, requireValue, seedExtractions, textOfIssues,
} from './project';
import type { Material, Objective, Source, Workspace } from './project';
import { objectiveName } from './WorkstationPanels';
import { useExperiments } from './useExperiments';

const references = { 'full-adder-two-output': fixtureCircuit('full-adder'), 'half-adder-two-output': fixtureCircuit('half-adder') };
export const tabs: Record<Workspace, readonly string[]> = {
  Material: ['Failure evidence', 'Expected & actual'],
  Extraction: ['Fragment library', 'Boundary truth table', 'Admission report'],
  Synthesis: ['Experiment history', 'Candidates', 'Target truth table', 'Transformation log', 'Provenance'],
  Evaluation: ['Run comparison', 'Expected & actual', 'Benchmark', 'Provenance', 'Transformation log'],
};
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
function createProject() {
  const sources = loadDemonstration();
  const extractions = seedExtractions(sources);
  return { sources, extractions, included: presetMaterial(defaultPreset, materialFrom(extractions)) };
}

export function useProject() {
  const [project, setProject] = useState(createProject);
  const [workspace, setWorkspace] = useState<Workspace>('Synthesis');
  const [activeTab, setTab] = useState<Record<Workspace, string>>({
    Material: tabs.Material[0]!, Extraction: tabs.Extraction[0]!, Synthesis: tabs.Synthesis[0]!, Evaluation: tabs.Evaluation[0]!,
  });
  const [sourceId, setSourceId] = useState('wrong-carry-adder');
  const [snapshot, setSnapshot] = useState<Source | null>(null);
  const [fragmentKey, setFragmentKey] = useState('');
  const [isolated, setIsolated] = useState(false);
  const [marked, setMarked] = useState<readonly string[]>([]);
  const [selection, selectObject] = useState<Selection | null>(null);
  const [limits, setLimits] = useState(DEFAULT_EXTRACTION_LIMITS);
  const [preset, setPreset] = useState(defaultPreset.id);
  const [objective, setObjective] = useState<Objective>(() => presetObjective(defaultPreset));
  const [editing, setEditing] = useState(false);
  const [candidateIndex, setCandidateIndex] = useState(0);
  const [error, setError] = useState('');
  const [samples, setSamples] = useState<Record<string, SignalMap>>({});
  const history = useExperiments();
  const { active } = history;
  const { sources, extractions, included } = project;
  const material = useMemo(() => materialFrom(extractions), [extractions]);
  const source = snapshot ?? sources.find(({ circuit }) => circuit.id === sourceId);
  const analysis = useMemo(() => source ? inspectSource(source) : null, [source]);
  const extraction = source && !snapshot && Object.hasOwn(extractions, source.circuit.id) ? extractions[source.circuit.id] : undefined;
  const candidate = active?.result?.candidates[candidateIndex] ?? active?.result?.candidates[0];
  const sourceWorkspace = workspace === 'Material' || workspace === 'Extraction';
  const shownFragment = workspace === 'Extraction' ? material.find(({ key, sourceId: id }) => key === fragmentKey && id === source?.circuit.id) : undefined;
  const reference = references[preset as keyof typeof references];
  const circuit = sourceWorkspace ? (shownFragment && isolated ? shownFragment.fragment.circuit : source?.circuit) :
    candidate?.circuit ?? (workspace === 'Synthesis' && !active ? reference : undefined);
  const graphKey = sourceWorkspace ? shownFragment && isolated ? shownFragment.key : (snapshot ? 'snapshot:' : 'source:') + (source?.circuit.id ?? '') :
    candidate ? 'run:' + active?.id + ':' + candidateIndex : 'objective:' + preset;
  const assignment = samples[graphKey] ?? {};
  const updateAssignment = (value: SignalMap) => setSamples((previous) => ({ ...previous, [graphKey]: value }));
  const selectTab = (tab: string) => setTab((previous) => ({ ...previous, [workspace]: tab }));
  const changeStage = (stage: Workspace) => { setWorkspace(stage); selectObject(null); setError(''); };
  const selectSource = (id: string) => {
    setSourceId(id); setSnapshot(null); setMarked([]); setFragmentKey(''); selectObject(null); setError('');
    if (!sourceWorkspace) changeStage('Material');
  };
  const goToFragment = (item: Material) => {
    setSourceId(item.sourceId); setSnapshot(null); setMarked([]); setFragmentKey(item.key); setIsolated(false);
    setTab((previous) => ({ ...previous, Extraction: 'Boundary truth table' }));
    changeStage('Extraction');
  };
  const chooseCandidate = (index: number) => { setCandidateIndex(index); selectObject(null); };
  const chooseExperiment = (id: number) => { history.selectExperiment(id); chooseCandidate(0); };
  const adjustKeys = (keys: string[], checked: boolean) => setProject((previous) => {
    const updated = new Set(previous.included);
    for (const key of keys) { if (checked) updated.add(key); else updated.delete(key); }
    return { ...previous, included: [...updated] };
  });
  const editObjective = (next: Objective) => {
    setObjective(next); setError('');
    if (next.truthTable !== objective.truthTable) {
      setPreset('custom'); setTab((previous) => ({ ...previous, Synthesis: 'Target truth table' }));
    }
  };

  function invalidateSource(id: string, next: (sources: Source[]) => Source[]) {
    setProject((previous) => {
      const remaining = { ...previous.extractions };
      delete remaining[id];
      const kept = new Set(materialFrom(remaining).map(({ key }) => key));
      return { sources: next(previous.sources), extractions: remaining, included: previous.included.filter((key) => kept.has(key)) };
    });
    setFragmentKey('');
  }
  function updateSource(next: Source) {
    invalidateSource(next.circuit.id, (list) => list.map((entry) => entry.circuit.id === next.circuit.id ? next : entry));
  }
  function removeSource() {
    if (!source || snapshot) return;
    const id = source.circuit.id;
    invalidateSource(id, (items) => items.filter(({ circuit }) => circuit.id !== id));
    selectSource(sources.find(({ circuit }) => circuit.id !== id)?.circuit.id ?? '');
  }
  async function importCircuits(files: File[]) {
    const added: Source[] = [];
    const problems: string[] = [];
    for (const file of files) {
      try {
        const value = requireValue(parseCircuitJson(await file.text()));
        if (sources.some(({ circuit }) => circuit.id === value.id) || added.some(({ circuit }) => circuit.id === value.id)) {
          throw new Error('A circuit with identifier ' + value.id + ' is already present.');
        }
        added.push({ circuit: value, spec: null, rejection: '' });
      } catch (issue) { problems.push(file.name + ' · ' + errorMessage(issue)); }
    }
    if (added.length > 0) {
      setProject((previous) => ({ ...previous, sources: [...previous.sources, ...added.filter((entry) => previous.sources.every(({ circuit }) => circuit.id !== entry.circuit.id))] }));
      selectSource(added[0]!.circuit.id); changeStage('Material');
    }
    setError(problems.join(' · '));
  }
  function restoreDemos() {
    const demo = createProject();
    setProject((previous) => {
      const added = demo.sources.filter(({ circuit }) => previous.sources.every((item) => item.circuit.id !== circuit.id));
      const restored = Object.fromEntries(added.flatMap(({ circuit }) => {
        const result = demo.extractions[circuit.id];
        return result ? [[circuit.id, result] as const] : [];
      }));
      const restoredKeys = new Set(materialFrom(restored).map(({ key }) => key));
      return { sources: [...previous.sources, ...added], extractions: { ...previous.extractions, ...restored },
        included: [...previous.included, ...demo.included.filter((key) => restoredKeys.has(key))] };
    });
    selectSource('wrong-carry-adder'); changeStage('Material');
  }
  function extract() {
    if (!source || snapshot) return;
    try {
      const result = extractSource(source, limits);
      const id = source.circuit.id;
      setProject((previous) => {
        const recovered = { ...previous.extractions, [id]: result };
        const previousKeys = new Set(materialFrom(previous.extractions).map(({ key }) => key));
        const available = materialFrom(recovered).map(({ key }) => key);
        return { ...previous, extractions: recovered, included: available.filter((key) => !previousKeys.has(key) || previous.included.includes(key)) };
      });
      setTab((previous) => ({ ...previous, Extraction: 'Admission report' })); setError('');
    } catch (issue) { setError(errorMessage(issue)); }
  }
  function addSpec(spec: CircuitSpec) {
    if (!source || snapshot) return;
    const checked = validateSpec(spec);
    if (!checked.valid) { setError(textOfIssues(checked.issues)); return; }
    updateSource({ ...source, spec }); setError('');
  }
  function openProvenance(instance: FragmentInstance) {
    const origin = active?.sources.find(({ circuit }) => circuit.id === instance.provenance.sourceCircuitId);
    if (!origin) { setError('The experiment has no source snapshot for this fragment.'); return; }
    setSnapshot(origin); setMarked(instance.provenance.originalGateIds); setSourceId(origin.circuit.id); changeStage('Material');
  }
  function run() {
    try {
      const library = objective.mode === 'primitive-only' ? new FragmentLibrary() : buildLibrary(material, included);
      const validated = validateObjective({ ...objective, library });
      if (!validated.valid) { setError(textOfIssues(validated.issues)); return; }
      setError(''); chooseCandidate(0);
      setTab((previous) => ({ ...previous, Synthesis: 'Candidates' }));
      history.run({ label: objectiveName(preset), objective, library: library.serialize(), sources });
    } catch (issue) { setError(errorMessage(issue)); }
  }
  function changePreset(id: string) {
    setPreset(id); setError('');
    if (id === 'custom') { setEditing(true); selectTab('Target truth table'); return; }
    const item = presets.find(({ id: key }) => key === id);
    if (!item) return;
    setObjective(presetObjective(item));
    setProject((previous) => ({ ...previous, included: presetMaterial(item, material) }));
    setEditing(false);
  }
  return { workspace, currentTab: activeTab[workspace], selectTab, changeStage, source, sourceId, snapshot,
    selectSource, removeSource, updateSource, restoreDemos, importCircuits, sources, analysis, extraction, extract, limits, setLimits,
    material, included, adjustKeys, goToFragment, shownFragment, isolated, marked, setIsolated, selection, selectObject,
    circuit, graphKey, assignment, updateAssignment, setSamples, sourceWorkspace, preset, objective, editObjective, changePreset, editing,
    setEditing, active, candidate, candidateIndex, chooseCandidate, history, chooseExperiment, openProvenance, run, addSpec, error, setError };
}

export type Project = ReturnType<typeof useProject>;
