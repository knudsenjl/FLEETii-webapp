// The drop-in guest's page ("/gaest#‹token›", PUBLIC — no login): what the
// "Åbn køretøjet" button in the guest's email opens (see
// netlify/functions/_shared/guestAccess.ts's buildGuestEmailHtml). Since
// 2026-12-23 it has BookingDetailsPage's phone layout (user request): the
// logo, an "Afdeling: Kunde/Afdeling" line and a "Din reservation" title bar
// (drawn here, since PageHeader needs a login), a 200 px map area (the map
// while the link is active, otherwise a grey placeholder saying why), then
// the white panel with the vehicle (its "Køretøj" identification in bold,
// the model below), the time card (Anvendelse, times, progress), the "Husk
// at låse" reminder, and Lås / Lås op pinned at the bottom (two buttons, no
// lock status, per the UI rules) — minus everything that needs an account
// (department choice, Afslut/Rediger/Slet). Before the reservation starts the
// buttons are shown but greyed out, and they switch on by themselves at the
// start time (see the refresh-at-boundary effect below).
//
// The token lives in the URL fragment, which browsers never send to a
// server; this page reads it and POSTs it to guest-booking-status.mts /
// guest-vehicle-lock.mts, which do ALL the authorization (link window,
// revocation, the same Lås/Lås op rules as a regular user, rate limit). The
// button state here is only a mirror of what the server just said. Kept in
// the address bar on purpose so the guest can reload or bookmark the page
// for the whole reservation.
import { useCallback, useEffect, useRef, useState } from "react";
import { FleetiiLogo } from "../components/FleetiiLogo";
import { PageShell } from "../components/PageShell";
import { VehicleLockButtons } from "../components/VehicleLockButtons";
import { BookingTimeCard } from "../components/BookingTimeCard";
import { ClockIcon } from "../components/LineIcons";
import { bookingTimeCardModel } from "../lib/bookingTimeCard";
import { useNow } from "../hooks/useNow";
import { InfoCard } from "../components/InfoCard";
import { LeafletMap } from "../components/LeafletMap";
import { MapOverlayMessage } from "../components/MapOverlayMessage";
import { useTimedFlag } from "../hooks/useTimedFlag";
import { splitIsoDateTime } from "../lib/bookings";
import { formatDanishClock, toUtcMs } from "../lib/time";
import { callFunction } from "../lib/callFunction";
import { ScrollArea } from "../components/ScrollArea";

/** guest-booking-status.mts's response — see that function for each field. */
type GuestStatus = {
  access: "active" | "not_yet" | "expired" | "revoked";
  /** The vehicle's identification as VehicleDetailsPage.tsx's "Køretøj:" row shows it ("Køretøj-ID / Nummerplade", or just the plate). */
  vehicleIdentLabel: string;
  costumerName: string | null;
  departmentName: string | null;
  /** The vehicle's last GPS fix — only while access is active, null without one. */
  position: { lat: number; lng: number; updatedAt: string | null } | null;
  vehicleLabel: string;
  brand: string | null;
  model: string | null;
  plate: string | null;
  usage: string | null;
  start: string;
  end: string | null;
  accessFrom: string | null;
  accessUntil: string | null;
  serverNow: string;
  /** The vehicle's connection while access is active (online null = it never reported), else null. */
  connection: { online: boolean | null; updatedAt: string | null; offlineSince: string | null } | null;
  lock: { lockEnabled: boolean; unlockEnabled: boolean } | null;
  locked: boolean | null;
};

/** How far ahead the refresh-at-boundary effect schedules an exact refresh; see that effect. */
const BOUNDARY_REFRESH_HORIZON_MS = 60 * 60_000;

/** Fallback map center when the vehicle has no GPS fix — same as BookingPage.tsx. */
const DENMARK_CENTER = { lat: 56.2639, lng: 9.5018 };

/** How often the page re-asks the server while open: keeps the button state current as the booking starts/ends. Well inside guestAccess.ts's rate limit (60 uses / 10 min). */
const REFRESH_MS = 30_000;

/** POSTs `body` to a guest Function; returns the parsed JSON or throws with the server's Danish error. (callFunction adds a login token only if the visitor happens to be logged in — the guest endpoints authenticate by the link token and ignore it.) */
async function postGuest<T>(fn: string, body: unknown): Promise<T> {
  const response = await callFunction<T>(fn, { body });
  if (!response.ok) throw new Error(response.data.error ?? "Der opstod en fejl. Prøv igen om lidt.");
  return response.data as T;
}

/** "dd.mm.yyyy HH:mm" for the not-yet/expired messages. */
function fullDateTime(iso: string): string {
  const { date, time } = splitIsoDateTime(iso);
  return `${date} kl. ${time}`;
}

