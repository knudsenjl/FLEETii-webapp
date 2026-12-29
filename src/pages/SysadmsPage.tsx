// "Systemadministratorer" ("/sysadms", sysadm only): every sysadm on the
// platform, opened from the button on Systemadministratorpanel
// (AdminFrontpage.tsx). A sysadm belongs to no customer or department, so the
// list has a page of its own (user decision 2026-12-29; before, it was a card
// on Brugeradministration that only showed when Kunde was the FLEETii
// customer). A row opens UserDetailsPage.tsx, where a sysadm can be edited,
// blocked, restored and deleted; "+" opens its "Opret systemadministrator"
// form.
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { PageSection } from "../components/PageSection";
import { BlockedBadge } from "../components/BlockedBadge";
import { ListCard, ListCardAddButton, ListCardMessage, ListCardRow } from "../components/ListCard";
import { supabase } from "../lib/supabase";

/** One sysadm in the list. No department_id/costumer_id: on a sysadm those are only leftover pointers, never a real membership. */
type SysadmRow = {
  user_id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  /** Set for a blocked sysadm: still listed, with a "Blokeret" badge, so they can be restored or deleted. */
  deleted_at: string | null;
};

/** The page: one list filling the white box. */
export function SysadmsPage() {
  const navigate = useNavigate();
  /** Set by UserDetailsPage after creating a sysadm whose welcome mail could not be sent. */
  const emailWarning = (useLocation().state as { emailWarning?: boolean } | null)?.emailWarning ?? false;
  const [sysadms, setSysadms] = useState<SysadmRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** Loads every sysadm once; user_profiles' RLS lets a sysadm read them all. */
  useEffect(() => {
    let cancelled = false;
    void supabase
      .from("user_profiles")
      .select("user_id, email, full_name, phone, deleted_at")
      .eq("role", "sysadm")
      .order("full_name", { ascending: true })
      .returns<SysadmRow[]>()
      .then(({ data, error: fetchError }) => {
        if (cancelled) return;
        if (fetchError) setError(fetchError.message);
        else setSysadms(data ?? []);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <PageShell>
      {/* "+" sits next to the page title, and the list has no heading of its own (user request 2026-12-29), as on Kundeadministration. */}
      <PageHeader
        title="Systemadministratorer"
        titleAside={<ListCardAddButton label="Opret systemadministrator" onClick={() => navigate("/user-details", { state: { createSysadm: true } })} />}
      />
      <PageSection className="gap-4">
        {emailWarning && (
          <p className="text-sm text-red-700">
            Systemadministratoren blev oprettet, men velkomstmailen med login-oplysninger kunne ikke sendes. Giv vedkommende adgangskoden på anden vis.
          </p>
        )}
        <ListCard twoLine visibleRows="fill">
          {loading && <ListCardMessage>Indlæser systemadministratorer…</ListCardMessage>}
          {!loading && error && <ListCardMessage error>{error}</ListCardMessage>}
          {!loading && !error && sysadms.length === 0 && <ListCardMessage>Ingen systemadministratorer fundet.</ListCardMessage>}
          {!loading &&
            !error &&
            sysadms.map((sysadm) => (
              <ListCardRow
                key={sysadm.user_id}
                label={sysadm.full_name ?? "—"}
                sublabel={`${sysadm.email ?? "—"} · ${sysadm.phone ?? "—"}`}
                badges={sysadm.deleted_at ? <BlockedBadge /> : undefined}
                onClick={() => navigate(`/user-details/${sysadm.user_id}`)}
              />
            ))}
        </ListCard>
      </PageSection>
    </PageShell>
  );
}
