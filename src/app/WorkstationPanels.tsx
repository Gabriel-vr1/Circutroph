import { useState } from 'react';
import type { CSSProperties } from 'react';
import { MAX_SEARCH_BUDGET, MAX_SYNTHESIS_DEPTH, MAX_SYNTHESIS_GATES } from '../engine';
import type { FragmentInstance, SignalMap, TraceEntry } from '../engine';
import { FragmentGlyph, Icon, sourceColor } from './CircuitView';
import { ObjectiveInterface, Readings, Section, TruthTable, metricsForRun } from './InspectorParts';
import { benchmarkHeadings, benchmarkReport, benchmarkRows, exportJson, limitProblem, limitsReachedOf, presets, searchPolicyLabels, terminationOf } from './project';
import type { Experiment, Material, Objective, Source } from './project';
import type { SearchPolicy } from '../engine';

export function tone(id: string): CSSProperties {
  return { '--source-color': sourceColor(id) } as CSSProperties;
}

export function FragmentCard({ material, active, included, pick, toggle }: {
  material: Material; active?: boolean; included: boolean; pick: () => void; toggle: () => void;
}) {
  return <article className={`fragment-card ${active ? 'active' : ''}`} style={tone(material.sourceId)}>
    <button className="fragment-open" aria-pressed={active} onClick={pick}>
      <strong>{material.sourceId}</strong>
      <small>{material.fragment.rootGateId} · {material.fragment.signature}</small>
      <FragmentGlyph circuit={material.fragment.circuit} />
    </button>
    <label className="fragment-check">
      <input type="checkbox" checked={included} onChange={toggle} aria-label={`Include fragment ${material.fragment.rootGateId} from ${material.sourceId}`} />
    </label>
  </article>;
}

