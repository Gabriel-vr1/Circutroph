/**
 * Engine identity and scope metadata.
 *
 * All modules under `src/engine` must be deterministic and pure: no DOM
 * access, no network, no global mutable state. This keeps the circuit
 * engine testable and reusable outside the React application layer.
 */

export const ENGINE_NAME = 'circutroph-engine';

/** MVP boundary: small combinational logic circuits only. */
export const ENGINE_SCOPE = {
  combinational: true,
  sequential: false,
  analogue: false,
} as const;

export function scopeLine(): string {
  return ENGINE_SCOPE.combinational
    ? 'Combinational logic recovery — active'
    : 'No active scope';
}
