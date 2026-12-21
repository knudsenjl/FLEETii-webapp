import { PageHeaderView } from "fleetii-webapp";

// PageHeaderView takes the signed-in state as a plain `auth` object (the app's
// PageHeader wrapper passes useAuth()). These fakes cover the three roles plus
// the logged-out header; onNavigate is a no-op outside the app. Every page
// passes `title` (its screen name), shown as the white bottom row.
const noop = () => {};
const departments = [
  { department_id: "d1", name: "Hovedkontor", costumerId: "c1", costumerName: "Aarhus Kommune" },
  { department_id: "d2", name: "Hjemmeplejen Nord", costumerId: "c1", costumerName: "Aarhus Kommune" },
];

function fakeAuth(role: string | null, overrides: Record<string, unknown> = {}) {
  return {
    isFullyAuthenticated: role !== null,
    profile: role === null ? null : { role, user_id: "u1", full_name: "Mette Jensen", email: "mette.jensen@example.dk" },
    afdeling: "Hovedkontor",
    afdelingId: "d1",
    costumerName: "Aarhus Kommune",
    costumerId: "c1",
    availableDepartments: departments,
    switchDepartment: async () => null,
    afdelingScopedToAllGrants: false,
    setAfdelingScopedToAllGrants: noop,
    signOut: async () => {},
    ...overrides,
  };
}

const frame = { width: 560 };

export function Administrator() {
  return (
    <div style={frame}>
      <PageHeaderView title="Administratorpanel" auth={fakeAuth("admin")} onNavigate={noop} />
    </div>
  );
}

export function Sysadm() {
  return (
    <div style={frame}>
      <PageHeaderView title="Kundeadministration" auth={fakeAuth("sysadm", { afdeling: null, afdelingId: null })} onNavigate={noop} />
    </div>
  );
}

export function WithActiveFilter() {
  return (
    <div style={frame}>
      <PageHeaderView
        title="Reservationsoverblik"
        auth={fakeAuth("admin")}
        onNavigate={noop}
        koretoejFilter={{ label: "Køretøj", value: "v1", onChange: noop, options: [{ value: "v1", label: "AB 12 345" }] }}
      />
    </div>
  );
}

export function CompactUser() {
  return (
    <div style={{ width: 390 }}>
      <PageHeaderView compact title="Reservationsdetaljer" auth={fakeAuth("user")} onNavigate={noop} />
    </div>
  );
}

export function LoggedOut() {
  return (
    <div style={frame}>
      <PageHeaderView title="Om FLEETii" auth={fakeAuth(null)} onNavigate={noop} />
    </div>
  );
}

export function WithoutTitle() {
  return (
    <div style={frame}>
      <PageHeaderView auth={fakeAuth("admin")} onNavigate={noop} />
    </div>
  );
}
