export const ZOOM_KEY = "markora-app.zoom";
export const ZOOM_LEVELS = [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6, 1.8, 2] as const;

export function readStoredZoom(storage: Pick<Storage, "getItem"> = localStorage) {
  try {
    const value = Number(storage.getItem(ZOOM_KEY));
    return (ZOOM_LEVELS as readonly number[]).includes(value) ? value : 1;
  } catch {
    return 1;
  }
}

export function storeZoom(zoom: number, storage: Pick<Storage, "setItem" | "removeItem"> = localStorage) {
  try {
    if (zoom === 1) storage.removeItem(ZOOM_KEY);
    else storage.setItem(ZOOM_KEY, String(zoom));
  } catch {
    // Zoom is a convenience preference; blocked storage keeps it for this session only.
  }
}

/** Move one preset step from the current zoom, clamping at both ends. */
export function stepZoom(current: number, direction: 1 | -1) {
  let index = ZOOM_LEVELS.findIndex(level => Math.abs(level - current) < 0.001);
  if (index < 0) index = ZOOM_LEVELS.indexOf(1);
  return ZOOM_LEVELS[Math.min(ZOOM_LEVELS.length - 1, Math.max(0, index + direction))];
}

/** Average adult silent reading speed for prose. */
const WORDS_PER_MINUTE = 230;

export function formatReadingTime(words: number) {
  if (!words) return "";
  const minutes = Math.max(1, Math.round(words / WORDS_PER_MINUTE));
  return `${minutes} min read`;
}
