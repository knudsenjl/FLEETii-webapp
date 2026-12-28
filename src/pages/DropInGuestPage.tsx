import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { Button } from "../components/Button";
import { MailIcon, UserIcon } from "../components/LineIcons";
import { SheetPanel } from "../components/SheetPanel";
import { StackedField, TileCard } from "../components/TileCard";
import { STACKED_INPUT_CLASS } from "../lib/formStyles";
import { dropInGuestKeyOf, forgetDropInGuest, isDropInGuestComplete, readDropInGuest, rememberDropInGuest, type DropInGuest } from "../lib/dropIn";
import { homePathForRole } from "../lib/roles";
import { useAuth } from "../contexts/AuthContext";

/** The five text fields, in display order: [key, label, input type, autocomplete hint]. */
const TEXT_FIELDS: [Exclude<keyof DropInGuest, "idChecked">, string, string, string][] = [
  ["name", "Navn", "text", "off"],
  ["email", "Email", "email", "off"],
  ["phone", "Telefon", "tel", "off"],
  ["address", "Adresse", "text", "off"],
  ["licenseNo", "Kørekort-nr.", "text", "off"],
];

const EMPTY_GUEST: DropInGuest = { name: "", email: "", phone: "", address: "", licenseNo: "", idChecked: false };

/**
 * Step 1 of a drop-in reservation ("/drop-in", admin/sysadm or the
 * "receptionist" role): "Gæstens oplysninger", the walk-in visitor's details.
 * Reached from AdminFrontpage.tsx's "Opret drop-in reservation" button, or
 * ReceptionPage.tsx's "Ny drop-in". "Fortryd" returns to the role's own
 * start page (homePathForRole). All five
 * fields AND the "Kørekort og legitimation kontrolleret" checkbox are
 * required — "Fortsæt" stays disabled until they're all done (user decisions
 * 2026-09-26). The checkbox is the receptionist's own record that they
 * looked at the driving licence and ID — FLEETii stores no CPR or ID data. Nothing is written here: "Fortsæt" carries the guest in router
 * state into the normal ReservationPage → AvailablePage → ConfirmPage flow
 * (drop-in mode), and only ConfirmPage's "Bekræft" creates anything, via
 * create-drop-in-booking.mts. Re-entered with the same guest pre-filled on a
 * browser back-navigation from ReservationPage (that page keeps
 * `dropInGuest` on its own history state).
 *
 * Layout (2026-12-23): the Reservationsdetaljer look without a map — one
 * white panel with a Gæst card (fields + ID check), a grey info card and a
 * pinned Fortryd · Fortsæt footer (see the comments in the JSX).
 */
export function DropInGuestPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { profile, withCurrentScope } = useAuth();
  const [guest, setGuest] = useState<DropInGuest>(() => readDropInGuest(location.state) ?? EMPTY_GUEST);

  const update = (key: keyof DropInGuest, value: string | boolean) => setGuest((g) => ({ ...g, [key]: value }));

  const handleContinue = () => {
    const trimmed: DropInGuest = {
      name: guest.name.trim(),
      email: guest.email.trim(),
      phone: guest.phone.trim(),
      address: guest.address.trim(),
      licenseNo: guest.licenseNo.trim(),
      idChecked: guest.idChecked,
    };
    // The guest goes into the in-memory store, never into history state
    // (code review M22, see lib/dropIn.ts); only its key is kept here, so a
    // browser back-navigation from ReservationPage finds it again.
    const dropInGuestKey = rememberDropInGuest(trimmed, dropInGuestKeyOf(location.state));
    navigate(location.pathname, { replace: true, state: { ...(location.state as Record<string, unknown> | null), dropInGuestKey } });
    // The department picked on this page carries on to Opret reservation.
    navigate("/reservation", { state: withCurrentScope({ dropInGuestKey }) });
  };

  return (
    <PageShell>
      <PageHeader title="Drop-in reservation - registrering" departmentPicker={{}} />

      {/* Reservationsdetaljer look without the map (2026-12-23): SheetPanel = the white panel with a pinned Fortryd · Fortsæt footer. */}
      <SheetPanel
        footer={
          // Two equal columns; Fortsæt is the filled main action (like Lås), enabled once every field and the checkbox are done.
          <div className="grid grid-cols-2 gap-[10px]">
            <Button
              pill
              type="button"
              onClick={() => {
                // Fortryd forgets this guest too (code review M22).
                forgetDropInGuest(dropInGuestKeyOf(location.state));
                navigate(homePathForRole(profile?.role));
              }}
            >
              Fortryd
            </Button>
            <Button pill variant="primary" type="button" onClick={handleContinue} disabled={!isDropInGuestComplete(guest)}>
              Fortsæt
            </Button>
          </div>
        }
      >
        <TileCard title="Gæst" note="Alle felter skal udfyldes" icon={<UserIcon />}>
          {TEXT_FIELDS.map(([key, label, type, autoComplete]) => (
            <StackedField key={key} label={label}>
              <input
                type={type}
                required
                aria-required="true"
                autoComplete={autoComplete}
                value={guest[key]}
                onChange={(e) => update(key, e.target.value)}
                className={STACKED_INPUT_CLASS}
              />
            </StackedField>
          ))}
          {/* The receptionist's own record that they looked at the driving licence and ID (FLEETii stores no CPR or ID data): the card's last row, right-aligned (text, then the checkbox), at least 44 px tall so the whole row is the tap target. */}
          <label className="flex min-h-11 cursor-pointer items-center justify-end gap-3 text-right text-sm font-medium text-brand-900">
            <span>Kørekort og legitimation kontrolleret</span>
            <input
              type="checkbox"
              checked={guest.idChecked}
              onChange={(e) => update("idChecked", e.target.checked)}
              className="h-5 w-5 shrink-0 accent-brand-600"
            />
          </label>
        </TileCard>

        {/* What happens next, in the time card's grey style (§1.2): the receptionist should tell the guest to look for this email. Information, not a warning, so no red. */}
        <div role="note" className="flex items-start gap-3 rounded-xl bg-brand-50 px-[14px] py-3 text-[13px] font-medium text-brand-800">
          <MailIcon className="h-[22px] w-[22px] shrink-0 text-brand-500" />
          <span>Gæsten vil modtage en email, hvor køretøjet kan låses og låses op.</span>
        </div>
      </SheetPanel>
    </PageShell>
  );
}
