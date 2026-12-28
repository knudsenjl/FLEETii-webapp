import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { SheetPanel } from "../components/SheetPanel";
import { TileCard, StackedField } from "../components/TileCard";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { BriefcaseIcon } from "../components/LineIcons";
import { STACKED_INPUT_CLASS } from "../lib/formStyles";
import { supabase } from "../lib/supabase";
import { friendlyCostumerError } from "../lib/costumerErrors";
import { normalizeNumberSpacing, stripNumberSpacing } from "../lib/textNormalization";
import { callFunction } from "../lib/callFunction";
import { EMAIL_PATTERN, PHONE_PATTERN } from "../lib/validation";

/** The freshly-inserted costumer row, as returned by handleCreate's own .select(). Only the fields this page itself needs. */
type NewCostumer = {
  costumer_id: string;
  name: string | null;
  cvr: string | null;
};

/**
 * "/costumer-new" — sysadm-only (see ProtectedRoute requireRole="sysadm"
 * in App.tsx). Costumer creation is two steps, both handled here, entirely
 * via local component state (deliberately NOT split across a route
 * transition with router-state flags the way an earlier version of this
 * flow worked — that turned out fragile/hard to reason about, and this page
 * existing at all is the fix): first the ordinary company-details form
 * ("step: create"), then — once that row is inserted — a second required
 * step ("step: register") where a FLEETii staffer pastes in the client
 * ID/secret from having ALSO registered the costumer on 2hire's own side.
 * Only once that succeeds (which also subscribes this costumer's 2hire
 * webhook via 2hire-subscribe.mts, closing the gap where nothing used to
 * do that automatically) is the costumer actually usable.
 *
 * If "Fortryd" is chosen during the register step, the just-created row is
 * deleted again (delete-draft-costumer.mts) rather than left behind
 * half-configured. If a sysadm instead navigates away some other way
 * (closes the tab, clicks a different link) mid-registration, the draft
 * costumer survives in the DB and shows up in CostumerAdministrationPage's
 * list with a "Mangler 2hire registrering" badge — reachable and finishable
 * later via the ordinary CostumerDetailsPage edit form (which has its own,
 * much simpler "type the 2hire fields and save" path — see its own doc
 * comment for why it ALSO calls 2hire-subscribe when those fields are
 * touched, so a draft resumed there doesn't silently skip the webhook
 * subscription this page would otherwise have triggered).
 *
 * CostumerDetailsPage.tsx itself no longer has a "no costumerId" create
 * mode — this page replaced that entirely, so CostumerDetailsPage's own job
 * is purely viewing/editing a costumer that already exists.
 *
 * The "create" step's CVR field has a small lookup button (see
 * handleCvrLookup/cvr-lookup.mts) that fills Navn/Vej og husnr./Postnr. og
 * by from cvrapi.dk in one shot — same external-lookup-fills-the-form shape
 * as VehicleCreatePage.tsx's MotorAPI button, just one combined fetch
 * instead of several independently-cached per-field ones, since cvrapi.dk
 * already returns everything needed together. Purely a convenience: every
 * field stays a plain editable input, so a failed/skipped lookup never
 * blocks manual entry.
 */
