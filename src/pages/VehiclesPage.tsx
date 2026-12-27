import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { isSysadm as isSysadmRole } from "../lib/roles";
import { use2hireGPS, use2hireVehicle } from "../contexts/VehicleContext";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { PageSection } from "../components/PageSection";
import { BlockedBadge } from "../components/BlockedBadge";
import { VehicleStatusIcons } from "../components/VehicleStatusIcons";
import { ListCard, ListCardMessage, ListCardRow } from "../components/ListCard";
import { useWideLayoutActive } from "../hooks/useWideLayout";
import { STICKY_THEAD_CLASSNAME, TABLE_CLASSNAME } from "../lib/tableStyles";
import { Button } from "../components/Button";
import { TableMessageRow } from "../components/TableMessageRow";
import { supabase } from "../lib/supabase";
import { toDisplayVehicle, type DisplayVehicle } from "../lib/bookings";
import { fetchDepartmentOptions, type DepartmentOption } from "../lib/departments";
import { getVehicleHealthIssues } from "../lib/vehicleHealth";
import { useStaleSignalRefresh } from "../hooks/useStaleSignalRefresh";
import { useEffectiveAfdelingId } from "../hooks/useEffectiveAfdelingId";
import { useResetOnScopeChange } from "../hooks/useResetOnScopeChange";
import { pageTitle } from "../lib/pageTitle";

type Vehicle = DisplayVehicle;

/**
 * Admin "Administration af køretøjer" page ("/fleet-table", reached via
 * FleetManagementPage.tsx's "Liste af køretøjer" button, among others):
 * scoped to a target costumer (the global header's own costumerId — see
 * "Data Filter", PageHeader.tsx) and, optionally, one specific department
 * within it (the header's own afdelingId, membership-checked below — e.g.
 * DepartmentDetailsPage's own KØRETØJER button switches the header to a
 * specific department before navigating here; absent means "every vehicle
 * across the whole target costumer", matching AdminFrontpage's/
 * CostumerDetailsPage's own KØRETØJER button and its count badge —
 * CostumerDetailsPage's own KØRETØJER used to fall back to
 * DepartmentDetailsPage as a picker whenever the costumer had 0 or 2+
 * departments; this replaced that (2026-08-28, at the user's request) since
 * landing on a whole different page just to pick one felt like the wrong
 * destination for a button whose badge already promised "every vehicle
 * here").
 *
 * ALL-COSTUMERS (sysadm only, no costumerId AND no departmentId —
 * FleetManagementPage.tsx's own "Liste af køretøjer" button when its Kunde
 * filter is "Alle"): a variant with no costumer to narrow to at all, listing
 * every vehicle platform-wide. Reuses the exact same departmentOptions-
 * loading effect below — fetchDepartmentOptions(null) is documented to mean
 * "every department platform-wide" for this reason (same cross-costumer
 * fallback FleetManagementPage.tsx's own "Alle" already relies on), so no
 * separate code path is needed for the vehicle list itself. "Opret køretøj"
 * is disabled in this mode instead (see below) since NewVehiclePage.tsx has
 * no equivalent "Alle" fallback of its own — creating a vehicle always
 * needs exactly one costumer to attach it to.
 *
 * Before this mode existed, a sysadm reaching this page with no
 * costumerId (e.g. exactly this route) redirected straight back to "/admin"
 * — confusing, since the button that got them here promised a vehicle list.
 * Clicking a row navigates straight to VehicleDetailsPage (editing/deleting
 * a vehicle both live there too), or create a new one via NewVehiclePage.
 *
 * This page's vehicle list always follows the global header ("Data Filter")
 * live, for BOTH Kunde and Afdeling, regardless of how the page was
 * reached — there's no router-state seed or "stays frozen for this visit"
 * mode any more. Only the Køretøj filter stays page-local (narrows the
 * already-scoped list by plate).
 */
