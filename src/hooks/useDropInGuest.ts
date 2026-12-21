// Loads a drop-in booking's guest (booking_guests) and runs the two staff
// actions on the guest's emailed link — "resend" (a fresh link; the old one
// stops working) and "revoke" (the link stops working now, permanently) —
// through guest-access-admin.mts. Used by BookingDetailsPage, which shows
// the guest in DropInGuestPanel and the two buttons in its footer.
// booking_guests' RLS only returns the row to admins of the vehicle's
// costumer, sysadm, and receptionists for their own departments.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { callFunction } from "../lib/callFunction";

/** The guest columns this hook reads. */
export type DropInGuest = {
  name: string | null;
  email: string | null;
  phone: string | null;
  revoked_at: string | null;
  anonymized_at: string | null;
  /** When the booking (and the first link) was made — the "Link sendt" time. */
  created_at: string;
};

/** guest-access-admin.mts's link window tail (end + 30 min) — mirrored here only to decide whether the link actions are still worth offering; the server re-checks. */
const LINK_TAIL_MS = 30 * 60_000;

/** The guest, the action state, and whether the link actions can be used now. enabled=false skips the load (not a drop-in booking, or a viewer without access). */
export function useDropInGuest(bookingId: string, endIso: string | null, enabled: boolean) {
  const [guest, setGuest] = useState<DropInGuest | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"resend" | "revoke" | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("booking_guests")
      .select("name, email, phone, revoked_at, anonymized_at, created_at")
      .eq("booking_id", bookingId)
      .maybeSingle<DropInGuest>();
    if (error) setLoadError(error.message);
    else setGuest(data);
  }, [bookingId]);

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  /** Sends "resend" or "revoke", shows the outcome in `message`, and reloads the guest on success. */
  const act = async (action: "resend" | "revoke") => {
    setBusy(action);
    setMessage(null);
    try {
      const response = await callFunction("guest-access-admin", { body: { bookingId, action } });
      const result = response.data as { error?: string };
      if (!response.ok) {
        setMessage({ text: result.error ?? "Der opstod en fejl.", error: true });
      } else {
        setMessage({
          text: action === "resend" ? "En ny email med et nyt link er sendt. Det gamle link virker ikke længere." : "Adgangen er tilbagekaldt.",
          error: false,
        });
        await load();
      }
    } catch {
      setMessage({ text: "Kunne ikke kontakte serveren. Prøv igen.", error: true });
    } finally {
      setBusy(null);
      setConfirmRevoke(false);
    }
  };

  const linkOver = endIso !== null && Date.now() > Date.parse(endIso) + LINK_TAIL_MS;
  /** Whether "Send link igen" / "Tilbagekald link" make sense now: the link is neither revoked, anonymised nor past its window. */
  const canAct = Boolean(guest) && !guest?.anonymized_at && !guest?.revoked_at && !linkOver;

  return { guest, loadError, busy, message, canAct, confirmRevoke, setConfirmRevoke, act };
}
