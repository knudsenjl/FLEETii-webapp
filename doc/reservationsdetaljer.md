# Reservationsdetaljer – redesign spec

Design reference (canvas): https://claude.ai/artifact/H8X4T29TGx81Q1QZCidYJg
Applies to: `BookingDetailsPage` (phone, all roles), also shown by `BookingPage` (/booking, the user's home page). Mobile-first, as on an iPhone, on every screen size by default; wide format via the header button on 768 px+ screens (2026-12-21).
All UI text is Danish and must be used exactly as written below.

The canvas shows example data (CX 12 345, Volkswagen ID.3, times, guest Anna Holm). Use real data from the API.

---

## 0. Before writing code: data check

Check that the API provides each of these. Report anything missing **before** building; leave a missing item out rather than inventing data.

| Needed for | Data |
|---|---|
| Title row | Number plate, make/model |
| Online icon + pop-up | Vehicle online/offline, time of last report from the vehicle |
| Startspærre icon + pop-up | Immobiliser (startspærre) active/inactive |
| Time card | Booking start, end, purpose (Anvendelse) |
| Tiles | Fuel/charge level with fuel type, battery voltage, time of each reading |
| Map | Vehicle position (lat/lng) |
| Bruger row (admin) | Name of the user who booked, link to that user |
| Gæst panel (receptionist) | Guest name, phone, e-mail, time the link was sent |
| Rediger/Slet for Bruger | Department setting that allows users to edit/delete their own bookings |

---

## 1. Page structure (phone, 390 px wide reference)

Top to bottom, one screen, no page scrolling:

1. **Top bar**: `PageHeaderView` (full variant, **not** `compact`) with `title="Reservationsdetaljer"`.
2. **Map area**: fixed height **200 px** (`LeafletMap`, vehicle marker centred). Replaced by a placeholder in some states (see §4).
3. **White panel** overlapping the map by 24 px: white, top corners radius 24 px, soft upward shadow. Fills the rest of the screen and contains:
   - a **scrolling content area** (only scrolls if content is too tall), padding 16 px top / 20 px sides, 10 px gap between blocks;
   - a **fixed footer** pinned to the bottom (1 px top border #eef1f4, padding 8 px 20 px 16 px, 8 px gap). The footer is hidden entirely when it has nothing to show.

**Shared elements must sit in exactly the same place for every role and state**: top bar, map area, title row, time card, Kilometer/Rækkevidde/Drivmiddel/Batteri tiles, Lås/Lås op row. Role-specific content goes *after* the tiles (content area) or *above* Lås/Lås op (footer).

### 1.1 Title row (content area, first block)
- Line 1: number plate as `<h2>`, 24 px bold, letter-spacing 0.02em, brand-950 (#0c1d2f). Right-aligned: **online icon** button (§3).
- Line 2: `"{make model}"` (the km moved to the Kilometer tile 2026-12-23), 14 px, brand-600-ish (#425c79). Right-aligned: **startspærre icon** button (§3).

### 1.2 Time card
Background #f3f5f7, radius 12 px, padding 12×14 px.
- Top row: briefcase icon + purpose (e.g. `Kundebesøg`), 13 px medium. Right: **day label** pill (12 px semibold, radius full):
  - `I dag` (bg #d6f6f0, text #1c5550) if the booking is today
  - `I morgen` if it starts tomorrow
  - otherwise weekday + date, e.g. `fre. 19. dec.` (bg #e3e7eb, text #14304d)
  - multi-day booking: `N dage`
  - ended: `Afsluttet`
- Bottom row: start time (16 px semibold) with `Start` under it · progress bar (6 px, track #e3e7eb, fill accent #1e847a) with a caption under it · end time with `Slut` under it.
  - Multi-day: replace `Start`/`Slut` with the start/end dates (e.g. `fre. 19. dec.` / `søn. 21. dec.`).
  - Caption: before start `Starter om …` / during `… tilbage` (e.g. `3 t 20 min tilbage`) / ended `Afsluttet kl. HH:MM` (bar 100 %, fill #9eabba).

### 1.3 Tiles
Two-column grid, 8 px gap. Each tile: 1 px border #e3e7eb, radius 12 px, padding 12×14 px; label 12 px (#425c79), value 16 px semibold, icon 22 px stroke icon on the right.
- Row 1: `Kilometer` → e.g. `12.345 km` (gauge icon; the odometer, moved out of the title row 2026-12-23) · `Rækkevidde` → e.g. `174 km` (route icon; 2hire's generic `autonomy_meters`, added 2026-12-22)
- Row 2: `Drivmiddel` → e.g. `El · 82 %` (fuel-pump icon) · `Batteri` → e.g. `12,6 V` (battery icon; 2hire's specific `external_voltage`)
- When timestamps are shown, the label stays plain; the tile's icon becomes a tap button whose pop-up says `Sidst opdateret kl. HH:MM` (changed 2026-12-23: no time in the label).

Do **not** show Anvendelse as a tile (it lives in the time card).

### 1.4 Footer (bottom, in this order, all rows 2 equal columns, 10 px gap)
1. *(Receptionist only)* `Send link igen` (`Button`, secondary, pill) · `Tilbagekald link` (`Button`, danger, pill)
2. *(When allowed, §2)* `Rediger` (secondary, pill) · `Slet` (danger, pill)
3. *(Optional hint line, 13 px, centred, #425c79, see §4)*
4. **Lås / Lås op**: two identical filled buttons, the same size and font as the other buttons (`Button pill`: min-height 44 px, fully rounded, text-xs semibold; changed 2026-12-24), bg brand-600 (#18385b), white text, `PadlockGlyph` (locked / unlocked) before the label.
   - The lock state of the car **cannot be known** (it can be changed outside the app), so the two buttons always look the same. Do not show a "Låst/Låst op" status.

`Slet` and `Tilbagekald link` must always open the existing `ConfirmDialog` before doing anything.

---

## 2. Roles

### Bruger
Base layout above. `Rediger`/`Slet` only if the department setting allows it, and never after the booking has ended.

### Administrator (phone)
Same as Bruger, plus:
- **Live button** on the map: the map's own small `Live` button, under the recenter button (changed 2026-12-23: the earlier white pill switch top-right was too dominant).
- **Timestamps** on all values (§1.1, §1.3).
- **Bruger row** after the tiles: full-width tappable row (`<a>`), label `Bruger` (12 px) + name (15 px semibold) + chevron; opens the user's page.
- `Rediger` + `Slet` always (except as noted in §4).
- Always sees the map, also before start and after end (current vehicle position).
- Keeps `Lås`/`Lås op` enabled before start and after end.

### Receptionist (drop-in booking)
Same as Bruger, plus:
- No Bruger row (the logged-in receptionist is already shown in the top bar).
- **Gæst panel** after the tiles (1 px border, radius 12 px, padding 10×14 px, 8 px gap):
  - header row: `GÆST` (12 px semibold uppercase, #425c79) · right: `Link sendt kl. HH:MM` (12 px)
  - guest name (15 px semibold)
  - `{phone} · {e-mail}` (13 px)
- Footer row 1: `Send link igen` / `Tilbagekald link`.
- `Rediger` + `Slet` always (except after end).
- Must fit on one iPhone screen without the content area scrolling.

### Administrator (desktop / laptop): only in wide format (2026-12-21)
By default the page is shown mobile-first, as on an iPhone, for every role and screen size: the phone layout in a phone-width column (max 448 px, centered). On a 768 px+ screen the header's top icon row has a button that switches to wide format (one choice for all mobile-first pages, remembered on the device). In wide format administrators get the layout below; other roles get the phone layout in a wide column.
- Same `PageHeaderView` with `title="Reservationsdetaljer"` (title renders 18 px from md up).
- Below: two columns that wrap on narrow screens: **map** (flex 999 1 560px, min-height 640 px, radius 16 px, Live button under the recenter button) and **panel** (flex 1 1 380px; white, border, radius 16 px, padding 20 px).
- Panel content in the same order as phone: title row, time card, tiles, Bruger row; then at the bottom `Rediger`/`Slet` and `Lås`/`Lås op` (same pill size as on phone).

---

## 3. Icons with tap pop-ups (all roles)

Both are real `<button>`s, 44×44 px touch area, 22 px icon:

| Icon | Colour | Pop-up text |
|---|---|---|
| Online (wifi) | accent #1e847a | `Online · opdateret kl. HH:MM` |
| Offline (wifi with diagonal line) | red #b91c1c | `Køretøjet offline siden HH:MM` |
| Startspærre inactive (shield with check) | shield filled grey #425c79, white check | `Startspærre inaktiv` |
| Startspærre active | no icon (since 2026-12-23) | – |

Startspærre is the effect of Lås (user, 2026-12-22): on when FLEETii's latest confirmed 2hire command was "stop" (Lås), off after "start" (Lås op, Frigiv køretøj). Pop-up text gets ` · kl. HH:MM` (when that command ran). No command on record: shield filled red #b91c1c, white check, `Startspærre: ingen data endnu`.

Pop-up: small white card under the icon, right-aligned, 1 px border #c3cbd4, radius 10 px, shadow, 13 px medium text (use `InlinePopup` if it fits).
Behaviour: opens on tap; closes on a second tap on the icon, on a tap/click anywhere outside, and on Escape. Only one pop-up open at a time. **Never use hover or `title` tooltips.**

---

## 4. States

### Active (default)
As described above.

### Before start
- **Bruger & Receptionist**: map area replaced by a placeholder (bg #e9edf1, centred): clock icon, `Starter om …` (20 px bold), then a bold 14 px line with two small **grey** button-like chips:
  `[🔒 Lås] og [🔓 Lås op]` on one line, and `er først aktiv {weekday} {date} kl. {HH:MM}` on the next (e.g. `er først aktiv fre. 19. dec. kl. 08:00`; keep `kl. 08:00` on one line). Then `Kortet vises kun, mens reservationen er aktiv.` (12 px).
  Chips: bg #c3cbd4, text #425c79, 13 px semibold, radius 8 px, small padlock icon.
- Time card: day label (`I morgen` / date), empty bar, caption `Starter om …`.
- Lås/Lås op shown **disabled** (bg #c3cbd4, text #425c79, `aria-disabled`). No hint line in the footer.
- Rediger/Slet per role rules.
- **Administrator**: sees the map and can use Lås/Lås op.

### Vehicle offline (all roles)
- Online icon turns red with diagonal line (pop-up `Køretøjet offline siden HH:MM`).
- Map stays, but greyed (grayscale ~60 %, reduced opacity). No badge on the map.
- All tiles offer the time of the last report (icon pop-up "Sidst opdateret kl. HH:MM").
- Lås/Lås op disabled, with hint line above them: `Lås og lås op virker ikke lige nu, da bilen er offline`.

### Ended
- **Bruger & Receptionist**: map area replaced by placeholder: clock icon, `Reservationen er afsluttet` (20 px bold), `Kortet vises kun, mens reservationen er aktiv.` No date line (the times are in the time card).
- Time card: label `Afsluttet`, full grey bar, caption `Afsluttet kl. HH:MM` (may later show early/late return).
- No Rediger/Slet, no Lås/Lås op, no footer at all.
- **Administrator**: keeps map and Lås/Lås op.

---

## 5. Build order (one step per prompt, test on iPhone + commit after each)

1. Data check (§0) – report only, no code.
2. Page structure (§1): header with title, map area, panel with scrolling content + pinned footer, Lås/Lås op.
3. Title row with both icon pop-ups (§1.1, §3), time card (§1.2), tiles (§1.3).
4. Roles (§2, phone).
5. States (§4).
6. Desktop layout for Administrator (§2): only in wide format (header button), since 2026-12-21.
7. ~~Run `/design-sync`.~~ Dropped 2026-12-23: Claude Design is no longer used in this project.
