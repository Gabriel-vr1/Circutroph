import { useState } from 'react';
import type { ReactNode } from 'react';
import { calculateMetrics, simulateCircuit } from '../engine';
import type { Circuit, SignalMap, SpecTruthTableRow } from '../engine';
import type { Experiment, Objective } from './project';
import type { Selection } from './CircuitView';
import { bitsFor, emptyTruthTable, enumerationCapReached, limitsReachedOf, searchPolicyLabels, terminationOf } from './project';

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="inspector-section"><h3>{title}</h3>{children}</section>;
}

export function Readings({ items }: { items: readonly (readonly [string, ReactNode])[] }) {
  return <dl className="readings">{items.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value ?? '—'}</dd></div>)}</dl>;
}

export function TruthTable({ inputs, outputs, rows, circuit, setAssignment, update }: {
  inputs: readonly string[]; outputs: readonly string[]; rows: readonly SpecTruthTableRow[];
  circuit?: Circuit; setAssignment?: (values: SignalMap) => void; update?: (row: number, id: string) => void;
}) {
  const [page, setPage] = useState(0);
  const size = 12;
  const maxPage = Math.max(0, Math.ceil(rows.length / size) - 1);
  const current = Math.min(page, maxPage);
  return <div className="table-area">
    <div className="table-scroll"><table className="work-table">
      <thead><tr><th scope="col">Row</th>{inputs.map((id) => <th key={id} scope="col">{id}</th>)}
        {outputs.map((id) => <th key={id} scope="col">{id}{circuit ? ' · target / actual' : ''}</th>)}
      </tr></thead>
      <tbody>{rows.slice(current * size, (current + 1) * size).map((row, index) => {
        const position = current * size + index;
        const simulated = circuit && simulateCircuit(circuit, row.inputs);
        return <tr key={position}><th scope="row">{setAssignment
          ? <button className="row-button" onClick={() => setAssignment(row.inputs)} aria-label={`Inspect assignment ${position + 1}`}>{position + 1}</button>
          : position + 1}</th>
          {inputs.map((id) => <td key={id}>{Number(row.inputs[id] === true)}</td>)}
          {outputs.map((id) => {
            const expected = Object.hasOwn(row.outputs, id) ? row.outputs[id] : undefined;
            const actual = simulated?.ok ? simulated.value.values[id] : undefined;
            return <td key={id} className={actual !== undefined && expected !== undefined && actual !== expected ? 'mismatch' : ''}>
              {update ? <button aria-label={`Toggle ${id} in truth-table row ${position + 1}`} className="bit-button" aria-pressed={expected === true} onClick={() => update(position, id)}>{Number(expected === true)}</button>
                : <>{expected === undefined ? '—' : Number(expected)}{circuit && ` / ${actual === undefined ? '—' : Number(actual)}`}</>}
            </td>;
          })}
        </tr>;
      })}</tbody>
    </table></div>
    {maxPage > 0 && <div className="pagination"><button disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
      <span>Rows {current * size + 1}–{Math.min(rows.length, (current + 1) * size)} of {rows.length}</span>
      <button disabled={current === maxPage} onClick={() => setPage(current + 1)}>Next</button></div>}
  </div>;
}

export function GraphReadings({ circuit, assignment, selection }: { circuit: Circuit; assignment: SignalMap; selection: Selection | null }) {
  const measured = calculateMetrics(circuit);
  const computed = simulateCircuit(circuit, bitsFor(circuit.inputs.map(({ id }) => id), assignment));
  const values = computed.ok ? computed.value : undefined;
  const gate = selection?.kind === 'gate' ? circuit.gates.find(({ id }) => id === selection.id) : undefined;
  const edge = selection?.kind === 'connection' ? circuit.connections[selection.index] : undefined;
  return <>
    {gate && <Section title="Selected gate"><Readings items={[
      ['Identifier', gate.id], ['Gate type', gate.type], ['Output', Number(values?.nodeValues[gate.id] === true)],
      ...circuit.connections.filter(({ to }) => to.gateId === gate.id).map(({ from, to }) =>
        [`Input port ${to.port + 1}`, `${from} · ${Number(values?.nodeValues[from] === true)}`] as const),
    ]} /></Section>}
    {edge && <Section title="Selected connection"><Readings items={[
      ['Driver', edge.from], ['Receiver', edge.to.gateId], ['Port', edge.to.port + 1], ['Signal', Number(values?.nodeValues[edge.from] === true)],
    ]} /></Section>}
    <Section title="Live signals"><Readings items={[
      ['Gates', measured.ok ? measured.value.gateCount : null], ['Depth', measured.ok ? measured.value.depth : null],
      ...circuit.outputs.map(({ id }) => [`Output ${id}`, Number(values?.values[id] === true)] as const),
    ]} /></Section>
  </>;
}

