// "Administration af kunder" ("/costumers") — full-page version of the same
// customer list as AdminFrontpage.tsx's Kunder card (same ListCard, here
// taking the page's height; "+" for Opret kunde in the title bar), reached instead from the various
// "back to the list" navigations elsewhere (CostumerNewPage.tsx,
// CostumerDetailsPage.tsx, DepartmentDetailsPage.tsx) rather than a direct
// button on AdminFrontpage.tsx itself. Lists every costumer; clicking one
// opens CostumerDetailsPage. The sibling "administration af installationer"
// half lives on its own page — see InstallationAdministrationPage.tsx.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { PageShell } from "../components/PageShell";
import { BlockedBadge } from "../components/BlockedBadge";
import { ListCard, ListCardAddButton, ListCardMessage, ListCardRow } from "../components/ListCard";
import { useScopeSwitch } from "../hooks/useScopeSwitch";
import { supabase } from "../lib/supabase";
import { useWideLayoutActive } from "../hooks/useWideLayout";
import { showsMissingTwoHireBadge } from "../lib/environment";

/** A row from the `costumers` table. Fetched in full (not just costumer_id/name/deactivated_at) so the object handed to CostumerDetailsPage via router state already has everything it displays — otherwise its view would show "—" for cvr/address fields/contact_person/phone/email until its own fetch-by-id fallback kicked in. The address is three separate lines (street+number, postal code+city, country) rather than one free-text field — see supabase/applied/costumers_split_address_into_three_fields.sql. */
type Costumer = {
  costumer_id: string;
  name: string | null;
  deactivated_at: string | null;
  cvr: string | null;
  address_street: string | null;
  address_postal_city: string | null;
  address_country: string | null;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  /** Generated column (twohire_client_id/twohire_client_secret both set — see supabase/applied/costumers_add_has_twohire_credentials.sql). Never exposes the raw credential values, only whether they're both present — drives the "Mangler 2hire registrering" badge below. */
  has_twohire_credentials: boolean | null;
  /** Demo customer (supabase/applied/costumers_demo.sql). On staging, only demo customers get the 2hire badge (see showsMissingTwoHireBadge). */
  demo: boolean | null;
};

/** sysadm's costumer list. Reachable only by role "sysadm" (see ProtectedRoute requireRole="sysadm" in App.tsx) — plain "admin" does not get in. */
export function CostumerAdministrationPage() {
  /** Wide format chosen on a wide screen (useWideLayout.ts): restore the card's wide-screen padding from before the mobile-first change. */
  const wide = useWideLayoutActive();
  const navigate = useNavigate();
  /** The Afdeling quick-jump below opens DepartmentDetailsPage already working in the picked department (its scope travels in the new page's history entry, see lib/pageScope.ts). A sysadm opening this page starts on "Alle", so the Afdeling quick-jump lists every department. */
  const afdelingSwitch = useScopeSwitch();

  const [costumers, setCostumers] = useState<Costumer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    async function loadCostumers() {
      setLoading(true);
      setError(null);

      const { data, error: fetchError } = await supabase
        .from("costumers")
        .select(
          "costumer_id, name, deactivated_at, cvr, address_street, address_postal_city, address_country, contact_person, phone, email, has_twohire_credentials, demo",
        )
        .order("name", { ascending: true })
        .returns<Costumer[]>();

      if (fetchError) {
        setError(fetchError.message);
        setLoading(false);
        return;
      }

      setCostumers(data ?? []);
      setLoading(false);
    }

    void loadCostumers();
  }, []);

  return (
    <PageShell>
      <PageHeader
            title="Kundeadministration"
            titleAside={<ListCardAddButton label="Opret kunde" onClick={() => navigate("/costumer-new")} />}
            kundeNavigate={{ onSelect: (id) => navigate(`/costumer-details/${id}`) }}
            afdelingNavigate={{
              onSelect: (department) =>
                void afdelingSwitch.switchAndNavigate(department.department_id, department.costumerId, "/department-details"),
              disabled: afdelingSwitch.isSwitching,
              error: afdelingSwitch.error,
            }}
          />

          <section className={`relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto rounded-2xl border border-brand-100 bg-white p-5 shadow-sm shadow-brand-900/5 ${wide ? "sm:p-6" : ""}`}>
            {/* No second heading: the page title in the top bar says it (user request 2026-12-23). */}

            {/* Kunder card (user request 2026-12-23: the list layout from /admin's Kunder card), taking the page's remaining height, with no heading of its own (the page title says it). The "+" for Opret kunde sits at the right end of the top title bar (titleAside, user decision 2026-12-23; was a full-width button under the table). A row opens Kundedetaljer with the row's data in router state, as before. */}
            <ListCard visibleRows="fill">
              {loading && <ListCardMessage>Indlæser kunder…</ListCardMessage>}
              {!loading && error && <ListCardMessage error>{error}</ListCardMessage>}
              {!loading && !error && costumers.length === 0 && <ListCardMessage>Ingen kunder fundet.</ListCardMessage>}
              {!loading &&
                !error &&
                costumers.map((costumer) => (
                  <ListCardRow
                    key={costumer.costumer_id}
                    label={costumer.name ?? "—"}
                    onClick={() => navigate(`/costumer-details/${costumer.costumer_id}`, { state: { costumer } })}
                    badges={
                      <>
                        {costumer.deactivated_at && <BlockedBadge>Adgang blokeret</BlockedBadge>}
                        {showsMissingTwoHireBadge(costumer) && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[0.62rem] font-semibold uppercase tracking-wide text-amber-700">
                            Mangler 2hire registrering
                          </span>
                        )}
                      </>
                    }
                  />
                ))}
            </ListCard>
          </section>
    </PageShell>
  );
}
