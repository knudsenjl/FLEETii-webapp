import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { STACKED_INPUT_CLASS } from "../lib/formStyles";
import { isSysadm as isSysadmRole } from "../lib/roles";
import { PageHeader } from "../components/PageHeader";
import { Button } from "../components/Button";
import { FieldInfoButton } from "../components/FieldInfoButton";
import { PageShell } from "../components/PageShell";
import { SheetPanel } from "../components/SheetPanel";
import { StackedField, TileCard } from "../components/TileCard";
import { DetailRow } from "../components/DetailRow";
import { CarIcon } from "../components/LineIcons";
import { Modal } from "../components/Modal";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useIdentSettings } from "../hooks/useIdentSettings";
import { supabase } from "../lib/supabase";
import { DRIVMIDDEL_OPTIONS } from "../lib/bookings";
import { motorApiDrivmiddel, motorApiVehicleField } from "../lib/motorApi";
import { EMAIL_PATTERN, PHONE_PATTERN } from "../lib/validation";
import { stripNumberSpacing } from "../lib/textNormalization";
import { fetchDepartmentOptions, type DepartmentOption } from "../lib/departments";
import { callFunction } from "../lib/callFunction";
import { useMotorApiLookup } from "../hooks/useMotorApiLookup";
import { MotorApiLookupButton } from "../components/MotorApiLookupButton";

/**
 * Admin "Opret køretøj" page ("/new-vehicle"): rather than creating the
 * vehicle directly (FLEETii doesn't have a device-provisioning API), this
 * form emails the request to FLEETii staff via the send-vehicle-request
 * Netlify Function (which itself requires the caller to be a logged-in
 * admin — see netlify/functions/_shared/serverAuth.ts), who create the
 * vehicle and arrange device installation manually.
 *
 * A sysadm has no costumer/department of their own — for them,
 * selectedCostumerId comes straight from the global header's own
 * costumerId (useAuth() — see "Data Filter", PageHeader.tsx), shown as a
 * read-only "Kunde" row rather than a picker; reaching this page with the
 * header fully unscoped ("Alle") redirects to "/admin". Afdeling stays a
 * real picker underneath that fixed Kunde, since which department within
 * the costumer this request is for is still a genuine choice.
 */
