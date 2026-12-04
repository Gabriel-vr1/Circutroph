import { useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { gateTopologicalOrder, simulateCircuit } from '../engine';
import type { Circuit, Connection, FragmentInstance, GateType, SignalMap } from '../engine';
import { bitsFor } from './project';

export type Selection = { kind: 'gate'; id: string } | { kind: 'connection'; index: number };
export const sourceColors = ['#537d94', '#ae684d', '#8075a4', '#597f72', '#967a49'];
export function sourceColor(id: string) {
  const demo = ['wrong-carry-adder', 'broken-adder', 'mixed-fragment-source', 'contextual-reject'].indexOf(id);
  const hash = [...id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 0);
  return sourceColors[demo < 0 ? hash % sourceColors.length : demo]!;
}

type IconName = 'pulse' | 'layers' | 'chip' | 'network' | 'clipboard' | 'folder' | 'upload' | 'fit'
  | 'plus' | 'minus' | 'play' | 'stop' | 'panel' | 'arrow' | 'clock' | 'download' | 'filter' | 'check' | 'hand' | 'flask' | 'book';
const icons: Record<IconName, string> = {
  pulse: 'M2 12h4l2-5 3 10 3-10 2 5h6', layers: 'm3 8 9-5 9 5-9 5-9-5m0 4 9 5 9-5M3 16l9 5 9-5',
  chip: 'M6 6h12v12H6zM9 9h6v6H9zM9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3',
  network: 'M12 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM5 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm14 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM11 6l-5 11m7-11 5 11M7 19h10',
  clipboard: 'M9 4H5v17h14V4h-4M9 2h6v4H9zm-1 11 3 3 6-6',
  folder: 'M3 5h7l2 3h9v12H3z', upload: 'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5',
  fit: 'M9 4H4v5m11-5h5v5m0 6v5h-5m-6 0H4v-5', plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14', play: 'm8 4 12 8-12 8Z', stop: 'M6 6h12v12H6z',
  panel: 'M3 5h18v14H3zM8 5v14', arrow: 'M3 12h17m-6-6 6 6-6 6',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-16v7l4 2',
  download: 'M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4',
  filter: 'M3 5h18l-7 8v5l-4 2v-7z', check: 'm4 12 5 5L20 6',
  hand: 'M6 13V8a1.5 1.5 0 0 1 3 0v3-6a1.5 1.5 0 0 1 3 0v6-7a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v8c0 4-2 7-6 7-3 0-5-2-7-5l-2-3a1.5 1.5 0 0 1 2-2l3 3',
  flask: 'M9 3h6m-5 0v6l-6 10a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2L14 9V3M7 15h10',
  book: 'M3 5h6a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H3zM21 5h-6a3 3 0 0 0-3 3v12a2 2 0 0 1 2-2h7z',
};
export function Icon({ name, size = 17 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

const andPath = 'M0 -19 H20 A19 19 0 0 1 20 19 H0 Z';
const orPath = 'M1 -19 Q24 -20 41 0 Q24 20 1 19 Q12 0 1 -19Z';
const notPath = 'M2 -16 L33 0 L2 16 Z';
export function GateShape({ type }: { type: GateType }) {
  const or = type === 'OR' || type === 'NOR' || type === 'XOR' || type === 'XNOR';
  const inverse = type === 'NOT' || type === 'NAND' || type === 'NOR' || type === 'XNOR';
  const end = type === 'NOT' ? 33 : or ? 41 : 39;
  return <g stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round">
    <path className="gate-body" d={type === 'NOT' ? notPath : or ? orPath : andPath} />
    {(type === 'XOR' || type === 'XNOR') && <path fill="none" d="M-4 -19 Q8 0 -4 19" />}
    <path fill="none" d={type === 'NOT' ? 'M-12 0H2' : 'M-12 -9H4 M-12 9H4'} />
    {inverse && <circle className="gate-body" r="3.6" cx={end + 3.6} />}
    <path fill="none" d={`M${end + (inverse ? 7.2 : 0)} 0 H55`} />
  </g>;
}

export function FragmentGlyph({ circuit }: { circuit: Circuit }) {
  const root = circuit.gates.find(({ id }) => id === circuit.outputs[0]?.source);
  return <svg className="fragment-glyph" viewBox="0 0 138 44" aria-hidden="true">
    {root && <g transform="translate(52,22) scale(.85)"><GateShape type={root.type} /></g>}
  </svg>;
}

type Point = { x: number; y: number };
export function layoutCircuit(circuit: Circuit) {
  const points = new Map<string, Point>();
  const levels = new Map<string, number>(circuit.inputs.map(({ id }) => [id, 0]));
  const columns = new Map<number, string[]>();
  const incoming = new Map<string, string[]>();
  for (const edge of circuit.connections) {
    const sources = incoming.get(edge.to.gateId) ?? [];
    sources.push(edge.from);
    incoming.set(edge.to.gateId, sources);
  }
  for (const gate of gateTopologicalOrder(circuit) ?? []) {
    const depth = 1 + Math.max(0, ...(incoming.get(gate.id) ?? []).map((id) => levels.get(id) ?? 0));
    levels.set(gate.id, depth);
    const column = columns.get(depth) ?? [];
    column.push(gate.id);
    columns.set(depth, column);
  }
  // Tight bounds around the actual content so small circuits fill the canvas instead of floating in it.
  const width = Math.max(500, 290 + columns.size * 130);
  const height = Math.max(230, 84 + 68 * Math.max(circuit.inputs.length, circuit.outputs.length, ...[...columns.values()].map((list) => list.length)));
  const spread = (index: number, count: number) => height / 2 + (index - (count - 1) / 2) * Math.min(77, (height - 88) / Math.max(1, count));
  circuit.inputs.forEach(({ id }, index) => points.set(id, { x: 75, y: spread(index, circuit.inputs.length) }));
  for (const [column, ids] of [...columns].sort(([a], [b]) => a - b)) {
    const barycenter = (id: string) => {
      const parents = incoming.get(id) ?? [];
      return parents.reduce((sum, parent) => sum + (points.get(parent)?.y ?? height / 2), 0) / Math.max(1, parents.length);
    };
    ids.sort((a, b) => barycenter(a) - barycenter(b));
    ids.forEach((id, index) => points.set(id, { x: 92 + column * ((width - 306) / Math.max(1, columns.size)), y: spread(index, ids.length) }));
  }
  circuit.outputs.forEach(({ id }, index) => points.set(id, { x: width - 103, y: spread(index, circuit.outputs.length) }));
  return { points, width, height };
}

const activate = (event: KeyboardEvent, action: () => void) => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); action(); }
};
const zoomLevels = [.55, .75, 1, 1.25, 1.5, 2, 2.5];

