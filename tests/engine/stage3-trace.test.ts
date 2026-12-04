import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_TRACE_ENTRIES, MAX_TRACE_ENTRIES_LIMIT, TraceBuilder,
} from '../../src/engine/trace';
import type { TraceEntry } from '../../src/engine/synthesis-types';

const expanded: TraceEntry = { type: 'primitive-expanded', gateType: 'AND', signalCount: 2 };
const evaluated = (correct: boolean): TraceEntry => ({ type: 'candidate-evaluated', correct, gateCount: 3 });

describe('TraceBuilder', () => {
  it('uses the conservative default cap', () => {
    expect(DEFAULT_MAX_TRACE_ENTRIES).toBe(500);
    expect(new TraceBuilder().maxEntries).toBe(500);
  });

  it('rejects invalid caps', () => {
    for (const bad of [0, -1, 1.5, NaN, Infinity, MAX_TRACE_ENTRIES_LIMIT + 1, Number.MAX_SAFE_INTEGER + 2]) {
      expect(() => new TraceBuilder(bad)).toThrow(RangeError);
    }
    expect(new TraceBuilder(1).maxEntries).toBe(1);
    expect(new TraceBuilder(MAX_TRACE_ENTRIES_LIMIT).maxEntries).toBe(MAX_TRACE_ENTRIES_LIMIT);
  });

  it('stores entries in order below the cap', () => {
    const trace = new TraceBuilder(10);
    trace.add({ type: 'objective-accepted' });
    trace.add(expanded);
    expect(trace.entries.map((e) => e.type)).toEqual(['objective-accepted', 'primitive-expanded']);
    expect(trace.droppedEntries).toBe(0);
  });

  it('enforces the cap and counts dropped entries', () => {
    const trace = new TraceBuilder(10);
    for (let i = 0; i < 25; i += 1) trace.add(expanded);
    expect(trace.entries).toHaveLength(7);
    expect(trace.droppedEntries).toBe(18);
  });

  it('keeps counters accurate beyond the cap', () => {
    const trace = new TraceBuilder(5);
    for (let i = 0; i < 20; i += 1) {
      trace.add(expanded);
      trace.add({ type: 'fragment-considered', fragmentId: 'f', mappingCount: 1 });
      trace.add({ type: 'fragment-instantiated', fragmentId: 'f', gateCount: 4 });
      trace.add(evaluated(i % 4 === 0));
    }
    expect(trace.entries.length).toBeLessThanOrEqual(5);
    expect(trace.primitiveExpansions).toBe(20);
    expect(trace.fragmentsConsidered).toBe(20);
    expect(trace.fragmentsInstantiated).toBe(20);
    expect(trace.candidatesEvaluated).toBe(20);
    expect(trace.rejectedCandidates).toBe(15);
    expect(trace.entries.length + trace.droppedEntries).toBe(80);
  });

  it('does not count unrelated entry types', () => {
    const trace = new TraceBuilder(10);
    trace.add({ type: 'iteration-started', iteration: 0, budgetRemaining: 9 });
    trace.add({ type: 'objective-accepted' });
    expect(trace.candidatesEvaluated + trace.fragmentsConsidered + trace.primitiveExpansions).toBe(0);
  });

  it('always retains terminal entries after the trace is full', () => {
    const trace = new TraceBuilder(10);
    for (let i = 0; i < 100; i += 1) trace.add(expanded);
    trace.add({ type: 'success', gateCount: 4, depth: 2 });
    trace.add({ type: 'budget-exhausted', effort: 9 });
    trace.add({ type: 'search-complete', candidatesFound: 1 });
    const types = trace.entries.map((e) => e.type);
    expect(trace.entries).toHaveLength(10);
    expect(types.slice(-3)).toEqual(['success', 'budget-exhausted', 'search-complete']);
    expect(trace.droppedEntries).toBe(93);
  });

  it('retains terminal entries even with a tiny cap', () => {
    const trace = new TraceBuilder(1);
    trace.add(expanded);
    trace.add({ type: 'search-complete', candidatesFound: 0 });
    expect(trace.entries.map((e) => e.type)).toEqual(['search-complete']);
    expect(trace.droppedEntries).toBe(1);
  });

  it('never stores more than the cap even for repeated terminal entries', () => {
    const trace = new TraceBuilder(4);
    for (let i = 0; i < 10; i += 1) trace.add({ type: 'success', gateCount: 1, depth: 1 });
    expect(trace.entries).toHaveLength(4);
    expect(trace.droppedEntries).toBe(6);
  });

  it('stores immutable copies of entries', () => {
    const trace = new TraceBuilder(10);
    const issue = { code: 'invalid-output' as const, message: 'm' };
    const source = { type: 'objective-rejected' as const, issues: [issue] };
    trace.add(source);
    const stored = trace.entries[0] as Extract<TraceEntry, { type: 'objective-rejected' }>;
    expect(stored).not.toBe(source);
    expect(stored.issues[0]).not.toBe(issue);
    expect(Object.isFrozen(stored)).toBe(true);
    expect(Object.isFrozen(stored.issues)).toBe(true);
    expect(Object.isFrozen(stored.issues[0])).toBe(true);

    (issue as { message: string }).message = 'changed';
    expect(stored.issues[0]?.message).toBe('m');
    expect(() => { (stored as { type: string }).type = 'x'; }).toThrow(TypeError);
  });

  it('returns a copy of the entry list', () => {
    const trace = new TraceBuilder(10);
    trace.add(expanded);
    (trace.entries as TraceEntry[]).push(expanded);
    expect(trace.entries).toHaveLength(1);
  });
});

