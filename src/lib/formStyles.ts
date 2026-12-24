// Shared classes for form controls in the redesigned (Reservationsdetaljer
// look) screens, 2026-12-23. Inputs are at least 44 px tall (UI rules: touch
// targets).
//
// Text size: every field uses text-sm, the same as list rows (about 12 px,
// since the html root font is 87.5%; user requests 2026-12-23 and
// 2026-12-24: fields must look the same everywhere). Safari on iPhone would
// zoom in when such a field is focused; src/lib/iosFocusZoom.ts stops that.

/** The shared look of a form field, without the text size. */
const STACKED_INPUT_BASE =
  "min-h-11 w-full rounded-[10px] border border-brand-200 bg-brand-50/60 px-3 text-brand-900 outline-none transition focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 disabled:cursor-not-allowed disabled:bg-brand-100 disabled:text-brand-600";

/** A full-width text input or select inside a StackedField (TileCard.tsx): text-sm (about 12 px), like list rows. Used on every form, phone pages included. */
export const STACKED_INPUT_CLASS = `${STACKED_INPUT_BASE} text-sm`;
