// The band of small status icons for one vehicle, right-aligned after its
// name: driving car, low 12 V battery, Startspærre shield, and the health
// "!"/offline icon (always last). Used by VehiclesPage.tsx's fleet table on
// every row, and by VehicleDetailsPage.tsx and BookingDetailsPage.tsx in the
// vehicle's own title row, right-aligned (user requests 2026-12-23/27), so all
// show exactly the same icons by the same rules:
// - Driving car (green): 2hire's trip_detected is currently true.
// - Battery (red-filled): latest 12 V reading below LOW_BATTERY_VOLTS
//   (lib/battery.ts); a tap shows the voltage.
// - Startspærre shield: lib/immobilizer.ts's immobilizerIcon (hidden while on,
//   grey-filled when off, red-filled without data); a tap shows the status.
// - Health: VehicleHealthIndicator (lib/vehicleHealth.ts).
// Blank spaces of the same size stand in for a hidden shield and a missing
// "!", so the icons line up from row to row in the fleet table.
import type { HealthIssue } from "../lib/vehicleHealth";
import type { Vehicle2Hire } from "../lib/vehicleDataSource/types";
import { isBatteryLow, LOW_BATTERY_VOLTS } from "../lib/battery";
import { immobilizerIcon, immobilizerStatusText } from "../lib/immobilizer";
import { formatDanishClock } from "../lib/time";
import { CarGlyph } from "./CarGlyph";
import { BatteryIcon, ShieldCheckIcon } from "./LineIcons";
import { TableIconPopupButton } from "./TableIconPopupButton";
import { VehicleHealthIndicator } from "./VehicleHealthIndicator";

/** The signals the band reads; a Vehicle2Hire (or DisplayVehicle) has them all. */
type StatusVehicle = Pick<
  Vehicle2Hire,
  "tripDetected" | "externalVoltage" | "externalVoltageVolts" | "externalVoltageUpdatedAtIso" | "immobilizerActive" | "immobilizerUpdatedAtIso"
>;

interface VehicleStatusIconsProps {
  /** The vehicle whose live signals are shown (prefer the freshest copy). */
  vehicle: StatusVehicle;
  /** Its health issues from getVehicleHealthIssues (empty: no "!"). */
  healthIssues: HealthIssue[];
}

/** The icon band; see the file comment for the rules. */
export function VehicleStatusIcons({ vehicle, healthIssues }: VehicleStatusIconsProps) {
  const nowIso = new Date().toISOString();
  const shield = immobilizerIcon(vehicle.immobilizerActive);
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {vehicle.tripDetected === "TRUE" && <CarGlyph className="h-5 w-8 shrink-0 text-green-600" label="Kører" />}
      {isBatteryLow(vehicle.externalVoltageVolts) && (
        <TableIconPopupButton
          label={`Batteri under ${LOW_BATTERY_VOLTS} V`}
          icon={<BatteryIcon className="h-5 w-5" filled />}
          message={
            <>
              Batteri: {vehicle.externalVoltage}
              {vehicle.externalVoltageUpdatedAtIso ? ` · ${formatDanishClock(vehicle.externalVoltageUpdatedAtIso, nowIso)}` : ""}
              <span className="block text-brand-500">Under {LOW_BATTERY_VOLTS} V</span>
            </>
          }
        />
      )}
      {shield === "hidden" ? (
        <span className="h-5 w-5 shrink-0" aria-hidden="true" />
      ) : (
        <TableIconPopupButton
          label={vehicle.immobilizerActive === false ? "Startspærre inaktiv" : "Startspærre: ingen data"}
          icon={<ShieldCheckIcon className="h-5 w-5" fill={shield} />}
          message={immobilizerStatusText(vehicle.immobilizerActive, vehicle.immobilizerUpdatedAtIso, nowIso)}
        />
      )}
      {healthIssues.length > 0 ? <VehicleHealthIndicator issues={healthIssues} /> : <span className="h-4 w-4 shrink-0" aria-hidden="true" />}
    </div>
  );
}
