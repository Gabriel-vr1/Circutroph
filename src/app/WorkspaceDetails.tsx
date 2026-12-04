import { useMemo, useState } from 'react';
import { evidenceFromAnalysis, generateTruthTable } from '../engine';
import type { CircuitSpec, SignalMap, SpecTruthTableRow } from '../engine';
import { Readings, TruthTable } from './InspectorParts';
import { BenchmarkTable, EvaluationComparison, ExperimentHistory, MaterialPicker, ProvenanceList, TargetTable, TraceView } from './WorkstationPanels';
import { emptyTruthTable, specWithTable, textOfIssues } from './project';
import type { Experiment, Material, Source } from './project';
import type { Project } from './useProject';

export function WorkspaceDetails({ project: p }: { project: Project }) {
  const { workspace, currentTab, source, analysis, extraction, shownFragment, active, candidate } = p;
  switch (currentTab) {
    case 'Failure evidence': return <Evidence analysis={analysis} pick={p.updateAssignment} />;
    case 'Expected & actual': return workspace === 'Material' && source
      ? <SourceTable key={source.circuit.id} source={source} assign={p.updateAssignment} readOnly={Boolean(p.snapshot)} save={p.addSpec} />
      : active ? <TruthTable inputs={active.objective.inputs} outputs={active.objective.outputs} rows={active.objective.truthTable}
        {...(candidate ? { circuit: candidate.circuit } : {})} setAssignment={p.updateAssignment} /> : <p className="muted">Select an experiment to inspect its target truth table.</p>;
    case 'Fragment library': return <MaterialPicker material={p.material} included={p.included} sources={p.sources} select={p.goToFragment} setKeys={p.adjustKeys} />;
    case 'Boundary truth table': return shownFragment ? <FragmentTable key={shownFragment.key} material={shownFragment}
      assign={(value) => { p.setIsolated(true); p.setSamples((previous) => ({ ...previous, [shownFragment.key]: value })); }} />
      : <p className="muted">Choose a recovered fragment to inspect its boundary and truth table.</p>;
    case 'Admission report': return extraction ? <div className="evidence">
      <Readings items={[
        ['Candidates considered', extraction.report.candidatesConsidered], ['Admitted candidates', extraction.fragments.length],
        ['Refusals', extraction.refusals.length], ['Traversal steps', extraction.report.stepsUsed],
        ['Skipped by limits', extraction.report.skippedForLimits], ['Truncated', extraction.report.truncated ? extraction.report.truncationReasons.join(', ') : 'No'],
      ]} />
      {extraction.refusals.length > 0 && <ul>{extraction.refusals.map((message, index) => <li key={index}>{message}</li>)}</ul>}
      <Evidence analysis={extraction.analysis} pick={p.updateAssignment} />
    </div> : <p className="muted">Run extraction for the selected source to review admission decisions.</p>;
    case 'Experiment history': return <ExperimentHistory experiments={p.history.experiments} {...(active ? { active: active.id } : {})} select={p.chooseExperiment} />;
    case 'Candidates': return <CandidatePicker run={active} index={p.candidateIndex} choose={p.chooseCandidate} />;
    case 'Target truth table': return <TargetTable objective={p.objective} setObjective={p.editObjective} setAssignment={p.updateAssignment} />;
    case 'Transformation log': return active?.result ? <TraceView entries={active.result.trace.entries} dropped={active.result.trace.droppedEntries ?? 0} /> : <p className="muted">The engine records transformation events during a run.</p>;
    case 'Provenance': return candidate ? <ProvenanceList instances={candidate.fragmentInstances} openSource={p.openProvenance} /> : <p className="muted">Select a verified candidate to inspect its sources.</p>;
    case 'Run comparison': return active ? <EvaluationComparison current={active} candidateIndex={p.candidateIndex}
      experiments={p.history.experiments} /> : <p className="muted">Complete a synthesis run to compare measured results.</p>;
    case 'Benchmark': return <BenchmarkTable />;
    default: return null;
  }
}