export function ObjectiveInterface({ objective, apply }: { objective: Objective; apply: (objective: Objective) => void }) {
  const [inputs, setInputs] = useState(objective.inputs.join(', '));
  const [outputs, setOutputs] = useState(objective.outputs.join(', '));
  const [error, setError] = useState('');
  function change() {
    const inIds = inputs.split(',').map((word) => word.trim());
    const outIds = outputs.split(',').map((word) => word.trim());
    const ids = [...inIds, ...outIds];
    if (inIds.length > 12 || ids.some((id) => !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(id)) || new Set(ids).size !== ids.length) {
      setError('Use 1–12 inputs and at least one output. Identifiers must be distinct and contain only letters, digits, underscores or hyphens. Start each with a letter or underscore.');
      return;
    }
    setError('');
    if (inIds.join(',') === objective.inputs.join(',') && outIds.join(',') === objective.outputs.join(',')) return;
    apply({ ...objective, inputs: inIds, outputs: outIds, truthTable: emptyTruthTable(inIds, outIds) });
  }
  return <div className="field-stack">
    <label>Input identifiers<input value={inputs} onChange={(event) => setInputs(event.target.value)} /></label>
    <label>Output identifiers<input value={outputs} onChange={(event) => setOutputs(event.target.value)} /></label>
    <button onClick={change}>Apply interface and reset target table</button>
    {error && <p className="error-text" role="alert">{error}</p>}
  </div>;
}

export function metricsForRun(run: Experiment, candidateIndex = 0) {
  const result = run.result;
  const candidate = result?.candidates[candidateIndex];
  const instances = candidate?.fragmentInstances ?? [];
  // Two separate facts: structural reach (the instance lies in an output's cone) and verified influence
  // (replacing its root by constant 0 and by constant 1 each changes an output).
  const reaching = instances.filter((instance) => (instance.reachableOutputs ?? instance.contributesToOutputs).length);
  const influential = instances.filter((instance) => instance.contributesToOutputs.length);
  const accounting = result?.searchAccounting;
  return [
    ['Outcome', result?.outcome ?? run.status], ['Correctness', candidate ? 'Verified' : '—'],
    ['Expanded gates', candidate?.gateCount], ['Depth', candidate?.depth],
    ['First verified effort', accounting?.discoveryEffort], ['Total effort', accounting?.effort],
    ['Enumeration steps', accounting?.enumerationSteps], ['Duplicate evaluations', accounting?.duplicateEvaluations],
    ['Runtime', run.runtime === undefined ? '—' : `${run.runtime.toFixed(1)} ms`],
    ['Fragment instances present', candidate ? instances.length : null], ['Instances structurally reaching an output', candidate ? reaching.length : null],
    ['Instances with verified influence', candidate ? influential.length : null],
    ['Mapped fragment gates', candidate ? instances.reduce((sum, instance) => sum + Object.keys(instance.gateMapping).length, 0) : null],
    ['Gates of influential instances', candidate ? influential.reduce((sum, instance) => sum + Object.keys(instance.gateMapping).length, 0) : null],
    ['Distinct sources with verified influence', candidate ? new Set(influential.map(({ provenance }) => provenance.sourceCircuitId)).size : null],
    ['Search policy', result?.searchStop ? searchPolicyLabels[result.searchStop.policy] : null],
    ['Stop reason', terminationOf(result)?.replaceAll('-', ' ')],
    ['Hard limits reached', result?.searchStop ? limitsReachedOf(result).join(', ') || 'None' : null],
    ['Enumeration cap reached', result ? (enumerationCapReached(result) ? 'Yes' : 'No') : null],
    ['Fragments screened before search', result?.searchAccounting?.terminalFragmentsScreened],
    ['Trace entries dropped', result ? result.trace.droppedEntries ?? 0 : null],
  ] as const;
}
