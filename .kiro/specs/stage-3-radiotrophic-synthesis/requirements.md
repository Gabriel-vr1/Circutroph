# Requirements Document

## Introduction

Stage 3 implements a deterministic, bounded engineering synthesis mechanism for Circutroph. The Synthesis Engine constructs new combinational digital circuits by selecting, adapting, and recombining computational fragments recovered from rejected designs in Stage 2. Generated circuits must satisfy independently defined engineering objectives, and recovered material contribution must remain structurally traceable through provenance records.

The synthesis process is bounded, deterministic, and verifiable. It operates purely on the fragment library produced by Stage 2 recovery, primitive gates from Stage 1, and explicitly defined synthesis objectives. The mechanism supports both recovery-dependent synthesis (requiring at least one recovered fragment) and primitive-only synthesis (using only primitive gates through the same infrastructure).

## Glossary

- **Synthesis_Engine**: The bounded, deterministic synthesis mechanism that constructs new circuits from fragments and primitive gates.
- **Synthesis_Objective**: A strongly typed request specifying the target circuit's functional and structural requirements.
- **Fragment_Library**: The collection of recovered fragments from Stage 2, indexed by functional signature and structural key.
- **Recovered_Fragment**: A structurally validated subgraph extracted from a failed circuit, stored with functional signature and provenance.
- **Primitive_Gate**: A fundamental logic gate (AND, OR, NOT, NAND, NOR, XOR, XNOR) available for circuit construction.
- **Boundary_Input**: An input port on a recovered fragment that must be connected to an available signal during instantiation.
- **Boundary_Output**: An output port on a recovered fragment that contributes to an available signal after instantiation.
- **Expanded_Primitive_Gate_Count**: The total number of primitive gates in a circuit, counting each gate within a fragment plus standalone primitive gates.
- **Combinational_Depth**: The longest path from any primary input to any output, measured in gate delays.
- **Search_Budget**: The maximum computational effort allowed for synthesis, specified as a gate expansion limit.
- **Candidate_Circuit**: A circuit under evaluation that may satisfy the synthesis objective.
- **Provenance_Record**: A structured record tracing each gate and connection in a synthesized circuit back to its origin (fragment source or primitive).
- **Synthesis_Trace**: A bounded, structured log of meaningful operations performed during synthesis execution.

## Requirements

### Requirement 1: Synthesis Objectives

**User Story:** As a circuit designer, I want to define synthesis objectives with precise functional and structural requirements, so that the Synthesis_Engine can generate circuits that meet my engineering needs.

#### Acceptance Criteria

1. WHEN a Synthesis_Objective is created THEN THE Synthesis_Engine SHALL accept a strongly typed request containing: named Boolean inputs, named Boolean outputs, a complete target truth table, maximum gate count bound, maximum depth bound, search budget, and fragment library reference
2. WHEN an objective specifies more than 12 inputs THEN THE Synthesis_Engine SHALL reject the objective as invalid
3. WHEN an objective is submitted THEN THE Synthesis_Engine SHALL validate that the truth table covers all input combinations for the specified inputs
4. WHEN an objective is submitted THEN THE Synthesis_Engine SHALL validate that each output column has a corresponding named output
5. WHEN an invalid objective is submitted THEN THE Synthesis_Engine SHALL return an outcome classification of "invalid" with specific validation errors
6. WHEN a valid objective is submitted THEN THE Synthesis_Engine SHALL proceed to synthesis execution

### Requirement 2: Fragment Adaptation and Graph Rewriting

**User Story:** As a circuit designer, I want recovered fragments to be instantiated into new circuits with proper boundary mapping, so that functional substructures can be reused without manual reconnection.

#### Acceptance Criteria

