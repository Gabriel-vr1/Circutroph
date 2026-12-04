import { analyzeAgainstSpec, characteriseGates, evidenceFromAnalysis, extractFragments } from '../../src/engine';
import type { Circuit, CircuitSpec, ContextualRejection, FailureAnalysis, RecoveryEvidence } from '../../src/engine';
import { loadCircuit, loadSpec } from './fixtures';

const wrong = loadCircuit('wrong-carry-adder.json');
const spec = loadSpec('wrong-carry-adder.spec.json');

describe('failure analysis', () => {
  it('reports exact counterexamples and per-output statistics', () => {
    const result = analyzeAgainstSpec(wrong, spec);
    expect(result).toMatchObject({
      outcome: 'functionally-incorrect', functionalVerdict: 'incorrect', rowsCompared: 4,
      mismatchCount: 2, matchedOutputs: ['sum'],
      outputStatistics: [
        { outputId: 'sum', mismatchCount: 0, rowCount: 4 },
        { outputId: 'carry', mismatchCount: 2, rowCount: 4 },
      ],
      counterexamples: [
        { inputs: { a: false, b: true }, expected: { sum: true, carry: false },
          actual: { sum: true, carry: true }, mismatchedOutputs: ['carry'] },
        { inputs: { a: true, b: false }, expected: { sum: true, carry: false },
          actual: { sum: true, carry: true }, mismatchedOutputs: ['carry'] },
      ],
    });
  });

  it('matches circuit and spec declarations by identity', () => {
    const reordered = { ...wrong, inputs: [...wrong.inputs].reverse(), outputs: [...wrong.outputs].reverse() };
    expect(analyzeAgainstSpec(reordered, spec)).toEqual(analyzeAgainstSpec(wrong, spec));
    const reversedSpec = { ...spec, inputs: [...spec.inputs].reverse(), outputs: [...spec.outputs].reverse() };
    expect(analyzeAgainstSpec(reordered, reversedSpec)).toMatchObject({
      mismatchCount: 2, matchedOutputs: ['sum'],
      outputStatistics: [{ outputId: 'carry', mismatchCount: 2 }, { outputId: 'sum', mismatchCount: 0 }],
    });
  });

  it('distinguishes invalid, missing and incompatible specifications and invalid rejections', () => {
    expect(analyzeAgainstSpec(wrong, null as unknown as CircuitSpec).outcome).toBe('spec-invalid');
    expect(analyzeAgainstSpec(wrong, { ...spec, truthTable: [] }).outcome).toBe('spec-invalid');
    expect(analyzeAgainstSpec(wrong, { id: 'missing', inputs: ['a', 'b'], outputs: ['sum', 'carry'] }).outcome)
      .toBe('missing-specification');
    expect(analyzeAgainstSpec(wrong, { id: 'other', inputs: ['x'], outputs: ['sum'] }).outcome)
      .toBe('interface-incompatible');
    expect(analyzeAgainstSpec(null as unknown as Circuit, spec).outcome).toBe('structurally-invalid');
    expect(analyzeAgainstSpec(wrong, spec, { rejection: null as unknown as ContextualRejection }).outcome)
      .toBe('invalid-rejection');
    expect(analyzeAgainstSpec(wrong, spec, { rejection: { reason: '   ' } }).outcome).toBe('invalid-rejection');
  });

  it('keeps the correct functional verdict when rejecting a mux contextually', () => {
    const mux = loadCircuit('contextual-reject.json');
    const analysis = analyzeAgainstSpec(mux, loadSpec('mux2.spec.json'), { rejection: { reason: 'Exceeded gate allowance' } });
    expect(analysis).toMatchObject({ outcome: 'contextually-rejected', functionalVerdict: 'correct', mismatchCount: 0 });
    expect(evidenceFromAnalysis(analysis)).toMatchObject({ ok: true, value: { basis: 'contextual-rejection' } });
    expect(evidenceFromAnalysis(analyzeAgainstSpec(loadCircuit('half-adder.json'), loadSpec('half-adder.spec.json'))).ok)
      .toBe(false);
  });

  it('records explicit contextual rejection when a compatible interface has no truth table', () => {
    const analysis = analyzeAgainstSpec(wrong, { id: 'interface', inputs: ['a', 'b'], outputs: ['sum', 'carry'] },
      { rejection: { reason: 'Gate allowance exceeded' } });
    expect(analysis).toMatchObject({ outcome: 'contextually-rejected', functionalVerdict: null, rowsCompared: 0 });
    const evidence = evidenceFromAnalysis(analysis);
    if (!evidence.ok) throw new Error('missing contextual evidence');
    expect(extractFragments(wrong, { recoveryEvidence: evidence.value }).ok).toBe(true);
  });

  it('characterises useful internal gates independently of the final output', () => {
    const analysis = characteriseGates(loadCircuit('mixed-fragment-source.json'));
    expect(analysis).toMatchObject({ ok: true, value: expect.arrayContaining([
      { gateId: 'xor-core', type: 'AND', response: [false, true, true, false] },
      { gateId: 'wrong', type: 'NAND', response: [true, false, false, true] },
    ]) });
  });

  it('refuses invented summaries, modified same-id sources and tampered evidence', () => {
    const analysis = analyzeAgainstSpec(wrong, spec);
    expect(evidenceFromAnalysis({ ...analysis }).ok).toBe(false);
    expect(evidenceFromAnalysis(null as unknown as FailureAnalysis).ok).toBe(false);
    const evidence = evidenceFromAnalysis(analysis);
    if (!evidence.ok) throw new Error('missing recovery evidence');
    const modified: Circuit = { ...wrong, outputs: wrong.outputs.map((output) => ({ ...output, source: 'sum-xor' })) };
    for (const value of [null, { ...evidence.value, mismatchCount: 99 }, { ...evidence.value, sourceCircuit: modified }]) {
      expect(extractFragments(wrong, { recoveryEvidence: value as RecoveryEvidence }).ok).toBe(false);
    }
    expect(extractFragments(modified, { recoveryEvidence: evidence.value }).ok).toBe(false);
  });

  it('enforces the hard 12-input cap for Stage 2 exhaustive operations', () => {
    const inputs = Array.from({ length: 13 }, (_, index) => ({ id: `a${index}` }));
    const wide: Circuit = { id: 'wide', inputs, gates: [], connections: [], outputs: [{ id: 'out', source: 'a0' }] };
    expect(characteriseGates(wide).ok).toBe(false);
    expect(analyzeAgainstSpec(wide, { id: 'wide_spec', inputs: inputs.map(({ id }) => id),
      outputs: ['out'], truthTable: [] }).outcome).toBe('spec-invalid');
  });
});
