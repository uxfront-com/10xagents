// Reading JSON from Loop: a record whose fields are checked where they're read.

/** A JSON object, before its fields are checked. */
export type Row = Record<string, unknown>;

export const isRow = (value: unknown): value is Row =>
  !!value && typeof value === "object" && !Array.isArray(value);