export function CostumerNewPage() {
  const navigate = useNavigate();

  const [step, setStep] = useState<"create" | "register" | "success">("create");
  const [costumer, setCostumer] = useState<NewCostumer | null>(null);

  const [name, setName] = useState("");
  const [cvr, setCvr] = useState("");
  const [street, setStreet] = useState("");
  const [postalCity, setPostalCity] = useState("");
  // Defaults to "Danmark" rather than empty — almost every costumer is
  // Danish, matching the DB column's own default (see
  // costumers_address_country_default_denmark.sql) — still a plain
  // editable field, just pre-filled.
  const [country, setCountry] = useState("Danmark");
  const [contactPerson, setContactPerson] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");

  const [twoHireClientId, setTwoHireClientId] = useState("");
  const [twoHireClientSecret, setTwoHireClientSecret] = useState("");

  /** Which ConfirmDialog is open. Opret no longer confirms (UI rules: only destructive/irreversible steps do, redesign 2026-12-24); "register" stays as a "did you really register it in 2hire?" check. */
  const [pendingAction, setPendingAction] = useState<"register" | "discardDraft" | "closeCreate" | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  /** "Slå op i CVR-registret" state (see cvr-lookup.mts / handleCvrLookup below) — same shape as VehicleCreatePage.tsx's MotorAPI lookup (loading/error state, a small circular fetch button), just without a cached result to fill several DIFFERENT fields from one lookup response instead of caching a single result for several independent per-field fill buttons. */
  const [cvrLookupLoading, setCvrLookupLoading] = useState(false);
  const [cvrLookupError, setCvrLookupError] = useState<string | null>(null);

  // Format checks (code review 2026-12-27, L14), shown under the field once
  // something is typed. A Danish CVR is 8 digits; a costumer in another
  // country may have a different company number, so only Danmark is checked.
  const cvrIsDanish = country.trim().toLowerCase() === "danmark";
  const cvrFormatInvalid = cvrIsDanish && cvr.trim().length > 0 && !/^\d{8}$/.test(stripNumberSpacing(cvr));
  const phoneFormatInvalid = phone.trim().length > 0 && !PHONE_PATTERN.test(phone.trim());
  const emailFormatInvalid = email.trim().length > 0 && !EMAIL_PATTERN.test(email.trim());

  const canSubmitCreate =
    name.trim().length > 0 &&
    cvr.trim().length > 0 &&
    !cvrFormatInvalid &&
    !phoneFormatInvalid &&
    !emailFormatInvalid &&
    street.trim().length > 0 &&
    postalCity.trim().length > 0 &&
    country.trim().length > 0 &&
    contactPerson.trim().length > 0 &&
    phone.trim().length > 0 &&
    email.trim().length > 0;
  const canSubmitRegister = twoHireClientId.trim().length > 0 && twoHireClientSecret.trim().length > 0;

  /** Looks up the typed CVR number via cvr-lookup.mts (cvrapi.dk) and fills Navn/Vej og husnr./Postnr. og by from the result — Land is left untouched (already defaults to "Danmark", and cvrapi.dk's own "country=dk" search scope means every result is Danish anyway). A failed lookup just shows the error below the field; nothing already typed gets cleared, so a manual fallback is always still possible. */
  const handleCvrLookup = async () => {
    setCvrLookupLoading(true);
    setCvrLookupError(null);

    try {
      const response = await callFunction("cvr-lookup", { query: { cvr: stripNumberSpacing(cvr) } });
      const result = response.data as {
        error?: string;
        name?: string;
        address?: string;
        zipcode?: string | number;
        city?: string;
        cityname?: string;
      };

      if (!response.ok || result.error) {
        setCvrLookupError(result.error ?? "Kunne ikke slå CVR-nummeret op.");
        setCvrLookupLoading(false);
        return;
      }

      if (result.name) setName(result.name);
      if (result.address) setStreet(result.address);
      const city = result.city ?? result.cityname;
      if (result.zipcode && city) setPostalCity(`${result.zipcode} ${city}`);
    } catch {
      setCvrLookupError("Kunne ikke kontakte serveren. Prøv igen senere.");
    } finally {
      setCvrLookupLoading(false);
    }
  };

  /** Inserts the new costumer row and advances to the register step — no navigation, this stays on "/costumer-new" the whole time. */
  const handleCreate = async () => {
    setIsSubmitting(true);
    setSubmitError(null);

    const { data, error } = await supabase
      .from("costumers")
      .insert({
        name: name.trim(),
        cvr: normalizeNumberSpacing(cvr) || null,
        address_street: street.trim() || null,
        address_postal_city: postalCity.trim() || null,
        address_country: country.trim() || null,
        contact_person: contactPerson.trim() || null,
        phone: normalizeNumberSpacing(phone) || null,
        email: email.trim() || null,
      })
      .select("costumer_id, name, cvr")
      .single<NewCostumer>();

    if (error || !data) {
      setSubmitError(friendlyCostumerError(error, "Kunne ikke oprette kunden."));
      setIsSubmitting(false);
      return;
    }

    setCostumer(data);
    setIsSubmitting(false);
    setPendingAction(null);
    setStep("register");
  };

  /** Saves the 2hire client ID/secret onto the just-created costumer, then subscribes its 2hire webhook (2hire-subscribe.mts, scoped to just this one costumer) before showing the "klar til brug" confirmation. A failed subscribe leaves the typed field values and the register step untouched so pressing "Registrer i 2hire" again is an obvious, safe-looking retry — the Supabase update itself already succeeded by that point. */
  const handleRegister = async () => {
    if (!costumer) return;

    setIsSubmitting(true);
    setSubmitError(null);

    const { error } = await supabase
      .from("costumers")
      .update({
        twohire_client_id: twoHireClientId.trim(),
        twohire_client_secret: twoHireClientSecret.trim(),
      })
      .eq("costumer_id", costumer.costumer_id);

    if (error) {
      setSubmitError(friendlyCostumerError(error, "Kunne ikke gemme 2hire-oplysningerne."));
      setIsSubmitting(false);
      return;
    }

    try {
      const response = await callFunction("2hire-subscribe", { body: { costumerId: costumer.costumer_id } });

      const result = response.data as { error?: string };
      if (!response.ok) {
        setSubmitError(
          result.error ?? "2hire-oplysningerne blev gemt, men registrering hos 2hire mislykkedes. Prøv igen.",
        );
        setIsSubmitting(false);
        return;
      }
    } catch {
      setSubmitError(
        "2hire-oplysningerne blev gemt, men kunne ikke kontakte serveren for at fuldføre registreringen. Prøv igen.",
      );
      setIsSubmitting(false);
      return;
    }

    setIsSubmitting(false);
    setPendingAction(null);
    setStep("success");
  };

  /** "Fortryd" during the register step — deletes the just-created costumer via delete-draft-costumer.mts (a narrowly-scoped function, NOT delete-costumer.mts: this costumer was created seconds ago and never blocked/typed-confirmed, so none of that function's preconditions make sense here — see its own header comment). */
  const handleDiscardDraft = async () => {
    if (!costumer) return;

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const response = await callFunction("delete-draft-costumer", { body: { costumerId: costumer.costumer_id } });

      const result = response.data as { error?: string };
      if (!response.ok) {
        setSubmitError(result.error ?? "Kunne ikke fortryde oprettelsen.");
        setIsSubmitting(false);
        return;
      }
    } catch {
      setSubmitError("Kunne ikke kontakte serveren. Prøv igen senere.");
      setIsSubmitting(false);
      return;
    }

    setIsSubmitting(false);
    setPendingAction(null);
    navigate("/costumers", { replace: true });
  };

  const handleConfirm = async () => {
    if (pendingAction === "closeCreate") {
      navigate("/costumers");
      return;
    }
    if (pendingAction === "register") {
      await handleRegister();
      return;
    }
    if (pendingAction === "discardDraft") {
      await handleDiscardDraft();
    }
  };

  /** One stacked text field (label over input) for the create form, with an optional format error under it. */
  const field = (label: string, value: string, onChange: (value: string) => void, type: "text" | "tel" | "email" = "text", formatError?: string | false) => (
    <StackedField label={label}>
      <input type={type} required aria-required="true" value={value} onChange={(e) => onChange(e.target.value)} className={STACKED_INPUT_CLASS} />
      {formatError && <p className="text-xs text-red-700">{formatError}</p>}
    </StackedField>
  );

  /** The sheet's pinned footer, per step: Fortryd · Opret (create), Fortryd · Registrer i 2hire (register), Til kundeliste (success). */
  const footer =
    step === "success" ? (
      <Button pill variant="primary" type="button" onClick={() => navigate("/costumers")} className="w-full">
        Til kundeliste
      </Button>
    ) : step === "register" ? (
      <div className="grid grid-cols-2 gap-[10px]">
        <Button pill type="button" onClick={() => setPendingAction("discardDraft")}>
          Fortryd
        </Button>
        <Button pill variant="primary" type="button" onClick={() => setPendingAction("register")} disabled={!canSubmitRegister}>
          Registrer i 2hire
        </Button>
      </div>
    ) : (
      <div className="grid grid-cols-2 gap-[10px]">
        <Button pill type="button" onClick={() => setPendingAction("closeCreate")} disabled={isSubmitting}>
          Fortryd
        </Button>
        <Button pill variant="primary" type="button" onClick={() => void handleCreate()} disabled={!canSubmitCreate || isSubmitting}>
          {isSubmitting ? "Opretter…" : "Opret"}
        </Button>
      </div>
    );

  return (
    <>
      <PageShell>
        {/* The title follows the step; "* skal udfyldes" sits in the title bar while there are fields to fill (as on the other redesigned forms). */}
        <PageHeader
          title={step === "success" ? "Kunde registreret" : step === "register" ? "Registrer kunde i 2hire" : "Opret kunde"}
          titleAside={
            step === "success" ? <BriefcaseIcon /> : <span className="shrink-0 text-xs whitespace-nowrap text-brand-500 italic">* skal udfyldes</span>
          }
        />

        {/* Redesign 2026-12-24 (Reservationsdetaljer look, matching /costumer-details' edit form): the fields in TileCards on one white sheet, the step's actions pinned in the footer. */}
        <SheetPanel footer={footer}>
          {step === "success" ? (
            <TileCard>
              <p className="text-sm text-brand-900">Den nye kunde er nu registreret i 2hire, og klar til brug.</p>
            </TileCard>
          ) : step === "register" ? (
            <>
              <TileCard>
                <div className="grid grid-cols-2 gap-[10px]">
                  <StackedField label="CVR">
                    <input type="text" readOnly disabled value={costumer?.cvr ?? "—"} className={STACKED_INPUT_CLASS} />
                  </StackedField>
                  <StackedField label="Navn">
                    <input type="text" readOnly disabled value={costumer?.name ?? "—"} className={STACKED_INPUT_CLASS} />
                  </StackedField>
                </div>
              </TileCard>
              <TileCard title="2hire">
                {field("Client ID *", twoHireClientId, setTwoHireClientId)}
                <StackedField label="Client secret *">
                  <input
                    type="password"
                    required
                    aria-required="true"
                    value={twoHireClientSecret}
                    onChange={(e) => setTwoHireClientSecret(e.target.value)}
                    className={STACKED_INPUT_CLASS}
                  />
                </StackedField>
              </TileCard>
              {submitError && <p className="text-sm text-red-700">{submitError}</p>}
            </>
          ) : (
            <>
              <TileCard>
                {/* CVR with the round lookup button (cvr-lookup.mts fills Navn, Vej og husnr. and Postnr. og by), same look as the MotorAPI button on /new-vehicle. */}
                <div className="flex flex-col gap-1">
                  <label htmlFor="costumer-new-cvr" className="text-xs text-brand-500">
                    CVR *
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      id="costumer-new-cvr"
                      type="text"
                      required
                      aria-required="true"
                      value={cvr}
                      onChange={(e) => setCvr(e.target.value)}
                      className={`min-w-0 ${STACKED_INPUT_CLASS}`}
                    />
                    <button
                      type="button"
                      onClick={() => void handleCvrLookup()}
                      disabled={cvrLookupLoading || !/^\d{8}$/.test(stripNumberSpacing(cvr))}
                      aria-label="Slå op i CVR-registret"
                      className="tap-target-44 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-brand-300 text-brand-600 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                    >
                      {cvrLookupLoading ? (
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-3 w-3 animate-spin">
                          <path d="M21 12a9 9 0 1 1-9-9" />
                        </svg>
                      ) : (
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3">
                          <circle cx="11" cy="11" r="7" />
                          <path d="m21 21-4.3-4.3" />
                        </svg>
                      )}
                    </button>
                  </div>
                  {cvrFormatInvalid && <p className="text-xs text-red-700">Et CVR-nummer har 8 cifre.</p>}
                  {cvrLookupError && <p className="text-xs text-red-700">{cvrLookupError}</p>}
                </div>
                {field("Navn *", name, setName)}
                {field("Vej og husnr. *", street, setStreet)}
                <div className="grid grid-cols-2 gap-[10px]">
                  {field("Postnr. og by *", postalCity, setPostalCity)}
                  {field("Land *", country, setCountry)}
                </div>
                {field("Kontaktperson *", contactPerson, setContactPerson)}
                <div className="grid grid-cols-2 gap-[10px]">
                  {field("Telefon *", phone, setPhone, "tel", phoneFormatInvalid && "Ugyldigt telefonnummer.")}
                  {field("E-mail *", email, setEmail, "email", emailFormatInvalid && "Ugyldig e-mailadresse.")}
                </div>
              </TileCard>
              {submitError && !pendingAction && <p className="text-sm text-red-700">{submitError}</p>}
            </>
          )}
        </SheetPanel>
      </PageShell>

      {pendingAction && (
        <ConfirmDialog
          message={
            pendingAction === "register"
              ? "Er du sikker på, at kunden er oprettet i 2hire, og de indtastede oplysninger er korrekte?"
              : pendingAction === "discardDraft"
                ? `Er du sikker på, at du vil fortryde? Kunden "${costumer?.name ?? ""}" er endnu ikke færdigregistreret i 2hire og bliver slettet permanent.`
                : "Er du sikker på, at du vil lukke uden at gemme?"
          }
          error={submitError}
          onCancel={() => setPendingAction(null)}
          onConfirm={() => void handleConfirm()}
          isPending={isSubmitting}
          confirmPendingLabel={pendingAction === "discardDraft" ? "Sletter…" : pendingAction === "register" ? "Registrerer…" : "Vent…"}
        />
      )}
    </>
  );
}
