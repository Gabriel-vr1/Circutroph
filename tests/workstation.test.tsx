/**
 * Stage 5 workstation integration tests.
 *
 * The UI talks to a `Worker` test double that runs the REAL engine on exactly
 * the request the UI posts (restoring the serialized library with verification),
 * so results, candidates and provenance are genuine. The production worker
 * entry point is exercised separately below.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/app/App';
import {
  fixtureCircuit, limitProblem, presets, presetObjective, requireValue, specWithTable, terminationOf,
} from '../src/app/project';
import type { Source } from '../src/app/project';
import type { WorkerReply, WorkerRequest } from '../src/app/synthesis.worker';
import { CIRCUIT_FORMAT, CIRCUIT_VERSION, FragmentLibrary, parseCircuitJson, synthesize } from '../src/engine';

class TestWorker {
  static instances: TestWorker[] = [];
  static get current(): TestWorker { return TestWorker.instances[TestWorker.instances.length - 1]!; }
  onmessage?: (event: { data: WorkerReply }) => void;
  request?: WorkerRequest;
  terminate = vi.fn();
  constructor() { TestWorker.instances.push(this); }
  postMessage(request: WorkerRequest) { this.request = request; }
  /** Run the real engine on the posted request and deliver the reply. */
  finish() {
    if (!this.request) throw new Error('No request was sent');
    const library = requireValue(FragmentLibrary.restore(this.request.library));
    const result = synthesize({ ...this.request.objective, library });
    act(() => this.onmessage?.({ data: { result, runtime: 18 } }));
  }
}

function workspace(name: string) {
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Workspaces' })).getByRole('button', { name: new RegExp(name) }));
}
/** The app opens on the introduction; these tests exercise the workstation itself. */
function openApp() {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: /Open workstation/ }));
}
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const inspector = () => within(screen.getByRole('complementary', { name: 'Context inspector' }));
const footerText = () => document.querySelector('.app-footer')!.textContent!;
const countOf = (noun: string) => Number(new RegExp(`(\\d+) ${noun}`).exec(footerText())![1]);
const fragmentCount = () => countOf('admitted fragments');