export function NewVehiclePage() {
  const { afdeling, afdelingId, costumerId, costumerName, profile } = useAuth();
  const navigate = useNavigate();
  /** A sysadm has no costumer/department of their own (platform-wide role) — see this component's own doc comment for why selectedCostumerId comes from the header rather than a picker. */
  const isSysadm = isSysadmRole(profile?.role);
  const selectedCostumerId = isSysadm ? (costumerId ?? "") : "";
  const [selectedDepartmentId, setSelectedDepartmentId] = useState("");
  const [departmentOptions, setDepartmentOptions] = useState<DepartmentOption[]>([]);
  /** Whichever department's "Køretøj-ID:" gate applies — the sysadm's own pick when relevant, otherwise the viewing admin's own fixed afdelingId (unchanged from before this page had a picker at all). */
  const identGateDepartmentId = isSysadm ? selectedDepartmentId || null : afdelingId;
  /** Whether identGateDepartmentId's department uses Køretøj-ID: the field is editable, otherwise greyed and locked (see useIdentSettings' own doc comment). */
  const { useVehicleIdent } = useIdentSettings(identGateDepartmentId);

  /** Redirects back to "/admin" if a sysadm reaches this page with the header fully unscoped (no costumerId — "Alle") — see this component's own doc comment. A regular admin always has their own costumerId/afdelingId regardless, so this never fires for them. */
  useEffect(() => {
    if (isSysadm && !selectedCostumerId) {
      navigate("/admin", { replace: true });
    }
  }, [isSysadm, selectedCostumerId, navigate]);

  /** Loads the departments under the target Kunde — sysadm only, mirrors UserDetailsPage.tsx's identical effect. */
  useEffect(() => {
    if (!isSysadm) return;
    setSelectedDepartmentId("");
    if (!selectedCostumerId) {
      setDepartmentOptions([]);
      return;
    }

    let cancelled = false;
    void fetchDepartmentOptions(selectedCostumerId).then((options) => {
      if (!cancelled) setDepartmentOptions(options);
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSysadm, selectedCostumerId]);

  // A costumer with only one department has no real choice to make — force
  // it and lock the field, same as UserDetailsPage.tsx's identical case.
  useEffect(() => {
    if (departmentOptions.length === 1) {
      setSelectedDepartmentId(departmentOptions[0].department_id);
    }
  }, [departmentOptions]);
  /** Company-wide "Køretøj-ID" identifier — optional (unlike Nummerplade, not required to send), see costumer_orders_add_vehicle_ident.sql. Carried straight onto the created vehicle_profiles row once FLEETii fulfils the request (2hire-register-vehicle.mts), so it doesn't have to be re-entered later. */
  const [vehicleIdent, setVehicleIdent] = useState("");
  /** Parking spot — optional free text, see costumer_orders_add_parking.sql. Carried straight onto the created vehicle_profiles row once FLEETii fulfils the request, same as vehicleIdent above. */
  const [parking, setParking] = useState("");
  const [nummerplade, setNummerplade] = useState("");
  const [brand, setBrand] = useState("");
  const [maerke, setMaerke] = useState("");
  const [aargang, setAargang] = useState("");
  /** costumer_orders.drivmiddel — left blank until explicitly chosen (or filled by the MotorAPI lookup below); an empty submission falls back to the column's own "Benzin" default server-side (see send-vehicle-request.mts), so leaving it unset here doesn't lose that default, it just avoids silently pre-selecting it for every request. */
  const [drivmiddel, setDrivmiddel] = useState("");
  /** Whether a NEW FLEETii device needs to be installed — unticked when the vehicle already has one (an existing IoT device moved from elsewhere, or pre-installed), in which case fleetiiDeviceId identifies it instead. */
  const [needsFleetiiDevice, setNeedsFleetiiDevice] = useState(true);
  const [fleetiiDeviceId, setFleetiiDeviceId] = useState("");
  const [kontaktperson, setKontaktperson] = useState("");
  const [kontaktemail, setKontaktemail] = useState("");
  const [kontaktnummer, setKontaktnummer] = useState("");
  /** Free-text note to FLEETii re. the vehicle/installation — optional, see costumer_orders_add_comment.sql. Surfaced in the request email (send-vehicle-request.mts), not carried onto vehicle_profiles (unlike vehicleIdent/parking above — there's no equivalent column there). */
  const [comment, setComment] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  /** Whether the "Dette køretøj er allerede registreret i FLEETii" popup (see handleSend's own duplicate-plate check below) is open — a plain alert, not a ConfirmDialog, since there's nothing to confirm: the send is already blocked, this just tells the admin why. */
  const [duplicatePlateOpen, setDuplicatePlateOpen] = useState(false);
  /** Which (if either) of the FLEETii-device "?" info popovers is open — mirrors UserDetailsPage.tsx's own Afdeling(er)/Hjemmeafdeling popover pattern. */
  const [openInfoPopover, setOpenInfoPopover] = useState<"device" | "deviceId" | null>(null);
  /** The FLEETii device card is folded away until "Vis FLEETii device info" is pressed (user request 2026-12-23: saves vertical space; the default, "skal installeres", fits most orders). It stays mounted, so its answers survive folding and are sent. */
  const [showDevice, setShowDevice] = useState(false);
  /** The comments card is folded away the same way, behind "Kommentarer" (user request 2026-12-23). */
  const [showComments, setShowComments] = useState(false);
  /** The contact card (pre-filled from the profile) is folded away the same way, behind "Kontakt" (user request 2026-12-23). */
  const [showContact, setShowContact] = useState(false);
  /** The contact card's wrapper: scrolled into view when unfolded. */
  const contactRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (showContact) contactRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [showContact]);
  /** "Send bestilling til FLEETii" first opens a confirmation with what happens next and FLEETii's direct contact details (user request 2026-12-23); "Afsend" there sends. */
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  /** The comments card's wrapper: scrolled into view when unfolded. */
  const commentsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (showComments) commentsRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [showComments]);
  /** The device card's wrapper: scrolled into view when unfolded. */
  const deviceRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (showDevice) deviceRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [showDevice]);

  /** Pre-fills Kontaktperson/Kontakt e-mail/Kontakt tlf. from the logged-in user's own profile once it's loaded (profile is null until AuthContext's async fetch resolves) — seeded once via this ref rather than on every profile change, so it doesn't clobber anything the user has already typed/edited (e.g. after a "Data Filter" refresh). */
  const contactSeededRef = useRef(false);
  useEffect(() => {
    if (contactSeededRef.current || !profile) return;
    contactSeededRef.current = true;
    setKontaktperson(profile.full_name ?? "");
    setKontaktemail(profile.email ?? "");
    setKontaktnummer(profile.phone ?? "");
    // The contact card is folded by default; open it when the profile leaves a required field empty or badly formatted, so it's clear why Send is greyed out.
    const email = (profile.email ?? "").trim();
    const phone = (profile.phone ?? "").trim();
    if (!profile.full_name?.trim() || !EMAIL_PATTERN.test(email) || !PHONE_PATTERN.test(phone)) setShowContact(true);
  }, [profile]);

  /** MotorAPI lookup (see motorapi-vehicle-lookup.mts) for the Nummerplade row's lookup button (state/fetch/popup in useMotorApiLookup + MotorApiLookupButton) — same button/icon and { data } | { error } JSON popup as VehicleCreatePage.tsx's own identical Køretøj-row button. Unlike that page (a fixed, already-saved order's plate), nummerplade here is still being typed, so no "fetch once and cache forever" guard — see handleOpenMotorApiPopup below. */
  const motorApi = useMotorApiLookup();

  /** Fills Brand/Mærke/Årgang/Drivmiddel from a just-loaded MotorAPI result — same field mapping/priority as VehicleCreatePage.tsx's own identical autofillFromMotorApi, just against this page's own plain useState setters (these are simple typed-in fields here, not persisted per-keystroke the way that page's order fields are). Only overwrites a field MotorAPI actually has a value for. */
  const autofillFromMotorApi = (result: unknown) => {
    const brandValue = motorApiVehicleField(result, ["make"]);
    if (brandValue) setBrand(brandValue);

    const modelValue =
      [motorApiVehicleField(result, ["model"]), motorApiVehicleField(result, ["variant"])].filter(Boolean).join(" ") || null;
    if (modelValue) setMaerke(modelValue);

    const modelYearValue = motorApiVehicleField(result, ["model_year"]);
    if (modelYearValue) setAargang(modelYearValue);

    const drivmiddelValue = motorApiDrivmiddel(result);
    if (drivmiddelValue) setDrivmiddel(drivmiddelValue);
  };

  /** Opens the MotorAPI popup and fetches fresh data for whatever's currently typed into Nummerplade, autofilling Brand/Mærke/Årgang/Drivmiddel from it. Always fetches fresh on open (no cache, unlike VehicleCreatePage.tsx's ensureMotorApiDataLoaded) — nummerplade can still change here, and a stale cached result for a since-edited plate would silently autofill the wrong vehicle's data. A re-click while already open just closes it. */
  const handleOpenMotorApiPopup = () => {
    const opening = !motorApi.open;
    motorApi.setOpen(opening);
    if (!opening || !stripNumberSpacing(nummerplade)) return;
    motorApi.load(nummerplade, autofillFromMotorApi);
  };

  const emailFormatInvalid = kontaktemail.trim().length > 0 && !EMAIL_PATTERN.test(kontaktemail.trim());
  // PHONE_PATTERN validates spaces/dashes/parens as part of the format
  // itself (see its own comment) — tested against the trimmed value, not
  // the whitespace-stripped one.
  const phoneFormatInvalid = kontaktnummer.trim().length > 0 && !PHONE_PATTERN.test(kontaktnummer.trim());

  const canSend =
    nummerplade.trim().length > 0 &&
    (needsFleetiiDevice || fleetiiDeviceId.trim().length > 0) &&
    kontaktperson.trim().length > 0 &&
    EMAIL_PATTERN.test(kontaktemail.trim()) &&
    PHONE_PATTERN.test(kontaktnummer.trim()) &&
    // A sysadm has no viewer-own costumer/department to fall back to
    // — both picks are required before the request means anything (see the
    // Kunde/Afdeling rows below).
    (!isSysadm || (selectedCostumerId.length > 0 && selectedDepartmentId.length > 0)) &&
    !isSending;

  /** Posts the vehicle-request form to send-vehicle-request, authenticated with the current session's access token. Shows a server-supplied error message (or a generic connection-failure one) inline on failure. First checks vehicle_profiles for a vehicle already registered under this Nummerplade (RLS-scoped to the caller's own costumer, or every costumer for a sysadm — see vehicle_profiles_signals_departments_scope_costumer.sql) — a typo'd plate re-submitted as a "new" vehicle would otherwise silently create a duplicate order for an already-provisioned vehicle. Compared with stripNumberSpacing+uppercase on both sides, since a plate can be typed/stored with different spacing/casing. */
  const handleSend = async () => {
    setIsSending(true);
    setSendError(null);
    setSent(false);

    const normalizedPlate = stripNumberSpacing(nummerplade).toUpperCase();
    const { data: existingVehicles, error: duplicateCheckError } = await supabase
      .from("vehicle_profiles")
      .select("number_plate")
      .not("number_plate", "is", null);

    if (duplicateCheckError) {
      setSendError(duplicateCheckError.message);
      setIsSending(false);
      return;
    }

    const isDuplicatePlate = (existingVehicles ?? []).some(
      (vehicle) => stripNumberSpacing(vehicle.number_plate ?? "").toUpperCase() === normalizedPlate,
    );
    if (isDuplicatePlate) {
      setIsSending(false);
      setDuplicatePlateOpen(true);
      return;
    }

    try {
      const response = await callFunction("send-vehicle-request", {
        body: {
          afdeling: isSysadm
            ? (departmentOptions.find((d) => d.department_id === selectedDepartmentId)?.name ?? null)
            : afdeling,
          // Only meaningful (and only trusted server-side) for a FLEETii
          // admin — see send-vehicle-request.mts's own resolution of this,
          // which re-derives costumer_id/department_id from THIS id rather
          // than trusting afdeling's display name for anything but the
          // email text.
          departmentId: isSysadm ? selectedDepartmentId : null,
          vehicleIdent: vehicleIdent.trim() || null,
          parking: parking.trim() || null,
          comment: comment.trim() || null,
          nummerplade,
          brand,
          maerke,
          aargang,
          drivmiddel,
          needsFleetiiDevice,
          fleetiiDeviceId: needsFleetiiDevice ? null : fleetiiDeviceId,
          kontaktperson,
          kontaktemail,
          kontaktnummer,
        },
      });

      const result = response.data as { ok?: boolean; error?: string };

      if (!response.ok) {
        setSendError(result.error ?? "Kunne ikke sende bestillingen.");
        setIsSending(false);
        return;
      }
    } catch {
      setSendError("Kunne ikke kontakte serveren. Prøv igen senere.");
      setIsSending(false);
      return;
    }

    setIsSending(false);
    setSent(true);
  };

  return (
    <>
      <PageShell>
        {/* "* skal udfyldes" and the car icon in the title bar, like /edit-vehicle (user request 2026-12-23). */}
        <PageHeader
          title="Opret køretøj"
          titleAside={
            <span className="flex shrink-0 items-center gap-2 text-brand-500">
              <span className="text-xs whitespace-nowrap italic">* skal udfyldes</span>
              <CarIcon className="h-[22px] w-[22px]" />
            </span>
          }
        />

        {/* Reservationsdetaljer look (user request 2026-12-23), laid out like /edit-vehicle: where the car belongs, the car, the contact person, the installation; the FLEETii contact note last; "Send bestilling" pinned at the bottom. */}
        <SheetPanel
          footer={
            sent ? (
              <p className="flex min-h-11 items-center justify-center rounded-full bg-accent-50 text-sm font-semibold text-accent-700">Bestillingen er sendt</p>
            ) : (
              <Button
                pill
                variant="primary"
                type="button"
                disabled={!canSend}
                onClick={() => {
                  setSendError(null);
                  setConfirmSendOpen(true);
                }}
                className="w-full"
              >
                {isSending ? "Sender…" : "Send bestilling til FLEETii"}
              </Button>
            )
          }
        >
          {/* The order's main card. Where the car belongs first — sysadm: the Kunde from the header (read-only, see this component's doc comment) and a required Afdeling select; admin: their own active department, read-only. P-plads beside it. */}
          <TileCard>
            {isSysadm && <DetailRow label="Kunde">{costumerName ?? "—"}</DetailRow>}
            <div className="grid grid-cols-2 gap-[10px]">
              {isSysadm ? (
                <StackedField label="Afdeling *">
                  <select
                    required
                    aria-required="true"
                    disabled={departmentOptions.length <= 1}
                    value={selectedDepartmentId}
                    onChange={(e) => setSelectedDepartmentId(e.target.value)}
                    className={STACKED_INPUT_CLASS}
                  >
                    <option value="">{selectedCostumerId ? "Vælg afdeling" : "Vælg kunde først"}</option>
                    {departmentOptions.map((department) => (
                      <option key={department.department_id} value={department.department_id}>
                        {department.name}
                      </option>
                    ))}
                  </select>
                </StackedField>
              ) : (
                <StackedField label="Afdeling">
                  <input type="text" readOnly disabled value={afdeling ?? "—"} className={STACKED_INPUT_CLASS} />
                </StackedField>
              )}
              <StackedField label="P-plads">
                <input type="text" value={parking} onChange={(e) => setParking(e.target.value)} placeholder="Valgfri" className={STACKED_INPUT_CLASS} />
              </StackedField>
            </div>
            {/* The car: short fields two to a row (as /edit-vehicle), in the same card as Afdeling/P-plads (user request 2026-12-23: one card instead of two saves vertical space). Køretøj-ID is always shown, greyed and locked when the department doesn't use it. */}
            <div className="grid grid-cols-2 gap-[10px]">
              <div className="flex flex-col gap-1">
                <label htmlFor="new-vehicle-plate" className="text-xs text-brand-500">
                  Nummerplade *
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="new-vehicle-plate"
                    type="text"
                    required
                    aria-required="true"
                    value={nummerplade}
                    onChange={(e) => setNummerplade(e.target.value)}
                    className={`min-w-0 ${STACKED_INPUT_CLASS}`}
                  />
                  {/* Same lookup-button look/behavior as VehicleCreatePage.tsx's own Køretøj-row button (magnifying glass, spinner while in flight, JSON popup) — see handleOpenMotorApiPopup/autofillFromMotorApi above for why this one always fetches fresh instead of caching. */}
                  <MotorApiLookupButton
                    lookup={motorApi}
                    onClick={handleOpenMotorApiPopup}
                    disabled={motorApi.loading || !nummerplade.trim()}
                    ariaLabel="Slå nummerplade op i MotorAPI og udfyld Brand/Mærke/Årgang/Drivmiddel"
                  />
                </div>
              </div>
              <StackedField label="Køretøj-ID">
                <input
                  type="text"
                  readOnly={!useVehicleIdent}
                  disabled={!useVehicleIdent}
                  value={useVehicleIdent ? vehicleIdent : ""}
                  onChange={(e) => setVehicleIdent(e.target.value)}
                  placeholder={useVehicleIdent ? "Valgfri" : "Anvendes ikke"}
                  aria-label={useVehicleIdent ? "Køretøj-ID, valgfri — nummerpladen bruges hvis tom" : "Køretøj-ID: afdelingen anvender ikke Køretøj-ID"}
                  className={STACKED_INPUT_CLASS}
                />
              </StackedField>
              <StackedField label="Mærke">
                <input type="text" value={brand} onChange={(e) => setBrand(e.target.value)} className={STACKED_INPUT_CLASS} />
              </StackedField>
              <StackedField label="Model">
                <input type="text" value={maerke} onChange={(e) => setMaerke(e.target.value)} className={STACKED_INPUT_CLASS} />
              </StackedField>
              <StackedField label="Årgang">
                <input type="text" value={aargang} onChange={(e) => setAargang(e.target.value)} className={STACKED_INPUT_CLASS} />
              </StackedField>
              <StackedField label="Drivmiddel">
                <select value={drivmiddel} onChange={(e) => setDrivmiddel(e.target.value)} className={STACKED_INPUT_CLASS}>
                  <option value="">Vælg</option>
                  {DRIVMIDDEL_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </StackedField>
            </div>
            {/* The three fold buttons in one row (user request 2026-12-23: saves vertical space). Short fixed labels; an open card's button is highlighted instead of renamed. */}
            <div className="grid grid-cols-3 gap-[10px]">
              {(
                [
                  ["Kontakt", showContact, setShowContact],
                  ["FLEETii device", showDevice, setShowDevice],
                  ["Kommentarer", showComments, setShowComments],
                ] as const
              ).map(([label, shown, setShown]) => (
                <Button
                  key={label}
                  pill
                  type="button"
                  onClick={() => setShown((open) => !open)}
                  aria-expanded={shown}
                  className={`px-1 ${shown ? "!border-accent-500 !bg-accent-50 !text-accent-700" : ""}`}
                >
                  {label}
                </Button>
              ))}
            </div>
          </TileCard>

          {/* Who FLEETii contacts about the installation: pre-filled from the logged-in user's profile, so folded away behind "Kontakt" (opened by itself when the profile leaves a field empty, see the seeding effect). Kept while folded, and sent. */}
          <div ref={contactRef} className={showContact ? "" : "hidden"}>
            <TileCard>
              <div className="grid grid-cols-2 gap-[10px]">
                <StackedField label="Kontaktperson *">
                  <input type="text" required aria-required="true" value={kontaktperson} onChange={(e) => setKontaktperson(e.target.value)} className={STACKED_INPUT_CLASS} />
                </StackedField>
                <StackedField label="Kontakt tlf. *">
                  <input type="tel" required aria-required="true" value={kontaktnummer} onChange={(e) => setKontaktnummer(e.target.value)} className={STACKED_INPUT_CLASS} />
                </StackedField>
              </div>
              {phoneFormatInvalid && <p className="text-xs text-red-700">Ugyldigt telefonnummer.</p>}
              <StackedField label="Kontakt e-mail *">
                <input type="email" required aria-required="true" value={kontaktemail} onChange={(e) => setKontaktemail(e.target.value)} className={STACKED_INPUT_CLASS} />
              </StackedField>
              {emailFormatInvalid && <p className="text-xs text-red-700">Ugyldig e-mailadresse.</p>}
            </TileCard>
          </div>

          {/* The FLEETii device, folded away behind the "FLEETii device" button: whether a device must be fitted (row like the ID rows on /department-settings: label and "?" left, checkbox right), and the existing device's id when not. */}
          <div ref={deviceRef} className={showDevice ? "" : "hidden"}>
            <TileCard>
              <div className="relative flex min-h-7 items-center justify-between gap-2">
                <div className="relative flex min-w-0 items-center gap-1">
                  <label htmlFor="needs-fleetii-device" className="min-w-0 text-sm text-brand-900">
                    FLEETii device skal installeres
                  </label>
                  <FieldInfoButton
                    open={openInfoPopover === "device"}
                    onToggle={() => setOpenInfoPopover((key) => (key === "device" ? null : "device"))}
                    message="Hvis der ikke er et FLEETii device installeret i køretøjet, skal du tikke denne af"
                    align="right"
                  />
                </div>
                <input
                  id="needs-fleetii-device"
                  type="checkbox"
                  checked={needsFleetiiDevice}
                  onChange={(e) => setNeedsFleetiiDevice(e.target.checked)}
                  className="h-4 w-4 shrink-0 rounded border-brand-300 text-brand-600 focus:ring-accent-500"
                />
              </div>
              {!needsFleetiiDevice && (
                <div className="flex flex-col gap-1">
                  {/* relative: anchors the "?" pop-up to this label row. */}
                  <div className="relative flex items-center justify-between gap-2">
                    <label htmlFor="fleetii-device-id" className="text-xs text-brand-500">
                      FLEETii device id *
                    </label>
                    <FieldInfoButton
                      open={openInfoPopover === "deviceId"}
                      onToggle={() => setOpenInfoPopover((key) => (key === "deviceId" ? null : "deviceId"))}
                      message="Angiv id-nummeret på det eksisterende IoT device i køretøjet"
                      align="right"
                    />
                  </div>
                  <input
                    id="fleetii-device-id"
                    type="text"
                    required
                    aria-required="true"
                    value={fleetiiDeviceId}
                    onChange={(e) => setFleetiiDeviceId(e.target.value)}
                    className={STACKED_INPUT_CLASS}
                  />
                </div>
              )}
            </TileCard>
          </div>


          {/* Free-text comments for FLEETii, folded away behind the "Kommentarer" button (no label: the button says what it is). Kept while folded, and sent. */}
          <div ref={commentsRef} className={showComments ? "" : "hidden"}>
            <TileCard>
              <textarea
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                aria-label="Kommentarer vedr. bestillingen"
                placeholder="Evt. kommentarer til FLEETii vedr. køretøjet eller installationen."
                className={`${STACKED_INPUT_CLASS} resize-none py-2 placeholder:text-brand-400`}
              />
            </TileCard>
          </div>


          {sendError && <p className="text-sm text-red-700">{sendError}</p>}

        </SheetPanel>
      </PageShell>

      {/* The send confirmation: what happens next, FLEETii's direct contact details, Fortryd · Afsend. Stays open while sending (Afsend shows "Sender…"); closes once the send is done, so an error (or the duplicate-plate warning) shows on the page. */}
      {confirmSendOpen && (
        <ConfirmDialog
          message={
            <div className="flex flex-col gap-3 text-left">
              <p className="text-sm text-brand-800">
                Når du sender bestillingen, får FLEETii besked og opretter køretøjet. FLEETii kontakter dig om evt. installation af FLEETii device. Du er også velkommen til at kontakte FLEETii direkte:
              </p>
              <div className="flex flex-col gap-2">
                <DetailRow label="Telefon">
                  <a href="tel:+4570608689" className="underline-offset-2 hover:underline">
                    +45 70 60 86 89
                  </a>
                </DetailRow>
                <DetailRow label="E-mail">
                  <a href="mailto:info@fleetii.dk" className="underline-offset-2 hover:underline">
                    info@fleetii.dk
                  </a>
                </DetailRow>
              </div>
            </div>
          }
          cancelLabel="Fortryd"
          confirmLabel="Afsend"
          confirmPendingLabel="Sender…"
          isPending={isSending}
          onCancel={() => setConfirmSendOpen(false)}
          onConfirm={() => {
            void handleSend().then(() => setConfirmSendOpen(false));
          }}
        />
      )}

      {duplicatePlateOpen && (
        <Modal>
          <p className="text-sm font-semibold text-red-700">Dette køretøj er allerede registreret i FLEETii - check om nummerpladen er angivet korrekt</p>
          <Button pill type="button" onClick={() => setDuplicatePlateOpen(false)} className="mt-4 w-full">
            OK
          </Button>
        </Modal>
      )}
    </>
  );
}
