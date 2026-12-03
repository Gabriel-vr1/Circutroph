# Stage 0 — Project Foundation: Tasks

## 1. Toolchain setup
- [x] Inspect repository, Git history, Node/npm environment
- [x] Create package.json with dev/build/test/lint/typecheck scripts
- [x] Configure Vite + React plugin + Vitest (jsdom)
- [x] Configure strict TypeScript project references
- [x] Configure ESLint 10 flat config

## 2. Structure and entry screen
- [x] Create src/app, src/engine, src/styles, tests directories with real files
- [x] engine/meta.ts — engine identity and MVP scope
- [x] App entry screen (station console) with Circutroph branding
- [x] Remove Vite default branding from index.html

## 3. Verification
- [x] npm install with committed lockfile
- [x] npm run typecheck passes
- [x] npm run lint passes
- [x] npm test passes
- [x] npm run build succeeds
- [x] Dev server starts and serves the entry screen

## 4. Documentation and hygiene
- [x] README with project description and commands
- [x] .gitignore covers dist, node_modules, coverage
- [x] MIT license preserved
- [x] Steering files (product, tech, structure)
- [x] Spec files (requirements, design, tasks) with accurate states

## Status: COMPLETE — awaiting developer review and approval before Stage 1.
