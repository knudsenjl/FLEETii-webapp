// The floating round "v" button in the bottom right corner of a scroll area
// that has more content below (user request 2026-12-27). A tap scrolls one
// screenful down; it fades out at the bottom. Placed by ScrollArea.tsx and
// ListCard.tsx inside a `relative` wrapper around the scrolling element, so it
// stays put while the content moves under it.
import { ChevronDownIcon } from "./LineIcons";

interface ScrollMoreButtonProps {
  /** Shown while there is more content below (useScrollMore's canScrollDown). */
  visible: boolean;
  /** Scrolls one screenful down (useScrollMore's scrollDown). */
  onClick: () => void;
  /** Width of the scroll area's own scrollbar (useScrollMore's scrollbarWidth): the button keeps RIGHT_GAP_PX clear of it, so it never covers it (user request 2026-12-27). 0 on phones, where the scrollbar overlays the content. */
  scrollbarWidth?: number;
}

/** Gap in px between the button and the scrollbar, or the area's right edge when the scrollbar takes no space. 14 px (user request 2026-12-27, "a little more" than 4) also clears the thin overlay scrollbars that are drawn over the content and so measure 0 (e.g. Edge on Windows 11, phones). */
const RIGHT_GAP_PX = 14;

/**
 * 44 × 44 px (UI rules: touch target), grey outline button on the white
 * sheet (the outline-button colour rule for white cards), with a soft shadow
 * so it reads as floating above the content. Hidden = transparent, not
 * tappable and out of the tab order, so it can fade instead of popping.
 */
export function ScrollMoreButton({ visible, onClick, scrollbarWidth = 0 }: ScrollMoreButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Rul ned"
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
      style={{ right: scrollbarWidth + RIGHT_GAP_PX }}
      className={`absolute bottom-3 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-brand-200 bg-brand-50 text-brand-700 shadow-md shadow-brand-900/15 transition-opacity duration-200 ${
        visible ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
    >
      <ChevronDownIcon className="h-5 w-5" />
    </button>
  );
}
