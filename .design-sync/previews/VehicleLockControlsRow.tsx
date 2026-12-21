import { VehicleLockControlsRow } from "fleetii-webapp";

const noop = () => {};
const toggle = async () => true;

// Blink/Horn are hidden while the app's SHOW_BLINK_HORN flag is off, so the
// row renders the lock toggle alone.
export function BookingDetails() {
  return (
    <div style={{ width: 380 }}>
      <VehicleLockControlsRow
        lock={{ locked: true, lockEnabled: true, unlockEnabled: true, loading: false, onToggle: toggle, confirmationMessage: null }}
        locate={{ isLocating: false, confirmationVisible: false, onLocate: noop }}
        honk={{ confirmationVisible: false, onHonk: noop }}
      />
    </div>
  );
}

export function JustUnlocked() {
  return (
    <div style={{ width: 380, height: 110 }}>
      <VehicleLockControlsRow
        lock={{
          locked: false,
          lockEnabled: true,
          unlockEnabled: true,
          loading: false,
          onToggle: toggle,
          confirmationMessage: "Køretøjet er nu låst op. God tur",
        }}
        locate={{ isLocating: false, confirmationVisible: false, onLocate: noop }}
        honk={{ confirmationVisible: false, onHonk: noop }}
      />
    </div>
  );
}
