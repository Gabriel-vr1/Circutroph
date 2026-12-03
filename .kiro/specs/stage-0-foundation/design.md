# Stage 0 — Project Foundation: Design

## Approach
Scaffold the application directly in the repository root (no nested app
directory) so the repo root is the project. Use Vite's manual scaffold shape:
`index.html`, `src/main.tsx`, app/engine/styles/tests separation, project
reference tsconfigs for app and node code.

## Key Decisions
- **Vitest 5 over Jest** — shares the Vite config and TS setup; jsdom +
  @testing-library/react for rendering tests.
- **Installed stack** — React 19, Vite 8, TypeScript 6, ESLint 10, Node 22.
  Versions retained as installed; no pinning to older majors.
- **`src/engine` purity rule from day one** — deterministic, React-free, DOM-
  free. Stage 0 ships only `engine/meta.ts` (identity + MVP scope) so the
  boundary exists without placeholder emptiness.
- **Entry screen** — a "station console" sketch: title, subtitle, engine status
  lines. Industrial dark palette with a radiotrophic green accent. Explicit
  Stage 0 notice instead of fake functionality.
- **Lint** — ESLint 10 flat config, typescript-eslint recommended,
  react-hooks recommended.
- **Build** — `tsc -b && vite build` so production builds are type-checked.

## Verification
`npm install`, `npm run typecheck`, `npm run lint`, `npm test`,
`npm run build`, and a dev-server startup check (`curl` the root URL after
`npm run dev` starts).

## Risks
- Vitest config types require importing `defineConfig` from `vitest/config`
  rather than `vite` (handled).
- Node 22 + npm 9 lockfile format `lockfileVersion: 3` (standard for npm 9).