export function CircuitView({ circuit, assignment, setAssignment, selection, select, instances, highlight, title }:
  { circuit: Circuit; assignment: SignalMap; setAssignment: (values: SignalMap) => void; selection: Selection | null;
    select: (selection: Selection | null) => void; instances?: readonly FragmentInstance[]; highlight?: readonly string[]; title: string }) {
  const graph = useMemo(() => layoutCircuit(circuit), [circuit]);
  const { points, width, height } = graph;
  const inputIds = circuit.inputs.map(({ id }) => id);
  const evaluated = simulateCircuit(circuit, bitsFor(inputIds, assignment));
  const values = evaluated.ok ? evaluated.value : null;
  const instanceFor = new Map(instances?.flatMap((instance) => Object.values(instance.gateMapping).map((id) => [id, instance] as const)));
  const [zoomIndex, setZoom] = useState(2);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [pan, setPan] = useState(false);
  const drag = useRef<{ pointer: Point; offset: Point } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const pattern = useId();
  const zoom = zoomLevels[zoomIndex] ?? 1;
  const fit = () => { setZoom(2); setOffset({ x: 0, y: 0 }); };
  const coordinates = (event: PointerEvent) => {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return { x: event.clientX, y: event.clientY };
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  };
  const wire = (from: string, end: Point, lane: number) => {
    const start = points.get(from)!;
    const x = start.x + (inputIds.includes(from) ? 33 : 55);
    const turn = Math.max(x + 5, Math.min(end.x - 6, (x + end.x) / 2 + (lane % 5 - 2) * 5));
    return `M${x} ${start.y} H${turn} V${end.y} H${end.x}`;
  };
  const endOf = (edge: Connection) => {
    const point = points.get(edge.to.gateId)!;
    const unary = circuit.gates.find(({ id }) => id === edge.to.gateId)?.type === 'NOT';
    return { x: point.x - 12, y: point.y + (unary ? 0 : edge.to.port === 0 ? -9 : 9) };
  };
  return <div className="circuit-view">
    <div className="graph-toolbar">
      <div className="tool-set">
        <button type="button" aria-label="Pan circuit" title="Pan circuit" aria-pressed={pan} onClick={() => setPan(!pan)}><Icon name="hand" /></button>
        <button type="button" aria-label="Zoom out" title="Zoom out" disabled={zoomIndex === 0} onClick={() => setZoom(zoomIndex - 1)}><Icon name="minus" /></button>
        <button type="button" aria-label="Zoom in" title="Zoom in" disabled={zoomIndex === zoomLevels.length - 1} onClick={() => setZoom(zoomIndex + 1)}><Icon name="plus" /></button>
        <button type="button" aria-label="Fit circuit to view" title="Fit circuit to view" onClick={fit}><Icon name="fit" /></button>
        <output>{Math.round(zoom * 100)}%</output>
      </div>
    </div>
    <div className="circuit-frame">
    <span className="circuit-tab"><Icon name="network" size={16} /> {title}</span>
    <svg ref={svg} viewBox={`0 0 ${width} ${height}`} className={`circuit-svg ${pan ? 'pan' : ''}`} aria-label={`${circuit.name ?? circuit.id} circuit graph`}
      onPointerDown={(event) => {
        if (!pan) return;
        drag.current = { pointer: coordinates(event), offset };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        const point = coordinates(event);
        setOffset({ x: drag.current.offset.x + point.x - drag.current.pointer.x, y: drag.current.offset.y + point.y - drag.current.pointer.y });
      }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <defs><pattern id={pattern} width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".7" fill="#8b8979" opacity=".33" /></pattern></defs>
      <rect width={width} height={height} fill={`url(#${pattern})`} onClick={() => { if (!pan) select(null); }} />
      <g transform={`translate(${width / 2 + offset.x} ${height / 2 + offset.y}) scale(${zoom}) translate(${-width / 2} ${-height / 2})`}>
        {circuit.connections.map((edge, index) => {
          const d = wire(edge.from, endOf(edge), index);
          const checked = selection?.kind === 'connection' && selection.index === index;
          const linked = highlight?.includes(edge.to.gateId) && highlight.includes(edge.from);
          const choose = () => { if (!pan) select({ kind: 'connection', index }); };
          return <g key={`${edge.to.gateId}.${edge.to.port}`} className={`circuit-wire ${checked || linked ? 'selected' : ''} ${values?.nodeValues[edge.from] ? 'high' : ''}`}
            role="button" tabIndex={pan ? -1 : 0} aria-label={`Wire ${edge.from} to ${edge.to.gateId} port ${edge.to.port + 1}`} aria-pressed={checked}
            onClick={choose} onKeyDown={(event) => activate(event, choose)}>
            <path className="wire-hit" d={d} /><path className="wire-line" d={d} />
          </g>;
        })}
        {circuit.outputs.map(({ id, source }, index) => {
          const point = points.get(id)!;
          return <path key={id} className={`wire-line ${values?.values[id] ? 'high' : ''}`} d={wire(source, { x: point.x - 31, y: point.y }, index)} />;
        })}
        {circuit.inputs.map(({ id }) => {
          const point = points.get(id)!;
          const on = assignment[id] === true;
          const change = () => { if (!pan) setAssignment({ ...bitsFor(inputIds, assignment), [id]: !on }); };
          return <g key={id} transform={`translate(${point.x} ${point.y})`} className={`pin ${on ? 'pin-high' : ''}`}
            role="button" tabIndex={pan ? -1 : 0} aria-pressed={on} aria-label={`Toggle input ${id}`}
            onClick={change} onKeyDown={(event) => activate(event, change)}>
            <rect x="-34" y="-15" width="68" height="30" rx="8" /><text x="-7" y="4">{id.length > 12 ? id.slice(0, 11) + '…' : id}</text>
            <text className="pin-bit" x="20" y="4">{on ? 1 : 0}</text><title>{id}</title>
          </g>;
        })}
        {instances?.map((instance) => {
          const spots = Object.values(instance.gateMapping).flatMap((id) => points.get(id) ?? []);
          if (spots.length === 0) return null;
          const left = Math.min(...spots.map(({ x }) => x)) - 20;
          const top = Math.min(...spots.map(({ y }) => y)) - 30;
          const color = sourceColor(instance.provenance.sourceCircuitId);
          return <g key={instance.outputSignal} className="fragment-enclosure" style={{ color }} aria-hidden="true">
            <rect x={left} y={top} width={Math.max(...spots.map(({ x }) => x)) + 75 - left} height={Math.max(...spots.map(({ y }) => y)) + 70 - top} rx="9" />
            <text x={left + 7} y={top + 11}>{instance.provenance.sourceCircuitId}</text>
          </g>;
        })}
        {circuit.gates.map((gate) => {
          const point = points.get(gate.id)!;
          const instance = instanceFor.get(gate.id);
          const checked = selection?.kind === 'gate' && selection.id === gate.id;
          const pick = () => { if (!pan) select({ kind: 'gate', id: gate.id }); };
          return <g key={gate.id} className={`gate ${checked || highlight?.includes(gate.id) ? 'selected' : ''}`}
            style={instance ? { color: sourceColor(instance.provenance.sourceCircuitId) } : undefined}
            transform={`translate(${point.x} ${point.y})`} role="button" tabIndex={pan ? -1 : 0}
            aria-label={`${gate.type} gate ${gate.id}`} aria-pressed={checked} onClick={pick} onKeyDown={(event) => activate(event, pick)}>
            <rect className="gate-hit" x="-12" y="-24" width="67" height="66" rx="5" />
            <GateShape type={gate.type} /><circle cx="55" r="2.8" fill={values?.nodeValues[gate.id] ? '#56806a' : 'currentColor'} />
            <text x="19" y="36">{gate.type}</text><title>{gate.label ?? gate.id}</title>
          </g>;
        })}
        {circuit.outputs.map(({ id }) => {
          const point = points.get(id)!;
          const on = values?.values[id];
          return <g key={id} transform={`translate(${point.x} ${point.y})`} className={`pin output-pin ${on ? 'pin-high' : ''}`}>
            <rect x="-31" y="-15" width="76" height="30" rx="8" /><text x="1" y="4">{id.length > 12 ? id.slice(0, 11) + '…' : id}</text>
            <text className="pin-bit" x="32" y="4">{on === undefined ? '–' : Number(on)}</text><title>{id}</title>
          </g>;
        })}
      </g>
    </svg>
    </div>
  </div>;
}
