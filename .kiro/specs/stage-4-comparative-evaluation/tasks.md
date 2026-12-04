# Implementation Plan — Stage 4: Comparative Evaluation

## Overview

Implement a deterministic comparative evaluation framework that assesses synthesized circuits against baseline alternatives.

**Status: COMPLETE with one documented blocker** — condition B (conventional reuse) cannot be executed because `FragmentLibrary` admits only fragments backed by failure or rejection evidence; see `benchmark-results.md`.

## Tasks

### Work Package 1: Types and Contracts

- [x] 1.1 Create evaluate-comparison.ts with types
  - Add `EvaluationSubject` interface
  - Add `CircuitAssessment` interface
  - Add `FragmentContribution` interface
  - Add `ComparisonResult` interface
  - Add `RankingEntry` interface
  - Add `ImprovementMetrics` interface
  - Add `ComparisonSummary` interface
  - _Requirements: 1.1, 6.1_

- [x] 1.2 Extend index.ts with Stage 4 exports
  - Export `evaluateComparison` function
  - Export all comparison types
  - _Requirements: 7.1_

### Work Package 2: Core Evaluation

- [x] 2.1 Implement assessCircuit function
  - Verify circuit against specification truth table
  - Compute gate count using existing calculateMetrics
  - Compute combinational depth
  - Count gate types (AND, OR, NOT, etc.)
  - Return CircuitAssessment with all fields
  - _Requirements: 2.1, 2.2, 2.3, 3.1, 3.2, 3.3_

- [x] 2.2 Implement fragment contribution analysis
  - Count fragment instances from synthesis metadata
  - Compute fragment gate contribution ratio
  - Extract source circuit identifiers
  - Return FragmentContribution summary
  - _Requirements: 4.1, 4.2, 4.3_

### Work Package 3: Comparative Logic

- [x] 3.1 Implement ranking logic
  - Sort assessments: correct first, then gate count ascending, then depth ascending
  - Assign ranks with ties
  - Mark synthesized circuit in ranking
  - _Requirements: 3.4_

- [x] 3.2 Implement improvement calculation
  - Compute gate count improvement percentage
  - Compute depth improvement percentage
  - Handle cases where baseline wins
  - _Requirements: 5.2, 6.2, 6.3_

- [x] 3.3 Implement summary generation
  - Determine if synthesized wins
  - Report best circuit name
  - Compute overall improvement percentage
  - Compute effort efficiency if available
  - _Requirements: 5.1, 5.3, 6.1, 6.4_

### Work Package 4: Main Entry Point

- [x] 4.1 Implement evaluateComparison function
  - Accept circuit, specification, optional synthesis result, optional baselines
  - Assess synthesized circuit
  - Assess each baseline
  - Rank all assessments
  - Generate comparison summary
  - Return ComparisonResult
  - _Requirements: 1.1, 1.2, 1.3, 1.4_

### Work Package 5: Testing

- [x] 5.1 Create tests/engine/stage4-assessment.test.ts
  - Test correct circuit assessment
  - Test incorrect circuit assessment with counterexamples
  - Test metrics computation (gate count, depth, gate types)
  - Test fragment contribution analysis
  - _Requirements: 7.2, 7.3_

- [x] 5.2 Create tests/engine/stage4-comparison.test.ts
  - Test synthesized-better-than-baseline ranking
  - Test baseline-better-than-synthesized ranking
  - Test equal circuits ranking
  - Test improvement percentage calculation
  - Test solo evaluation (no baselines)
  - _Requirements: 7.4_

- [x] 5.3 Create tests/engine/stage4-integration.test.ts
  - Test with real Stage 3 synthesis results
  - Test with Stage 2 recovered fragments
  - Test end-to-end evaluation workflow
  - _Requirements: 7.1_

- [x] 5.4 Checkpoint - Run full test suite
  - Run `npm test` to verify all tests pass
  - Verify 582 existing tests unchanged
  - Verify all new Stage 4 tests pass
  - _Requirements: 7.1_

### Work Package 6: Experimental Conditions

- [x] 6.1 `src/engine/benchmark.ts` pure runner with injected clock
- [x] 6.2 `tests/engine/stage4-benchmark-support.ts` objectives, conditions, report
- [x] 6.3 `tests/engine/stage4-benchmark.test.ts` methodology invariants
- [x] 6.4 `benchmark-results.md` actual results and limitations
- [ ] 6.5 Condition B execution: blocked pending a Stage 2 admission change (not made; out of scope)

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["3.1", "3.2", "3.3"] },
    { "id": 3, "tasks": ["1.2", "4.1"] },
    { "id": 4, "tasks": ["5.1", "5.2", "5.3"] },
    { "id": 5, "tasks": ["5.4"] }
  ]
}
```
