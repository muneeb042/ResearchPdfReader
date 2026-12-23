/** Reads page numbers the way print dialogs do, such as "3, 8-12". Null when something in it isn't a page. */
export function parsePages(text: string, count: number): number[] | null {
  const out = new Set<number>();
  for (const part of text.replace(/\s*[-–]\s*/g, '-').split(/[\s,;]+/).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) return null;
    const from = Number(m[1]), to = Number(m[2] ?? m[1]);
    if (from < 1 || to < from || to > count) return null;
    for (let n = from; n <= to; n++) out.add(n - 1);
  }
  return out.size ? [...out].sort((a, b) => a - b) : null;
}

/** Page indices as readable numbers, with runs joined: "3, 8–12". */
export function listPages(pages: readonly number[]): string {
  const out: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const from = pages[i]!;
    while (pages[i + 1] === pages[i]! + 1) i++;
    const to = pages[i]!;
    out.push(to === from ? `${from + 1}` : to === from + 1 ? `${from + 1}, ${to + 1}` : `${from + 1}–${to + 1}`);
  }
  return out.join(', ');
}