describe('Stage 5 workstation', () => {
  beforeEach(() => { TestWorker.instances = []; vi.stubGlobal('Worker', TestWorker); });
  afterEach(() => vi.unstubAllGlobals());

  it('inspects demo failure evidence, applies a counterexample and opens the verified source fragment', () => {
    openApp();
    workspace('Material');
    expect(inspector().getByText('functionally incorrect')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('tabpanel')).getAllByRole('button')[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle input a' }));
    expect(screen.getByRole('button', { name: 'Toggle input a' })).toHaveAttribute('aria-pressed');
    const explorer = within(screen.getByRole('complementary', { name: 'Project explorer' }));
    fireEvent.change(explorer.getByRole('textbox', { name: 'Filter fragments' }), { target: { value: 'wrong-carry-adder' } });
    fireEvent.click(explorer.getByRole('button', { name: /xor/ }));
    expect(screen.getByRole('tab', { name: 'Boundary truth table' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Isolate fragment' }));
    expect(screen.getByText('Isolated fragment')).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('labels total output mismatches separately from the number of mismatching rows', () => {
    openApp();
    workspace('Material');
    const evidence = within(screen.getByRole('tabpanel', { name: 'Failure evidence' }));
    expect(evidence.getByText('Rows with a mismatch')).toBeInTheDocument();
    expect(evidence.getByText('Output mismatches (total)')).toBeInTheDocument();
    expect(evidence.queryByText('Mismatching rows')).not.toBeInTheDocument();
  });

  it('imports a custom circuit, reports malformed JSON, records contextual rejection and extracts admitted material', async () => {
    openApp();
    const circuit = { ...fixtureCircuit('half-adder'), id: 'custom-half', name: 'Custom half adder' };
    const valid = new File([JSON.stringify({ format: 'circutroph-circuit', version: 1, circuit })], 'custom.json');
    fireEvent.change(screen.getByLabelText('Import circuits'), { target: { files: [valid, new File(['{bad'], 'broken.json')] } });
    await waitFor(() => expect(inspector().getByText('custom-half')).toBeInTheDocument());
    expect(screen.getByRole('alert')).toHaveTextContent('malformed JSON');
    fireEvent.change(screen.getByLabelText('Contextual rejection reason'), { target: { value: 'Exceeded the component allowance' } });
    expect(inspector().getByText('contextually rejected')).toBeInTheDocument();
    workspace('Extraction');
    fireEvent.click(screen.getByRole('button', { name: 'Extract and verify' }));
    const report = within(screen.getByRole('tabpanel', { name: 'Admission report' }));
    expect(report.getByText('Admitted candidates')).toBeInTheDocument();
    expect(report.getByText('Eligible')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove source' }));
    expect(screen.queryByRole('button', { name: /Custom half adder/ })).not.toBeInTheDocument();
  });

  it('rejects a duplicate circuit identifier on import', async () => {
    openApp();
    const again = new File([JSON.stringify({ format: 'circutroph-circuit', version: 1, circuit: fixtureCircuit('half-adder') })], 'again.json');
    fireEvent.change(screen.getByLabelText('Import circuits'), { target: { files: [again] } });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('already present'));
  });

  it('invalidates recovered material whenever its source evidence changes', () => {
    openApp();
    const before = fragmentCount();
    expect(before).toBeGreaterThan(0);
    workspace('Material');
    // wrong-carry-adder is the selected source and has admitted fragments.
    fireEvent.change(screen.getByLabelText('Contextual rejection reason'), { target: { value: 'New contextual reason' } });
    expect(fragmentCount()).toBeLessThan(before);
    workspace('Extraction');
    fireEvent.click(screen.getByRole('button', { name: 'Extract and verify' }));
    expect(fragmentCount()).toBeGreaterThan(0);
  });

  it('runs a real worker experiment and shows an actual verified candidate with structural-reachability wording', () => {
    openApp();
    expect(screen.getByText(/Reference design, not synthesized/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    expect(screen.getByRole('status')).toHaveTextContent('Engine search running');
    expect(screen.getByRole('button', { name: 'Run synthesis' })).toBeDisabled();
    const sent = TestWorker.current.request!;
    expect(typeof sent.library).toBe('string');
    expect(sent.objective).not.toHaveProperty('library');
    TestWorker.current.finish();
    expect(within(screen.getByRole('tabpanel')).getByText('Verified candidate 1')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /XOR gate/ }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Reference design, not synthesized/)).not.toBeInTheDocument();
    tab('Provenance');
    expect(screen.getAllByText(/Verified influence means replacing the instance/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Outputs with verified influence').length).toBeGreaterThan(0);
  });

  it('distinguishes the viewed experiment from the next configured objective', () => {
    openApp();
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    TestWorker.current.finish();
    fireEvent.change(screen.getByLabelText('Objective preset'), { target: { value: 'parity3' } });
    const context = document.querySelector('.canvas-context')!.textContent!;
    expect(context).toContain('Viewing run 1');
    expect(context).toContain('1-bit full adder');
    expect(context).toContain('next run: 3-input parity');
    expect(inspector().getByText('Next run objective')).toBeInTheDocument();
  });

  it('cancels by terminating the worker and ignores a late reply from the cancelled run', () => {
    openApp();
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    const first = TestWorker.current;
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(first.terminate).toHaveBeenCalledOnce();
    expect(inspector().getByText('Cancelled')).toBeInTheDocument();
    // A reply that arrives after cancellation must not complete the cancelled record.
    first.finish();
    expect(inspector().getByText('Cancelled')).toBeInTheDocument();
    expect(countOf('experiments')).toBe(1);
  });

  it('keeps a cancelled run from overwriting the next run', () => {
    openApp();
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    const first = TestWorker.current;
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    const second = TestWorker.current;
    expect(second).not.toBe(first);
    first.finish(); // stale: must be ignored while the second run is active
    expect(inspector().getByText('Engine search running')).toBeInTheDocument();
    second.finish();
    expect(inspector().getByText('Verified result')).toBeInTheDocument();
    tab('Experiment history');
    const history = within(screen.getByRole('tabpanel'));
    expect(history.getByRole('button', { name: /Run 01/ })).toHaveTextContent('Cancelled');
    expect(history.getByRole('button', { name: /Run 02/ })).toHaveTextContent('Verified result');
  });

  it('reports a worker error from a malformed reply without inventing a result', () => {
    openApp();
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    act(() => TestWorker.current.onmessage?.({ data: { error: 'library refused' } }));
    expect(inspector().getByText('library refused')).toBeInTheDocument();
    expect(screen.queryByText('Verified candidate 1')).not.toBeInTheDocument();
  });

  it('shows an unsuccessful budget-limited run honestly: no candidate, engine termination reported', () => {
    openApp();
    fireEvent.change(screen.getByLabelText('Objective preset'), { target: { value: 'budget-limited' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    TestWorker.current.finish();
    expect(inspector().getByText('budget exhausted')).toBeInTheDocument();
    expect(screen.getByText('No circuit to display')).toBeInTheDocument();
    expect(screen.queryByText('Verified candidate 1')).not.toBeInTheDocument();
  });

  it('requires positive synthesis limits', () => {
    openApp();
    fireEvent.click(screen.getByText('Advanced bounds'));
    for (const label of ['Gate limit', 'Depth limit', 'Effort budget']) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: '0' } });
      expect(screen.getByRole('alert', { name: '' })).toHaveTextContent('positive whole numbers');
      expect(screen.getByRole('button', { name: 'Run synthesis' })).toBeDisabled();
      fireEvent.change(screen.getByLabelText(label), { target: { value: '3' } });
      expect(screen.getByRole('button', { name: 'Run synthesis' })).toBeEnabled();
    }
    expect(screen.getByLabelText('Search policy')).toHaveValue('bounded-optimisation');
  });

  it('retains runs for evaluation and traces recovered gates to the stored source snapshot after the live source is removed', () => {
    openApp();
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    TestWorker.current.finish();
    workspace('Material');
    fireEvent.click(screen.getByRole('button', { name: 'Remove source' }));
    workspace('Synthesis');
    tab('Provenance');
    fireEvent.click(screen.getAllByRole('button', { name: 'Inspect original structure' })[0]!);
    expect(screen.getByText('Experiment source snapshot')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Toggle input a' })).toBeInTheDocument();
    expect(inspector().getByRole('button', { name: 'Return to live project' })).toBeInTheDocument();
  });

  it('compares experiments, flags different targets and shows the blocked benchmark condition', () => {
    openApp();
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    TestWorker.current.finish();
    fireEvent.change(screen.getByLabelText('Objective preset'), { target: { value: 'primitive-only-parity3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    TestWorker.current.finish();
    workspace('Evaluation');
    expect(screen.getByText('First verified effort')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Compare with'), { target: { value: '1' } });
    expect(screen.getByText(/different truth tables/)).toBeInTheDocument();
    tab('Benchmark');
    expect(screen.getByText(/Condition B is blocked/)).toBeInTheDocument();
    expect(screen.getByText(/does not establish a performance advantage/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Condition'), { target: { value: 'B' } });
    const rows = within(screen.getByRole('tabpanel')).getAllByRole('row').slice(1);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row).toHaveTextContent('BLOCKED');
  });

  it('exports a candidate circuit that re-imports through the engine parser', async () => {
    const blobs: Blob[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => { blobs.push(blob); return 'blob:test'; }, revokeObjectURL: () => undefined }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    openApp();
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    TestWorker.current.finish();
    workspace('Evaluation');
    fireEvent.click(inspector().getByRole('button', { name: 'Circuit' }));
    expect(blobs).toHaveLength(1);
    const exported = JSON.parse(await blobs[0]!.text()) as { format: string; version: number };
    expect(exported.format).toBe(CIRCUIT_FORMAT);
    expect(exported.version).toBe(CIRCUIT_VERSION);
    expect(parseCircuitJson(JSON.stringify(exported)).ok).toBe(true);
  });

  it('edits and executes a custom Boolean objective, and toggles the resulting signal', () => {
    openApp();
    fireEvent.change(screen.getByLabelText('Objective preset'), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText('Input identifiers'), { target: { value: 'a' } });
    fireEvent.change(screen.getByLabelText('Output identifiers'), { target: { value: 'y' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply interface and reset target table' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle y in truth-table row 1' }));
    fireEvent.change(screen.getByLabelText('Material policy'), { target: { value: 'primitive-only' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    expect(TestWorker.current.request?.objective.truthTable.map((row) => row.outputs.y)).toEqual([true, false]);
    TestWorker.current.finish();
    expect(screen.getByRole('button', { name: /NOT gate/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle input a' }));
    expect(screen.getByRole('button', { name: 'Toggle input a' })).toHaveAttribute('aria-pressed', 'true');
    workspace('Evaluation');
    tab('Expected & actual');
    expect(screen.getByRole('table')).toHaveTextContent('1 / 1');
    expect(screen.getByRole('table')).toHaveTextContent('0 / 0');
  });
});

describe('workstation adapters', () => {
  it('preserves specification metadata when the expected outputs are edited', () => {
    const circuit = fixtureCircuit('half-adder');
    const spec = {
      id: 'half-adder-spec', name: 'Half adder intent', description: 'Sum is XOR; carry is AND.', targetCircuitId: 'half-adder',
      inputs: ['a', 'b'], outputs: ['sum', 'carry'], truthTable: [],
    };
    const edited = specWithTable({ circuit, spec, rejection: '' } satisfies Source, [{ inputs: { a: false, b: false }, outputs: { sum: true, carry: false } }]);
    expect(edited).toMatchObject({ id: spec.id, name: spec.name, description: spec.description, targetCircuitId: spec.targetCircuitId });
    expect(edited.truthTable).toHaveLength(1);
    // A source without a specification gets a derived one covering the circuit interface.
    const derived = specWithTable({ circuit, spec: null, rejection: '' }, []);
    expect(derived.inputs).toEqual(circuit.inputs.map(({ id }) => id));
    expect(derived.outputs).toEqual(circuit.outputs.map(({ id }) => id));
  });

  it('validates that synthesis limits are positive whole numbers', () => {
    const objective = presetObjective(presets[0]!);
    expect(limitProblem(objective)).toBeNull();
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(limitProblem({ ...objective, maxGates: bad })).not.toBeNull();
      expect(limitProblem({ ...objective, maxDepth: bad })).not.toBeNull();
      expect(limitProblem({ ...objective, searchBudget: bad })).not.toBeNull();
    }
  });

  it('reads the stop reason from the engine\'s structured stop, falling back to the trace', () => {
    const library = new FragmentLibrary();
    const result = synthesize({ ...presetObjective(presets.find(({ id }) => id === 'primitive-only-parity3')!), library });
    expect(result.outcome).toBe('success');
    expect(terminationOf(result)).toBe(result.searchStop?.reason);
    expect(result.searchStop?.policy).toBe('bounded-optimisation');
    const legacy = Object.fromEntries(Object.entries(result).filter(([key]) => key !== 'searchStop')) as unknown as typeof result;
    expect(legacy.searchStop).toBeUndefined();
    expect(terminationOf(legacy)).toBe('success');
    expect(terminationOf(undefined)).toBeNull();
  });
});

describe('production synthesis worker entry point', () => {
  afterEach(() => vi.restoreAllMocks());

  async function dispatch(request: WorkerRequest): Promise<WorkerReply> {
    const posted = vi.spyOn(self, 'postMessage').mockImplementation(() => undefined);
    await import('../src/app/synthesis.worker');
    (self as unknown as { onmessage: (event: { data: WorkerRequest }) => void }).onmessage({ data: request });
    return posted.mock.calls[0]![0] as WorkerReply;
  }

  it('restores the library with verification and returns a real, timed result', async () => {
    const preset = presets.find(({ id }) => id === 'primitive-only-parity3')!;
    const reply = await dispatch({ library: new FragmentLibrary().serialize(), objective: presetObjective(preset) });
    expect('result' in reply).toBe(true);
    if ('result' in reply) {
      expect(reply.result.outcome).toBe('success');
      expect(reply.result.circuit?.gates.length).toBeLessThanOrEqual(2);
      expect(reply.runtime).toBeGreaterThanOrEqual(0);
    }
  });

  it('refuses a malformed library instead of synthesising', async () => {
    const preset = presets.find(({ id }) => id === 'primitive-only-parity3')!;
    const reply = await dispatch({ library: '{"not":"a library"}', objective: presetObjective(preset) });
    expect('error' in reply).toBe(true);
  });
});