1. WHEN a Recovered_Fragment is instantiated THEN THE Synthesis_Engine SHALL generate collision-free node identifiers for all gates and connections in the fragment
2. WHEN a fragment is instantiated THEN THE Synthesis_Engine SHALL map each Boundary_Input to an available signal specified by the instantiation context
3. WHEN a fragment is instantiated THEN THE Synthesis_Engine SHALL expose each Boundary_Output as an available signal for subsequent composition
4. WHEN a fragment is instantiated THEN THE Synthesis_Engine SHALL preserve all internal connectivity and port semantics from the original fragment structure
5. WHEN multiple fragments are instantiated THEN THE Synthesis_Engine SHALL assign unique node identifiers to each fragment instance
6. WHEN fragments and primitive gates are combined THEN THE Synthesis_Engine SHALL produce a valid circuit graph with no orphaned gates or connections
7. WHEN unused structures exist after composition THEN THE Synthesis_Engine SHALL remove gates and connections that do not contribute to specified outputs
8. WHEN fragments are instantiated THEN THE Synthesis_Engine SHALL NOT mutate the source fragment library entries
9. WHEN a candidate circuit is assembled THEN THE Synthesis_Engine SHALL validate the resulting graph structure before evaluation

### Requirement 3: Deterministic Synthesis Search

**User Story:** As a circuit designer, I want the synthesis search to be deterministic and bounded, so that I can reproduce results and predict computational effort.

#### Acceptance Criteria

1. WHEN synthesis begins THEN THE Synthesis_Engine SHALL initialize available signals with primary inputs from the objective
2. WHEN considering expansion options THEN THE Synthesis_Engine SHALL evaluate both primitive gates and Recovered_Fragment instances from the fragment library
3. WHEN enumerating fragment instantiations THEN THE Synthesis_Engine SHALL enumerate all compatible Boundary_Input to available signal mappings
4. WHEN candidates are composed THEN THE Synthesis_Engine SHALL evaluate each candidate against the complete target truth table
5. WHEN an output signal matches a required output THEN THE Synthesis_Engine SHALL record the candidate for potential assembly
6. WHEN multiple outputs are required THEN THE Synthesis_Engine SHALL assemble a complete circuit providing all specified outputs
7. WHEN the search explores candidates THEN THE Synthesis_Engine SHALL use bounded bottom-up or beam search with explicit search budgets
8. WHEN candidates are enumerated THEN THE Synthesis_Engine SHALL apply stable ordering and deduplication to ensure deterministic results
9. WHEN calculating search effort THEN THE Synthesis_Engine SHALL count expanded primitive gates (not just fragment instances)
10. WHEN the search budget is exhausted THEN THE Synthesis_Engine SHALL terminate and return an outcome classification of "budget-exhausted"
11. WHEN the search completes without finding a solution THEN THE Synthesis_Engine SHALL return an outcome classification of "unsuccessful"
12. WHEN a valid circuit is found THEN THE Synthesis_Engine SHALL return an outcome classification of "success"

### Requirement 4: Recovery-Dependent Synthesis

**User Story:** As a circuit designer, I want synthesis to prioritize recovered material, so that functional fragments from rejected designs contribute to new solutions.

#### Acceptance Criteria

1. WHEN synthesis operates in recovery-dependent mode THEN THE Synthesis_Engine SHALL require at least one Recovered_Fragment to contribute functionally to the result
2. WHEN synthesis operates in primitive-only mode THEN THE Synthesis_Engine SHALL construct circuits using only primitive gates through the same infrastructure
3. WHEN a recovered fragment is included in a candidate THEN THE Synthesis_Engine SHALL verify the fragment contributes functionally to at least one output
4. WHEN a recovered fragment is included in a candidate THEN THE Synthesis_Engine SHALL NOT include decorative or disconnected fragments
5. WHEN suitable recovered material is unavailable within budget limits THEN THE Synthesis_Engine SHALL report the limitation transparently in the synthesis outcome
6. WHEN operating in recovery-dependent mode and no suitable material exists THEN THE Synthesis_Engine MAY fall back to primitive-only synthesis with explicit indication

### Requirement 5: Candidate Evaluation and Ranking

