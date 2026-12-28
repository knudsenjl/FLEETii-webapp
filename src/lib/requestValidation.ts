// Tiny, dependency-free helper for validating untrusted JSON request bodies
// in the Netlify Functions (see netlify/functions/*.mts). Netlify Functions
// import this via an explicit ".js" specifier (requestValidation.js) even
// though the source is .ts — that's the standard TypeScript/Node16-ESM
// convention for importing a .ts file's compiled output, and lets the
// functions be typechecked under tsconfig.functions.json.
import { normalizeNumberSpacing } from "./textNormalization.js";

/**
 * Returns the trimmed string, or undefined if the value isn't a string at
 * all. Use this instead of `value?.trim()` on anything parsed from a request
 * body — a malicious or malformed request can send any JSON type for a field
 * the server expects to be a string, and calling .trim() on a number/object/
 * array throws instead of failing validation cleanly.
 */
export function asTrimmedString(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() : undefined;
}

/**
 * Like asTrimmedString, but additionally collapses internal whitespace runs
 * down to a single space (see normalizeNumberSpacing) — for phone numbers,
 * CVR numbers, and number plates specifically, not general free text.
 */
export function asNormalizedNumberString(value: unknown): string | undefined {
  const trimmed = asTrimmedString(value);
  return trimmed === undefined ? undefined : normalizeNumberSpacing(trimmed);
}

/** Any RFC 4122-shaped UUID (8-4-4-4-12 hex digits), case ignored. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * True when the value is a string shaped like a UUID. Every id column in the
 * database (vehicle_id, booking_id, user_id, department_id, costumer_id) is
 * of type uuid, and Postgres rejects anything else with "invalid input
 * syntax for type uuid", which a Function would answer with a 500 and so a
 * support alert (code review M2). Check ids from a request with this first
 * and answer 400 instead.
 */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/** The trimmed value if it is a UUID (see isUuid), otherwise undefined. */
export function asUuid(value: unknown): string | undefined {
  const trimmed = asTrimmedString(value);
  return isUuid(trimmed) ? trimmed : undefined;
}
