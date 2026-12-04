# Design: Stage 5, Graphical Engineering Workstation

## Module responsibilities (`src/app/`)

| File | Responsibility |
| --- | --- |
| `App.tsx` | Shell, workspace navigation, canvas, inspector, exports |
| `useProject.ts` | Shared project state and operations |
| `project.ts` | Engine adapters, fixtures, evidence and extraction integration, library construction, termination and limit helpers, historical benchmark data |
| `CircuitView.tsx` | Layout from the engine DAG, SVG rendering, selection, pan, zoom, fit |
| `InspectorParts.tsx` | Readings, paginated truth tables, interface editing, run metrics |
| `WorkspaceDetails.tsx` | Contextual bottom-panel content per workspace tab |
| `WorkstationPanels.tsx` | Material picker, synthesis controls, history, provenance, comparison, benchmark |
| `useExperiments.ts` | Worker ownership, cancellation, stale-reply protection, history |
| `synthesis.worker.ts` | Library restoration with verification, synthesis, timing |
| `src/styles/global.css`, `engraved-paper.png` | Manuscript styling and decorative background |

## Decisions

- **Worker boundary.** The UI posts `{ library: string, objective }`. The library is `FragmentLibrary.serialize()` output and the worker restores it with `FragmentLibrary.restore`, which re-verifies every fragment. One dedicated module worker per run. Cancellation calls `terminate()` and records the run as cancelled. A reply is accepted only if its worker still owns the run.
- **No fabricated progress.** The engine reports no intermediate state, so the UI shows only "running", then the actual result.
- **Evidence contract preserved.** Fragments reach a library only through `addFragment`. A source edit drops that source's extraction and its selected fragments.
- **Stage 3B seam.** Termination comes from the terminal `search-terminated` trace entry via `terminationOf` in `project.ts`. Contribution is shown as structural reachability. When first-verified policies, structured stop metadata or functional influence are added to the engine, only these helpers and the labelled readings change. No stop-policy control is shown.
- **Session state** lives in memory for the browser session and is lost on reload; exports are the persistence route.

## Origin of the implementation (accurate attribution)

The architecture and the first version of the application files were validated in an isolated experimental repository (`Circutroph-Reference`, produced with external AI assistance). Its application files were used as reference material, normalised for line endings and adapted in this repository to the official engine: Stage 3B interfaces (`searchPolicy`, `searchStop`, `reachableOutputs`) were removed, the known issues listed in its handoff were fixed, and new tests were written. `src/styles/engraved-paper.png` is copied unmodified from that repository; per its handoff it was produced by an image generator from a prompt. No engine source was taken from it.

## Stage 5B refinement (visual and interaction)

Presentation-only changes. No engine, worker, state or computational change.

- **Shell.** The page no longer scrolls on normal screens: the workstation fills the viewport and each region scrolls internally. Narrow or short screens fall back to a scrolling page.
- **Collapsed panels.** A collapsed explorer or inspector leaves a labelled rail ("Show project explorer", "Show inspector") in place, in addition to the header toggles. The bottom details region collapses to its tab strip and reopens when a tab is chosen.
- **Welcome screen.** `Welcome.tsx`, shown on entry. "Explore demonstration" restores the demonstration sources and opens Material on the failed source. "Open workstation" enters directly. A header "Introduction" button returns to it. Project state is held in `App` above the switch, so nothing is lost, and a running experiment keeps running.
- **Visual system.** Distinct materials per region (sage and blue-grey explorer, ivory canvas, lavender inspector, blue-grey details), chevron workflow tabs with coral for the active step, stitched seams drawn in the gutters, source colours on explorer entries, fragment chips and circuit gates. The artwork is blue-grey tinted, anchored right, with the profile shown in the masthead. Panels are opaque, so decoration stays outside functional space.
- **Canvas.** Tighter layout bounds so small circuits fill the view, and a dashed enclosure around each instantiated fragment (from the engine's gate mapping), coloured by source.

Reference contribution: the visual target was a design mockup supplied by the developer (`Circutroph-Reference/CIRCUTROPH_ Full Adder Synthesis Interface.png`). It was read as a visual guide only and is not copied into the repository. The background artwork is the asset already carried from the experimental reference in Stage 5.

Not verified: rendering in a real browser (see the completion report).

## Stage 5C/5D: replication of the approved reference

Presentation only. No change to the engine, worker, state or any computational behaviour. This replaces the earlier 5C decoration (repeated cross-stitch borders, procedural hyphae, suture overlay), which has been removed.

- **Target.** The developer's reference mockup (`Circutroph-Reference/CIRCUTROPH_ Full Adder Synthesis Interface.png`), read as a visual specification and not copied into the repository.
- **Frame and materials.** A weathered blue-grey frame (SVG noise and mottling, no image files) carries ivory paper panels with grain. The explorer is tinted sage and blue-grey, the canvas and inspector ivory, with serif headings and a sans face for controls and data.
- **Portrait and linework.** `portrait.png`, `ink-left.png` and `ink-right.png` are derived from the supplied artwork (`engraved-paper.png`): the engraved profile with its own cranial sutures, feathered into the header; and the artwork's own vascular and fungal ink, lifted onto a transparent layer and drawn over panel corners. They are not new artwork. `engraved-paper.png` is kept as the source of these derivations and is no longer referenced by the stylesheet.
- **Sutures.** `seam-v.svg` and `seam-h.svg` hold loose clusters of slanted stitches with bare stretches between, bridging only the main gutters (explorer, canvas, inspector, details) and the welcome sheet. Generated with seeded randomness; the generating script is not kept.
- **Layout.** Chevron workflow ribbon with a coral active step; explorer as a source tree with engine-derived verdict marks (failed, passed, unassessed) and a recovered-fragment library; the synthesis canvas shows the offered fragments as tinted cards, ribbons into a stitched synthesis badge, then the dashed circuit frame with its title tab and a provenance legend; coral target card and square Run and Cancel buttons; bottom tabs on the frame, with the transformation log shown as numbered step cards built from the engine's recorded trace (full event list on request).
- **Adapted, not simulated.** Reference controls with no engine support are omitted: Pause, Step, search strategy, optimisation, candidate limit, the percentage progress bar, Save, Version, undo and redo, Settings and the Notes tab. The status shows only engine-reported facts. The synthesis badge animates only while a real worker run is active.
- **Not verified.** Rendering in a real browser. Colour, scale, the portrait's fit in the header and the position of the sutures are untested.
