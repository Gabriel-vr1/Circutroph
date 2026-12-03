# Structure Steering — Circutroph

```
/
├── index.html              Application shell
├── src/
│   ├── main.tsx            React entry point
│   ├── app/                Application components (App, later workstation UI)
│   ├── engine/             Deterministic, pure circuit-engine logic
│   └── styles/             Global and component CSS
├── tests/                  Vitest suites (app rendering, engine units)
├── data/                   Demonstration circuit designs (Stage 2+)
├── .kiro/
│   ├── steering/           product.md, tech.md, structure.md
│   └── specs/              Per-stage requirements.md, design.md, tasks.md
├── public/                 Static assets (when needed)
├── package.json            npm scripts and dependencies
├── vite.config.ts          Build and test configuration
├── tsconfig*.json          Strict TypeScript project references
└── eslint.config.js        ESLint flat config
```

Rules: keep `src/engine` free of React imports; keep `src/app` free of engine
internals (engine exposes an API, app consumes it); no empty placeholder
files — create a directory only when its first real file arrives.
