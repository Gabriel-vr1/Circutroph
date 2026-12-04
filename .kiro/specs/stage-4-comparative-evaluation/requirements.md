# Requirements Document — Stage 4: Comparative Evaluation

## Introduction

Stage 4 implements a deterministic comparative evaluation framework that assesses synthesized circuits against baseline alternatives. Given a synthesized circuit and a set of baseline circuits, the evaluation produces a structured comparison covering functional correctness, structural metrics, recovered material contribution, and efficiency accounting.

## Requirements

### Requirement 1: Evaluation Request

**User Story:** As a circuit designer, I want to submit a synthesized circuit for comparative evaluation against baselines, so that I can understand its relative quality.

#### Acceptance Criteria

1. WHEN an evaluation request is submitted THEN THE Engine SHALL accept a synthesized circuit, an original specification, synthesis result metadata, and baseline circuits
2. WHEN a baseline circuit is provided THEN THE Engine SHALL validate it against the same specification
3. WHEN multiple baselines are provided THEN THE Engine SHALL evaluate each independently
4. WHEN no baselines are provided THEN THE Engine SHALL return a solo evaluation result

### Requirement 2: Functional Verification

**User Story:** As a circuit designer, I want verification of functional correctness for all circuits, so that I can trust the comparison.

#### Acceptance Criteria

1. WHEN a circuit is evaluated THEN THE Engine SHALL verify it against the complete specification truth table
2. WHEN a circuit fails verification THEN THE Engine SHALL record specific counterexamples
3. WHEN all circuits fail verification THEN THE Engine SHALL report all failures

### Requirement 3: Structural Metrics

**User Story:** As a circuit designer, I want comparable structural metrics across circuits, so that I can assess efficiency.

#### Acceptance Criteria

1. WHEN a circuit is evaluated THEN THE Engine SHALL compute gate count
2. WHEN a circuit is evaluated THEN THE Engine SHALL compute combinational depth
3. WHEN a circuit is evaluated THEN THE Engine SHALL count primitive gate types used
4. WHEN metrics are compared THEN THE Engine SHALL rank circuits by gate count (ascending), then depth (ascending)

### Requirement 4: Recovery Contribution Analysis

**User Story:** As a circuit designer, I want to understand how much recovered material contributed to the solution, so that I can assess the value of the recovery pipeline.

#### Acceptance Criteria

1. WHEN a synthesized circuit is evaluated THEN THE Engine SHALL report fragment instances used
2. WHEN fragments are used THEN THE Engine SHALL report their functional contribution
3. WHEN no fragments are used THEN THE Engine SHALL report primitive-only construction
4. WHEN comparing to baselines THEN THE Engine SHALL highlight recovery advantage

### Requirement 5: Efficiency Accounting

**User Story:** As a circuit designer, I want to understand the computational effort expended, so that I can assess synthesis efficiency.

#### Acceptance Criteria

1. WHEN synthesis metadata is provided THEN THE Engine SHALL report search effort expended
2. WHEN comparing circuits THEN THE Engine SHALL report effort-per-gate metric
3. WHEN budget was exhausted THEN THE Engine SHALL report budget utilization

### Requirement 6: Comparative Summary

**User Story:** As a circuit designer, I want a clear comparative summary, so that I can quickly understand the best option.

#### Acceptance Criteria

1. WHEN evaluation completes THEN THE Engine SHALL produce a ranked comparison
2. WHEN the synthesized circuit outranks baselines THEN THE Engine SHALL report improvement percentages
3. WHEN baselines outrank the synthesized circuit THEN THE Engine SHALL report deficit percentages
4. WHEN evaluation completes THEN THE Engine SHALL provide a deterministic textual summary

### Requirement 7: Testing

**User Story:** As a system maintainer, I want comprehensive test coverage, so that the evaluation framework remains correct.

#### Acceptance Criteria

1. WHEN Stage 4 tests execute THEN THE Engine SHALL preserve all 582 existing tests passing
2. WHEN verification is tested THEN coverage SHALL include correct circuits, incorrect circuits, and partial failures
3. WHEN metrics are tested THEN coverage SHALL include gate count, depth, and gate type counts
4. WHEN comparison is tested THEN coverage SHALL include synthesized-better, baseline-better, and equal rankings

### Requirement 8: Experimental Conditions

**User Story:** As a researcher, I want identical objectives run under distinct experimental conditions, so that I can compare configurations without fabricating inputs.

#### Acceptance Criteria

1. THE Engine SHALL provide a pure runner that applies identical objectives, gate limits, depth limits and search budgets to each condition, with an injected clock.
2. Condition A SHALL use primitive-only synthesis; condition B SHALL use fragments from valid, non-rejected sources; condition C SHALL use fragments admitted through the Stage 2 failure analysis, extraction and admission pipeline.
3. THE runner SHALL NOT fabricate recovery evidence. A condition that cannot be executed SHALL be reported as blocked with the reason.
4. Each run SHALL distinguish no success, success without fragment reuse, and success with functional fragment reuse.
5. Each run SHALL record correctness, gate count, depth, first-found effort, total effort, enumeration steps, duplicate evaluations, runtime, reuse (instances, gates, distinct sources), termination and truncation.
6. Results SHALL be recorded with library composition and comparability limitations, and SHALL NOT claim superiority of any condition.
