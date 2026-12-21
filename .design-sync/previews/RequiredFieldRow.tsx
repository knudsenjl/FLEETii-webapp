import { useState } from "react";
import { FieldList, RequiredFieldRow, RequiredMark } from "fleetii-webapp";

export function NewUserForm() {
  const [name, setName] = useState("Mette Hansen");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  return (
    <div style={{ width: 440 }}>
      <FieldList>
        <RequiredFieldRow label="Navn" value={name} onChange={setName} />
        <RequiredFieldRow label="E-mail" type="email" value={email} onChange={setEmail} placeholder="navn@firma.dk" />
        <RequiredFieldRow label="Telefon" type="tel" value={phone} onChange={setPhone} placeholder="12 34 56 78" />
      </FieldList>
      <p className="mt-2 text-xs text-brand-500">
        <RequiredMark /> Feltet skal udfyldes
      </p>
    </div>
  );
}

export function ReadOnly() {
  return (
    <div style={{ width: 440 }}>
      <FieldList>
        <RequiredFieldRow label="Hjemmeafdeling" value="Hovedkontor Aarhus" onChange={() => {}} readOnly />
      </FieldList>
    </div>
  );
}
