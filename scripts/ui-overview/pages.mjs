/**
 * UI overview — page list per role.
 *
 * The single place to edit when screens are added, removed or renamed: each
 * role gets an ordered list of the pages it can reach, in the order a person
 * in that role would typically meet them. generate.mjs walks these lists,
 * screenshots every page, and writes doc/ui-overview/index.html.
 *
 * Every entry:
 *   key    – unique within the role; becomes the PNG name (<role>-<key>.png)
 *   title  – Danish screen name shown in the document
 *   route  – the route pattern, as in src/App.tsx
 *   source – the page component's file
 *   note   – optional one-line remark shown under the title
 *   open   – async (page, h) => void: gets the browser to the page. h holds the
 *            helpers from generate.mjs (goto, clickFirstRow, clickButton, …).
 *
 * Pages that need an id or router state are reached by clicking the first row
 * of a list that leads there, never by clicking an action button: the script
 * must not change any data. A page that can't be reached (e.g. no rows) is
 * listed with "Ikke taget" instead of a screenshot.
 */

/** Pages reached without logging in. /set-password and /gaest are left out: without the token from their email/SMS link they only redirect to the login page. */
const PUBLIC = [
  { key: "login", title: "Log ind", route: "/", source: "src/pages/LoginPage.tsx", note: "/login viser samme side.", open: (p, h) => h.goto(p, "/") },
  { key: "about", title: "Om FLEETii", route: "/about", source: "src/pages/AboutPage.tsx", open: (p, h) => h.goto(p, "/about") },
];

/** Reservation flow, shared by every role that can book: Opret reservation → Ledige køretøjer → Bekræft. */
function reservationFlow() {
  return [
    { key: "reservation", title: "Opret reservation", route: "/reservation", source: "src/pages/ReservationPage.tsx", open: (p, h) => h.goto(p, "/reservation") },
    {
      key: "available",
      title: "Ledige køretøjer",
      route: "/available",
      source: "src/pages/AvailablePage.tsx",
      note: "Nås via \"Find ledigt køretøj\" på Opret reservation.",
      open: async (p, h) => {
        await h.goto(p, "/reservation");
        await h.fillEmptySelects(p);
        await h.clickButton(p, "Find ledigt køretøj");
        await h.waitForPath(p, "/available");
      },
    },
    {
      key: "confirm",
      title: "Bekræft reservation",
      route: "/confirm",
      source: "src/pages/ConfirmPage.tsx",
      note: "Nås ved at vælge et køretøj på Ledige køretøjer. Intet gemmes før der trykkes Bekræft.",
      open: async (p, h) => {
        await h.goto(p, "/reservation");
        await h.fillEmptySelects(p);
        await h.clickButton(p, "Find ledigt køretøj");
        await h.waitForPath(p, "/available");
        await h.clickFirstRow(p);
        await h.clickButton(p, /^(Reserver|Opdater)$/);
        await h.waitForPath(p, "/confirm");
      },
    },
  ];
}

/** The own profile page, reached from the gear menu's "Brugerindstillinger". */
const OWN_SETTINGS = {
  key: "settings-user",
  title: "Brugerindstillinger (egen profil)",
  route: "/settings-user → /user-details/:userId",
  source: "src/pages/UserDetailsPage.tsx",
  open: (p, h) => h.goto(p, "/settings-user"),
};

