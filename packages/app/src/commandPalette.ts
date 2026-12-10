export type PaletteCommand = Readonly<{
  id: string;
  title: string;
  category: string;
  keywords?: string;
  shortcut?: string;
  enabled?: boolean;
  run: () => void;
}>;

/** Score and filter general-user actions by title, category, and keywords. */
export function filterPaletteCommands(
  commands: readonly PaletteCommand[],
  rawQuery: string,
): readonly PaletteCommand[] {
  const available = commands.filter((cmd) => cmd.enabled !== false);
  const query = rawQuery.trim().toLowerCase();
  if (!query) return available;

  const terms = query.split(/\s+/u).filter(Boolean);
  const scored: { cmd: PaletteCommand; score: number }[] = [];

  for (const cmd of available) {
    const title = cmd.title.toLowerCase();
    const category = cmd.category.toLowerCase();
    const haystack = `${title} ${category} ${(cmd.keywords ?? "").toLowerCase()}`;

    let score = 0;
    let matchedAll = true;
    for (const term of terms) {
      if (title.startsWith(term)) {
        score += 120;
      } else if (title.includes(` ${term}`)) {
        score += 90;
      } else if (title.includes(term)) {
        score += 70;
      } else if (category.startsWith(term)) {
        score += 55;
      } else if (haystack.includes(term)) {
        score += 35;
      } else {
        // Light ordered-subsequence match on title for fast typo-tolerant typing (e.g. "fcm" -> "Focus mode").
        let cursor = 0;
        for (const ch of term) {
          const found = title.indexOf(ch, cursor);
          if (found < 0) {
            matchedAll = false;
            break;
          }
          cursor = found + 1;
        }
        if (matchedAll) score += 15;
      }
      if (!matchedAll) break;
    }

    if (matchedAll) {
      scored.push({ cmd, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.cmd.title.localeCompare(b.cmd.title));
  return scored.map((entry) => entry.cmd);
}
