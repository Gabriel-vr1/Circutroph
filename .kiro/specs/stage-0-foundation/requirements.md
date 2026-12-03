# Stage 0 — Project Foundation: Requirements

## Objective
Establish the Circutroph repository as a working, verifiable React + Vite +
TypeScript application with steering, specification, tooling and a minimal
entry screen, without implementing any circuit functionality.

## Requirements
1. **R1 Toolchain** — Node + npm, Vite dev server, strict TypeScript
   (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
2. **R2 Structure** — separate directories for deterministic engine logic,
   application components, tests, and (future) demonstration data.
3. **R3 Steering** — `.kiro/steering/` contains product.md, tech.md,
   structure.md covering purpose, scope, exclusions, conventions, visual
   direction, testing expectations and sequential development policy.
4. **R4 Specification** — this spec set (requirements, design, tasks) under
   `.kiro/specs/stage-0-foundation/`, with task states kept accurate.
5. **R5 Testing** — Vitest configured with a non-interactive `npm test`
   command; foundation smoke tests for the entry screen and engine metadata.
6. **R6 Entry screen** — minimal Circutroph-branded screen, no Vite default
   branding, no final UI or circuit features.
7. **R7 Quality scripts** — lint (ESLint), typecheck, build, dev, test, preview
   scripts all functional; README documents them.
8. **R8 Repository hygiene** — lockfile committed, .gitignore covers build
   output, existing MIT license preserved, history preserved.

## Non-Goals (Stage 0)
Circuit simulation, graph rewriting, extraction, synthesis, evaluation, final
UI, backend services, additional features.
