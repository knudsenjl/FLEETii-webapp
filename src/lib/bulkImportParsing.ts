// Pure CSV/JSON parsing for the bulk-import Netlify Functions
// (bulk-import-users.mts, bulk-import-vehicles.mts) — kept here rather than
// under netlify/functions/_shared so it's unit-testable with Vitest like the
// rest of src/lib, and reusable later by a browser-side upload UI (papaparse
// works in both Node and the browser).
import Papa from "papaparse";

/**
 * Upper limits for one import file (code review 2026-12-27, M8). The
 * Functions parse the file in full before doing anything else, so an
 * unbounded file could tie one up (papaparse before 5.7.1 even had a
 * quadratic-time case). 1 MB is far beyond any real template (a row is
 * ~100-200 bytes); 500 rows keeps one import well inside a Function's
 * time limit.
 */
export const MAX_IMPORT_CHARS = 1_000_000;
export const MAX_IMPORT_ROWS = 500;

/** One parsed row from an import file, before any field-specific validation — string values straight from CSV column headers or JSON object keys. */
export type ImportRow = Record<string, unknown>;

/**
 * Parses `content` as either CSV (header row required) or a JSON array of
 * objects, returning one plain object per row/array element. Column headers
 * and string values are trimmed; blank CSV lines are skipped. Throws a
 * plain Error with a Danish message on anything that isn't parseable into
 * that shape — malformed JSON, a JSON value that isn't an array of objects,
 * or a CSV papaparse itself flags as broken — or that is over
 * MAX_IMPORT_CHARS / MAX_IMPORT_ROWS — so callers can turn it straight into
 * a 400 response.
 */
export function parseImportFile(content: string, format: "csv" | "json"): ImportRow[] {
  // Checked before parsing, so an oversized file costs nothing.
  if (content.length > MAX_IMPORT_CHARS) {
    throw new Error("Filen er for stor (højst 1 MB). Del den op i flere filer.");
  }
  const rows = parseRows(content, format);
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new Error(`Filen har ${rows.length} rækker; højst ${MAX_IMPORT_ROWS} pr. import. Del den op i flere filer.`);
  }
  return rows;
}

/** The parsing itself, for parseImportFile (which adds the size limits). */
function parseRows(content: string, format: "csv" | "json"): ImportRow[] {
  if (format === "json") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new Error("Ugyldig JSON-fil.");
    }
    if (!Array.isArray(parsed)) {
      throw new Error("JSON-filen skal indeholde en liste (array) af objekter.");
    }
    if (!parsed.every((row) => typeof row === "object" && row !== null && !Array.isArray(row))) {
      throw new Error("Hvert element i JSON-filen skal være et objekt.");
    }
    return parsed as ImportRow[];
  }

  const result = Papa.parse<ImportRow>(content, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (header) => header.trim(),
    transform: (value) => (typeof value === "string" ? value.trim() : value),
  });
  if (result.errors.length > 0) {
    throw new Error(`Ugyldig CSV-fil: ${result.errors[0].message}`);
  }
  return result.data;
}
