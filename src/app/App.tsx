import { useMemo, useState } from 'react';
import { CIRCUIT_FORMAT, CIRCUIT_VERSION, parseSpecJson } from '../engine';
import type { ExtractionLimits } from '../engine';
import { scopeLine } from '../engine/meta';
import { CircuitView, Icon, sourceColor } from './CircuitView';
import { Welcome } from './Welcome';
import { GraphReadings, Readings, Section } from './InspectorParts';
import { FragmentCard, MaterialPicker, ProvenanceList, SynthesisControls, objectiveName, tone } from './WorkstationPanels';
import { exportJson, inspectSource, requireValue } from './project';
import { CandidatePicker, WorkspaceDetails } from './WorkspaceDetails';
import { errorMessage, tabs, useProject } from './useProject';
import type { Project } from './useProject';

const stages = [['Material', 'layers'], ['Extraction', 'chip'], ['Synthesis', 'network'], ['Evaluation', 'clipboard']] as const;
const titles = { Material: 'Source investigation', Extraction: 'Extraction canvas', Synthesis: 'Synthesis canvas', Evaluation: 'Candidate evaluation' };
const headings = { Material: 'Source Investigation', Extraction: 'Extraction Canvas', Synthesis: 'Synthesis Canvas', Evaluation: 'Candidate Evaluation' };
const limitLabels: Record<keyof ExtractionLimits, string> = {
  maxGates: 'Gates per fragment', maxBoundaryInputs: 'Boundary inputs', maxFragments: 'Fragment limit', maxTraversalSteps: 'Traversal budget',
};

export default function App() {
  // All project state lives here, above the welcome/workstation switch, so
  // revisiting the introduction never discards sources, material or experiments.
  const p = useProject();
  const [view, setView] = useState<'welcome' | 'workstation'>('welcome');
  const [left, showLeft] = useState(true);
  const [right, showRight] = useState(true);
  const [details, showDetails] = useState(true);
  const { active, workspace, currentTab } = p;
  if (view === 'welcome') {
    return <Welcome
      explore={() => { p.restoreDemos(); setView('workstation'); }}
      open={() => setView('workstation')} />;
  }
  return <main className="workstation">
    <header className="app-header">
      <div className="brand"><span className="brand-mark"><Icon name="pulse" size={28} /></span><h1>Circutroph</h1></div>
      <div className="project-label"><Icon name="folder" /> <span>Project:</span> Recovery Lab <i aria-hidden="true">⌄</i></div>
      <div className="header-actions">
        <button onClick={() => setView('welcome')} aria-label="Show introduction"><Icon name="book" /> <span>Introduction</span></button>
        <button onClick={() => showLeft(!left)} aria-pressed={left} aria-label="Toggle project explorer"><Icon name="panel" /> <span>Explorer</span></button>
        <button onClick={() => showRight(!right)} aria-pressed={right} aria-label="Toggle inspector"><Icon name="panel" /> <span>Inspector</span></button>
        <button disabled={!active} onClick={() => active && exportJson('experiment-' + active.id + '.json', active)}><Icon name="download" /> <span>Export run</span></button>
      </div>
    </header>
    <nav className="stages" aria-label="Workspaces">
      {stages.map(([name, icon], index) => <button key={name} aria-current={workspace === name ? 'page' : undefined} className={workspace === name ? 'active' : ''}
        onClick={() => p.changeStage(name)}><Icon name={icon} size={24} /><span className="stage-number">0{index + 1}</span> {name}</button>)}
    </nav>
    <div className={`workspace-grid ${left ? '' : 'no-left'} ${right ? '' : 'no-right'} ${details ? '' : 'details-collapsed'}`}>
      {left ? <ProjectExplorer p={p} close={() => showLeft(false)} />
        : <button className="rail rail-left" aria-label="Show project explorer" onClick={() => showLeft(true)}><Icon name="folder" /><span>Explorer</span></button>}
      <EngineeringCanvas p={p} />
      {right ? <Inspector p={p} close={() => showRight(false)} />
        : <button className="rail rail-right" aria-label="Show inspector" onClick={() => showRight(true)}><Icon name="clipboard" /><span>Inspector</span></button>}
      <section className="panel bottom-panel" aria-label="Contextual information">
        <div className="bottom-tabs" role="tablist" aria-label={workspace + ' details'}>{tabs[workspace].map((tab) =>
          <button key={tab} role="tab" aria-selected={currentTab === tab} onClick={() => { p.selectTab(tab); showDetails(true); }}>
            <Icon name={tab.includes('history') ? 'clock' : tab.includes('truth') ? 'chip' : tab.includes('log') ? 'network' : 'clipboard'} />{tab}
          </button>)}
          <button className="details-toggle" aria-expanded={details} aria-label={details ? 'Collapse details' : 'Expand details'}
            onClick={() => showDetails(!details)}>{details ? '▾' : '▴'}</button></div>
        {details && <div className="tab-content" role="tabpanel" aria-label={currentTab}><WorkspaceDetails project={p} /></div>}
      </section>
    </div>
    {p.error && <div className="error-banner" role="alert"><span>{p.error}</span><button aria-label="Dismiss error" onClick={() => p.setError('')}>×</button></div>}
    <footer className="app-footer"><span><span className="indicator" /> {scopeLine()}</span>
      <span>{p.sources.length} sources <i /> {p.material.length} admitted fragments <i /> {p.history.experiments.length} experiments</span></footer>
  </main>;
}

