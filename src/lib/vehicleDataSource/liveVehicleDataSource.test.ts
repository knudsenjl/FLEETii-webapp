// Tests for liveVehicleDataSource.ts's tile formatters on
// BookingDetailsPage.tsx: formatVoltage ("Batteri", the 12 V battery, from
// 2hire's external_voltage signal {"voltage": 12.539}) and formatRangeKm
// ("Rækkevidde", from the autonomy_meters signal {"meters": 173685}).
import { describe, expect, it } from "vitest";
import { formatRangeKm, formatVoltage } from "./liveVehicleDataSource";

describe("formatVoltage", () => {
  it("shows one decimal with a Danish comma", () => {
    expect(formatVoltage(12.539)).toBe("12,5 V");
    expect(formatVoltage(12)).toBe("12,0 V");
  });

  it("shows nothing when no reading has been received", () => {
    expect(formatVoltage(null)).toBe("");
  });
});

describe("formatRangeKm", () => {
  it("shows whole km with a Danish thousands separator", () => {
    expect(formatRangeKm(173685)).toBe("174 km");
    expect(formatRangeKm(1205400)).toBe("1.205 km");
  });

  it("shows nothing when no reading has been received", () => {
    expect(formatRangeKm(null)).toBe("");
  });
});
