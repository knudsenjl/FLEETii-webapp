// Stops iPhone/iPad Safari from zooming the page in when a form field is
// tapped (user decision 2026-12-24).
//
// Safari zooms in on focus whenever a field's text is under 16 px. Every field
// in this app is text-sm (about 12 px, html root font 87.5%), so we can't
// rely on the font size. Instead, on iOS only, the viewport gets
// `maximum-scale=1`. Since iOS 10 Safari ignores that for the user's own
// pinch-zoom, so pinch still works; it only suppresses the automatic zoom on
// focus. Other platforms are left alone, because on Android maximum-scale=1
// really does block pinch-zoom (an accessibility loss).

/** True on iPhone, iPod and iPad, including iPadOS, which reports itself as "MacIntel" with touch. */
export function isIosDevice(userAgent: string, platform: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1);
}

/** Adds maximum-scale=1 to the page's viewport meta tag on iOS devices. Safe to call more than once. */
export function disableIosFocusZoom(): void {
  if (!isIosDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)) return;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta || /maximum-scale/.test(meta.content)) return;
  meta.content = `${meta.content}, maximum-scale=1`;
}
