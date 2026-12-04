# Stage 1 — Circuit Computational Foundation: Requirements

## Objective
A deterministic, framework-independent engine for representing, validating and
simulating small combinational digital logic circuits, ready to support later
failure analysis, extraction, rewriting and synthesis.

## Requirements
1. **R1 Graph model** — strongly typed circuit, gate, connection, input and
   output representations with stable identifiers matching `^[A-Za-z_][A-Za-z0-9_-]*$`.
   Inputs, gates, and outputs share one namespace within each circuit. Gates: AND, OR, XOR,
   NOT, NAND, NOR, XNOR. Explicit arity. Fan-out and multiple outputs
   supported.
2. **R2 Structural validation** — structured diagnostics (not just booleans)
   for duplicate/invalid identifiers, unsupported gate types, invalid arity,
   dangling node/port references, missing required connections, multiple
   drivers of a single input port, circular dependencies, and malformed
   runtime definitions, including required arrays and optional metadata.
3. **R3 Validity vs. correctness** — a structurally valid but functionally
   incorrect circuit remains simulatable; structural invalidity is the only
   simulation barrier.
4. **R4 Simulation** — pure gate evaluation, topological (dependency-aware)
   ordering independent of declaration order, no mutation of the circuit or
   the input assignment. Assignments supply exactly the declared inputs as
   own Boolean properties. Signal maps preserve every valid identifier.
5. **R5 Truth tables** — exhaustive generation, deterministic row order,
   hard maximum of 12 inputs (4,096 rows). Callers may lower the limit with
   an integer from 0 through 12.
6. **R6 Engineering specification** — machine-readable intended behaviour
   (inputs, outputs, truth table) kept separate from circuit implementations.
   A supplied truth table must be complete, contain unique input vectors, and
   use the same hard maximum as generation.
7. **R7 JSON interchange** — versioned `circutroph-circuit` and `circutroph-
   spec` formats with runtime parsing and validation; representative fixtures
   in `data/` (gate showcase, half adder, full adder, 2:1 multiplexer, a
   valid-but-incorrect circuit with its intended spec, and invalid circuits).
8. **R8 Tests** — Vitest coverage of gate truth tables, known circuits, fan-
   out, ordering independence, cycles, malformed graphs, invalid assignments,
   invalid JSON, truth-table limits, determinism and input immutability.

## Non-Goals (Stage 1)
Failure classification, component extraction, rewriting, synthesis,
comparative evaluation, sequential/analogue circuits, graphical interface,
backend.
