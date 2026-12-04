import {
  analyzeAgainstSpec, evidenceFromAnalysis, extractFragments, FragmentLibrary, simulateCircuit,
} from '../../src/engine';
import { loadCircuit, loadSpec, unwrap } from './fixtures';

it('recovers and independently verifies a four-gate XOR from a rejected design', () => {
  const source = loadCircuit('mixed-fragment-source.json');
  const spec = loadSpec('mixed-fragment-source.spec.json');
  const analysis = analyzeAgainstSpec(source, spec);
  expect(analysis).toMatchObject({
    outcome: 'functionally-incorrect', rowsCompared: 4, mismatchCount: 4,
    outputStatistics: [{ outputId: 'out', mismatchCount: 4, rowCount: 4 }],
  });
  expect(analysis.counterexamples).toHaveLength(4);

  const recoveryEvidence = unwrap(evidenceFromAnalysis(analysis));
  const extraction = unwrap(extractFragments(source, { recoveryEvidence }));
  const library = new FragmentLibrary();
  for (const fragment of extraction.fragments) unwrap(library.addFragment(fragment));

  const restored = unwrap(FragmentLibrary.restore(library.serialize()));
  const recovered = restored.findBySignature('2:0110', 2).find((fragment) => fragment.circuit.gates.length === 4)!;
  const origin = recovered.provenance[0]!;
  expect(origin).toMatchObject({
    sourceCircuitId: source.id, outputRootId: 'xor-core', extractionMethod: 'full-cone',
    originalGateIds: ['any', 'both', 'not-both', 'xor-core'],
    boundaryMappings: [{ fragmentInputId: 'a', sourceNodeId: 'a' }, { fragmentInputId: 'b', sourceNodeId: 'b' }],
    recoveryEvidence: { analysisId: analysis.analysisId, basis: 'functional-failure' },
  });
  expect(origin.originalConnections).toHaveLength(7);
  for (const a of [false, true]) {
    for (const b of [false, true]) {
      const sourceValues = unwrap(simulateCircuit(source, { a, b }));
      const recoveredValues = unwrap(simulateCircuit(recovered.circuit, { a, b }));
      const isolated = recoveredValues.values[recovered.circuit.outputs[0]!.id];
      expect(isolated).toBe(a !== b);
      expect(isolated).toBe(sourceValues.nodeValues[origin.outputRootId]);
      expect(isolated).toBe(!sourceValues.values.out);
    }
  }

  console.info(JSON.stringify({
    source: source.id, rowsCompared: analysis.rowsCompared, mismatchCount: analysis.mismatchCount,
    extracted: extraction.fragments.length, steps: extraction.stepsUsed, truncated: extraction.truncated,
    libraryEntries: restored.listAll().length, recoveredId: recovered.id, signature: recovered.signature,
    root: origin.outputRootId, originalGateIds: origin.originalGateIds,
  }));
});
