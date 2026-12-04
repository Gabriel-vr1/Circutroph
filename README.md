# Circutroph

Circutroph recovers computational structures from failed digital circuits and reconstructs them into functional designs. It is an interactive engineering workstation for small combinational logic circuits, running entirely in the browser.

The name and idea come from radiotrophic fungi, which turn a hostile input (radiation) into growth. Circutroph treats a rejected design the same way: it finds what still works, keeps where it came from, and builds from it.

## How it works

1. **Failed material.** A circuit is analysed against its specification, or against a recorded contextual rejection. The analysis records exactly where it fails.
2. **Verified extraction.** Sub-circuits are extracted and admitted to a library only when backed by that recorded evidence. The evidence is re-verified on admission.
3. **Reconstruction.** A deterministic, bounded search combines recovered fragments and primitive gates toward a new truth-table objective.
4. **Evaluation.** Every result is verified against the full truth table by an independent check. Provenance traces each recovered gate back to its source circuit.

## Features

- Four connected workspaces: Material, Extraction, Synthesis and Evaluation.
- Import circuit and specification JSON; failure and contextual-rejection analysis with counterexamples; stale recovered material is invalidated when its source evidence changes.
- Extraction with configurable limits, verified admission, filtering, isolated fragment inspection and truth tables.
- Synthesis with presets or custom objectives and editable truth tables; primitive-only or recovery-dependent mode; gate, depth and effort limits; `bounded-optimisation` and `first-verified` search policies.
- Synthesis runs in a dedicated Web Worker with genuine cancellation and stale-reply protection. The verified library is serialized and re-verified inside the worker.
- Evaluation: expected versus actual truth tables, engineering metrics, run comparison, provenance tracing to the stored source snapshot, structured stop reasons, verified functional influence, and JSON exports.
- Interactive SVG circuit view with pan, zoom, fit, gate and wire selection and input toggling.

## Architecture

```
src/engine/   deterministic, pure engine (no React, DOM or network)
src/app/      React workstation (state, worker lifecycle, views)
src/styles/   stylesheet and background artwork
data/         demonstration circuits, specifications and objectives
tests/        Vitest suites (engine units and workstation integration)
.kiro/        steering documents and per-stage specifications
```

The engine is authoritative; the app only consumes its public API (`src/engine/index.ts`). Stages: 0 foundation, 1 circuit model and simulation, 2 failure analysis and extraction, 3 radiotrophic synthesis, 3B search enhancements, 4 comparative evaluation, 5 graphical workstation. Each stage has a specification under `.kiro/specs/`.

## Install and run

Requires Node.js 20.19+ or 22.12+ (Vite 8). Developed on Node 22.

```bash
npm install
npm run dev          # development server
npm run build        # type-check and production build into dist/
npm run preview      # serve the production build
npm run typecheck
npm run lint
npm test             # 683 tests
```

### Deploy to Vercel

The existing Vite configuration is enough. Import the repository and keep the detected **Vite** preset: install `npm install`, build `npm run build`, output directory `dist`. No server, database or environment variables are needed. Use a Node.js 22.x runtime in the project settings. The build emits a separate hashed worker chunk that is served as a static asset.

## Demonstration workflow

1. Open the app and choose **Explore demonstration**. It opens **Material** on `wrong-carry-adder`, a design that fails its specification. Open a counterexample to apply its inputs to the graph.
2. In **Extraction**, select **Extract and verify**. Inspect the admission report, filter the fragments, and isolate one to see its truth table.
3. In **Synthesis**, keep the default 1-bit full adder preset (or define your own), choose the material to include, and select **Run synthesis**. Cancel a long run at any time.
4. In **Evaluation**, inspect the verified candidate, its expected-versus-actual table, its metrics and its provenance. Use **Inspect original structure** to open the source snapshot the recovered gates came from. Export the circuit or the run as JSON.

The **Introduction** button returns to the welcome screen without losing project state.

## Built with Kiro

The project was built stage by stage in Kiro. Workspace steering documents (`.kiro/steering/`: product, technology, structure) constrained every session, and each stage was specified under `.kiro/specs/stage-N-*` (requirements, design, tasks), implemented, verified and approved by the developer before the next began. In the sessions this README documents, Kiro implemented the Stage 3B search enhancements and Stage 4 comparative evaluation, adapted and refined the Stage 5 workstation, and wrote the corresponding tests and specifications. Earlier stages followed the same steering and specification process; the git history records their authorship.

## Disclosure of external contributions

- **Prototype and handoff (Codex).** An experimental prototype, "Circutroph-Lab", and its engineering handoff document were produced with Codex, per the developer. They validated the workstation architecture and documented the Stage 3B engineering findings.
- **Stage 5 workstation.** The application files under `src/app/` were adapted from that prototype's application files to this repository's engine, with its Stage 3B-only interfaces removed at the time, known issues fixed, and new tests written. The workstation tests, the welcome screen, panel restoration and the later styling work are original to this repository.
- **Stage 3B engine.** The prototype's documented findings were used as requirements. The implementation was written independently against this repository. No engine file was copied from the prototype.
- **Artwork.** `src/styles/engraved-paper.png` is carried unchanged from the prototype. Per its handoff, it was produced by an image generator from a text prompt.
- **Design reference.** The visual direction was guided by a design mockup supplied by the developer. The mockup is not part of the repository.

## Benchmarks are historical

`.kiro/specs/stage-4-comparative-evaluation/benchmark-results.md` and the Evaluation workspace's Benchmark tab record the Stage 4 comparison of primitive-only, conventional-reuse and failure-derived synthesis. **They were measured before the Stage 3B enhancements and have not been rerun.** No performance gain from Stage 3B is claimed or measured. The Stage 4 results showed no advantage for recovered fragments, and condition B (conventional reuse) could not run because the library admits only fragments backed by failure or rejection evidence.

## Known limitations

- Combinational circuits only, at most 12 inputs; no analogue or sequential circuits.
- Synthesis is bounded, not complete: "unsuccessful" is not proof that no circuit exists. Hard caps apply (16 gates, depth 16, 100,000 effort, four inputs per search fragment, enumeration and pool caps), and a successful run can still discard work at a cap.
- Verified influence is a per-fragment, one-at-a-time intervention. It is not a proof that a fragment is necessary and does not measure search benefit.
- Conventional (non-rejected) fragment admission, the two-bit adder demonstration and matched-library benchmarking are not implemented.
- Project state lives in the browser session and is lost on reload; use the JSON exports. Extraction and library building run on the main thread and can slow very large imported circuits.
- The workstation has been verified by automated tests and a production build, and its built worker was exercised on a real thread. Visual and interactive behaviour in a real browser has not been verified by the author of this README; do that before relying on it.
- Two heavy search tests take about two seconds each and are sensitive to machine load; the test timeout is set to 20 seconds for that reason.
