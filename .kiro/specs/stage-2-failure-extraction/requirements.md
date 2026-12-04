# Stage 2 — Failure Analysis and Structural Extraction: Requirements

## Objective
Deterministic analysis of unsuccessful circuit designs and extraction of
functionally characterised, reusable graph fragments with traceable structural
provenance, preparing recovery material for later radiotrophic synthesis.

## Requirements
1. **R1 Functional failure analysis** — compare a structurally valid circuit
   against an independent engineering specification; match input/output
   identities explicitly (order-independent); structured counterexamples,
   per-output mismatch counts, matching outputs; report structural
   invalidity, interface incompatibility, missing specification and
   contextual rejection separately from functional failure; preserve the
   12-input hard limit.
2. **R2 Internal functional analysis** — characterise internal gate behaviour
   across input assignments; a gate contributing to a wrong output is not
   assumed defective.
3. **R3 Structural fragment extraction** — bounded, deterministic extraction
   from structurally valid circuits: single gates, connected multi-gate
   fragments, complete and partial upstream cones with explicit boundary
   inputs. Fragments preserve gate types, internal connectivity, port
   semantics, boundary mappings, one output root and original identity.
   Repeated external references stay consistent. Every fragment is validated
   and independently simulatable. Conservative limits (fragment size,
   boundary count, candidate count, traversal effort) are enforced and
   validated; truncation is reported. Invalid circuits are excluded.
4. **R4 Functional signatures** — deterministic signatures over explicitly
   ordered boundary inputs; equivalence only under a defined, compatible
   input mapping; structural and functional identity kept distinct.
5. **R5 Recovered fragment library** — admission (only with demonstrated
   functional failure or explicit contextual rejection), retrieval by id,
   signature and input count, structural deduplication on full canonical
   graph form, multi-source provenance, deterministic ordering, validated
   serialisation/restoration. No database or external service.
6. **R6 Structural provenance** — source circuit, rejection evidence,
   original gate ids, original connection endpoints and ports, boundary
   mappings, output root, extraction method; survives deduplication and
   serialisation; no fabricated origins.
7. **R7 Demonstration fixtures** — rejected circuits with useful gates and
   multi-gate structures, correct internal structures feeding a wrong
   result, contextual rejection of a functionally correct circuit,
   equivalent fragments from different sources, and structurally invalid
   non-extractable circuits.
8. **R8 Tests** — all 117 existing tests preserved; new suites for
   counterexamples, order independence, invalid specs, extraction, fan-out,
   independent simulation, equivalence mappings, dedup + provenance, library
   queries and serialisation, limits, invalid circuits, absence of mutation.

## Non-Goals (Stage 2)
Synthesis, rewriting for generation, comparative baselines, structural
repair, the graphical interface, backend, LLM analysis, quality claims
about recovered fragments.
