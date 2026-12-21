// The "Gæst" panel on BookingDetailsPage for a drop-in booking (admin/
// sysadm/receptionist only; doc/reservationsdetaljer.md §2): header "GÆST"
// with the link status on the right ("Link sendt kl. HH:MM", or that it was
// revoked/anonymised), then the guest's name and "{phone} · {e-mail}".
// Props-only; the data and the resend/revoke actions come from
// hooks/useDropInGuest.ts, and the page shows the action buttons in its
// footer.
import { formatDanishClock } from "../lib/time";

interface DropInGuestPanelProps {
  name: string | null;
  phone: string | null;
  email: string | null;
  /** When the link was first sent (UTC ISO). */
  linkSentIso: string;
  /** When the link was revoked (UTC ISO), if it was. */
  revokedIso: string | null;
  /** Whether the guest's details were anonymised. */
  anonymized: boolean;
  /** The current time (UTC ISO), so an older time gets its date shown. */
  nowIso: string;
}

/** The bordered guest box. */
export function DropInGuestPanel({ name, phone, email, linkSentIso, revokedIso, anonymized, nowIso }: DropInGuestPanelProps) {
  const status = anonymized
    ? "Anonymiseret"
    : revokedIso
      ? `Link tilbagekaldt ${formatDanishClock(revokedIso, nowIso)}`
      : `Link sendt ${formatDanishClock(linkSentIso, nowIso)}`;
  const contact = [phone, email].filter(Boolean).join(" · ");

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-brand-100 px-[14px] py-[10px]">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-semibold tracking-wide text-brand-500 uppercase">Gæst</span>
        <span className="text-xs text-brand-500">{status}</span>
      </div>
      <span className="text-[15px] font-semibold text-brand-900">{name ?? "—"}</span>
      {contact && <span className="text-[13px] break-all text-brand-500">{contact}</span>}
    </div>
  );
}