/** Verdict mark for the explorer tree, from the engine's own analysis of each source. */
function verdictOf(analysis: ReturnType<typeof inspectSource>): 'failed' | 'passed' | 'open' {
  if (!analysis) return 'open';
  if (analysis.outcome === 'functionally-incorrect' || analysis.outcome === 'contextually-rejected') return 'failed';
  return analysis.functionalVerdict === 'correct' ? 'passed' : 'open';
}

function ProjectExplorer({ p, close }: { p: Project; close: () => void }) {
  const verdicts = useMemo(() => new Map(p.sources.map((entry) => [entry.circuit.id, verdictOf(inspectSource(entry))])), [p.sources]);
  return <aside className="panel project-explorer" aria-label="Project explorer">
    <div className="panel-heading"><Icon name="folder" /><h2>Source Projects &amp; Fragments</h2><Icon name="filter" size={16} /><button className="icon-button" aria-label="Collapse project explorer" onClick={close}>‹</button></div>
    <div className="aside-inner">
      <div className="source-tools"><label className="file-button"><Icon name="upload" /> Import circuits<input type="file" accept=".json,application/json" multiple aria-label="Import circuits"
        onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void p.importCircuits(files); }} /></label>
      <button onClick={p.restoreDemos}>Load demos</button></div>
      <h3 className="tree-heading"><span className="caret" aria-hidden="true">▾</span> Source Projects ({p.sources.length})</h3>
      <div className="source-tree">{p.sources.map(({ circuit, rejection, spec }) =>
        <button key={circuit.id} className={p.sourceId === circuit.id && !p.snapshot ? 'selected' : ''} onClick={() => p.selectSource(circuit.id)} style={tone(circuit.id)}>
          <span className={`verdict verdict-${verdicts.get(circuit.id) ?? 'open'}`} aria-hidden="true" /><span><strong>{circuit.name ?? circuit.id}</strong>
            <small>{rejection ? 'Contextual rejection' : spec ? 'Specification attached' : 'Source graph'}</small></span>
        </button>)}</div>
      <h3 className="tree-heading library-heading"><Icon name="flask" /> Fragment Library (Recovered) <span>{p.material.length}</span></h3>
      <MaterialPicker material={p.material} included={p.included} sources={p.sources} select={p.goToFragment} setKeys={p.adjustKeys} collectionOnly />
      <div className="sidebar-summary"><span className="indicator" /> <strong>{p.included.length}</strong> selected for synthesis</div>
    </div>
  </aside>;
}

