import type { Circuit } from './types';

/** Copy the validated circuit model, excluding properties outside the interchange format. */
export function snapshotCircuit(circuit: Circuit): Circuit {
  return {
    id: circuit.id,
    ...(circuit.name === undefined ? {} : { name: circuit.name }),
    ...(circuit.description === undefined ? {} : { description: circuit.description }),
    inputs: circuit.inputs.map(({ id, name }) => ({ id, ...(name === undefined ? {} : { name }) })),
    gates: circuit.gates.map(({ id, type, label }) => ({ id, type, ...(label === undefined ? {} : { label }) })),
    outputs: circuit.outputs.map(({ id, source, name }) => ({ id, source, ...(name === undefined ? {} : { name }) })),
    connections: circuit.connections.map(({ from, to }) => ({ from, to: { gateId: to.gateId, port: to.port } })),
  };
}

export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Freeze a model snapshot before sharing it across extracted fragments. */
export function freezeSnapshot<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) freezeSnapshot(child);
    Object.freeze(value);
  }
  return value;
}