export function GuestDrivePage() {
  const [token] = useState(() => window.location.hash.replace(/^#/, ""));
  const [status, setStatus] = useState<GuestStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const { activeKey: confirmationKey, trigger: triggerConfirmation } = useTimedFlag(4000);

  const refresh = useCallback(async () => {
    if (!token) {
      setLoadError("Linket er ugyldigt eller udløbet.");
      return;
    }
    try {
      setStatus(await postGuest<GuestStatus>("guest-booking-status", { token }));
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Der opstod en fejl.");
    }
  }, [token]);

  // Initial load, a slow refresh while open, and an immediate one whenever
  // the guest returns to the tab (phones suspend timers in the background).
  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => void refresh(), REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  // Refresh exactly when something changes on its own clock — the link
  // opening (start -15 min) and the reservation starting (the lock control
  // switching on) — instead of waiting up to REFRESH_MS for the next poll.
  // Measured against the server's clock (serverNow), not the phone's.
  useEffect(() => {
    if (!status) return;
    const skewMs = toUtcMs(status.serverNow) - Date.now();
    const serverNowMs = Date.now() + skewMs;
    const delays = [status.accessFrom, status.start]
      .filter((iso): iso is string => Boolean(iso))
      .map((iso) => toUtcMs(iso) - serverNowMs)
      // Only boundaries within the next hour: the 30 s poll covers anything
      // later anyway, and a delay beyond setTimeout's ~24.8-day maximum
      // overflows and fires IMMEDIATELY — which re-renders, re-runs this
      // effect and loops straight into the server's rate limit.
      .filter((delay) => delay > 0 && delay <= BOUNDARY_REFRESH_HORIZON_MS);
    if (delays.length === 0) return;
    const timer = window.setTimeout(() => void refresh(), Math.min(...delays) + 1000);
    return () => window.clearTimeout(timer);
  }, [status, refresh]);

  /** The map's initial center — the first position seen, kept stable so later GPS updates only move the marker (followMarker) instead of rebuilding the map. */
  const mapCenter = useRef<{ lat: number; lng: number } | null>(null);
  if (status?.position && !mapCenter.current) mapCenter.current = { lat: status.position.lat, lng: status.position.lng };

  /** Which lock command is in flight ("Låser…"/"Låser op…" on that button; both ignore taps meanwhile). */
  const [lockBusy, setLockBusy] = useState<"lock" | "unlock" | null>(null);
  /** Sends Lås (true) or Lås op (false); the server decides whether it's allowed (see the file comment). */
  const sendLock = async (nextLocked: boolean) => {
    setLockBusy(nextLocked ? "lock" : "unlock");
    setActionError(null);
    try {
      await postGuest("guest-vehicle-lock", { token, locked: nextLocked });
      triggerConfirmation(nextLocked ? "locked" : "unlocked");
      await refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Der opstod en fejl.");
      void refresh();
    } finally {
      setLockBusy(null);
    }
  };

  /** The current time, for the time card's progress and "… tilbage" caption. */
  const nowIso = useNow();

  /** Shown while the vehicle is offline (or never reported): since when, and how old the map position is. */
  const connection = status?.access === "active" ? status.connection : null;
  const offlineMessage = (() => {
    if (!connection || connection.online === true) return null;
    const since = connection.offlineSince ?? connection.updatedAt;
    const head = connection.online === null
      ? "Køretøjet har aldrig meldt sig online."
      : since
        ? `Køretøjet er offline siden ${formatDanishClock(since, nowIso)}.`
        : "Køretøjet er offline.";
    const positionAge = status?.position?.updatedAt ? ` Positionen på kortet er fra ${formatDanishClock(status.position.updatedAt, nowIso)}.` : "";
    return `${head}${positionAge}`;
  })();
  const vehicleTitle = status ? [status.brand, status.model].filter(Boolean).join(" ") || status.vehicleLabel : "";
  /** "Kunde/Afdeling", same slash style as PageHeader's "Afdeling: Kunde/Afdeling" line. */
  const scopeLine = status ? [status.costumerName, status.departmentName].filter(Boolean).join("/") : "";
  /** Lås/Lås op are shown before start too (greyed out), so the guest sees what they'll use; only a revoked/expired link hides them. */
  const showLockButtons = status?.access === "active" || status?.access === "not_yet";
  const lockButtonsDisabled = !status?.lock || (!status.lock.lockEnabled && !status.lock.unlockEnabled);
  const lockConfirmationMessage =
    confirmationKey === "unlocked" ? "Køretøjet er nu låst op. God tur" : confirmationKey === "locked" ? "Køretøjet er nu låst" : null;

  /** The 200 px area on top: the map while the link is active, otherwise a grey placeholder saying why (same look as BookingDetailsPage's closed-map placeholder). */
  const mapArea = !status ? (
    <div className="absolute inset-0 bg-[#e9edf1]" />
  ) : status.access === "active" ? (
    <>
      <LeafletMap
        lat={mapCenter.current?.lat ?? DENMARK_CENTER.lat}
        lng={mapCenter.current?.lng ?? DENMARK_CENTER.lng}
        zoom={mapCenter.current ? 16 : 7}
        markerLat={status.position?.lat ?? DENMARK_CENTER.lat}
        markerLng={status.position?.lng ?? DENMARK_CENTER.lng}
        showMarker={Boolean(status.position)}
        markerPopupTitle={status.plate ?? vehicleTitle}
        className="absolute inset-0"
        followMarker
      />
      {!status.position && <MapOverlayMessage>Der er ingen GPS position tilgængelig for dette køretøj</MapOverlayMessage>}
    </>
  ) : (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-[#e9edf1] px-6 pb-7 text-center">
      <ClockIcon className="h-6 w-6 text-brand-500" />
      {status.access === "not_yet" ? (
        <p className="text-sm leading-relaxed font-bold text-brand-700">
          Reservationen starter {fullDateTime(status.start)}. Du kan låse køretøjet op her, når den er startet.
        </p>
      ) : status.access === "revoked" ? (
        <p className="text-sm leading-relaxed font-bold text-brand-700">Adgangen til køretøjet er lukket. Kontakt receptionen, hvis du har brug for hjælp.</p>
      ) : (
        <p className="text-xl font-bold text-brand-900">Reservationen er afsluttet</p>
      )}
      <p className="text-xs text-brand-500">Kortet vises kun, mens reservationen er aktiv.</p>
    </div>
  );

  return (
    // allowWide={false}: a guest only ever gets the phone layout (drawn in the phone frame on a PC, like every other phone-layout page).
    <PageShell allowWide={false}>
      {/* No PageHeader (it needs a login): the same logo, "Afdeling:" line and white title bar, drawn here. */}
      <div className="mb-2 flex flex-col gap-2">
        <FleetiiLogo className="h-6 w-auto shrink-0" />
        {scopeLine && <p className="truncate text-[0.7rem] font-medium text-brand-600">Afdeling: {scopeLine}</p>}
        <div className="flex h-10 min-w-0 items-center border-y border-brand-100 bg-white px-5">
          <h1 className="min-w-0 truncate text-[15px] font-bold text-brand-800">Din reservation</h1>
        </div>
      </div>

      {!status ? (
        <div className="flex flex-1 flex-col items-center justify-center">
          <InfoCard>{loadError ?? "Henter reservationen…"}</InfoCard>
        </div>
      ) : (
        /* Same phone layout as BookingDetailsPage (user request 2026-12-23): a 200 px map area, then the white panel overlapping it by 24 px, content scrolling and Lås / Lås op pinned at the bottom. */
        <div className="flex min-h-0 flex-1 flex-col">
          {/* isolate + z-0 keep Leaflet's own high z-index panes underneath the overlapping panel. */}
          <div className="relative isolate z-0 h-[200px] shrink-0 overflow-hidden">{mapArea}</div>

          <div className="relative z-10 -mt-6 flex min-h-0 flex-1 flex-col rounded-[24px] bg-white shadow-[0_-6px_16px_rgba(12,29,47,0.08)]">
            <ScrollArea className="flex flex-col gap-[10px] px-5 pt-4 pb-4">
              {/* Title rows: the Køretøj identification leads (it's what's on the car the guest is looking for), the model follows. */}
              <div className="flex flex-col gap-0.5">
                <h2 className="truncate text-2xl font-bold tracking-[0.02em] text-brand-900">{status.vehicleIdentLabel}</h2>
                {vehicleTitle && <p className="truncate text-sm text-brand-500">{vehicleTitle}</p>}
              </div>

              <BookingTimeCard purpose={status.usage ?? ""} model={bookingTimeCardModel(status.start, status.end, nowIso)} />

              {/* Offline notice with data ages (UI rules; code review 2026-12-27): when the vehicle is offline, the map position may be out of date, so say since when. */}
              {offlineMessage && (
                <p role="status" className="text-sm font-semibold text-red-700">
                  {offlineMessage}
                </p>
              )}

              {showLockButtons && (
                <div role="note" className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-[14px] py-3 text-sm font-semibold text-amber-900">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true">
                    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                    <line x1="12" y1="9" x2="12" y2="13" />
                    <line x1="12" y1="17" x2="12.01" y2="17" />
                  </svg>
                  <span>Husk at låse køretøjet, når du forlader det og når du afleverer det.</span>
                </div>
              )}

              {loadError && <p className="text-sm text-red-700">{loadError}</p>}
            </ScrollArea>

            {showLockButtons && (
              <div className="flex shrink-0 flex-col gap-2 border-t border-[#eef1f4] px-5 pt-2 pb-4">
                {actionError && <p className="text-center text-[13px] text-red-700">{actionError}</p>}
                <VehicleLockButtons
                  onLock={() => void sendLock(true)}
                  onUnlock={() => void sendLock(false)}
                  disabled={lockButtonsDisabled}
                  busy={lockBusy}
                  confirmationMessage={lockConfirmationMessage}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </PageShell>
  );
}
