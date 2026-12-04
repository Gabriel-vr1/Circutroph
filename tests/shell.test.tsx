/**
 * Stage 5B shell regression tests: sidebar collapse and restoration, the
 * details region, and the welcome screen's entry points and state retention.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/app/App';
import type { WorkerReply, WorkerRequest } from '../src/app/synthesis.worker';
import { FragmentLibrary, synthesize } from '../src/engine';

class TestWorker {
  static current: TestWorker;
  onmessage?: (event: { data: WorkerReply }) => void;
  request?: WorkerRequest;
  terminate = vi.fn();
  constructor() { TestWorker.current = this; }
  postMessage(request: WorkerRequest) { this.request = request; }
  finish() {
    const library = FragmentLibrary.restore(this.request!.library);
    if (!library.ok) throw new Error('library refused');
    const result = synthesize({ ...this.request!.objective, library: library.value });
    act(() => this.onmessage?.({ data: { result, runtime: 5 } }));
  }
}

const enterWorkstation = () => fireEvent.click(screen.getByRole('button', { name: /Open workstation/ }));
const showIntroduction = () => fireEvent.click(screen.getByRole('button', { name: 'Show introduction' }));
const stage = (name: string) =>
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Workspaces' })).getByRole('button', { name: new RegExp(name) }));
const grid = () => document.querySelector('.workspace-grid')!;
const footer = () => document.querySelector('.app-footer')!.textContent!;

describe('welcome screen', () => {
  beforeEach(() => vi.stubGlobal('Worker', TestWorker));
  afterEach(() => vi.unstubAllGlobals());

  it('is shown on entry, explains the process and offers both entry points', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Circutroph' })).toBeInTheDocument();
    expect(screen.getByText(/Recover computational structures from failed circuits/)).toBeInTheDocument();
    const steps = within(screen.getByRole('list', { name: 'How it works' })).getAllByRole('listitem');
    expect(steps.map((item) => item.querySelector('strong')?.textContent)).toEqual(
      ['Failed material', 'Verified extraction', 'Reconstruction', 'Evaluation']);
    expect(screen.getByRole('button', { name: /Explore demonstration/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open workstation/ })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Workspaces' })).not.toBeInTheDocument();
  });

  it('opens the demonstration at its first step: the failed source and its recorded evidence', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /Explore demonstration/ }));
    expect(within(screen.getByRole('navigation', { name: 'Workspaces' })).getByRole('button', { name: /Material/ })).toHaveAttribute('aria-current', 'page');
    const inspector = within(screen.getByRole('complementary', { name: 'Context inspector' }));
    expect(inspector.getByText('wrong-carry-adder')).toBeInTheDocument();
    expect(inspector.getByText('functionally incorrect')).toBeInTheDocument();
  });

  it('opens the workstation directly, without a tutorial and with the default demonstration loaded', () => {
    render(<App />);
    enterWorkstation();
    expect(within(screen.getByRole('navigation', { name: 'Workspaces' })).getByRole('button', { name: /Synthesis/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Run synthesis' })).toBeEnabled();
    expect(footer()).toMatch(/8 sources/);
  });

  it('can be revisited without losing workspace, panel layout, removed sources or experiments', () => {
    render(<App />);
    enterWorkstation();
    // Run an experiment, remove a source, change workspace, collapse the explorer.
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    TestWorker.current.finish();
    stage('Material');
    fireEvent.click(screen.getByRole('button', { name: 'Remove source' }));
    stage('Extraction');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse project explorer' }));
    expect(footer()).toMatch(/7 sources.*1 experiments/);

    showIntroduction();
    expect(screen.getByRole('heading', { name: 'Circutroph' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Workspaces' })).not.toBeInTheDocument();
    enterWorkstation();

    expect(within(screen.getByRole('navigation', { name: 'Workspaces' })).getByRole('button', { name: /Extraction/ })).toHaveAttribute('aria-current', 'page');
    expect(grid()).toHaveClass('no-left');
    expect(footer()).toMatch(/7 sources.*1 experiments/);
  });

  it('keeps a running experiment alive while the introduction is open', () => {
    render(<App />);
    enterWorkstation();
    fireEvent.click(screen.getByRole('button', { name: 'Run synthesis' }));
    const worker = TestWorker.current;
    showIntroduction();
    enterWorkstation();
    const inspector = () => within(screen.getByRole('complementary', { name: 'Context inspector' }));
    expect(inspector().getByRole('status')).toHaveTextContent('Engine search running');
    expect(worker.terminate).not.toHaveBeenCalled();
    worker.finish();
    expect(inspector().getByRole('status')).toHaveTextContent('Verified result');
  });

  it('restores the demonstration material when exploring after sources were removed', () => {
    render(<App />);
    enterWorkstation();
    stage('Material');
    fireEvent.click(screen.getByRole('button', { name: 'Remove source' }));
    expect(footer()).toMatch(/7 sources/);
    showIntroduction();
    fireEvent.click(screen.getByRole('button', { name: /Explore demonstration/ }));
    expect(footer()).toMatch(/8 sources/);
  });
});

describe('side panels and details region', () => {
  beforeEach(() => { vi.stubGlobal('Worker', TestWorker); render(<App />); enterWorkstation(); });
  afterEach(() => vi.unstubAllGlobals());

  it('collapses the project explorer and restores it from a labelled in-place control', () => {
    expect(screen.getByRole('complementary', { name: 'Project explorer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show project explorer' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse project explorer' }));
    expect(screen.queryByRole('complementary', { name: 'Project explorer' })).not.toBeInTheDocument();
    expect(grid()).toHaveClass('no-left');
    // The canvas stays and the restoration control is present.
    expect(screen.getByRole('region', { name: 'Synthesis canvas' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show project explorer' }));
    expect(screen.getByRole('complementary', { name: 'Project explorer' })).toBeInTheDocument();
    expect(grid()).not.toHaveClass('no-left');
    expect(screen.queryByRole('button', { name: 'Show project explorer' })).not.toBeInTheDocument();
  });

  it('collapses the inspector and restores it from a labelled in-place control', () => {
    fireEvent.click(screen.getByRole('button', { name: 'Collapse inspector' }));
    expect(screen.queryByRole('complementary', { name: 'Context inspector' })).not.toBeInTheDocument();
    expect(grid()).toHaveClass('no-right');
    fireEvent.click(screen.getByRole('button', { name: 'Show inspector' }));
    expect(screen.getByRole('complementary', { name: 'Context inspector' })).toBeInTheDocument();
    expect(grid()).not.toHaveClass('no-right');
  });

  it('keeps both restoration controls reachable with both panels collapsed and across every workspace', () => {
    fireEvent.click(screen.getByRole('button', { name: 'Collapse project explorer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Collapse inspector' }));
    expect(grid()).toHaveClass('no-left', 'no-right');
    for (const name of ['Material', 'Extraction', 'Synthesis', 'Evaluation']) {
      stage(name);
      expect(screen.getByRole('button', { name: 'Show project explorer' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Show inspector' })).toBeVisible();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Show inspector' }));
    expect(screen.getByRole('complementary', { name: 'Context inspector' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show project explorer' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show project explorer' }));
    expect(grid()).not.toHaveClass('no-left', 'no-right');
  });

  it('also restores either panel from the always-visible header toggles', () => {
    fireEvent.click(screen.getByRole('button', { name: 'Toggle project explorer' }));
    expect(grid()).toHaveClass('no-left');
    fireEvent.click(screen.getByRole('button', { name: 'Toggle project explorer' }));
    expect(grid()).not.toHaveClass('no-left');
    fireEvent.click(screen.getByRole('button', { name: 'Toggle inspector' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle inspector' }));
    expect(screen.getByRole('complementary', { name: 'Context inspector' })).toBeInTheDocument();
  });

  it('collapses and expands the details region, and reopens it when a tab is chosen', () => {
    expect(screen.getByRole('tabpanel')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse details' }));
    expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument();
    expect(grid()).toHaveClass('details-collapsed');
    // Tabs stay discoverable while collapsed.
    expect(screen.getAllByRole('tab').length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole('tab', { name: 'Target truth table' }));
    expect(screen.getByRole('tabpanel')).toBeInTheDocument();
    expect(grid()).not.toHaveClass('details-collapsed');
  });
});
