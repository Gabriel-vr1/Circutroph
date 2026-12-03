# Product Steering — Circutroph

## Purpose
Circutroph is a bio-inspired engineering recovery system. It takes unsuccessful
digital circuit designs, analyses their failures, extracts reusable components,
and synthesises new functional circuits through graph rewriting and functional
validation. Its biological inspiration is radiotrophic fungi and hypothetical
obligate radiotrophy: metabolising a hostile input into new growth.

## MVP Scope
- Small **combinational** digital logic circuits only.
- Interactive engineering **workstation**: the application is a tool a designer
  uses, not an informational website or a generic SaaS dashboard.
- Pipeline stages (later stages): failure analysis, component extraction, graph
  rewriting, synthesis, functional validation.

## Exclusions
- No analogue circuits, sequential circuits, or complete processor synthesis.
- No physical manufacturing or hardware output.
- No backend, database, authentication, cloud services, or LLM integration.
- Do not add features beyond the approved staged plan.

## Visual Direction
Industrial and bio-industrial: electronic-engineering precision (grids,
monospace, panel framing, status consoles) combined with laboratory
experimentation (organic growth cues, radiotrophic accent colour). Dark
laboratory background, high-precision typography.

## Sequential Development Policy
Development proceeds in numbered stages. Each stage is specified
(`.kiro/specs/stage-N-*`), implemented, verified, and approved by the developer
before the next stage begins. Do not implement ahead of the current stage.