function EngineeringCanvas({ p }: { p: Project }) {
  const { sourceWorkspace, workspace, source, circuit, candidate, active, shownFragment } = p;
  const title = sourceWorkspace ? shownFragment && p.isolated ? 'Isolated fragment' : source?.circuit.name ?? source?.circuit.id :
    candidate ? 'Synthesized candidate ' + (p.candidateIndex + 1) + ' (run ' + active?.id + ')' : circuit ? 'Reference design, not synthesized · ' + (circuit.name ?? circuit.id) : 'Candidate circuit';
  const picked = p.material.filter(({ key }) => p.included.includes(key));
  const featured = [...new Set([...picked, ...p.material].map(({ sourceId }) => sourceId))].slice(0, 3)
    .map((id) => picked.find((item) => item.sourceId === id) ?? p.material.find((item) => item.sourceId === id)!);
  return <section className="panel engineering" aria-label={titles[workspace]}>
    <div className="panel-heading canvas-heading"><Icon name={workspace === 'Synthesis' ? 'flask' : 'network'} size={20} /><h2>{headings[workspace]}</h2>
      <span className="canvas-context">{sourceWorkspace ? (p.snapshot ? 'Experiment source snapshot' : source?.circuit.id)
        : workspace === 'Synthesis' ? (active ? `Viewing run ${active.id} · ${active.label}` : 'No run yet') + ` · next run: ${objectiveName(p.preset)}`
          : active ? `Run ${active.id} · ${active.label}` : 'Session results'}</span>
    </div>
    <div className="central-content">
      {workspace === 'Synthesis' && featured.length > 0 && <>
        <aside className="material-rail" aria-label="Recovered fragments">
          <h3>Recovered Fragments (Inputs)</h3>
          <div className="rail-cards">{featured.map((entry) => <FragmentCard key={entry.key} material={entry} included={p.included.includes(entry.key)}
            pick={() => p.goToFragment(entry)} toggle={() => p.adjustKeys([entry.key], !p.included.includes(entry.key))} />)}</div>
          <button className="plain-action" onClick={() => p.changeStage('Extraction')}>Browse library <Icon name="arrow" /></button>
        </aside>
        {/* Ribbons run from each offered fragment into the synthesis step; only fragments actually offered are drawn. */}
        <div className={`synth-flow ${p.history.running ? 'running' : ''}`} aria-hidden="true">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none">
            {featured.map((entry, index) => {
              const y = ((index + 0.5) / featured.length) * 92 + 2;
              return <path key={entry.key} d={`M0 ${y} C44 ${y}, 40 50, 66 50`} style={{ stroke: sourceColor(entry.sourceId) }} />;
            })}
          </svg>
          <div className="synth-badge"><Icon name="network" size={24} /></div>
          <span className="synth-label">Synthesis<small>Stitching &amp; Adaptation</small></span>
        </div>
      </>}
      <div className="graph-host">
        {circuit ? <CircuitView key={p.graphKey} circuit={circuit} assignment={p.assignment} setAssignment={p.updateAssignment} selection={p.selection} select={p.selectObject}
          title={title ?? 'Circuit'} {...(sourceWorkspace ? { highlight: shownFragment && !p.isolated ? shownFragment.fragment.provenance[0]?.originalGateIds ?? [] : p.marked }
            : candidate ? { instances: candidate.fragmentInstances } : {})} /> :
          <div className="graph-empty"><Icon name="network" size={34} /><h3>{active?.status === 'running' ? 'Engine search running' : active?.status === 'cancelled' ? 'Experiment cancelled' : 'No circuit to display'}</h3>
            <p>{active?.result?.trace.terminationReason ?? (sourceWorkspace ? 'Select or import a source circuit.' : 'Choose an objective and run synthesis to inspect a verified circuit.')}</p></div>}
        {shownFragment && <div className="graph-foot"><span className="source-dot" style={tone(shownFragment.sourceId)} /> {shownFragment.fragment.rootGateId} · {shownFragment.fragment.signature}
          <button onClick={() => { p.setIsolated(!p.isolated); p.selectObject(null); }}>{p.isolated ? 'Show source highlight' : 'Isolate fragment'}</button></div>}
        {workspace === 'Synthesis' && circuit && <div className="graph-foot"><strong className="legend-title"><Icon name="layers" size={14} /> Provenance (fragment source)</strong><span className="legend-line" />{candidate ? 'Primitive gate' : 'Reference design (hand-built, not a result)'}{candidate &&
          [...new Set(candidate.fragmentInstances.map(({ provenance }) => provenance.sourceCircuitId))].map((id) =>
            <span key={id} className="legend-item" style={tone(id)}><span className="source-dot" />{id}</span>)}
          <span className="graph-hint">Select a gate or toggle an input</span></div>}
      </div>
    </div>
  </section>;
}

