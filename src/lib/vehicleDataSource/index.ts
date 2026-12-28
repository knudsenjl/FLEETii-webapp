// Public entry point for the vehicle-data-source seam: re-exports the shared
// types and the factory that picks mock vs. live at runtime, so consumers
// (VehicleContext.tsx) only ever import from "./vehicleDataSource", never
// reach into mockVehicleDataSource.ts/liveVehicleDataSource.ts directly.
export type { Vehicle2Hire, VehicleGPS2Hire, VehicleDataSource } from "./types";
import { mockVehicleDataSource } from "./mockVehicleDataSource";
import { liveVehicleDataSource } from "./liveVehicleDataSource";
import type { VehicleDataSource } from "./types";
import { dataSourceModeError, parseDataSourceMode } from "../dataSourceMode";

/**
 * Picks the vehicle-data backend for the current build, based on the
 * VITE_DATA_SOURCE env var. "2hire-test-adaptor" and
 * "2hire-production-adaptor" both resolve to the same liveVehicleDataSource
 * here — the distinction only matters server-side, where
 * netlify/functions/_shared/twoHireClient.ts reads this same env var to pick
 * 2hire's test vs. production host. Throws on any other value rather than
 * silently falling back, so a typo can't accidentally serve fabricated data
 * in production. A MISSING value means mock data only on the local dev
 * server (import.meta.env.DEV); a built bundle can't get here without one,
 * since vite.config.ts refuses to build without it (code review 2026-12-27,
 * M29), and if it ever did, it throws too.
 */
export function getVehicleDataSource(): VehicleDataSource {
  const raw: unknown = import.meta.env.VITE_DATA_SOURCE;
  const mode = parseDataSourceMode(raw) ?? (raw === undefined && import.meta.env.DEV ? "mockup-data" : null);
  if (mode === "mockup-data") return mockVehicleDataSource;
  if (mode === "2hire-test-adaptor" || mode === "2hire-production-adaptor") return liveVehicleDataSource;
  throw new Error(dataSourceModeError(raw));
}
