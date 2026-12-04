import { validateCircuit } from '../../src/engine';
import type { Circuit, ValidationCode } from '../../src/engine';

function codesOf(circuit: Circuit): ValidationCode[] {
  return validateCircuit(circuit).issues.map((issue) => issue.code);
}

const gate = (id: string, type: Circuit['gates'][number]['type']) => ({ id, type });

describe('structural validation', () => {
  it('accepts a valid circuit', () => {
    const circuit: Circuit = {
      id: 'ok',
      inputs: [{ id: 'a' }, { id: 'b' }],
      gates: [{ id: 'x', type: 'XOR' }],
      outputs: [{ id: 'out', source: 'x' }],
      connections: [
        { from: 'a', to: { gateId: 'x', port: 0 } },
        { from: 'b', to: { gateId: 'x', port: 1 } },
      ],
    };
    const result = validateCircuit(circuit);
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('reports duplicate identifiers', () => {
    const circuit: Circuit = {
      id: 'dup',
      inputs: [{ id: 'a' }, { id: 'a' }],
      gates: [gate('g', 'AND')],
      outputs: [{ id: 'out', source: 'g' }],
      connections: [
        { from: 'a', to: { gateId: 'g', port: 0 } },
        { from: 'a', to: { gateId: 'g', port: 1 } },
      ],
    };
    expect(codesOf(circuit)).toContain('duplicate-identifier');
  });

  it('reports malformed identifiers', () => {
    const circuit: Circuit = {
      id: 'bad-id',
      inputs: [{ id: '1bad' }],
      gates: [gate('g', 'NOT')],
      outputs: [{ id: 'out', source: 'g' }],
      connections: [{ from: '1bad', to: { gateId: 'g', port: 0 } }],
    };
    expect(codesOf(circuit)).toContain('invalid-identifier');
  });

  it('reports unsupported gate types', () => {
    const circuit = {
      id: 'bad-type',
      inputs: [{ id: 'a' }],
      gates: [gate('g', 'BUFFER' as Circuit['gates'][number]['type'])],
      outputs: [{ id: 'out', source: 'g' }],
      connections: [{ from: 'a', to: { gateId: 'g', port: 0 } }],
    } as unknown as Circuit;
    expect(codesOf(circuit)).toContain('unsupported-gate-type');
  });

  it('reports ports beyond gate arity', () => {
    const circuit: Circuit = {
      id: 'bad-port',
      inputs: [{ id: 'a' }, { id: 'b' }],
      gates: [gate('g', 'AND')],
      outputs: [{ id: 'out', source: 'g' }],
      connections: [
        { from: 'a', to: { gateId: 'g', port: 0 } },
        { from: 'b', to: { gateId: 'g', port: 5 } },
        { from: 'b', to: { gateId: 'g', port: 1 } },
      ],
    };
    expect(codesOf(circuit)).toContain('invalid-arity');
  });

  it('reports connections referencing nonexistent nodes', () => {
    const circuit: Circuit = {
      id: 'dangling',
      inputs: [{ id: 'a' }],
      gates: [gate('g', 'NOT')],
      outputs: [{ id: 'out', source: 'g' }],
      connections: [
        { from: 'ghost', to: { gateId: 'g', port: 0 } },
        { from: 'a', to: { gateId: 'g', port: 0 } },
      ],
    };
    expect(codesOf(circuit)).toContain('unknown-node');
  });

  it('reports outputs with unknown sources', () => {
    const circuit: Circuit = {
      id: 'bad-output',
      inputs: [{ id: 'a' }],
      gates: [gate('g', 'NOT')],
      outputs: [{ id: 'out', source: 'ghost' }],
      connections: [{ from: 'a', to: { gateId: 'g', port: 0 } }],
    };
    expect(codesOf(circuit)).toContain('unknown-node');
  });

  it('reports missing required connections', () => {
    const circuit: Circuit = {
      id: 'missing',
      inputs: [{ id: 'a' }],
      gates: [gate('g', 'AND')],
      outputs: [{ id: 'out', source: 'g' }],
      connections: [{ from: 'a', to: { gateId: 'g', port: 0 } }],
    };
    const issues = validateCircuit(circuit).issues;
    expect(issues.map((i) => i.code)).toContain('missing-connection');
    const missing = issues.find((i) => i.code === 'missing-connection');
    expect(missing?.subject).toBe('gates/g:1');
  });

  it('reports multiple drivers of a single input port', () => {
    const circuit: Circuit = {
      id: 'multi',
      inputs: [{ id: 'a' }, { id: 'b' }],
      gates: [gate('g', 'OR')],
      outputs: [{ id: 'out', source: 'g' }],
      connections: [
        { from: 'a', to: { gateId: 'g', port: 0 } },
        { from: 'b', to: { gateId: 'g', port: 0 } },
        { from: 'b', to: { gateId: 'g', port: 1 } },
      ],
    };
    expect(codesOf(circuit)).toContain('multiple-drivers');
  });

  it('reports circular dependencies', () => {
    const circuit: Circuit = {
      id: 'cycle',
      inputs: [{ id: 'a' }],
      gates: [gate('g1', 'AND'), gate('g2', 'OR')],
      outputs: [{ id: 'out', source: 'g1' }],
      connections: [
        { from: 'a', to: { gateId: 'g1', port: 0 } },
        { from: 'g2', to: { gateId: 'g1', port: 1 } },
        { from: 'g1', to: { gateId: 'g2', port: 0 } },
        { from: 'a', to: { gateId: 'g2', port: 1 } },
      ],
    };
    const issues = validateCircuit(circuit).issues;
    expect(issues.map((i) => i.code)).toContain('circular-dependency');
    expect(issues[0]?.message).toContain('g1');
  });

  it('collects multiple defects in one pass', () => {
    const circuit: Circuit = {
      id: 'multi-defect',
      inputs: [{ id: 'a' }],
      gates: [gate('g', 'NAND')],
      outputs: [{ id: 'out', source: 'ghost' }],
      connections: [{ from: 'a', to: { gateId: 'g', port: 0 } }],
    };
    const codes = codesOf(circuit);
    expect(codes).toContain('unknown-node'); // output source
    expect(codes).toContain('missing-connection'); // port 1
  });

  it('reports inputs missing ids', () => {
    const circuit = {
      id: 'no-input-id',
      inputs: [{}],
      gates: [gate('g', 'NOT')],
      outputs: [{ id: 'out', source: 'g' }],
      connections: [{ from: 'a', to: { gateId: 'g', port: 0 } }],
    } as unknown as Circuit;
    expect(codesOf(circuit)).toContain('invalid-input');
  });
});
