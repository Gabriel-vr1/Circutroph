# Technology Steering — Circutroph

## Stack
- React 19 + Vite 8 + TypeScript 6 (strict), npm, lockfile committed.
- Test runner: Vitest 5 with jsdom and @testing-library/react.
- Lint: ESLint 10 flat config with typescript-eslint and react-hooks plugins.
- No backend, database, cloud, or LLM dependencies.

## Conventions
- TypeScript strict mode, plus `noUncheckedIndexedAccess` and
  `exactOptionalPropertyTypes`. No `any` in new code.
- `src/engine/` holds deterministic, pure circuit-engine logic: no DOM, no
  network, no global mutable state. Engine modules must be independently
  testable and framework-agnostic.
- `src/app/` holds React application components; `src/styles/` holds CSS.
- Tests live in `tests/` and are colocated per area; deterministic engine
  behaviour is the primary test target.
- Demonstration circuit data will live in `data/` (Stage 2+), never inlined
  in components.

## Commands
- `npm run dev` — development server
- `npm run build` — type-check and production build
- `npm run typecheck` — TypeScript project check
- `npm run lint` — ESLint
- `npm test` — non-interactive Vitest run

## Testing Expectations
Every stage ships with automated tests. Engine logic gets unit tests; UI gets
rendering smoke tests. `npm test` must pass before any stage is considered
complete.
