// The one list of valid VITE_DATA_SOURCE values, shared by the client
// (vehicleDataSource/index.ts), the build (vite.config.ts) and the Netlify
// Functions (_shared/twoHireClient.ts). Before code review 2026-12-27 (M29)
// a missing value silently meant something: mock data in the client, and
// 2hire's TEST system on the server. A production site that lost the variable
// would then show fabricated vehicles, or send real lock commands nowhere.
// Now every reader goes through parseDataSourceMode and fails loudly instead.

/** Every value VITE_DATA_SOURCE may have: mock fixtures, 2hire's test system, or the real 2hire fleet. */
export const DATA_SOURCE_MODES = ["mockup-data", "2hire-test-adaptor", "2hire-production-adaptor"] as const;

/** One of DATA_SOURCE_MODES. */
export type DataSourceMode = (typeof DATA_SOURCE_MODES)[number];

/** The value as a DataSourceMode, or null when it is missing or not one of DATA_SOURCE_MODES. Never picks a default. */
export function parseDataSourceMode(value: unknown): DataSourceMode | null {
  return typeof value === "string" && (DATA_SOURCE_MODES as readonly string[]).includes(value) ? (value as DataSourceMode) : null;
}

/** The Danish error text for a missing or unknown VITE_DATA_SOURCE (`value` as found, undefined if unset). */
export function dataSourceModeError(value: unknown): string {
  const found = value === undefined || value === "" ? "mangler" : `er "${String(value)}"`;
  return `VITE_DATA_SOURCE ${found}. Forventet ${DATA_SOURCE_MODES.map((mode) => `"${mode}"`).join(", ")}.`;
}