export function VehiclesPage() {
  const { costumerId, costumerName, afdeling, profile, withCurrentScope } = useAuth();
  const navigate = useNavigate();
  const twoHireVehicles = use2hireVehicle();
  const gpsPositions = use2hireGPS();
  /** A sysadm has no costumerId of their own (platform-wide role) — for them, targetCostumerId below just follows the global header directly, and can genuinely stay unset (ALL-COSTUMERS mode, see this component's own doc comment) rather than always falling back to something. */
  const isSysadm = isSysadmRole(profile?.role);

  const targetCostumerId = costumerId;
  /** Display-only; shown for a sysadm alone, matching this page's pre-consolidation behavior of never repeating a regular admin's own (already-implied) costumer name back at them. */
  const targetCostumerName = isSysadm ? costumerName : null;

  /** See useEffectiveAfdelingId's own doc comment — shared with DepartmentPage.tsx/FleetManagementPage.tsx. */
  const effectiveAfdelingId = useEffectiveAfdelingId(targetCostumerId);
  const targetDepartmentId = effectiveAfdelingId;
  const targetDepartmentName = targetDepartmentId ? afdeling : null;

  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  /** UNLOCKED/ALL-COSTUMERS modes only (see this component's own doc comment) — the target costumer's own departments (or, in ALL-COSTUMERS mode, every department platform-wide), both for the Afdeling filter's options and (via their department_ids) which vehicles are in scope. Stays empty, unused, in LOCKED mode. */
  const [departmentOptions, setDepartmentOptions] = useState<DepartmentOption[]>([]);
  /** Which of the listed vehicles are administratively blocked (vehicle_profiles.blocked_at, see VehicleDetailsPage.tsx's "Bloker køretøj") — keyed by vehicleId, for the "Blokeret" badge next to the Køretøj cell below. */
  const [blockedByVehicleId, setBlockedByVehicleId] = useState<Record<string, boolean>>({});

  /** Page-local, transient (not persisted) — surfaced inside PageHeader's "Data Filter" popup as a Køretøj <select> rather than a separate funnel popup of this page's own; see PageHeaderFilterField's own doc comment. */
  const [filterPlate, setFilterPlate] = useState("");
  /** Resets back to "Alle" whenever the Kunde/Afdeling scope itself changes — a previously-picked vehicle almost certainly doesn't belong to the NEW scope (it may not even be in `vehicles` at all any more), so leaving it selected would either silently show nothing or, worse, keep matching a vehicle that's no longer actually in view. Same reasoning/mechanism as DepartmentPage.tsx's/FleetManagementPage.tsx's/AllBookingsPage.tsx's own identical resets, now shared — see useResetOnScopeChange's own doc comment. */
  useResetOnScopeChange([targetCostumerId, targetDepartmentId], () => setFilterPlate(""));

  const plateOptions = Array.from(new Set(vehicles.map((v) => v.plate))).sort();
  const filteredVehicles = vehicles.filter((v) => !filterPlate || v.plate === filterPlate);
  /** Each listed vehicle's "!" health issues (see lib/vehicleHealth.ts), computed once per render for both the table rows and useStaleSignalRefresh. */
  const healthEntries = filteredVehicles.map((vehicle) => ({
    vehicleId: vehicle.vehicleId,
    issues: getVehicleHealthIssues(
      vehicle,
      gpsPositions.find((g) => g.vehicleId === vehicle.vehicleId)?.updatedAtIso ?? null,
    ),
  }));
  useStaleSignalRefresh(healthEntries);
  /** Wide format: the table; phone layout: the card list (user request 2026-12-23). */
  const wide = useWideLayoutActive();

  /** UNLOCKED/ALL-COSTUMERS modes only — loads the target costumer's own departments (or, with no targetCostumerId at all, every department platform-wide — only reachable by a sysadm, see fetchDepartmentOptions' own doc comment), for computing which vehicles are in scope below (via their department_ids). Skipped entirely when targetDepartmentId is set (whether LOCKED via router state or soft-narrowed via the global header), which doesn't need any department list at all, and for a regular admin with no targetCostumerId (can't happen — they always have their own). */
  useEffect(() => {
    if (targetDepartmentId || (!targetCostumerId && !isSysadm)) {
      setDepartmentOptions([]);
      return;
    }

    let cancelled = false;
    void fetchDepartmentOptions(targetCostumerId).then((options) => {
      if (!cancelled) setDepartmentOptions(options);
    });

    return () => {
      cancelled = true;
    };
  }, [targetCostumerId, targetDepartmentId, isSysadm]);

  /** targetDepartmentId set (LOCKED via router state, or soft-narrowed via the global header): scopes vehicles straight to its own membership (vehicle_departments, via departmentIds — see liveVehicleDataSource.ts). Otherwise (UNLOCKED/ALL-COSTUMERS): every vehicle whose departmentIds intersects ANY of the target costumer's own departments (departmentOptions above) — the whole-costumer set the KØRETØJER button's own count badge already promised. */
  useEffect(() => {
    if (targetDepartmentId) {
      setVehicles(
        twoHireVehicles
          .filter((v) => v.departmentIds.includes(targetDepartmentId))
          .map(toDisplayVehicle)
          .sort((a, b) => a.plate.localeCompare(b.plate)),
      );
      return;
    }

    const costumerDepartmentIds = new Set(departmentOptions.map((d) => d.department_id));
    setVehicles(
      twoHireVehicles
        .filter((v) => v.departmentIds.some((id) => costumerDepartmentIds.has(id)))
        .map(toDisplayVehicle)
        .sort((a, b) => a.plate.localeCompare(b.plate)),
    );
  }, [twoHireVehicles, targetDepartmentId, departmentOptions]);

  /** Bulk-loads the "Blokeret" badge state for every listed vehicle in one query. */
  useEffect(() => {
    if (vehicles.length === 0) {
      setBlockedByVehicleId({});
      return;
    }

    let cancelled = false;
    void supabase
      .from("vehicle_profiles")
      .select("vehicle_id, blocked_at")
      .in(
        "vehicle_id",
        vehicles.map((v) => v.vehicleId),
      )
      .returns<{ vehicle_id: string; blocked_at: string | null }[]>()
      .then(({ data }) => {
        if (cancelled) return;
        setBlockedByVehicleId(
          Object.fromEntries((data ?? []).map((row) => [row.vehicle_id, row.blocked_at !== null])),
        );
      });

    return () => {
      cancelled = true;
    };
  }, [vehicles]);

  return (
    <PageShell minWidth0>
      <PageHeader
            title={pageTitle("Køretøjer", targetCostumerName, targetDepartmentName)}
            departmentPicker={{ allowAll: true }}
            koretoejFilter={{
              label: "Køretøj",
              value: filterPlate,
              onChange: setFilterPlate,
              options: plateOptions.map((plate) => ({ value: plate, label: plate })),
            }}
          />

          <PageSection>
            <div className="flex min-w-0 min-h-0 flex-1 flex-col gap-4">
              {/* The customer/department name is in the top title now (pageTitle), not in a second heading (user request 2026-12-23). */}

              {wide ? (
                <div className="flex min-w-0 min-h-0 flex-col overflow-auto rounded-none border border-brand-100">
                  <table className={TABLE_CLASSNAME}>
                    <thead className={STICKY_THEAD_CLASSNAME}>
                      <tr>
                        <th className="w-px whitespace-nowrap border-b border-r border-brand-200 px-2 py-0.5 text-left">Køretøj</th>
                        <th className="whitespace-nowrap border-b border-brand-200 px-2 py-0.5 text-left">Model</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-brand-100 bg-white">
                      {filteredVehicles.length === 0 && (
                        <TableMessageRow colSpan={2}>
                          {!targetCostumerId && !isSysadm
                            ? "Ingen kunde valgt."
                            : filterPlate
                              ? "Ingen køretøjer matcher filteret."
                              : "Ingen køretøjer fundet."}
                        </TableMessageRow>
                      )}
                      {filteredVehicles.map((vehicle, index) => {
                        const isAlternate = index % 2 === 1;
                        const goToVehicle = () => navigate(`/vehicle-details/${vehicle.vehicleId}`, { state: { vehicle } });
                        const healthIssues = healthEntries[index].issues;
                        return (
                          <tr
                            key={vehicle.vehicleId}
                            role="button"
                            tabIndex={0}
                            onClick={goToVehicle}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                goToVehicle();
                              }
                            }}
                            className={`cursor-pointer transition ${
                              isAlternate
                                ? "bg-brand-50/70 text-brand-700 hover:bg-brand-100"
                                : "bg-white text-brand-700 hover:bg-brand-50"
                            }`}
                          >
                            {/* Køretøj is at most 8 characters wide (user request 2026-12-23): a longer ID is cut with "…" (max-w-[8ch] + truncate on the text, not the cell, so the Blokeret badge stays visible after it). */}
                            <td className="w-px whitespace-nowrap border-r border-brand-100 px-2 py-0.5 font-medium">
                              <div className="flex items-center">
                                <span className="block max-w-[8ch] truncate">{vehicle.plate}</span>
                                {blockedByVehicleId[vehicle.vehicleId] && (
                                  <BlockedBadge className="ml-2" />
                                )}
                              </div>
                            </td>
                            {/* max-w-0 stops the model text from widening the table (table-layout:auto would otherwise size the column to the full unclipped text and make the wrapper scroll sideways) — the column still gets all the space Køretøj's w-px leaves over, and the text clips with "…" when that runs out. Full text stays available in the tooltip. Same technique as AllBookingsPage.tsx/AvailablePage.tsx/DepartmentPage.tsx. */}
                            <td className="max-w-0 whitespace-nowrap px-2 py-0.5">
                              <div className="flex min-w-0 items-center justify-between gap-2">
                                <span className="min-w-0 truncate">{vehicle.vehicle}</span>
                                {/* Status icons (driving, low battery, Startspærre, health): shared with VehicleDetailsPage.tsx's heading, see VehicleStatusIcons for the rules. */}
                                <VehicleStatusIcons vehicle={vehicle} healthIssues={healthIssues} />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                // Phone layout: the list layout from /admin's Kunder card (user request 2026-12-23: cards on phones, the table in wide format). No card title: the page title says "Køretøjer" (user request 2026-12-23). Line 1 Køretøj (+ Blokeret), line 2 Model, the status icons at the right (their own tap pop-ups still work: see ListCardRow).
                <ListCard twoLine visibleRows="fill">
                  {filteredVehicles.length === 0 && (
                    <ListCardMessage>
                      {!targetCostumerId && !isSysadm ? "Ingen kunde valgt." : filterPlate ? "Ingen køretøjer matcher filteret." : "Ingen køretøjer fundet."}
                    </ListCardMessage>
                  )}
                  {filteredVehicles.map((vehicle, index) => (
                    <ListCardRow
                      key={vehicle.vehicleId}
                      label={vehicle.plate}
                      sublabel={vehicle.vehicle || "—"}
                      onClick={() => navigate(`/vehicle-details/${vehicle.vehicleId}`, { state: { vehicle } })}
                      badges={
                        <>
                          {blockedByVehicleId[vehicle.vehicleId] && <BlockedBadge />}
                          <VehicleStatusIcons vehicle={vehicle} healthIssues={healthEntries[index].issues} />
                        </>
                      }
                    />
                  ))}
                </ListCard>
              )}

              <div className="flex gap-3">
                <Button
                  variant="secondary"
                  type="button"
                  disabled={!targetCostumerId}
                  onClick={() => navigate("/new-vehicle", { state: withCurrentScope() })}
                  className="flex-1 disabled:hover:bg-brand-50"
                >
                  Opret køretøj
                </Button>
                <Button variant="secondary" type="button" onClick={() => navigate("/import-vehicles", { state: withCurrentScope() })} className="flex-1">
                  Opret køretøjer fra fil
                </Button>
              </div>
              {/* Why "Opret køretøj" is disabled, as visible text (UI rules: no hover tooltips). */}
              {!targetCostumerId && <p className="text-center text-xs text-brand-500">Vælg en kunde for at oprette et køretøj.</p>}
            </div>
          </PageSection>
    </PageShell>
  );
}
