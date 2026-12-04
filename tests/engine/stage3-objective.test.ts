import { describe, expect, it } from 'vitest';
import {
  FragmentLibrary,
  MAX_SEARCH_BUDGET,
  MAX_SYNTHESIS_DEPTH,
  MAX_SYNTHESIS_GATES,
  synthesize,
  validateObjective,
} from '../../src/engine';
import type { SpecTruthTableRow, ValidationIssue } from '../../src/engine';

type Mutable = Record<string, unknown>;

/** Full truth table over `inputs` (first input is the most significant bit); output = odd parity. */
function parityTable(inputs: readonly string[], outputId = 'y'): SpecTruthTableRow[] {
  const rows: SpecTruthTableRow[] = [];
  for (let r = 0; r < 2 ** inputs.length; r++) {
    const bits = r.toString(2).padStart(inputs.length, '0');
    const ones = [...bits].filter((bit) => bit === '1').length;
    rows.push({
      inputs: Object.fromEntries(inputs.map((id, k) => [id, bits[k] === '1'])),
      outputs: Object.fromEntries([[outputId, ones % 2 === 1]]),
    });
  }
  return rows;
}

function idsOf(count: number): string[] {
  return Array.from({ length: count }, (_, k) => `i${k}`);
}

/** A valid mutable objective over two inputs, as a plain record so tests can corrupt it. */
function base(overrides: Mutable = {}): Mutable {
  const inputs = ['a', 'b'];
  return {
    inputs,
    outputs: ['y'],
    truthTable: parityTable(inputs),
    maxGates: 4,
    maxDepth: 4,
    searchBudget: 1000,
    library: new FragmentLibrary(),
    mode: 'primitive-only',
    ...overrides,
  };
}

function rows(objective: Mutable): Mutable[] {
  return (objective['truthTable'] as Mutable[]).map((row) => ({ ...row }));
}

function issuesOf(objective: unknown): readonly ValidationIssue[] {
  const result = validateObjective(objective);
  expect(result.valid).toBe(false);
  expect(result.issues.length).toBeGreaterThan(0);
  return result.issues;
}

function expectIssue(
  objective: unknown,
  expected: { code: string; subject?: string; message?: string | RegExp },
): void {
  const issues = issuesOf(objective);
  const found = issues.find(
    (issue) =>
      issue.code === expected.code &&
      (expected.subject === undefined || issue.subject === expected.subject) &&
      (expected.message === undefined ||
        (typeof expected.message === 'string'
          ? issue.message.includes(expected.message)
          : expected.message.test(issue.message))),
  );
  expect(found, JSON.stringify(issues)).toBeDefined();
}

describe('validateObjective: valid objectives', () => {
  it.each(Array.from({ length: 13 }, (_, n) => n))('accepts a complete table over %i inputs', (n) => {
    const inputs = idsOf(n);
    const objective = base({ inputs, truthTable: parityTable(inputs) });
    expect(validateObjective(objective)).toEqual({ valid: true, issues: [] });
  });

  it('accepts an objective with several outputs and both modes', () => {
    const inputs = ['a', 'b'];
    const table = parityTable(inputs).map((row) => ({
      inputs: row.inputs,
      outputs: { y: row.outputs['y'] === true, z: row.outputs['y'] !== true },
    }));
    for (const mode of ['primitive-only', 'recovery-dependent']) {
      expect(validateObjective(base({ outputs: ['y', 'z'], truthTable: table, mode })).valid).toBe(true);
    }
  });

  it('accepts bounds exactly at 1 and at each cap', () => {
    expect(validateObjective(base({ maxGates: 1, maxDepth: 1, searchBudget: 1 })).valid).toBe(true);
    expect(
      validateObjective(
        base({ maxGates: MAX_SYNTHESIS_GATES, maxDepth: MAX_SYNTHESIS_DEPTH, searchBudget: MAX_SEARCH_BUDGET }),
      ).valid,
    ).toBe(true);
  });
});

