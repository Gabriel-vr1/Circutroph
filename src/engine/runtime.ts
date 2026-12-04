const IDENT_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/;

export function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && IDENT_PATTERN.test(value);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const MAX_TRUTH_TABLE_INPUTS = 12;