describe('TraceBuilder new entry types', () => {
  const selected: TraceEntry = {
    type: 'fragment-selected', fragmentId: 'xor4', gateCount: 4, boundaryMapping: { a: 'A', b: 'B' },
  };
  const composed: TraceEntry = { type: 'candidate-composed', gateCount: 8, depth: 4, fragmentInstances: 2 };
  const rejection: TraceEntry = { type: 'functional-rejection', mismatchedOutputs: 2 };

  it('stores the new entries without changing any counter', () => {
    const trace = new TraceBuilder(20);
    trace.add(selected);
    trace.add({ type: 'fragment-selected', fragmentId: 'g', gateCount: 1 });
    trace.add(composed);
    trace.add(rejection);
    trace.add({ type: 'functional-rejection', mismatchedOutputs: 'depth-exceeded' });
    expect(trace.entries.map((e) => e.type)).toEqual([
      'fragment-selected', 'fragment-selected', 'candidate-composed',
      'functional-rejection', 'functional-rejection',
    ]);
    expect(trace.candidatesEvaluated + trace.rejectedCandidates + trace.fragmentsConsidered
      + trace.fragmentsInstantiated + trace.primitiveExpansions).toBe(0);
  });

  it('does not double count a rejection reported with candidate-evaluated', () => {
    const trace = new TraceBuilder(20);
    trace.add(composed);
    trace.add(evaluated(false));
    trace.add(rejection);
    expect(trace.candidatesEvaluated).toBe(1);
    expect(trace.rejectedCandidates).toBe(1);
  });

  it('freezes copies of the boundary mapping', () => {
    const trace = new TraceBuilder(10);
    const mapping = { a: 'A' };
    trace.add({ type: 'fragment-selected', fragmentId: 'f', gateCount: 1, boundaryMapping: mapping });
    mapping.a = 'changed';
    const stored = trace.entries[0] as Extract<TraceEntry, { type: 'fragment-selected' }>;
    expect(stored.boundaryMapping?.['a']).toBe('A');
    expect(Object.isFrozen(stored.boundaryMapping)).toBe(true);
  });

  it('retains search-terminated after the trace is full', () => {
    const trace = new TraceBuilder(10);
    for (let i = 0; i < 50; i += 1) trace.add(expanded);
    trace.add({ type: 'success', gateCount: 4, depth: 2 });
    trace.add({ type: 'search-terminated', reason: 'success', effort: 12 });
    trace.add({ type: 'search-complete', candidatesFound: 1 });
    expect(trace.entries.map((e) => e.type).slice(-3)).toEqual(['success', 'search-terminated', 'search-complete']);
    expect(trace.entries).toHaveLength(10);
    expect(trace.droppedEntries).toBe(43);
  });
});

describe('TraceBuilder statistics and build', () => {
  it('reports exact statistics even after entries are dropped', () => {
    const trace = new TraceBuilder(4);
    for (let i = 0; i < 30; i += 1) {
      trace.add({ type: 'fragment-considered', fragmentId: 'f', mappingCount: 1 });
      trace.add(evaluated(i % 3 === 0));
    }
    expect(trace.droppedEntries).toBeGreaterThan(0);
    expect(trace.getStatistics({ searchBudget: 100, searchEffortExpended: 37 })).toEqual({
      candidatesEvaluated: 30,
      fragmentsConsidered: 30,
      searchEffortExpended: 37,
      budgetRemaining: 63,
      rejectedCandidates: 20,
    });
  });

  it('clamps budgetRemaining at 0', () => {
    const trace = new TraceBuilder(10);
    expect(trace.getStatistics({ searchBudget: 10, searchEffortExpended: 10 }).budgetRemaining).toBe(0);
    expect(trace.getStatistics({ searchBudget: 10, searchEffortExpended: 15 }).budgetRemaining).toBe(0);
    expect(trace.getStatistics({ searchBudget: 10, searchEffortExpended: 15 }).searchEffortExpended).toBe(15);
  });

  it('rejects invalid budget inputs', () => {
    const trace = new TraceBuilder(10);
    for (const bad of [-1, 1.5, NaN, Infinity]) {
      expect(() => trace.getStatistics({ searchBudget: bad, searchEffortExpended: 0 })).toThrow(RangeError);
      expect(() => trace.getStatistics({ searchBudget: 1, searchEffortExpended: bad })).toThrow(RangeError);
    }
  });

  it('builds a trace with entries and termination reason, omitting droppedEntries when none', () => {
    const trace = new TraceBuilder(10);
    trace.add({ type: 'objective-accepted' });
    trace.add({ type: 'search-terminated', reason: 'exhausted-search-space', effort: 3 });
    const built = trace.build('exhausted-search-space');
    expect(built.terminationReason).toBe('exhausted-search-space');
    expect(built.entries.map((e) => e.type)).toEqual(['objective-accepted', 'search-terminated']);
    expect('droppedEntries' in built).toBe(false);
  });

  it('build returns copies and reflects the dropped count', () => {
    const trace = new TraceBuilder(5);
    for (let i = 0; i < 12; i += 1) trace.add(expanded);
    const first = trace.build('budget-exhausted');
    expect(first.droppedEntries).toBe(10);
    expect(first.entries).toHaveLength(2);

    (first.entries as TraceEntry[]).push(expanded);
    const second = trace.build('budget-exhausted');
    expect(second.entries).not.toBe(first.entries);
    expect(second.entries).toHaveLength(2);

    trace.add(expanded);
    expect(second.entries).toHaveLength(2);
    expect(second.droppedEntries).toBe(10);
    expect(trace.build('x').droppedEntries).toBe(11);
  });
});
