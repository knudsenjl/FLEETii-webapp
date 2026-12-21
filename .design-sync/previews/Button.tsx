import { Button, ButtonRow } from "fleetii-webapp";

export function Secondary() {
  return <Button type="button">Opdater</Button>;
}

export function Danger() {
  return <Button type="button" variant="danger">Slet køretøj</Button>;
}

export function Disabled() {
  return (
    <Button type="button" disabled>
      Gemmer...
    </Button>
  );
}

export function Pill() {
  return (
    <div style={{ display: "flex", gap: 12, width: 320 }}>
      <Button type="button" pill className="flex-1">
        Afslut reservation
      </Button>
      <Button type="button" pill variant="danger" className="flex-1">
        Annuller
      </Button>
    </div>
  );
}

export function InButtonRow() {
  return (
    <div style={{ width: 320 }}>
      <ButtonRow>
        <Button type="button">Fortryd</Button>
        <Button type="button">Opdater</Button>
      </ButtonRow>
    </div>
  );
}
