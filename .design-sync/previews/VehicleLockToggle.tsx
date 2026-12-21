import { VehicleLockToggle } from "fleetii-webapp";

const toggle = () => true;

export function Locked() {
  return (
    <div style={{ width: 240 }}>
      <VehicleLockToggle locked lockEnabled unlockEnabled loading={false} onToggle={toggle} />
    </div>
  );
}

export function Unlocked() {
  return (
    <div style={{ width: 240 }}>
      <VehicleLockToggle locked={false} lockEnabled unlockEnabled loading={false} onToggle={toggle} />
    </div>
  );
}

export function CannotUnlockYet() {
  return (
    <div style={{ width: 240 }}>
      <VehicleLockToggle
        locked
        lockEnabled
        unlockEnabled={false}
        loading={false}
        onToggle={toggle}
        cannotUnlockMessage="Du kan først låse op, når din reservation er startet"
      />
    </div>
  );
}

export function Circle() {
  return (
    <div style={{ width: 240 }}>
      <VehicleLockToggle variant="circle" locked lockEnabled unlockEnabled loading={false} onToggle={toggle} />
    </div>
  );
}

export function CircleUnlocked() {
  return (
    <div style={{ width: 240 }}>
      <VehicleLockToggle variant="circle" locked={false} lockEnabled unlockEnabled loading={false} onToggle={toggle} />
    </div>
  );
}
