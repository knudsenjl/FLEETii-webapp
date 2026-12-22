// Shared helper: pushes a live vehicle update ("position", "trip_detected")
// to every browser that should see it, over Supabase Realtime Broadcast.
// Used by 2hire-webhook.mts (production and staging, for every live 2hire
// delivery) and staging-signal-sync.mts (staging only, for the cars copied
// from production). Moved here from 2hire-webhook.mts on 2026-12-22 so both
// send exactly the same messages; the behaviour is unchanged.
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Looks up `vehicleId`'s costumer_id and broadcasts `payload` under `event`
 * to that costumer's own "fleet-positions:<costumerId>" topic plus the
 * fixed "fleet-positions:sysadm" topic (a sysadm needs every costumer's
 * updates at once, e.g. FleetManagementPage's "Alle" filter). Who may
 * actually receive each topic is decided by
 * fleet_positions_realtime_authorization.sql's RLS policy on
 * realtime.messages; this only picks the addressees.
 *
 * `{ config: { private: true } }` on each channel is required to MATCH
 * VehicleContext.tsx's own subscribe-side channel config — without it,
 * RealtimeChannel.private defaults to false, so httpSend() posts the
 * broadcast WITHOUT the "?private=true" query param the Realtime server
 * needs to route it through the authorized/private delivery path that
 * policy guards. Confirmed 2026-09-11 this was silently missing for
 * "position" (the send itself 200ed, the DB write was already correct, so
 * the only visible symptom was "the map only updates on a manual refresh,
 * never live").
 */
export async function broadcastToFleetTopics(
  admin: SupabaseClient,
  vehicleId: string,
  event: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const { data: vehicle, error: vehicleError } = await admin
    .from("vehicle_profiles")
    .select("costumer_id")
    .eq("vehicle_id", vehicleId)
    .maybeSingle<{ costumer_id: string | null }>();
  if (vehicleError) throw new Error(`Kunne ikke slå køretøjets kunde op: ${vehicleError.message}`);

  // Every costumer's own topic, plus the fixed sysadm one (always sent
  // regardless of costumer_id, so a sysadm keeps seeing every vehicle
  // update).
  const topics = ["fleet-positions:sysadm"];
  if (vehicle?.costumer_id) topics.push(`fleet-positions:${vehicle.costumer_id}`);

  for (const topic of topics) {
    const channel = admin.channel(topic, { config: { private: true } });
    await channel.httpSend(event, payload);
    await admin.removeChannel(channel);
  }
}
