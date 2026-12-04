# Tasks: Stage 5, Graphical Engineering Workstation

**Status: IMPLEMENTED, awaiting developer approval.** Interactive browser verification was not possible in the build environment; see the completion report.

- [x] 1. Adapt reference application files to the official engine (`src/app/*`, `global.css`, artwork)
- [x] 2. Remove Stage 3B-only interfaces; add `terminationOf`, `enumerationCapReached`, `limitProblem`, `specWithTable`
- [x] 3. Fix known issues: mismatch labels, positive limits, spec metadata, reference vs candidate labels, viewed vs next objective, snapshot provenance
- [x] 4. Structural-reachability wording; omit stop-policy control
- [x] 5. `tests/workstation.test.tsx`: 21 tests (real engine behind a Worker double, cancellation, stale replies, invalidation, snapshots, exports, production worker entry)
- [x] 6. Typecheck, lint, full test suite, production build
- [x] 7. Built worker bundle smoke test on a real thread, including termination mid-search
- [ ] 8. Manual browser acceptance (layout, pointer gestures, live worker cancellation, downloads)

## Outstanding engine dependencies (not implemented here)

First-verified search policy, structured stop metadata, functional influence analysis (Stage 3B).