**User Story:** As a circuit designer, I want synthesis candidates to be evaluated against objective requirements and ranked deterministically, so that the best solution is selected reproducibly.

#### Acceptance Criteria

1. WHEN a candidate circuit is evaluated THEN THE Synthesis_Engine SHALL perform structural validation of the circuit graph
2. WHEN a candidate circuit is evaluated THEN THE Synthesis_Engine SHALL verify all outputs against the complete target truth table
3. WHEN a correct candidate is evaluated THEN THE Synthesis_Engine SHALL calculate the Expanded_Primitive_Gate_Count
4. WHEN a correct candidate is evaluated THEN THE Synthesis_Engine SHALL calculate the Combinational_Depth
5. WHEN a correct candidate is evaluated THEN THE Synthesis_Engine SHALL record the search effort expended
6. WHEN a correct candidate is evaluated THEN THE Synthesis_Engine SHALL record all Recovered_Fragment instances and their contributing gates
7. WHEN multiple correct candidates exist THEN THE Synthesis_Engine SHALL rank them deterministically by documented criteria (primary: gate count, secondary: depth, tertiary: search order)
8. WHEN ranking candidates THEN THE Synthesis_Engine SHALL ensure incorrect candidates never outrank correct ones
9. WHEN an incorrect candidate is detected THEN THE Synthesis_Engine SHALL exclude it from the ranked result set

### Requirement 6: Structural Provenance Propagation

**User Story:** As a circuit designer, I want complete traceability from synthesized circuit elements back to their origins, so that I can audit and verify the source of all functionality.

#### Acceptance Criteria

1. WHEN a Recovered_Fragment is instantiated THEN THE Synthesis_Engine SHALL retain the library identity of the fragment
2. WHEN a Recovered_Fragment is instantiated THEN THE Synthesis_Engine SHALL retain the original source circuit identifier and recovery evidence
3. WHEN a Recovered_Fragment is instantiated THEN THE Synthesis_Engine SHALL retain the source-specific provenance record from the fragment library
4. WHEN a Recovered_Fragment is instantiated THEN THE Synthesis_Engine SHALL record the mapping from original gate identities to instantiated gate identities
5. WHEN a Recovered_Fragment is instantiated THEN THE Synthesis_Engine SHALL record the Boundary_Input to available signal mapping
6. WHEN a Recovered_Fragment is instantiated THEN THE Synthesis_Engine SHALL record the fragment output to circuit signal mapping
7. WHEN unused structures are pruned THEN THE Synthesis_Engine SHALL update provenance records to reflect the removed elements
8. WHEN a synthesized circuit is returned THEN THE Synthesis_Engine SHALL provide sufficient provenance information for future visual tracing

### Requirement 7: Synthesis Execution Trace

**User Story:** As a circuit designer, I want a bounded trace of synthesis operations, so that I can understand and debug the synthesis process.

#### Acceptance Criteria

1. WHEN synthesis executes THEN THE Synthesis_Engine SHALL record meaningful operations including: objective acceptance, fragment consideration, fragment selection, instantiation, composition, functional rejection, success, and termination
2. WHEN synthesis completes THEN THE Synthesis_Engine SHALL provide summary statistics including: total candidates evaluated, fragments considered, and search effort expended
3. WHEN the synthesis trace grows THEN THE Synthesis_Engine SHALL bound memory consumption to avoid excessive resource usage
4. WHEN the synthesis trace is generated THEN THE Synthesis_Engine SHALL record actual executed operations, not fabricated narrative
5. WHEN synthesis terminates THEN THE Synthesis_Engine SHALL include the termination reason in the trace

### Requirement 8: Demonstration and Verification

**User Story:** As a circuit designer, I want demonstrations that prove the synthesis mechanism works correctly, so that I can trust the generated circuits.

#### Acceptance Criteria