/** Admin pages (a sysadm reaches them too once a department is chosen, but they aren't repeated in the sysadm section). */
function adminPages() {
  return [
    { key: "admin", title: "Forside (administrator)", route: "/admin", source: "src/pages/AdminFrontpage.tsx", open: (p, h) => h.goto(p, "/admin") },
    { key: "allbookings", title: "Reservationer", route: "/allbookings", source: "src/pages/AllBookingsPage.tsx", open: (p, h) => h.goto(p, "/allbookings") },
    {
      key: "booking-details",
      title: "Reservationsdetaljer",
      route: "/booking-details/:bookingId",
      source: "src/pages/BookingDetailsPage.tsx",
      note: "Første reservation på listen.",
      open: async (p, h) => {
        await h.goto(p, "/allbookings");
        await h.clickFirstRow(p);
        await h.waitForPath(p, "/booking-details/");
      },
    },
    ...reservationFlow(),
    { key: "drop-in", title: "Drop-in reservation", route: "/drop-in", source: "src/pages/DropInGuestPage.tsx", open: (p, h) => h.goto(p, "/drop-in") },
    { key: "fleet-map", title: "Flådekort", route: "/fleet-map", source: "src/pages/FleetManagementPage.tsx", open: (p, h) => h.goto(p, "/fleet-map", { settle: 3000 }) },
    { key: "fleet-table", title: "Køretøjer", route: "/fleet-table", source: "src/pages/VehiclesPage.tsx", open: (p, h) => h.goto(p, "/fleet-table") },
    {
      key: "vehicle-details",
      title: "Køretøjsdetaljer",
      route: "/vehicle-details/:vehicleId",
      source: "src/pages/VehicleDetailsPage.tsx",
      note: "Første køretøj på listen.",
      open: async (p, h) => {
        await h.goto(p, "/fleet-table");
        await h.clickFirstRow(p);
        await h.waitForPath(p, "/vehicle-details/", { settle: 3000 });
      },
    },
    {
      key: "edit-vehicle",
      title: "Rediger køretøj",
      route: "/edit-vehicle",
      source: "src/pages/HandleVehiclePage.tsx",
      note: "Nås via \"Rediger\" på Køretøjsdetaljer.",
      open: async (p, h) => {
        await h.goto(p, "/fleet-table");
        await h.clickFirstRow(p);
        await h.waitForPath(p, "/vehicle-details/");
        await h.clickButton(p, "Rediger");
        await h.waitForPath(p, "/edit-vehicle");
      },
    },
    { key: "new-vehicle", title: "Bestil nyt køretøj", route: "/new-vehicle", source: "src/pages/NewVehiclePage.tsx", open: (p, h) => h.goto(p, "/new-vehicle") },
    { key: "import-vehicles", title: "Importér køretøjer", route: "/import-vehicles", source: "src/pages/ImportVehiclesPage.tsx", open: (p, h) => h.goto(p, "/import-vehicles") },
    { key: "department", title: "Brugere", route: "/department", source: "src/pages/DepartmentPage.tsx", open: (p, h) => h.goto(p, "/department") },
    {
      key: "user-details",
      title: "Brugerdetaljer",
      route: "/user-details/:userId",
      source: "src/pages/UserDetailsPage.tsx",
      note: "Første bruger på listen.",
      open: async (p, h) => {
        await h.goto(p, "/department");
        await h.clickFirstRow(p);
        await h.waitForPath(p, "/user-details/");
      },
    },
    { key: "user-new", title: "Opret bruger", route: "/user-details", source: "src/pages/UserDetailsPage.tsx", open: (p, h) => h.goto(p, "/user-details") },
    { key: "import-users", title: "Importér brugere", route: "/import-users", source: "src/pages/ImportUsersPage.tsx", open: (p, h) => h.goto(p, "/import-users") },
    { key: "department-details", title: "Afdelingsdetaljer", route: "/department-details", source: "src/pages/DepartmentDetailsPage.tsx", open: (p, h) => h.goto(p, "/department-details", { settle: 3000 }) },
    {
      key: "department-settings",
      title: "Afdelingsindstillinger",
      route: "/department-settings",
      source: "src/pages/SettingsAdminPage.tsx",
      note: "Tandhjulsmenuen → Afdelingsindstillinger.",
      open: (p, h) => h.goto(p, "/department-settings"),
    },
  ];
}

