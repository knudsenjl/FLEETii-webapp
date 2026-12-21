import type { ReactNode } from "react";
import { ConfirmDialog } from "fleetii-webapp";

const noop = () => {};

// ConfirmDialog renders a position:fixed full-screen overlay. The transformed
// frame below becomes its containing block, so the overlay + card render
// inside the preview instead of escaping to the page viewport.
function Screen({ children }: { children: ReactNode }) {
  return <div style={{ position: "relative", width: 440, height: 280, transform: "translateZ(0)", overflow: "hidden" }}>{children}</div>;
}

export function DeleteVehicle() {
  return (
    <Screen>
      <ConfirmDialog
        message="Er du sikker på, at du vil slette køretøjet CX 12 345? Handlingen kan ikke fortrydes."
        onCancel={noop}
        onConfirm={noop}
      />
    </Screen>
  );
}

export function WithError() {
  return (
    <Screen>
      <ConfirmDialog
        message="Vil du annullere reservationen af VW ID.4 (CX 12 345) den 19. december kl. 08:00?"
        error="Reservationen kunne ikke annulleres. Prøv igen om lidt."
        onCancel={noop}
        onConfirm={noop}
      />
    </Screen>
  );
}

export function Pending() {
  return (
    <Screen>
      <ConfirmDialog
        message="Opret brugeren mette.hansen og send velkomstmail?"
        confirmPendingLabel="Opretter..."
        isPending
        onCancel={noop}
        onConfirm={noop}
      />
    </Screen>
  );
}
