import { InfoCard, PageSection, PageSectionBody, SectionHeading } from "fleetii-webapp";

// The scrolling body of a PageSection: fixed card height, body scrolls.
export function ScrollingBody() {
  return (
    <div className="flex bg-brand-50 p-4" style={{ width: 420, height: 320 }}>
      <PageSection>
        <SectionHeading className="pb-1">Kommende reservationer</SectionHeading>
        <PageSectionBody>
          <InfoCard>Fredag 19. december · 08:00–16:00 · VW ID.4</InfoCard>
          <InfoCard>Mandag 22. december · 07:30–12:00 · Toyota Corolla</InfoCard>
          <InfoCard>Tirsdag 23. december · 09:00–15:00 · Skoda Enyaq</InfoCard>
          <InfoCard>Fredag 2. januar · 08:00–16:00 · VW ID.4</InfoCard>
        </PageSectionBody>
      </PageSection>
    </div>
  );
}
