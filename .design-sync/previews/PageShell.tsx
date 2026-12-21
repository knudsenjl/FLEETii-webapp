import { Button, ButtonRow, FieldList, FieldRow, PageSection, PageSectionBody, PageShell, SectionHeading } from "fleetii-webapp";

// PageShell is a full page (h-svh, brand-50 background, max-w-7xl column).
// Its <main> fades in with framer-motion (lib/motionVariants fadeInUp). The
// preview pins that animation's end state, because the render check freezes
// the clock and the fade would otherwise stay at opacity 0 in screenshots.
const SETTLED = "[data-preview-shell] main { opacity: 1 !important; transform: none !important; }";

export function VehiclePage() {
  return (
    <div data-preview-shell>
    <style>{SETTLED}</style>
    <PageShell>
      <PageSection>
        <SectionHeading className="pb-1">Køretøjsdetaljer</SectionHeading>
        <PageSectionBody>
          <FieldList>
            <FieldRow label="Nummerplade">
              <span className="text-sm text-brand-900">CX 12 345</span>
            </FieldRow>
            <FieldRow label="Mærke og model">
              <span className="text-sm text-brand-900">Volkswagen ID.4 Pro</span>
            </FieldRow>
            <FieldRow label="Afdeling">
              <span className="text-sm text-brand-900">Hovedkontor Aarhus</span>
            </FieldRow>
          </FieldList>
          <ButtonRow>
            <Button type="button">Rediger</Button>
            <Button type="button" variant="danger">Slet</Button>
          </ButtonRow>
        </PageSectionBody>
      </PageSection>
    </PageShell>
    </div>
  );
}