describe('validateObjective: interface and table shape', () => {
  it('rejects 13 inputs without walking the table', () => {
    const inputs = idsOf(13);
    let rowReads = 0;
    const table = new Proxy(new Array<unknown>(2 ** 13).fill(null), {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) rowReads += 1;
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const issues = issuesOf(base({ inputs, truthTable: table }));
    expect(rowReads).toBe(0);
    expect(issues).toContainEqual(
      expect.objectContaining({ code: 'invalid-input', subject: 'inputs', message: expect.stringContaining('at most 12') }),
    );
    // No safe-read fallback issue: the rejection is a precise one.
    expect(issues.some((issue) => issue.message.includes('could not be read safely'))).toBe(false);
  });

  it('rejects a wrong row count without walking the rows', () => {
    let rowReads = 0;
    const table = new Proxy(new Array<unknown>(3).fill(null), {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) rowReads += 1;
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    expectIssue(base({ truthTable: table }), {
      code: 'invalid-input',
      subject: 'truthTable',
      message: 'has 3 rows, expected 4 (2^2)',
    });
    expect(rowReads).toBe(0);
    expectIssue(base({ truthTable: [] }), { code: 'invalid-input', subject: 'truthTable', message: 'expected 4' });
    expectIssue(base({ truthTable: [...(base()['truthTable'] as unknown[]), {}] }), {
      code: 'invalid-input',
      subject: 'truthTable',
      message: 'has 5 rows',
    });
  });

  it('rejects a table that is not an array, and missing fields', () => {
    expectIssue(base({ truthTable: 'rows' }), { code: 'invalid-input', subject: 'truthTable', message: 'array of rows' });
    expectIssue(base({ truthTable: undefined }), { code: 'invalid-input', subject: 'truthTable' });
    expectIssue(base({ inputs: 'ab' }), { code: 'invalid-input', subject: 'inputs', message: 'must be an array' });
    expectIssue(base({ outputs: undefined }), { code: 'invalid-output', subject: 'outputs', message: 'must be an array' });
  });

  it('rejects duplicate rows, naming the duplicated row', () => {
    const table = rows(base());
    table[3] = table[2] as Mutable;
    expectIssue(base({ truthTable: table }), {
      code: 'invalid-input',
      subject: 'truthTable[3]',
      message: 'duplicates the input vector',
    });
  });

  it('rejects missing, extra and non-boolean row keys with the offending row subject', () => {
    const missingInput = rows(base());
    missingInput[1] = { ...missingInput[1], inputs: { a: false } };
    expectIssue(base({ truthTable: missingInput }), {
      code: 'invalid-input',
      subject: 'truthTable[1]',
      message: 'truthTable[1].inputs must contain exactly the declared keys',
    });

    const extraInput = rows(base());
    extraInput[0] = { ...extraInput[0], inputs: { a: false, b: false, c: false } };
    expectIssue(base({ truthTable: extraInput }), { code: 'invalid-input', subject: 'truthTable[0]' });

    const missingOutput = rows(base());
    missingOutput[2] = { ...missingOutput[2], outputs: {} };
    expectIssue(base({ truthTable: missingOutput }), {
      code: 'invalid-output',
      subject: 'truthTable[2]',
      message: 'truthTable[2].outputs must contain exactly the declared keys',
    });

    const extraOutput = rows(base());
    extraOutput[0] = { ...extraOutput[0], outputs: { y: false, extra: true } };
    expectIssue(base({ truthTable: extraOutput }), { code: 'invalid-output', subject: 'truthTable[0]' });

    for (const bad of ['1', 1, 0, null, undefined]) {
      const nonBoolean = rows(base());
      nonBoolean[0] = { ...nonBoolean[0], outputs: { y: bad } };
      expectIssue(base({ truthTable: nonBoolean }), { code: 'invalid-output', subject: 'truthTable[0]' });
      const nonBooleanInput = rows(base());
      nonBooleanInput[3] = { ...nonBooleanInput[3], inputs: { a: bad, b: true } };
      expectIssue(base({ truthTable: nonBooleanInput }), { code: 'invalid-input', subject: 'truthTable[3]' });
    }
  });

  it('rejects rows that are not objects', () => {
    for (const bad of [null, 'row', 7, []]) {
      const table = rows(base());
      table[1] = bad as unknown as Mutable;
      expectIssue(base({ truthTable: table }), { code: 'invalid-input', subject: 'truthTable[1]', message: 'must be an object' });
    }
  });

  it('rejects an output id equal to an input id', () => {
    expectIssue(base({ outputs: ['a'], truthTable: parityTable(['a', 'b'], 'a') }), {
      code: 'duplicate-identifier',
      subject: 'outputs[0]',
      message: 'same id as an input',
    });
  });

  it('rejects empty outputs', () => {
    expectIssue(base({ outputs: [], truthTable: parityTable(['a', 'b']).map((r) => ({ ...r, outputs: {} })) }), {
      code: 'invalid-output',
      subject: 'outputs',
      message: 'at least one output',
    });
  });

  it('rejects duplicate input and output ids', () => {
    expectIssue(base({ inputs: ['a', 'a'] }), { code: 'duplicate-identifier', subject: 'inputs[1]' });
    expectIssue(base({ outputs: ['y', 'y'] }), { code: 'duplicate-identifier', subject: 'outputs[1]' });
  });

  it('rejects invalid identifiers with the right code and index', () => {
    for (const bad of ['1a', 'bad id', '', 'a.b', 5, null]) {
      expectIssue(base({ inputs: ['a', bad] }), { code: 'invalid-input', subject: 'inputs[1]' });
      expectIssue(base({ outputs: [bad] }), { code: 'invalid-output', subject: 'outputs[0]' });
    }
  });
});

describe('validateObjective: bounds, mode and library', () => {
  const caps: Record<string, number> = {
    maxGates: MAX_SYNTHESIS_GATES,
    maxDepth: MAX_SYNTHESIS_DEPTH,
    searchBudget: MAX_SEARCH_BUDGET,
  };

  for (const [field, cap] of Object.entries(caps)) {
    it(`rejects invalid ${field} values with subject ${field}`, () => {
      for (const bad of [0, -1, 1.5, NaN, Infinity, -Infinity, '3', null, undefined, true, Number.MAX_SAFE_INTEGER + 1]) {
        expectIssue(base({ [field]: bad }), { code: 'invalid-input', subject: field, message: 'positive safe integer' });
      }
      expectIssue(base({ [field]: cap + 1 }), { code: 'invalid-input', subject: field, message: `at most ${cap}` });
    });

    it(`treats a missing ${field} as invalid`, () => {
      const objective = base();
      delete objective[field];
      expectIssue(objective, { code: 'invalid-input', subject: field });
    });
  }

  it('reports every bad bound together', () => {
    const subjects = issuesOf(base({ maxGates: 0, maxDepth: -1, searchBudget: NaN })).map((issue) => issue.subject);
    expect(subjects).toEqual(['maxGates', 'maxDepth', 'searchBudget']);
  });

  it('rejects an invalid mode', () => {
    for (const bad of ['other', 'Primitive-Only', '', undefined, null, 5, {}]) {
      expectIssue(base({ mode: bad }), { code: 'invalid-input', subject: 'mode', message: 'primitive-only' });
    }
  });

  it('rejects a library that is not a FragmentLibrary instance', () => {
    class LookAlike {
      listAll(): never[] { return []; }
      findBySignature(): never[] { return []; }
      addFragment(): void {}
    }
    const lookAlike = new LookAlike();
    const candidates: unknown[] = [{}, lookAlike, null, undefined, 'library', [], { listAll: () => [] }, FragmentLibrary];
    for (const bad of candidates) {
      expectIssue(base({ library: bad }), { code: 'invalid-input', subject: 'library', message: 'FragmentLibrary instance' });
    }
  });
});

describe('validateObjective: untrusted shapes', () => {
  it('rejects non-object objectives with a subject-less invalid-input issue', () => {
    for (const bad of [null, undefined, [], ['a'], 'objective', 42, true, () => base()]) {
      const issues = issuesOf(bad);
      expect(issues).toEqual([{ code: 'invalid-input', message: 'objective must be an object' }]);
    }
  });

  it('does not count inherited (prototype) properties on the objective', () => {
    const inherited = Object.create(base()) as Mutable;
    const subjects = issuesOf(inherited).map((issue) => issue.subject);
    for (const field of ['inputs', 'outputs', 'truthTable', 'maxGates', 'maxDepth', 'searchBudget', 'library', 'mode']) {
      expect(subjects, field).toContain(field);
    }
  });

  it('does not count inherited properties on truth-table rows', () => {
    const table = rows(base());
    const donor = table[0] as Mutable;
    table[0] = Object.create(donor) as Mutable;
    expectIssue(base({ truthTable: table }), { code: 'invalid-input', subject: 'truthTable[0]' });
  });

  it('does not accept inherited keys inside row inputs', () => {
    const table = rows(base());
    table[0] = { ...table[0], inputs: Object.create({ a: false, b: false }) as Mutable };
    expectIssue(base({ truthTable: table }), { code: 'invalid-input', subject: 'truthTable[0]' });
  });

  it('never throws on throwing getters or proxies and reports a safe-read issue', () => {
    const throwingGetter = base();
    Object.defineProperty(throwingGetter, 'maxGates', { enumerable: true, get() { throw new Error('boom'); } });

    const throwingRow = base();
    const table = rows(throwingRow);
    Object.defineProperty(table[1] as Mutable, 'inputs', { enumerable: true, get() { throw new Error('boom'); } });
    throwingRow['truthTable'] = table;

    const trap = (): never => { throw new Error('trap'); };
    const hostileObjective = new Proxy({}, { getOwnPropertyDescriptor: trap, has: trap, get: trap });
    const hostileInputs = base({ inputs: new Proxy(['a', 'b'], { get: trap }) });
    const hostileTable = base({ truthTable: new Proxy(rows(base()), { get: trap }) });

    for (const hostile of [throwingGetter, throwingRow, hostileObjective, hostileInputs, hostileTable]) {
      let result: ReturnType<typeof validateObjective> | undefined;
      expect(() => { result = validateObjective(hostile); }).not.toThrow();
      expect(result?.valid).toBe(false);
      expect(result?.issues).toEqual([{ code: 'invalid-input', message: 'objective could not be read safely' }]);
      expect(() => synthesize(hostile)).not.toThrow();
      expect(synthesize(hostile).outcome).toBe('invalid');
    }
  });

  it('does not mutate the objective', () => {
    const objective = base({ maxGates: 0 });
    const before = JSON.stringify({ ...objective, library: null });
    validateObjective(objective);
    synthesize(objective);
    expect(JSON.stringify({ ...objective, library: null })).toBe(before);
  });
});

describe('prototype-named signal ids', () => {
  const protoInputs = ['__proto__', 'constructor'];
  const protoTable = (): SpecTruthTableRow[] => {
    const rowsOut: SpecTruthTableRow[] = [];
    for (let r = 0; r < 4; r++) {
      const p = r >= 2;
      const c = r % 2 === 1;
      rowsOut.push({
        // Object.fromEntries creates own data properties, including one named __proto__.
        inputs: Object.fromEntries([['__proto__', p], ['constructor', c]]),
        outputs: Object.fromEntries([['toString', p !== c]]),
      });
    }
    return rowsOut;
  };

  it('accepts them as input/output ids and as own truth-table keys', () => {
    const table = protoTable();
    expect(Object.hasOwn(table[0]?.inputs ?? {}, '__proto__')).toBe(true);
    const objective = base({ inputs: protoInputs, outputs: ['toString'], truthTable: table });
    expect(validateObjective(objective)).toEqual({ valid: true, issues: [] });
  });

  it('rejects a missing prototype-named key rather than reading it from the prototype', () => {
    const table = protoTable().map((row) => ({
      inputs: Object.fromEntries([['constructor', row.inputs['constructor'] === true], ['a', false]]),
      outputs: row.outputs,
    }));
    expectIssue(base({ inputs: protoInputs, outputs: ['toString'], truthTable: table }), {
      code: 'invalid-input',
      subject: 'truthTable[0]',
    });
  });

  it('flags an output named like an input even for prototype names', () => {
    expectIssue(base({ inputs: protoInputs, outputs: ['constructor'], truthTable: protoTable() }), {
      code: 'duplicate-identifier',
      subject: 'outputs[0]',
    });
  });

  it('synthesizes a verified circuit for prototype-named ids', () => {
    const objective = base({ inputs: protoInputs, outputs: ['toString'], truthTable: protoTable() });
    const result = synthesize(objective);
    expect(result.outcome).toBe('success');
    expect(result.circuit?.inputs.map((input) => input.id)).toEqual(protoInputs);
    expect(result.circuit?.outputs.map((output) => output.id)).toEqual(['toString']);
  });
});

describe('synthesize: rejected objectives', () => {
  const cases: [string, unknown][] = [
    ['null', null],
    ['array', []],
    ['string', 'objective'],
    ['13 inputs', base({ inputs: idsOf(13), truthTable: [] })],
    ['wrong row count', base({ truthTable: [] })],
    ['duplicate ids', base({ inputs: ['a', 'a'] })],
    ['empty outputs', base({ outputs: [] })],
    ['output equals input', base({ outputs: ['a'] })],
    ['zero maxGates', base({ maxGates: 0 })],
    ['NaN maxDepth', base({ maxDepth: NaN })],
    ['over-cap budget', base({ searchBudget: MAX_SEARCH_BUDGET + 1 })],
    ['bad mode', base({ mode: 'nope' })],
    ['plain-object library', base({ library: {} })],
    ['inherited fields', Object.create(base()) as unknown],
  ];

  it.each(cases)('returns an invalid result carrying the validation issues: %s', (_name, objective) => {
    const validation = validateObjective(objective);
    expect(validation.valid).toBe(false);
    const result = synthesize(objective);
    expect(result.outcome).toBe('invalid');
    expect(result.issues).toEqual(validation.issues);
    expect(result.recoveryRequirement).toBe('not-required');
    expect(result.candidates).toEqual([]);
    expect(Object.hasOwn(result, 'circuit')).toBe(false);
    expect(result.trace.entries).toHaveLength(1);
    expect(result.trace.entries[0]).toMatchObject({ type: 'objective-rejected', issues: validation.issues });
    expect(result.statistics.searchEffortExpended).toBe(0);
  });
});
