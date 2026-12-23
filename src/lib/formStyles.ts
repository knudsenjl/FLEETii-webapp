// Shared classes for form controls in the redesigned (Reservationsdetaljer
// look) screens, 2026-12-23. Inputs are at least 44 px tall (UI rules: touch
// targets).
//
// Text size: admin forms use text-sm, the same as list rows (about 12 px,
// since the html root font is 87.5%; user request
// 2026-12-23: the fields looked bigger than e.g. the Afdelinger list). Pages a
// Bruger or guest reaches on a phone use 16 px instead, because Safari on
// iPhone zooms the whole page in when a focused field's text is under 16 px
// (the 2026-08-27 decision: 16 px only where a phone user types).

/** The shared look of both classes below, without the text size. */
const STACKED_INPUT_BASE =
  "min-h-11 w-full rounded-[10px] border border-brand-200 bg-brand-50/60 px-3 text-brand-900 outline-none transition focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 disabled:cursor-not-allowed disabled:bg-brand-100 disabled:text-brand-600";

/** A full-width text input or select inside a StackedField (TileCard.tsx), on an admin form: text-sm (about 12 px), like list rows. */
export const STACKED_INPUT_CLASS = `${STACKED_INPUT_BASE} text-sm`;

/** The same, 16 px, for fields a Bruger or guest types into on a phone (login, password, reservation, drop-in): avoids Safari's zoom on focus. */
export const PHONE_INPUT_CLASS = `${STACKED_INPUT_BASE} text-[16px]`;
