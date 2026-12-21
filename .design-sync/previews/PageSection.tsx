import { FieldList, FieldRow, PageSection, PageSectionBody, SectionHeading } from "fleetii-webapp";

export function DetailCard() {
  return (
    <div className="flex bg-brand-50 p-4" style={{ width: 520, height: 300 }}>
      <PageSection>
        <SectionHeading className="pb-1">Køretøj</SectionHeading>
        <PageSectionBody>
          <FieldList>
            <FieldRow label="Nummerplade">
              <span className="text-sm text-brand-900">CX 12 345</span>
            </FieldRow>
            <FieldRow label="Årgang">
              <span className="text-sm text-brand-900">2023</span>
            </FieldRow>
            <FieldRow label="Drivmiddel">
              <span className="text-sm text-brand-900">El</span>
            </FieldRow>
          </FieldList>
        </PageSectionBody>
      </PageSection>
    </div>
  );
}

export function TwoPanes() {
  return (
    <div className="flex gap-4 bg-brand-50 p-4" style={{ width: 720, height: 220 }}>
      <PageSection>
        <SectionHeading>Reservationer</SectionHeading>
        <p className="mt-2 text-sm text-brand-700">3 aktive i dag</p>
      </PageSection>
      <PageSection grow={false}>
        <SectionHeading>Status</SectionHeading>
        <p className="mt-2 text-sm text-brand-700">Ledig</p>
      </PageSection>
    </div>
  );
}
