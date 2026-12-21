## Building with FLEETii

FLEETii is a Danish fleet and vehicle-reservation admin app. All UI text is Danish. Use the app's own words: Reservation, Køretøj, Afdeling, Bruger, Anvendelse (purpose of a booking), Start/Slut, Nummerplade, Kilometerstand, Drivmiddel (fuel type), Ledig (available), Låst / Låst op, Fortryd (cancel), Bekræft (confirm), Opdater (save changes), Indlæser… (loading).

**Setup.** No provider or theme wrapper is needed. Load the system's stylesheet and `components/bundle.js`, then take components from `window.FLEETii`. The stylesheet sets the root font size to 87.5% (1rem = 14px), the Inter font, and the page colors (`bg-brand-50` page, `text-brand-900` text).

**Styling idiom: Tailwind utility classes, compiled.** `components/bundle.css` holds only the Tailwind classes the app itself uses. A class the app never uses (for example `w-20`) does not exist, and it fails silently. Check a class in `components/bundle.css` before relying on it. When it is missing, use an inline `style` with the CSS variables, which are all defined: `style={{ width: 80, color: "var(--color-brand-700)" }}`.

| Family | Classes to use |
|---|---|
| Brand navy (logo = brand-600 `#18385b`) | `bg-brand-50` page, `bg-brand-100`, `border-brand-100` card/list borders, `border-brand-200` inputs/buttons, `text-brand-500` muted, `text-brand-600`, `text-brand-700` labels, `text-brand-800` headings, `text-brand-900` values |
| Accent teal (focus, selection) | `bg-accent-50`, `text-accent-700`; focus rings use accent-500 |
| Status | `text-red-600`, `bg-red-50` error/danger/locked; `text-green-600` unlocked/driving |
| Surfaces | `bg-white rounded-2xl` cards and lists, `rounded-lg` controls, `shadow-sm` |
| Type | `text-xs`, `text-sm` (body default), `text-xl` (section heading); `font-medium` labels, `font-semibold` headings/buttons |
| Layout | `flex`, `flex-col`, `flex-1`, `grid grid-cols-2`, `items-center`, `justify-between`, `gap-2/3/4`, `p-4`, `p-5`, `mt-2`, `mt-4`, `w-full`, `min-h-0`, `overflow-y-auto`, `truncate` |

All tokens are CSS variables: `--color-brand-50` … `--color-brand-950`, `--color-accent-50` … `--color-accent-900`, `--font-sans`. The full list is in `tokens.json` / `tokens.css`.

**Page anatomy.** A screen is `PageShell` (full-height page) > `PageHeaderView` (the top pane: logo, round icon buttons, role/afdeling line; pass a plain `auth` object such as `{ isFullyAuthenticated: true, profile: { role: "admin", user_id: "u1", full_name: "…", email: "…" }, afdeling, afdelingId, costumerName, costumerId, availableDepartments: [], switchDepartment: async () => null, afdelingScopedToAllGrants: false, setAfdelingScopedToAllGrants() {}, signOut: async () => {} }` and `onNavigate={() => {}}`; always pass `title` with the screen name, e.g. `title="Reservationsdetaljer"`: it renders as the white bottom row and is the page's only `<h1>`; don't use `compact`) > one or more `PageSection` (white card) > `SectionHeading` + `PageSectionBody` (the scrolling area). Show record details as `FieldList` > `FieldRow label="…"` rows. Form fields use `RequiredFieldRow`, with `RequiredMark` and a "* Feltet skal udfyldes" legend. Put paired actions in a `ButtonRow`, cancel first. Every confirmation is a `ConfirmDialog` (Fortryd/Ja); it is never a custom modal. List states (loading, empty, error) are `TableMessageRow`. Status pills are `BlockedBadge`.

**UI rules.** These apply to every screen:
- **No hover, ever.** The app is used on iPhone. All extra information opens on tap (`FieldInfoButton` / `InlinePopup`) and closes on a second tap on the icon, on a tap/click outside, and on Escape. Never use `title` attributes or hover-only tooltips. Only one pop-up is open at a time.
- **Every page passes its screen name to the top bar:** `title="…"` (e.g. "Reservationsdetaljer"). Use the full header, not `compact`, so the Bruger/Afdeling line is always visible.
- **Destructive actions always confirm first** with `ConfirmDialog` (Fortryd/Ja): e.g. Slet, Annuller, Tilbagekald link.
- **Lock state is unknown** (the car can be locked/unlocked outside the app). Lås and Lås op are always two identical buttons; never show a "Låst"/"Låst op" status.
- **Touch targets are at least 44×44 px.** Primary actions (Lås/Lås op) sit at the bottom of the screen, within thumb reach. A button drawn smaller (a 20 px round icon) gets the `tap-target-44` class: an invisible 44×44 px tap area centered on it. Keep at least 12 px between it and the next control, so the area doesn't steal that control's taps.
- **Red means attention:** icons turn red (#b91c1c) for problems (vehicle offline, startspærre active); otherwise neutral grey or accent teal.
- **Show data age when it may be stale:** append "kl. HH:MM" (the time of the vehicle's last report) when the vehicle is offline, and always for administrators.
- **Use the system's components** (`components/…`); never hand-build a control the system already provides.
- **Design specs for redesigned screens live in `docs/design/`** in the app's repo.

**Buttons.** `Button` has two looks: `variant="secondary"` (the default, used for nearly everything) and `variant="danger"` (destructive: Slet, Annuller). Pass only layout classes in `className`. For the large rounded mobile shape, use `pill`.

**Where the truth lives.** Read `components/<Name>/README.md` and `components/index.d.ts` for each component's props, and `components/bundle.css` for the classes that exist.

```jsx
const { PageShell, PageSection, PageSectionBody, SectionHeading, FieldList, FieldRow, ButtonRow, Button, BlockedBadge } = window.FLEETii;

<PageShell>
  <PageSection>
    <SectionHeading className="pb-1">Køretøjsdetaljer</SectionHeading>
    <PageSectionBody>
      <FieldList>
        <FieldRow label="Nummerplade"><span className="text-sm text-brand-900">CX 12 345</span></FieldRow>
        <FieldRow label="Drivmiddel"><span className="text-sm text-brand-900">El</span></FieldRow>
        <FieldRow label="Status"><span><BlockedBadge /></span></FieldRow>
      </FieldList>
      <ButtonRow>
        <Button type="button">Rediger</Button>
        <Button type="button" variant="danger">Slet</Button>
      </ButtonRow>
    </PageSectionBody>
  </PageSection>
</PageShell>
```

**Maps.** `LeafletMap` and `VehicleMapCard` load their tiles from tile.openstreetmap.org. Where that host is blocked, the map shows a grey background with its markers.