export function MaterialPicker({ material, included, sources, select, setKeys, collectionOnly = false }: {
  material: readonly Material[]; included: readonly string[]; sources: readonly Source[];
  select: (item: Material) => void; setKeys: (keys: string[], checked: boolean) => void; collectionOnly?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [groupBy, setGroup] = useState('source');
  const chosen = new Set(included);
  const filtered = material.filter(({ fragment, sourceId }) =>
    `${fragment.rootGateId} ${fragment.signature} ${sourceId} ${fragment.circuit.gates.map(({ type }) => type).join(' ')}`
      .toLowerCase().includes(query.trim().toLowerCase()));
  const collections = new Map<string, Material[]>();
  for (const entry of filtered) {
    const root = entry.fragment.circuit.gates.find(({ id }) => id === entry.fragment.rootGateId)?.type ?? 'Other';
    const label = groupBy === 'source' ? entry.sourceId : root;
    const group = collections.get(label) ?? [];
    group.push(entry);
    collections.set(label, group);
  }
  return <div className="material-picker">
    <div className="filter-row">
      <label className="search-field"><Icon name="filter" /><input aria-label="Filter fragments" placeholder="Filter fragments…" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      {!collectionOnly && <select aria-label="Group fragments" value={groupBy} onChange={(event) => setGroup(event.target.value)}><option value="source">By source</option><option value="type">By root gate</option></select>}
    </div>
    {collections.size === 0 && <p className="muted">No recovered fragments match.</p>}
    {[...collections].map(([group, entries]) => {
      const label = groupBy === 'source' ? sources.find(({ circuit }) => circuit.id === group)?.circuit.name ?? group : group;
      const keys = entries.map(({ key }) => key);
      const all = keys.every((key) => chosen.has(key));
      return <details key={group} open={query ? true : undefined}>
        <summary>{label} <small>{keys.filter((key) => chosen.has(key)).length}/{keys.length}</small></summary>
        <label className="check-row"><input type="checkbox" checked={all} onChange={() => setKeys(keys, !all)} /> Include {query ? 'matching' : 'all'} in {label}</label>
        {entries.map((entry) => <div className="material-line" key={entry.key} style={tone(entry.sourceId)}>
          <input type="checkbox" checked={chosen.has(entry.key)} aria-label={`Include ${entry.fragment.rootGateId} from ${entry.sourceId}`}
            onChange={(event) => setKeys([entry.key], event.target.checked)} />
          <button onClick={() => select(entry)}><span className="source-dot" />{entry.fragment.rootGateId} <small>{entry.fragment.signature}</small></button>
        </div>)}
      </details>;
    })}
  </div>;
}

export function SynthesisControls({ objective, preset, setPreset, setObjective, current, running, execute, cancel, editing, setEditing, hasMaterial }: {
  objective: Objective; preset: string; setPreset: (id: string) => void; setObjective: (objective: Objective) => void;
  current: Experiment | undefined; running: boolean; execute: () => void; cancel: () => void;
  editing: boolean; setEditing: (editing: boolean) => void; hasMaterial: boolean;
}) {
  const problem = limitProblem(objective);
  return <>
    <div className="target-block">
      <Icon name="network" size={21} />
      <div><span className="small-cap">Next run objective</span><strong>{objectiveName(preset)}</strong>
        <small>{objective.inputs.join(', ')} <span aria-hidden="true">→</span> {objective.outputs.join(', ')}</small></div>
    </div>
    <Section title="Synthesis controls">
      <div className="synthesis-actions"><button className="run-action" disabled={running || problem !== null || (objective.mode === 'recovery-dependent' && !hasMaterial)} onClick={execute}><Icon name="play" /> Run synthesis</button>
        <button className="cancel-action" disabled={!running} onClick={cancel}><Icon name="stop" /> Cancel</button></div>
      {objective.mode === 'recovery-dependent' && !hasMaterial && <p className="muted">Include a recovered fragment before running.</p>}
    </Section>
    <Section title="Configuration">
      <div className="field-stack">
        <label>Objective preset<select aria-label="Objective preset" value={preset} onChange={(event) => setPreset(event.target.value)}>
          {presets.map(({ id }) => <option key={id} value={id}>{objectiveName(id)}</option>)}<option value="custom">Custom objective</option>
        </select></label>
        <label>Material policy<select value={objective.mode} onChange={(event) => setObjective({ ...objective, mode: event.target.value as Objective['mode'] })}>
          <option value="recovery-dependent">Recovered material required</option><option value="primitive-only">Primitive gates only</option>
        </select></label>
        <button className="plain-action" aria-expanded={editing} onClick={() => setEditing(!editing)}><Icon name="chip" /> {editing ? 'Close interface editor' : 'Define custom interface'}</button>
        {editing && <ObjectiveInterface key={`${objective.inputs.join(',')}:${objective.outputs.join(',')}`} objective={objective} apply={setObjective} />}
        <details className="advanced"><summary>Advanced bounds</summary><div className="field-stack">
          <label>Gate limit<input type="number" min="1" max={MAX_SYNTHESIS_GATES} step="1" value={objective.maxGates} onChange={(event) => setObjective({ ...objective, maxGates: Number(event.target.value) })} /></label>
          <label>Depth limit<input type="number" min="1" max={MAX_SYNTHESIS_DEPTH} step="1" value={objective.maxDepth} onChange={(event) => setObjective({ ...objective, maxDepth: Number(event.target.value) })} /></label>
          <label>Effort budget<input type="number" min="1" max={MAX_SEARCH_BUDGET} step="1" value={objective.searchBudget} onChange={(event) => setObjective({ ...objective, searchBudget: Number(event.target.value) })} /></label>
          <label>Search policy<select aria-label="Search policy" value={objective.searchPolicy ?? 'bounded-optimisation'}
            onChange={(event) => setObjective({ ...objective, searchPolicy: event.target.value as SearchPolicy })}>
            {(Object.keys(searchPolicyLabels) as SearchPolicy[]).map((id) => <option key={id} value={id}>{searchPolicyLabels[id]}</option>)}
          </select></label>
          <p className="muted">{(objective.searchPolicy ?? 'bounded-optimisation') === 'first-verified'
            ? 'Stops at the first circuit that passes the bounds and full truth-table verification.'
            : 'Keeps searching within the cost frontier and limits for the fewest gates. Not a global optimality guarantee.'}</p>
          {problem && <p className="error-text" role="alert">{problem}</p>}
        </div></details>
      </div>
    </Section>
    <Section title="Experiment status">
      <div className={`status-note ${running ? 'running' : ''}`} role="status">
        <span className="indicator" />{running ? 'Engine search running' : current ? runStatus(current) : 'Ready to synthesise'}
      </div>
      {!running && current?.result && <Readings items={[
        ['Verified candidates', current.result.candidates.length], ['Search effort', current.result.searchAccounting?.effort],
        ['Runtime', current.runtime === undefined ? '—' : `${current.runtime.toFixed(1)} ms`],
      ]} />}
      {current?.error && <p className="error-text">{current.error}</p>}
      {current?.result && <p className="muted status-description">Viewing run {current.id} · {current.label}. {terminationOf(current.result) ? `Stop: ${terminationOf(current.result)!.replaceAll('-', ' ')}${limitsReachedOf(current.result).length ? ` (limits reached: ${limitsReachedOf(current.result).join(', ')})` : ''}. ` : ''}{current.result.trace.terminationReason}</p>}
    </Section>
  </>;
}

const friendly: Record<string, string> = {
  'full-adder-two-output': '1-bit full adder', 'half-adder-two-output': 'Half adder', parity3: '3-input parity',
  'xor-plus-primitive': 'XOR with control', 'two-fragments': '4-input parity', 'budget-limited': 'Budget-limited parity',
  'unsuccessful-bounded': 'Bounded unsuccessful search', 'primitive-only-parity3': 'Primitive-only parity', custom: 'Custom Boolean objective',
};
export const objectiveName = (id: string) => friendly[id] ?? id;

export function runStatus(run: Experiment) {
  if (run.status === 'cancelled') return 'Cancelled';
  if (run.status === 'running') return 'Search running';
  if (run.status === 'error') return 'Worker error';
  if (run.result?.outcome === 'success') return 'Verified result';
  return run.result?.outcome.replaceAll('-', ' ') ?? 'Complete';
}

export function ExperimentHistory({ experiments, active, select }: {
  experiments: readonly Experiment[]; active?: number; select: (id: number) => void;
}) {
  if (!experiments.length) return <div className="empty-notice"><Icon name="clock" size={22} /><div><strong>No experiments yet</strong><p>Run synthesis to keep a result and its configuration here.</p></div></div>;
  return <div className="history-grid">{experiments.map((run) => <button key={run.id} className={`history-card ${active === run.id ? 'active' : ''}`}
    aria-pressed={active === run.id} onClick={() => select(run.id)}>
    <span className="small-cap">Run {String(run.id).padStart(2, '0')}</span><strong>{run.label}</strong><span>{runStatus(run)}</span>
    <small>{run.objective.mode === 'primitive-only' ? 'Primitive-only' : 'Recovery-dependent'} · {run.objective.maxGates} gate limit{run.objective.searchPolicy === 'first-verified' ? ' · first verified' : ''}</small>
  </button>)}</div>;
}

const stepTypes = ['fragment-selected', 'candidate-composed', 'candidate-evaluated', 'functional-rejection', 'search-terminated', 'success'];

/** One recorded engine event as a history card. Wording comes only from the recorded fields. */
function stepCard(entry: TraceEntry): { title: string; detail: string; state: 'ok' | 'warn' | 'final'; icon: 'chip' | 'network' | 'check' | 'flask' | 'stop' } | null {
  switch (entry.type) {
    case 'fragment-selected': return { title: 'Place fragment', detail: `${entry.fragmentId} · ${entry.gateCount} gate${entry.gateCount === 1 ? '' : 's'}`, state: 'ok', icon: 'chip' };
    case 'candidate-composed': return { title: 'Compose candidate', detail: `${entry.gateCount} gates · depth ${entry.depth} · ${entry.fragmentInstances} fragment instance${entry.fragmentInstances === 1 ? '' : 's'}`, state: 'ok', icon: 'network' };
    case 'candidate-evaluated': return entry.correct
      ? { title: 'Evaluate candidate', detail: `Functional · ${entry.gateCount} gates`, state: 'ok', icon: 'check' }
      : { title: 'Evaluate candidate', detail: `Incorrect · ${entry.gateCount} gates`, state: 'warn', icon: 'check' };
    case 'functional-rejection': return { title: 'Functional rejection', detail: typeof entry.mismatchedOutputs === 'number' ? `${entry.mismatchedOutputs} output(s) mismatched` : entry.mismatchedOutputs, state: 'warn', icon: 'stop' };
    case 'success': return { title: 'Verified result', detail: `Functional · ${entry.gateCount} gates · depth ${entry.depth}`, state: 'final', icon: 'flask' };
    case 'search-terminated': return { title: 'Search stopped', detail: `${entry.reason.replaceAll('-', ' ')} · effort ${entry.effort}`, state: 'warn', icon: 'stop' };
    default: return null;
  }
}

export function TraceView({ entries, dropped }: { entries: readonly TraceEntry[]; dropped: number }) {
  const [verbose, setVerbose] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const steps = entries.filter(({ type }) => stepTypes.includes(type));
  const limit = 5;
  const visible = expanded ? steps : steps.slice(Math.max(0, steps.length - limit));
  const hidden = steps.length - visible.length;
  return <div className="trace">
    <div className="step-row">
      {hidden > 0 && <button className="step-more" onClick={() => setExpanded(true)}><span aria-hidden="true">…</span>+{hidden}<small>earlier</small></button>}
      {visible.map((entry, index) => {
        const card = stepCard(entry);
        if (!card) return null;
        const number = steps.length - visible.length + index + 1;
        return <div className="step-flow" key={number}><article className={`step-card ${card.state}`}>
          <header><span className="step-no">#{number}</span><strong>{card.title}</strong></header>
          <div className="step-body"><Icon name={card.icon} size={30} /></div>
          <footer><span className={`step-mark ${card.state}`} aria-hidden="true">{card.state === 'warn' ? '!' : '✓'}</span>{card.detail}</footer>
        </article>{index < visible.length - 1 && <span className="step-arrow" aria-hidden="true">›</span>}</div>;
      })}
      {steps.length === 0 && <p className="muted">The engine recorded no transformation steps for this run.</p>}
    </div>
    <label className="check-row"><input type="checkbox" checked={verbose} onChange={(event) => setVerbose(event.target.checked)} /> Show all recorded events</label>
    {dropped > 0 && <p className="muted">{dropped} entries omitted by the engine’s trace storage bound.</p>}
    {verbose && <ol>{entries.map(({ type, ...entry }, index) => <li key={index}><strong>{type.replaceAll('-', ' ')}</strong>
      <code>{JSON.stringify(entry) === '{}' ? '' : JSON.stringify(entry)}</code></li>)}</ol>}
  </div>;
}

export function ProvenanceList({ instances, openSource }: { instances: readonly FragmentInstance[]; openSource: (instance: FragmentInstance) => void }) {
  if (!instances.length) return <p className="muted">This circuit contains only primitive gates.</p>;
  return <div className="provenance-list">{instances.map((instance) => <details key={instance.outputSignal} style={tone(instance.provenance.sourceCircuitId)}>
    <summary><span className="source-dot" /> {instance.provenance.sourceCircuitId} · {instance.fragmentId}</summary>
    <Readings items={[
      ['Mapped gates', Object.entries(instance.gateMapping).map(([original, generated]) => `${original} → ${generated}`).join(' · ')],
      ['Outputs structurally reached', (instance.reachableOutputs ?? instance.contributesToOutputs).join(', ') || '—'],
      ['Outputs with verified influence', instance.contributesToOutputs.join(', ') || 'None'],
      ['Bound signals', Object.entries(instance.boundaryMapping).map(([input, signal]) => `${input} ← ${signal}`).join(' · ')],
      ['Evidence', instance.provenance.recoveryEvidence?.basis.replaceAll('-', ' ')],
    ]} />
    <p className="muted">Reach means the instance lies in an output's cone. Verified influence means replacing the instance's root by constant 0 and by constant 1 each changes that output on some input row. It is not a proof that the fragment is necessary, and says nothing about search cost.</p>
    <button onClick={() => openSource(instance)}>Inspect original structure <Icon name="arrow" /></button>
  </details>)}</div>;
}

export function EvaluationComparison({ current, candidateIndex, experiments }: { current: Experiment; candidateIndex: number; experiments: readonly Experiment[] }) {
  const [otherId, setOther] = useState(0);
  const other = experiments.find(({ id }) => id === otherId && id !== current.id);
  const otherMetrics = other ? metricsForRun(other) : [];
  return <div className="comparison">
    <label>Compare with<select value={other?.id ?? 0} onChange={(event) => setOther(Number(event.target.value))}>
      <option value={0}>Select an experiment</option>{experiments.filter(({ id }) => id !== current.id).map((run) =>
        <option key={run.id} value={run.id}>Run {run.id} · {run.label}</option>)}
    </select></label>
    {other && JSON.stringify(current.objective.truthTable) !== JSON.stringify(other.objective.truthTable) &&
      <p className="notice">These runs target different truth tables. Treat the metrics as descriptive.</p>}
    <div className="table-scroll"><table className="work-table"><thead><tr><th>Measurement</th>
      <th>Run {current.id}{current.result?.candidates[candidateIndex] ? ` · Candidate ${candidateIndex + 1}` : ''}</th>
      {other && <th>Run {other.id}{other.result?.candidates[0] ? ' · Candidate 1' : ''}</th>}</tr></thead>
      <tbody>{metricsForRun(current, candidateIndex).map(([label, value], index) => <tr key={label}><th scope="row">{label}</th>
        <td>{value ?? '—'}</td>{other && <td>{otherMetrics[index]?.[1] ?? '—'}</td>}</tr>)}</tbody>
    </table></div>
  </div>;
}

export function BenchmarkTable() {
  const [condition, setCondition] = useState('All');
  return <div className="benchmark">
    <h3>Stage 4 benchmark results</h3>
    <p>Recorded runs from the Stage 4 benchmark. Condition B is blocked because the library requires functional failure or explicit rejection evidence. The benchmark does not establish a performance advantage for recovered fragments.</p>
    <p className="notice"><strong>Historical record.</strong> Measured on the Stage 4 engine, before the Stage 3B search enhancements, and not rerun since. These figures say nothing about the current engine's speed or quality.</p>
    <p className="muted">A · primitive-only. B · conventional reuse. C · failure-derived reuse. Library size and search mode differed, runtimes were single measurements, and historical reuse counts measured structural reach.</p>
    <div className="benchmark-tools"><label>Condition<select value={condition} onChange={(event) => setCondition(event.target.value)}><option>All</option><option>A</option><option>B</option><option>C</option></select></label>
      <button onClick={() => exportJson('stage-4-benchmark.json', { columns: benchmarkHeadings, rows: benchmarkRows, originalReport: benchmarkReport })}><Icon name="download" /> Export benchmark</button></div>
    <div className="table-scroll"><table className="work-table">
      <thead><tr>{benchmarkHeadings.map((label) => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{benchmarkRows.filter((row) => condition === 'All' || row[1] === condition).map((row) =>
        <tr key={`${row[0]}-${row[1]}`}>{row.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody>
    </table></div>
  </div>;
}

export function TargetTable({ objective, setObjective, setAssignment }: { objective: Objective; setObjective: (objective: Objective) => void; setAssignment: (values: SignalMap) => void }) {
  return <TruthTable inputs={objective.inputs} outputs={objective.outputs} rows={objective.truthTable} setAssignment={setAssignment}
    update={(position, id) => setObjective({ ...objective, truthTable: objective.truthTable.map((row, index) =>
      index === position ? { ...row, outputs: { ...row.outputs, [id]: !row.outputs[id] } } : row) })} />;
}