function Evidence({ analysis, pick }: { analysis: Project['analysis']; pick: (assignment: SignalMap) => void }) {
  if (!analysis) return <p className="muted">Attach a specification or record an explicit contextual rejection to assess recovery eligibility.</p>;
  const eligible = evidenceFromAnalysis(analysis).ok;
  return <div className="evidence">
    <Readings items={[['Recovery evidence', eligible ? 'Eligible' : 'Unavailable'], ['Analysis', analysis.outcome.replaceAll('-', ' ')],
      ['Functional verdict', analysis.functionalVerdict ?? 'Unassessed'], ['Rows compared', analysis.rowsCompared], ['Rows with a mismatch', analysis.counterexamples.length],
      ['Output mismatches (total)', analysis.mismatchCount],
      ['Contextual reason', analysis.rejectionReason], ['Evidence ID', analysis.analysisId]]} />
    {analysis.issues.length > 0 && <p className="error-text">{textOfIssues(analysis.issues)}</p>}
    {analysis.counterexamples.length > 0 && <div className="counterexamples"><h3>Counterexamples</h3>{analysis.counterexamples.map((example, index) =>
      <button key={index} onClick={() => pick(example.inputs)}><strong>{Object.entries(example.inputs).map(([id, value]) => id + '=' + Number(value)).join(' · ')}</strong>
        <small>{example.mismatchedOutputs.map((id) => id + ' expected ' + Number(example.expected[id]) + ', actual ' + Number(example.actual[id])).join(' · ')}</small></button>)}</div>}
  </div>;
}

function SourceTable({ source, assign, readOnly, save }: { source: Source; assign: (values: SignalMap) => void; readOnly: boolean; save: (spec: CircuitSpec) => void }) {
  const [draft, setDraft] = useState<readonly SpecTruthTableRow[] | null>(null);
  const inputs = source.spec?.inputs ?? source.circuit.inputs.map(({ id }) => id);
  const outputs = source.spec?.outputs ?? source.circuit.outputs.map(({ id }) => id);
  const rows = source.spec?.truthTable ?? [];
  const compatible = inputs.length === source.circuit.inputs.length && outputs.length === source.circuit.outputs.length &&
    source.circuit.inputs.every(({ id }) => inputs.includes(id)) && source.circuit.outputs.every(({ id }) => outputs.includes(id));
  return <div>
    {compatible && !readOnly && inputs.length <= 12 && <div className="inline-actions">
      {draft ? <><button className="run-action" onClick={() => { save(specWithTable(source, draft)); setDraft(null); }}>Apply specification</button><button onClick={() => setDraft(null)}>Discard edits</button></>
        : <button onClick={() => setDraft(rows.length ? rows : emptyTruthTable(inputs, outputs))}>{rows.length ? 'Edit expected outputs' : 'Create expected truth table'}</button>}
    </div>}
    {!compatible && <p className="error-text">The specification interface does not match the selected circuit.</p>}
    {(draft ?? rows).length > 0 && <TruthTable inputs={inputs} outputs={outputs} rows={draft ?? rows} setAssignment={assign}
      {...(draft ? { update: (position: number, output: string) => setDraft(draft.map((row, index) => index === position ?
        { ...row, outputs: { ...row.outputs, [output]: !row.outputs[output] } } : row)) } : compatible ? { circuit: source.circuit } : {})} />}
  </div>;
}

function FragmentTable({ material, assign }: { material: Material; assign: (values: SignalMap) => void }) {
  const result = useMemo(() => generateTruthTable(material.fragment.circuit), [material]);
  if (!result.ok) return <p className="error-text">{textOfIssues(result.issues)}</p>;
  const { inputIds, outputIds, rows } = result.value;
  return <TruthTable inputs={inputIds} outputs={outputIds} setAssignment={assign} rows={rows.map(({ inputs, outputs }) => ({
    inputs: Object.fromEntries(inputIds.map((id, index) => [id, inputs[index]!])),
    outputs: Object.fromEntries(outputIds.map((id, index) => [id, outputs[index]!])),
  }))} />;
}

export function CandidatePicker({ run, index, choose, compact = false }: {
  run: Experiment | undefined; index: number; choose: (index: number) => void; compact?: boolean;
}) {
  const candidates = run?.result?.candidates ?? [];
  if (candidates.length === 0) return <p className="muted">{run?.result?.trace.terminationReason ??
    (run?.status === 'running' ? 'The engine is searching for a verified circuit.' : run?.status === 'cancelled' ? 'This run was cancelled.' : run?.error ?? 'Run synthesis to see verified candidates.')}</p>;
  return compact ? <label className="field-stack">Candidate<select value={index} onChange={(event) => choose(Number(event.target.value))}>
    {candidates.map((item, position) => <option key={position} value={position}>Candidate {position + 1} · {item.gateCount} gates</option>)}
  </select></label> : <div className="history-grid">{candidates.map((item, position) => <button key={position} className={`history-card ${index === position ? 'active' : ''}`}
    aria-pressed={index === position} onClick={() => choose(position)}>
    <span className="small-cap">Verified candidate {position + 1}</span><strong>{item.gateCount} gates · depth {item.depth}</strong>
    <span>{item.fragmentInstances.length} fragment instances</span><small>Found at effort {item.searchEffort}</small>
  </button>)}</div>;
}