1. WHEN demonstrations execute THEN THE Synthesis_Engine SHALL reuse the Stage 2 recovery library and verified four-gate XOR structure
2. WHEN a demonstration objective is defined THEN THE Synthesis_Engine SHALL use independently defined synthesis objectives, not objectives derived from known solutions
3. WHEN demonstrating recovered material usage THEN THE Synthesis_Engine SHALL show synthesis of a new function using at least one Recovered_Fragment
4. WHEN demonstrating composition THEN THE Synthesis_Engine SHALL show synthesis combining Recovered_Fragments with primitive gates
5. WHEN demonstrating multiple fragments THEN THE Synthesis_Engine SHALL show synthesis using at least two distinct Recovered_Fragments
6. WHEN demonstrating multi-output objectives THEN THE Synthesis_Engine SHALL show synthesis of a circuit with at least two named outputs
7. WHEN demonstrating limitations THEN THE Synthesis_Engine SHALL show at least one unsuccessful or budget-limited synthesis attempt
8. WHEN three-input parity is demonstrated THEN THE Synthesis_Engine SHALL synthesize a three-input parity circuit as one suitable demonstration objective
9. WHEN a circuit is generated THEN THE Synthesis_Engine SHALL construct the circuit algorithmically, not copy from fixtures
10. WHEN a circuit is verified THEN THE Synthesis_Engine SHALL independently verify the complete truth table against the objective
11. WHEN a circuit with recovered material is verified THEN THE Synthesis_Engine SHALL trace every recovered gate to its original source circuit

### Requirement 9: Testing and Regression

**User Story:** As a system maintainer, I want comprehensive test coverage for synthesis, so that the mechanism remains correct as it evolves.

#### Acceptance Criteria

1. WHEN Stage 3 tests execute THEN THE Synthesis_Engine SHALL preserve all 151 existing Stage 1 and Stage 2 tests passing
2. WHEN objective validation is tested THEN THE Synthesis_Engine SHALL have test coverage for: valid objectives, invalid input counts, mismatched truth tables, and missing outputs
3. WHEN fragment instantiation is tested THEN THE Synthesis_Engine SHALL have test coverage for: identifier generation, boundary mapping, port preservation, and internal connectivity
4. WHEN multiple fragment instances are tested THEN THE Synthesis_Engine SHALL have test coverage for: unique identifiers across instances, independent boundary mappings, and correct signal propagation
5. WHEN graph composition is tested THEN THE Synthesis_Engine SHALL have test coverage for: fragment-fragment composition, fragment-primitive composition, validity of resulting graphs, and orphan removal
6. WHEN truth-table satisfaction is tested THEN THE Synthesis_Engine SHALL have test coverage for: correct candidates passing, incorrect candidates failing, and partial output coverage failing
7. WHEN multi-output synthesis is tested THEN THE Synthesis_Engine SHALL have test coverage for: independent output verification and combined output verification
8. WHEN recovery modes are tested THEN THE Synthesis_Engine SHALL have test coverage for: recovery-dependent mode success, primitive-only mode success, and mode transition indication
9. WHEN missing material is tested THEN THE Synthesis_Engine SHALL have test coverage for: unsuitable fragment library, empty fragment library, and budget limitations
10. WHEN budget enforcement is tested THEN THE Synthesis_Engine SHALL have test coverage for: termination at budget limit, budget exhaustion reporting, and budget sufficiency for simple objectives
11. WHEN ranking is tested THEN THE Synthesis_Engine SHALL have test coverage for: gate count accuracy, depth accuracy, deterministic ordering, and correct prioritization
12. WHEN provenance is tested THEN THE Synthesis_Engine SHALL have test coverage for: fragment-to-circuit gate mapping, boundary mapping preservation, and provenance update after pruning
13. WHEN determinism is tested THEN THE Synthesis_Engine SHALL have test coverage for: identical results on repeated execution, no source mutation, and stable ordering
14. WHEN prototype identifiers are tested THEN THE Synthesis_Engine SHALL have test coverage for collision-free generation and format validation
