import { SectionHeading } from "fleetii-webapp";

export function InCard() {
  return (
    <div style={{ width: 420 }} className="rounded-2xl bg-white p-4 shadow-sm">
      <SectionHeading>Køretøjsdetaljer</SectionHeading>
      <p className="mt-2 text-sm text-brand-700">Volkswagen ID.4 Pro · CX 12 345</p>
    </div>
  );
}

export function Plain() {
  return <SectionHeading>Alle reservationer</SectionHeading>;
}
