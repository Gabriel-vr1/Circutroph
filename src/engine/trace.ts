/**
 * Bounded synthesis execution trace.
 *
 * `TraceBuilder` records the operations actually executed by the search. Memory
 * is bounded: once the entry cap is reached further entries are not stored but
 * are still counted, and the summary counters always reflect every entry that
 * was offered, stored or not. A few slots at the end of the cap are reserved so
 * terminal entries (`success`, `budget-exhausted`, `search-complete`,
 * `search-terminated`) are kept even when the trace is otherwise full.
 */

import { cloneJson, freezeSnapshot } from './snapshot';
import type { SynthesisStatistics, SynthesisTrace, TraceEntry } from './synthesis-types';

/** Default maximum number of stored trace entries. */
export const DEFAULT_MAX_TRACE_ENTRIES = 500;

/** Hard upper bound accepted for `maxEntries`. */
export const MAX_TRACE_ENTRIES_LIMIT = 5000;

/** Slots reserved at the end of the cap for terminal entries. */
const TERMINAL_RESERVE = 3;

/**
 * Terminal entries are never dropped for lack of space (they may use the
 * reserved slots). They are still bounded by `maxEntries` itself.
 */
function isTerminal(entry: TraceEntry): boolean {
  return entry.type === 'success'
    || entry.type === 'budget-exhausted'
    || entry.type === 'search-complete'
    || entry.type === 'search-terminated';
}

function assertCount(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer`);
  }
}

export class TraceBuilder {
  readonly #maxEntries: number;
  readonly #entries: TraceEntry[] = [];
  #droppedEntries = 0;
  #candidatesEvaluated = 0;
  #rejectedCandidates = 0;
  #fragmentsConsidered = 0;
  #fragmentsInstantiated = 0;
  #primitiveExpansions = 0;

  constructor(maxEntries: number = DEFAULT_MAX_TRACE_ENTRIES) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > MAX_TRACE_ENTRIES_LIMIT) {
      throw new RangeError(
        `maxEntries must be an integer between 1 and ${MAX_TRACE_ENTRIES_LIMIT}`,
      );
    }
    this.#maxEntries = maxEntries;
  }

  /**
   * Offer an entry. Counters are always updated; the entry is stored (as a
   * frozen deep copy) only while capacity allows. Ordinary entries may fill up
   * to `maxEntries - 3` slots; terminal entries may use any remaining slot.
   */
  add(entry: TraceEntry): void {
    this.#count(entry);
    const limit = isTerminal(entry)
      ? this.#maxEntries
      : Math.max(0, this.#maxEntries - TERMINAL_RESERVE);
    if (this.#entries.length < limit) {
      this.#entries.push(freezeSnapshot(cloneJson(entry)));
    } else {
      this.#droppedEntries += 1;
    }
  }

  /**
   * Counter rules. Only `candidate-evaluated` changes candidate counters
   * (`candidatesEvaluated`, and `rejectedCandidates` when `correct` is false).
   * `functional-rejection` is a diagnostic detail attached to a candidate that is
   * also reported through `candidate-evaluated` with `correct: false`, so it does
   * not change any counter; counting it too would double count the candidate.
   * `fragment-selected`, `candidate-composed`, `success`, `budget-exhausted`,
   * `search-complete` and `search-terminated` likewise do not change counters.
   */
  #count(entry: TraceEntry): void {
    switch (entry.type) {
      case 'candidate-evaluated':
        this.#candidatesEvaluated += 1;
        if (!entry.correct) this.#rejectedCandidates += 1;
        break;
      case 'fragment-considered':
        this.#fragmentsConsidered += 1;
        break;
      case 'fragment-instantiated':
        this.#fragmentsInstantiated += 1;
        break;
      case 'primitive-expanded':
        this.#primitiveExpansions += 1;
        break;
      default:
        break;
    }
  }

  /** Configured storage cap. */
  get maxEntries(): number { return this.#maxEntries; }

  /** Stored entries (frozen); a new array is returned on each call. */
  get entries(): readonly TraceEntry[] { return this.#entries.slice(); }

  /** Entries offered but not stored because the cap was reached. */
  get droppedEntries(): number { return this.#droppedEntries; }

  /** 'candidate-evaluated' entries seen. */
  get candidatesEvaluated(): number { return this.#candidatesEvaluated; }

  /** 'candidate-evaluated' entries with `correct === false`. */
  get rejectedCandidates(): number { return this.#rejectedCandidates; }

  /** 'fragment-considered' entries seen. */
  get fragmentsConsidered(): number { return this.#fragmentsConsidered; }

  /** 'fragment-instantiated' entries seen. */
  get fragmentsInstantiated(): number { return this.#fragmentsInstantiated; }

  /** 'primitive-expanded' entries seen. */
  get primitiveExpansions(): number { return this.#primitiveExpansions; }

  /**
   * Summary statistics. Counters are exact for every entry offered, including
   * dropped ones. `searchEffortExpended` is the caller-supplied expanded
   * primitive gate count (fragment gates counted individually); it is not
   * derived from entries, which may have been dropped.
   */
  getStatistics(budget: { searchBudget: number; searchEffortExpended: number }): SynthesisStatistics {
    assertCount('searchBudget', budget.searchBudget);
    assertCount('searchEffortExpended', budget.searchEffortExpended);
    return {
      candidatesEvaluated: this.#candidatesEvaluated,
      fragmentsConsidered: this.#fragmentsConsidered,
      searchEffortExpended: budget.searchEffortExpended,
      budgetRemaining: Math.max(0, budget.searchBudget - budget.searchEffortExpended),
      rejectedCandidates: this.#rejectedCandidates,
    };
  }

  /**
   * Snapshot the trace. `entries` is a fresh array of the stored (frozen)
   * entries; `droppedEntries` is included only when at least one entry was
   * dropped.
   */
  build(terminationReason: string): SynthesisTrace {
    return {
      entries: this.#entries.slice(),
      terminationReason,
      ...(this.#droppedEntries > 0 ? { droppedEntries: this.#droppedEntries } : {}),
    };
  }
}
