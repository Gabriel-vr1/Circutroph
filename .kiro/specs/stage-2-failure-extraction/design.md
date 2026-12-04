# Stage 2 — Failure Analysis and Structural Extraction: Design

## Failure analysis (`analysis.ts`)
- `analyzeAgainstSpec(circuit, spec, { rejection? })` always returns a
  `FailureAnalysis` with an `outcome` from: structurally-invalid,
  spec-invalid, interface-incompatible, missing-specification,
  invalid-rejection, functionally-incorrect, functionally-correct,
  contextually-rejected. Functional verdict and counterexamples are computed
  whenever the interface allows; a contextual rejection overrides the
  headline outcome but never hides the functional verdict.
- Interface compatibility is set equality of spec vs circuit input ids and
  output ids (declaration order irrelevant). Spec row vectors are matched to
  circuit outputs by output id. All record access uses own-property checks
  (prototype-named signals survive, Stage 1 contract).
- `characteriseGates(circuit)` returns each gate's response vector over the
  canonical primary-input enumeration.
- `evidenceFromAnalysis(analysis)` produces `RecoveryEvidence` only for a
  demonstrated functional failure (mismatchCount > 0) or an explicit
  contextual rejection. Compatible interface-only specifications can record
  contextual rejection with no functional verdict. Evidence snapshots the
  source circuit and the analysis premises. Admission and restoration replay
  the recorded specification or contextual decision, and extraction checks
  the source snapshot against the supplied circuit.

## Fragment model (`fragment.ts`)
A `Fragment` is a validated, independently simulatable `Circuit` (original
node ids preserved; boundary inputs reuse the external nodes' ids, so
repeated references stay consistent by construction) plus:
- `rootGateId` (single output root), `boundary` (fragment input → source
  node mapping),
- `provenance: FragmentProvenance[]` (source circuit, extraction method,
  original gate ids, original connection endpoints incl. ports, boundary
  mappings, output root, recovery evidence),
- `signature` (R4), `structuralKey` (canonical structural identity).

Fragment output id is `${root}__fragout` (or suffixed variant) and is checked
collision-free against all fragment node ids; fragment circuit ids are valid
identifiers.

## Canonical structural identity
Gates are relabelled by deterministic DFS from the output root, visiting
each gate's input ports in order and boundary leaves by first appearance —
an isomorphism-invariant ordering for port-ordered rooted DAGs. The
structural key encodes, per DFS-ordered gate: gate type, and for each port
either the canonical gate index of the driver or the boundary ordinal, plus
the root marker and boundary size. Gate-type multisets, edge counts or
functional signatures are never sufficient for merging. Library ids are
derived from an FNV-1a hash of the full structural key; a hash collision is
resolved by comparing full keys and extending the id deterministically.

## Extraction (`extract.ts`)
For each gate as root (declaration order), a BFS upstream closure is
enumerated with a step budget; prefixes of the BFS order of size 1..k give
single-gate, partial-cone and full-cone fragments. Prefixes keep the induced
subgraph root-connected. Candidates exceeding boundary limits are skipped
(larger prefixes can internalise dependencies, so enumeration continues).
Every candidate is built, structurally validated, signature-computed, then
accepted. Limits (`maxGates`, `maxBoundaryInputs`, `maxFragments`,
`maxTraversalSteps`) are validated as finite integers in sane ranges; the
result reports `truncated`, truncation reasons, candidates considered and
steps used. Structurally invalid circuits return the validator's issues.
The source circuit is never mutated. Extraction is general-purpose;
admission to the recovery library is a separate, evidence-gated step.

## Signatures (`signature.ts`)
`computeSignature(circuit)` exhaustively simulates the single-output
fragment circuit over its declared (explicitly ordered) boundary inputs and
returns the output vector plus a `n:bits` key. `areFunctionallyEquivalent(a,
b, inputMapping)` re-simulates `a` under the caller-supplied mapping onto
`b`'s input order; the default is documented positional identity. No
unordered-vector equality is ever treated as equivalence.

## Library (`library.ts`)
In-memory `FragmentLibrary`. `addFragment` re-validates the circuit,
recomputes the signature (supplied signatures are never trusted), recomputes
the structural key, and requires recovery evidence in provenance. Duplicate
structures merge by appending the new source provenance (each independently
traceable). Queries: by id, by signature key (+input count), by input count;
`listAll()` is id-sorted. Serialisation emits a versioned
`circutroph-library` envelope; restoration re-validates circuits,
signatures, structural keys and evidence.

## Fixtures (data/)
`wrong-carry-adder` (+ spec: correct half-adder intent; carry is OR),
`mixed-fragment-source` (+ spec: out = XOR; final NAND is wrong),
`contextual-reject` (a correct 2:1 mux rejected contextually) + `mux2.spec`,
`half-adder.spec` (functionally-correct case), plus the Stage 1 invalid
fixtures for non-extraction tests.
