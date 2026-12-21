import { TableMessageRow } from "fleetii-webapp";

import type { ReactNode } from "react";

function Table({ children }: { children: ReactNode }) {
  return (
    <div style={{ width: 460 }} className="overflow-hidden rounded-2xl border border-brand-100 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-brand-50/60 text-left text-xs uppercase tracking-wide text-brand-600">
          <tr>
            <th className="px-2 py-1">Nummerplade</th>
            <th className="px-2 py-1">Model</th>
            <th className="px-2 py-1">Afdeling</th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Loading() {
  return (
    <Table>
      <TableMessageRow colSpan={3}>Indlæser køretøjer…</TableMessageRow>
    </Table>
  );
}

export function Empty() {
  return (
    <Table>
      <TableMessageRow colSpan={3}>Ingen køretøjer fundet</TableMessageRow>
    </Table>
  );
}

export function LoadFailed() {
  return (
    <Table>
      <TableMessageRow colSpan={3} variant="error">
        Kunne ikke hente køretøjer. Prøv at genindlæse siden.
      </TableMessageRow>
    </Table>
  );
}

export function GridList() {
  return (
    <div style={{ width: 460 }} className="rounded-2xl border border-brand-100 bg-white">
      <TableMessageRow as="div">Ingen anvendelser oprettet endnu</TableMessageRow>
    </div>
  );
}
