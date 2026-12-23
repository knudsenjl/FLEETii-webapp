// The 12 V starter battery's "low" rule, in one place. The voltage comes from
// 2hire's "external_voltage" specific signal (Vehicle2Hire.externalVoltageVolts).
// Used by VehiclesPage.tsx's fleet table, which shows a red battery icon for a
// low battery (TableIconPopupButton.tsx, user request 2026-12-23). Change the limit here only.

/** Below this voltage the starter battery counts as low (user-set 2026-12-23: 11.5 V, raised from 11 V). */
export const LOW_BATTERY_VOLTS = 11.5;

/** True when a voltage reading exists and is below LOW_BATTERY_VOLTS; false for no reading (null/undefined). */
export function isBatteryLow(volts: number | null | undefined): boolean {
  return volts != null && volts < LOW_BATTERY_VOLTS;
}
