// Mid-teal circle badge (accent-400 with white numbers, 24 px, text-sm since
// 2026-12-24, user request: between the light accent-100 and the strong
// accent-600 tried first; calmer than the old solid green) for the bottom-right corner of a square grid
// button (AdminFrontpage.tsx / CostumerDetailsPage.tsx's AFDELINGER/
// KØRETØJER/BRUGERE buttons), showing how many rows the button's own table
// holds for the costumer in scope. Parent needs `relative` positioning.
// `inline` instead places it in the text flow, after a button's label
// (AdminFrontpage.tsx's card buttons, user request 2026-12-23).
// Renders nothing while count is still null (still loading) — unlike the
// red "pending installations" badge elsewhere, this one has nothing to
// hide at zero, so a genuine 0 is shown just like any other count.
export function CountBadge({ count, inline = false }: { count: number | null; inline?: boolean }) {
  if (count === null) return null;

  return (
    <span className={`${inline ? "inline-flex" : "absolute bottom-1 right-1 flex"} h-6 min-w-6 items-center justify-center rounded-full bg-accent-400 px-1.5 text-sm font-semibold text-white`}>
      {count}
    </span>
  );
}
