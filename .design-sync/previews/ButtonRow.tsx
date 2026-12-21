import { Button, ButtonRow } from "fleetii-webapp";

export function UpdateCancel() {
  return (
    <div style={{ width: 340 }}>
      <ButtonRow>
        <Button type="button">Fortryd</Button>
        <Button type="button">Opdater</Button>
      </ButtonRow>
    </div>
  );
}

export function UnderAForm() {
  return (
    <div style={{ width: 340 }} className="rounded-2xl bg-white p-4 shadow-sm">
      <p className="text-sm text-brand-700">Ændringerne gemmes for afdelingen Hovedkontor Aarhus.</p>
      <ButtonRow className="mt-4">
        <Button type="button">Annuller</Button>
        <Button type="button">Bekræft</Button>
      </ButtonRow>
    </div>
  );
}
