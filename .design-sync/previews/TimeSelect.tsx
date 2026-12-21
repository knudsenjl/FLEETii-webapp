import { useState } from "react";
import { TimeSelect } from "fleetii-webapp";

const TIMES = ["07:00", "07:15", "07:30", "07:45", "08:00", "08:15", "08:30", "08:45", "09:00", "09:15", "09:30"];

export function StartAndEnd() {
  const [start, setStart] = useState("08:00");
  const [end, setEnd] = useState("16:00");
  return (
    <div className="grid grid-cols-2 gap-3" style={{ width: 320 }}>
      <div>
        <label className="text-sm font-medium text-brand-700">Start</label>
        <TimeSelect value={start} options={TIMES} onChange={setStart} />
      </div>
      <div>
        <label className="text-sm font-medium text-brand-700">Slut</label>
        <TimeSelect value={end} options={["15:00", "15:30", "16:00", "16:30", "17:00"]} onChange={setEnd} />
      </div>
    </div>
  );
}

export function Disabled() {
  return (
    <div style={{ width: 150 }}>
      <TimeSelect value="08:00" options={TIMES} onChange={() => {}} disabled />
    </div>
  );
}
