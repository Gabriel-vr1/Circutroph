# Requirements: Stage 5, Graphical Engineering Workstation

The computational engine (Stages 1 to 4) is authoritative. Stage 5 adds a React workstation over its public API. No engine change, backend or new dependency.

## Requirements

1. **Shell.** Four connected workspaces (Material, Extraction, Synthesis, Evaluation) with a compact header, collapsible project explorer, dominant canvas, contextual inspector and bottom panels. State persists across workspace navigation for the browser session.
2. **Circuit view.** Interactive SVG graph with gate and wire selection, Boolean input toggling, pan, zoom, fit and provenance highlighting.
3. **Material.** Versioned circuit import with error reporting, demonstration material, specification attach and edit, contextual rejection, real failure analysis, counterexample inspection, source removal. A change to a source's evidence invalidates its recovered material.
4. **Extraction.** Existing extraction limits, verified admission through `FragmentLibrary.addFragment`, report, search and filtering, source highlight, isolated fragment view with truth table, include and exclude.
5. **Synthesis.** Presets, custom objectives with editable truth tables, material selection, supported modes, positive gate, depth and effort limits. Execution in a dedicated module Web Worker with the library serialized and restored with verification, real cancellation, stale-reply protection and experiment history. Only actual engine results are displayed.
6. **Evaluation.** Candidate inspection, expected versus actual truth tables, metrics, experiment comparison, unsuccessful outcomes, JSON exports, and the historical Stage 4 benchmark including the blocked conventional-reuse condition. No unsupported performance claim.
7. **Accuracy.** Total output mismatches are labelled apart from mismatching rows. Truth-table edits keep specification metadata. Reference designs are labelled apart from synthesized candidates. The viewed experiment is labelled apart from the next configured objective. Experiments keep their original source snapshots.
8. **Engine compatibility.** Use the existing synthesis policy, termination and accounting data. Fragment contribution is labelled structural reachability, not verified causal influence. Controls for unsupported features (stop policy, influence analysis) are omitted.
9. **Visual identity.** Ivory, muted blue-grey, slate and restrained coral manuscript styling. Decorative artwork stays behind the interface.
10. **Verification.** All 619 pre-existing tests preserved; focused workstation integration tests added; typecheck, lint, tests and build pass.
