/**
 * Core circuit graph model.
 *
 * All modules in `src/engine` are deterministic and framework-independent:
 * no React, no DOM, no network, no global mutable state.
 */

export type GateType = 'AND' | 'OR' | 'XOR' | 'NOT' | 'NAND' | 'NOR' | 'XNOR';

/** Stable node identifier matching ^[A-Za-z_][A-Za-z0-9_-]*$, unique within the circuit. */
export type NodeId = string;

/** Primary circuit input. */
export interface CircuitInput {
  readonly id: NodeId;
  readonly name?: string;
}

/**
 * Logic gate. Arity is derived from the gate type (see GATE_ARITY);
 * the gate node carries no pin list — connections supply the inputs.
 */
export interface GateNode {
  readonly id: NodeId;
  readonly type: GateType;
  readonly label?: string;
}

/** Named output tapping an input or a gate. */
export interface CircuitOutput {
  readonly id: string;
  readonly name?: string;
  /** Node (input or gate) whose value drives this output. */
  readonly source: NodeId;
}

/** Directed connection from a node to a gate input port. */
export interface Connection {
  /** Source node: primary input or gate. */
  readonly from: NodeId;
  /** Target gate input port. */
  readonly to: {
    readonly gateId: NodeId;
    readonly port: number;
  };
}

/** Complete combinational circuit definition. */
export interface Circuit {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
  readonly inputs: readonly CircuitInput[];
  readonly gates: readonly GateNode[];
  readonly outputs: readonly CircuitOutput[];
  readonly connections: readonly Connection[];
}

/** Boolean values keyed by node id. */
export type SignalMap = Readonly<Record<NodeId, boolean>>;

/**
 * Machine-readable engineering specification: intended behaviour, kept
 * deliberately separate from any circuit implementation.
 */
export interface SpecTruthTableRow {
  readonly inputs: Readonly<Record<string, boolean>>;
  readonly outputs: Readonly<Record<string, boolean>>;
}

export interface CircuitSpec {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
  /** Identifier of the circuit this spec is written against (optional). */
  readonly targetCircuitId?: string;
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  readonly truthTable?: readonly SpecTruthTableRow[];
}

/** Structured, machine-readable validation diagnostic. */
export type ValidationCode =
  | 'invalid-identifier'
  | 'duplicate-identifier'
  | 'unsupported-gate-type'
  | 'invalid-arity'
  | 'unknown-node'
  | 'unknown-port'
  | 'missing-connection'
  | 'multiple-drivers'
  | 'circular-dependency'
  | 'invalid-input'
  | 'invalid-output';

export interface ValidationIssue {
  readonly code: ValidationCode;
  readonly message: string;
  /** Node, port, or field the issue is about. */
  readonly subject?: string;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly issues: readonly ValidationIssue[];
}

/** Discriminated result for simulation and truth-table generation. */
export type EngineResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };
