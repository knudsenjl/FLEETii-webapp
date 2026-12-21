import type { ReactNode } from "react";
import { Button, Modal, SectionHeading } from "fleetii-webapp";

// Modal renders a position:fixed full-screen overlay; the transformed frame
// becomes its containing block so it renders inside the preview.
function Screen({ children }: { children: ReactNode }) {
  return <div style={{ position: "relative", width: 440, height: 300, transform: "translateZ(0)", overflow: "hidden" }}>{children}</div>;
}

export function ForbiddenNotice() {
  return (
    <Screen>
      <Modal>
        <SectionHeading>Ingen adgang</SectionHeading>
        <p className="mt-2 text-sm text-brand-700">Du har ikke adgang til denne side. Kontakt din administrator, hvis du mener, det er en fejl.</p>
        <Button type="button" className="mt-4 w-full">
          Tilbage til forsiden
        </Button>
      </Modal>
    </Screen>
  );
}
