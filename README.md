# Circutroph

Bio-inspired engineering recovery engine that synthesises new functional
circuits from rejected designs through failure analysis, component extraction,
graph rewriting and functional validation. Inspired by radiotrophic fungi.

**Stage 0 (current):** project foundation. The MVP targets small combinational
digital logic circuits as an interactive engineering workstation.

## Commands

| Command | Purpose |
|---|---|
| `npm install` | Install dependencies |
| `npm run dev` | Start the development server |
| `npm run build` | Type-check and build for production |
| `npm run typecheck` | TypeScript project check |
| `npm run lint` | ESLint |
| `npm test` | Run Vitest suite (non-interactive) |
| `npm run preview` | Preview the production build |

## Structure

- `src/engine/` — deterministic, pure circuit-engine logic (React-free)
- `src/app/` — React application components
- `src/styles/` — CSS
- `tests/` — Vitest suites
- `.kiro/steering/` — product, technology and structure steering
- `.kiro/specs/` — per-stage specifications

## License

MIT — see [LICENSE](LICENSE).
