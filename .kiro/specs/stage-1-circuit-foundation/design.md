# Stage 1 — Circuit Computational Foundation: Design

## Model
- `Circuit { id, name?, description?, inputs[], gates[], outputs[], connections[] }`.
- Circuit, specification, and node identifiers match
  `^[A-Za-z_][A-Za-z0-9_-]*$`. This preserves the existing node syntax and
  keeps the colon separator in internal gate-port keys unambiguous.
  Input, gate, and output ids share one circuit namespace. Connection and
  output sources can refer to inputs or gates. Output ids key the simulation
  result map. Prototype-named ids such as `__proto__` and `constructor` are
  valid identifiers.
- `GateNode { id, type, label? }` — no pin list on the node; arity comes from
  the gate type.
- `Connection { from: nodeId, to: { gateId, port } }` — an explicit directed
  edge list. One connection per gate input port is required; fan-out is any
  number of connections leaving one source; multiple connections targeting
  the same port is a `multiple-drivers` defect. This edge-list shape is what
  makes those diagnostics expressible and keeps the model close to the graph
  rewriting stage.
- `CircuitOutput { id, name?, source: nodeId }` — output taps an input or a
  gate.

## Gate semantics
Arity: NOT=1; AND, OR, XOR, NAND, NOR, XNOR=2. Evaluation is pure; gate truth
tables are generated from a single ordered canonical input enumeration.

## Algorithms
- **Validation** — collect `ValidationIssue[]` (code, message, subject) for
  malformed runtime shapes, names and descriptions, namespace and identifiers,
  gate types, port bounds, and input port drivers. Use Kahn's algorithm over
  gates for cycle detection.
- **Simulation** — Kahn topological sort of gates, then evaluate each gate
  once into a value map seeded with input assignment values. Returns output
  values keyed by output id. Each input must be an own Boolean property of
  the assignment, and extra own keys are rejected. Signal maps use
  null-prototype dictionaries. Evaluation leaves the caller's circuit and
  assignment untouched. Invalid circuits return the validator's issues.
- **Truth table** — inputs taken in declared order; row `i` of `2^n` sets
  input `j` to `Math.floor(i / 2 ** (n - 1 - j)) % 2` (first input is the
  most significant bit). Rows ascend from 0 to `2 ** n - 1`. The hard
  maximum is 12 inputs (4,096 rows). An optional integer `maxInputs` from
  0 through 12 can lower the limit. Check the limit before generating rows.

## Engineering specification
`CircuitSpec { id, name?, description?, targetCircuitId?, inputs[], outputs[],
truthTable? }` where truth-table rows are `{ inputs: Record<inId, boolean>,
outputs: Record<outId, boolean> }`. Validation checks identifier uniqueness,
exact own-key coverage, Boolean values, and unique input vectors. A supplied
truth table requires exactly `2 ** n` rows and allows at most 12 inputs.
Specs without a truth table can describe wider interfaces. The specification
stays separate from the circuit so Stage 2 can compare design and intent.

## JSON formats
- Circuit: `{ format: "circutroph-circuit", version: 1, circuit: {...} }`
- Spec: `{ format: "circutroph-spec", version: 1, spec: {...} }`

Parsing checks the versioned envelope and delegates body validation to the
same runtime validators used for in-memory values. Metadata must have its
declared type. JSON row keys are validated as parsed, including
prototype-named keys.

## Fixtures (data/)
- `gates.json` — one circuit exposing all seven gate types.
- `half-adder.json`, `full-adder.json`, `mux2.json`.
- `broken-adder.json` + `broken-adder.spec.json` — structurally valid, wrong
  sum logic (OR instead of XOR on the sum path), spec captures intent.
- Invalid: `invalid-cycle.json`, `invalid-multi-driver.json`,
  `invalid-missing-connection.json`, `invalid-format.json`,
  `malformed.json`.

## Testing
Extend the existing Vitest suites under `tests/engine/` (Stage 0 tests stay
green). Fixtures are read from disk so the JSON path is tested end to end.