function Inspector({ p, close }: { p: Project; close: () => void }) {
  const { workspace, sourceWorkspace, source, snapshot, active, candidate, selectedInstance } = {
    ...p, selectedInstance: p.selection?.kind === 'gate' ?
      p.candidate?.fragmentInstances.find((item) => Object.values(item.gateMapping).some((id) => p.selection?.kind === 'gate' && id === p.selection.id)) : undefined,
  };
  return <aside className="panel inspector" aria-label="Context inspector">
    <div className="panel-heading"><Icon name="clipboard" /><h2>{workspace === 'Synthesis' ? 'Objective & controls' : workspace === 'Evaluation' ? 'Run inspector' : 'Context inspector'}</h2>
      <button className="icon-button" aria-label="Collapse inspector" onClick={close}>›</button></div>
    <div className="aside-inner">
      {workspace === 'Synthesis' && <SynthesisControls objective={p.objective} preset={p.preset} current={active} running={p.history.running}
        editing={p.editing} setEditing={p.setEditing} setPreset={p.changePreset} setObjective={p.editObjective} execute={p.run}
        cancel={p.history.stop} hasMaterial={p.included.length > 0} />}
      {sourceWorkspace && source && <Section title="Source design">
        <Readings items={[[ 'Identifier', source.circuit.id ], ['Specification', source.spec?.id ?? 'Unassigned'],
          ['Functional verdict', p.analysis?.functionalVerdict ?? 'Unassessed'], ['Assessment', p.analysis?.outcome.replaceAll('-', ' ') ?? 'No evidence']]} />
        {snapshot ? <button onClick={() => p.selectSource(source.circuit.id)}>Return to live project</button> : <button onClick={p.removeSource}>Remove source</button>}
      </Section>}
      {workspace === 'Material' && source && !snapshot && <Section title="Specification & rejection">
        <div className="field-stack">
          <label className="file-button"><Icon name="upload" /> Attach specification<input type="file" accept=".json,application/json" aria-label="Attach specification"
            onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void file.text().then((value) => p.addSpec(requireValue(parseSpecJson(value)))).catch((issue: unknown) => p.setError(errorMessage(issue))); }} /></label>
          <button onClick={() => p.selectTab('Expected & actual')}>Open expected truth table</button>
          <label>Contextual rejection reason<textarea value={source.rejection} onChange={(event) => p.updateSource({ ...source, rejection: event.target.value })} placeholder="Optional engineering reason" /></label>
          <button className="plain-action" onClick={() => p.changeStage('Extraction')}>Open extraction <Icon name="arrow" /></button>
        </div>
      </Section>}
      {workspace === 'Extraction' && source && !snapshot && <Section title="Extraction limits">
        <div className="field-stack">{(Object.keys(limitLabels) as (keyof ExtractionLimits)[]).map((key) =>
          <label key={key}>{limitLabels[key]}<input type="number" min="0" value={p.limits[key]} onChange={(event) => p.setLimits({ ...p.limits, [key]: Number(event.target.value) })} /></label>)}
          <button className="run-action" onClick={p.extract}><Icon name="flask" /> Extract and verify</button></div>
      </Section>}
      {p.shownFragment && <Section title="Verified fragment"><Readings items={[
        ['Root', p.shownFragment.fragment.rootGateId], ['Signature', p.shownFragment.fragment.signature],
        ['Method', p.shownFragment.fragment.provenance[0]?.extractionMethod],
        ['Recovery basis', p.shownFragment.fragment.provenance[0]?.recoveryEvidence?.basis],
        ['Original gates', p.shownFragment.fragment.provenance[0]?.originalGateIds.join(', ')],
        ['Boundary', p.shownFragment.fragment.provenance[0]?.boundaryMappings.map((mapping) => mapping.fragmentInputId + ' ← ' + mapping.sourceNodeId).join(' · ')],
      ]} /><button onClick={() => exportJson('fragment-provenance.json', p.shownFragment?.fragment.provenance)}><Icon name="download" /> Export provenance</button></Section>}
      {workspace === 'Evaluation' && <Section title="Session experiments">
        <label className="field-stack">Active run<select value={active?.id ?? 0} onChange={(event) => p.chooseExperiment(Number(event.target.value))}>
          <option value={0}>Choose an experiment</option>{p.history.experiments.map((entry) => <option value={entry.id} key={entry.id}>Run {entry.id} · {entry.label}</option>)}
        </select></label>
        <CandidatePicker run={active} index={p.candidateIndex} choose={p.chooseCandidate} compact />
        {candidate && <div className="export-actions"><button onClick={() => exportJson('synthesized.circuit.json', { format: CIRCUIT_FORMAT, version: CIRCUIT_VERSION, circuit: candidate.circuit })}><Icon name="download" /> Circuit</button>
          <button onClick={() => exportJson('provenance.json', { circuitId: candidate.circuit.id, fragments: candidate.fragmentInstances })}><Icon name="download" /> Provenance</button></div>}
      </Section>}
      {p.circuit && <GraphReadings circuit={p.circuit} assignment={p.assignment} selection={p.selection} />}
      {!sourceWorkspace && selectedInstance && <Section title="Gate provenance"><ProvenanceList instances={[selectedInstance]} openSource={p.openProvenance} /></Section>}
    </div>
  </aside>;
}