/** The roles, in the order they appear in the document. */
export const ROLES = [
  {
    id: "public",
    title: "Uden login",
    intro: "Sider der kan åbnes uden at være logget ind.",
    login: false,
    pages: PUBLIC,
  },
  {
    id: "user",
    title: "Bruger",
    intro: "En almindelig bruger booker og bruger køretøjer i sin afdeling.",
    login: true,
    home: "/booking",
    pages: [
      { key: "booking", title: "Forside (min reservation)", route: "/booking", source: "src/pages/BookingPage.tsx", open: (p, h) => h.goto(p, "/booking") },
      { key: "bookings", title: "Mine reservationer", route: "/bookings", source: "src/pages/BookingsPage.tsx", open: (p, h) => h.goto(p, "/bookings") },
      {
        key: "booking-details",
        title: "Reservationsdetaljer",
        route: "/booking-details/:bookingId",
        source: "src/pages/BookingDetailsPage.tsx",
        note: "Første reservation på listen.",
        open: async (p, h) => {
          await h.goto(p, "/bookings");
          await h.clickFirstRow(p);
          await h.waitForPath(p, "/booking-details/", { settle: 3000 });
        },
      },
      ...reservationFlow(),
      OWN_SETTINGS,
      { key: "about", title: "Om FLEETii", route: "/about", source: "src/pages/AboutPage.tsx", open: (p, h) => h.goto(p, "/about") },
    ],
  },
  {
    id: "receptionist",
    title: "Receptionist",
    intro: "Receptionisten opretter drop-in reservationer for gæster og følger dagens reservationer.",
    login: true,
    home: "/reception",
    pages: [
      { key: "reception", title: "Forside (reception)", route: "/reception", source: "src/pages/ReceptionPage.tsx", open: (p, h) => h.goto(p, "/reception") },
      { key: "drop-in", title: "Drop-in reservation", route: "/drop-in", source: "src/pages/DropInGuestPage.tsx", open: (p, h) => h.goto(p, "/drop-in") },
      {
        key: "booking-details",
        title: "Reservationsdetaljer",
        route: "/booking-details/:bookingId",
        source: "src/pages/BookingDetailsPage.tsx",
        note: "Første reservation på listen.",
        open: async (p, h) => {
          await h.goto(p, "/reception");
          await h.clickFirstRow(p);
          await h.waitForPath(p, "/booking-details/", { settle: 3000 });
        },
      },
      OWN_SETTINGS,
      { key: "about", title: "Om FLEETii", route: "/about", source: "src/pages/AboutPage.tsx", open: (p, h) => h.goto(p, "/about") },
    ],
  },
  {
    id: "admin",
    title: "Administrator",
    intro: "Administratoren styrer reservationer, køretøjer, brugere og indstillinger i sine afdelinger.",
    login: true,
    home: "/admin",
    pages: [
      ...adminPages(),
      OWN_SETTINGS,
      { key: "about", title: "Om FLEETii", route: "/about", source: "src/pages/AboutPage.tsx", open: (p, h) => h.goto(p, "/about") },
    ],
  },
  {
    id: "sysadm",
    title: "Systemadministrator",
    intro: "Systemadministratoren (FLEETii) styrer kunder og installationer. Når der er valgt en kunde og afdeling i titellinjens filter, har systemadministratoren også alle administratorens sider (se Administrator); de vises ikke igen her.",
    login: true,
    home: "/admin",
    pages: [
      { key: "admin", title: "Forside (systemadministrator)", route: "/admin", source: "src/pages/AdminFrontpage.tsx", open: (p, h) => h.goto(p, "/admin") },
      { key: "costumers", title: "Kunder", route: "/costumers", source: "src/pages/CostumerAdministrationPage.tsx", open: (p, h) => h.goto(p, "/costumers") },
      {
        key: "costumer-details",
        title: "Kundedetaljer",
        route: "/costumer-details/:costumerId",
        source: "src/pages/CostumerDetailsPage.tsx",
        note: "Første kunde på listen.",
        open: async (p, h) => {
          await h.goto(p, "/costumers");
          await h.clickFirstRow(p);
          await h.waitForPath(p, "/costumer-details/");
        },
      },
      { key: "costumer-new", title: "Opret kunde", route: "/costumer-new", source: "src/pages/CostumerNewPage.tsx", open: (p, h) => h.goto(p, "/costumer-new") },
      { key: "sysadm-installations", title: "Installationer", route: "/sysadm-installations", source: "src/pages/InstallationAdministrationPage.tsx", open: (p, h) => h.goto(p, "/sysadm-installations") },
      { key: "sysadms", title: "Systemadministratorer", route: "/sysadms", source: "src/pages/SysadmsPage.tsx", open: (p, h) => h.goto(p, "/sysadms") },
      {
        key: "vehicle-create",
        title: "Opret køretøj (bestilling)",
        route: "/vehicle-create/:orderId",
        source: "src/pages/VehicleCreatePage.tsx",
        note: "Første bestilling på Installationer.",
        open: async (p, h) => {
          await h.goto(p, "/sysadm-installations");
          await h.clickFirstRow(p, { pathContains: "/vehicle-create/" });
        },
      },
      {
        key: "vehicle-delete",
        title: "Slet køretøj (anmodning)",
        route: "/vehicle-delete/:orderId",
        source: "src/pages/VehicleDeletePage.tsx",
        note: "Første sletteanmodning på Installationer (kun hvis der er en).",
        open: async (p, h) => {
          await h.goto(p, "/sysadm-installations");
          await h.clickFirstRow(p, { pathContains: "/vehicle-delete/" });
        },
      },
      {
        key: "settings-superadmin",
        title: "FLEETii-indstillinger",
        route: "/settings-superadmin",
        source: "src/pages/SettingsSuperadminPage.tsx",
        note: "Tandhjulsmenuen → FLEETii-indstillinger.",
        open: (p, h) => h.goto(p, "/settings-superadmin"),
      },
      { key: "test-center", title: "Testcenter", route: "/test-center", source: "src/pages/TestCenterPage.tsx", note: "Kun til test; bevidst ikke redesignet.", open: (p, h) => h.goto(p, "/test-center") },
      OWN_SETTINGS,
      { key: "about", title: "Om FLEETii", route: "/about", source: "src/pages/AboutPage.tsx", open: (p, h) => h.goto(p, "/about") },
    ],
  },
];
