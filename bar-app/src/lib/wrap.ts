// Measures text for the back screen, and wraps plain ASCII by pixel width in the "small" font. The plugin does this for real
// answers (openclaw-plugin/src/format.ts, with tests); this copy only wraps the demo's canned answers on the Bar.

/** Advance widths of the "small" font, ASCII 32..126, from @busy-app/busy-lib's font map (MIT). */
const SMALL = [
  2, 2, 4, 6, 4, 5, 5, 2, 3, 3, 4, 4, 2, 3, 2, 3, 4, 3, 4, 4, 4, 4, 4, 4, 4, 4, 2, 3, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 2,
  4, 5, 4, 6, 5, 5, 5, 5, 5, 5, 4, 5, 4, 6, 4, 4, 4, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 3, 4, 4, 2, 3, 4, 2, 6, 4, 4, 4, 4, 3, 4,
  3, 4, 4, 6, 4, 4, 4, 4, 2, 4, 5,
];

/** The same for "large" (busy_regular_9), "normal" (busy_regular_7) and "bold" (busy_bold_7). The selected pad steps
 * down from large to normal, not bold: bold is about as wide as large (W is 11 px there, 10 in large). */
const LARGE = [
  6, 3, 4, 9, 8, 10, 9, 2, 4, 4, 6, 6, 3, 4, 4, 6, 7, 5, 7, 7, 7, 7, 7, 7, 7, 7, 2, 3, 5, 6, 5, 6, 10, 8, 7, 7, 8, 7, 7, 8, 8, 4,
  7, 7, 7, 10, 8, 8, 7, 8, 7, 7, 8, 8, 8, 10, 8, 8, 7, 3, 6, 3, 6, 6, 6, 6, 6, 6, 6, 6, 5, 6, 6, 4, 4, 6, 4, 8, 6, 6, 6, 6, 5, 6,
  5, 6, 6, 10, 6, 6, 6, 4, 2, 4, 8,
];
const NORMAL = [
  5, 3, 4, 6, 6, 8, 7, 2, 3, 3, 4, 6, 3, 4, 4, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 2, 3, 4, 6, 4, 6, 8, 6, 6, 6, 6, 6, 6, 6, 6, 4,
  5, 6, 5, 8, 6, 6, 6, 6, 6, 6, 6, 6, 6, 8, 6, 6, 6, 3, 5, 3, 6, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 4, 4, 5, 4, 6, 5, 5, 5, 5, 4, 5,
  5, 5, 6, 6, 6, 5, 5, 4, 3, 4, 6,
];
const BOLD = [
  5, 4, 4, 8, 9, 9, 8, 2, 4, 4, 4, 7, 3, 4, 4, 6, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 2, 3, 5, 7, 5, 7, 10, 7, 7, 7, 7, 6, 6, 7, 7, 5,
  6, 7, 6, 10, 8, 7, 7, 7, 7, 7, 7, 7, 8, 11, 7, 7, 7, 4, 6, 4, 7, 5, 5, 6, 6, 6, 6, 6, 6, 6, 6, 5, 5, 6, 5, 8, 6, 6, 6, 6, 5, 6,
  6, 6, 7, 8, 7, 6, 6, 5, 4, 5, 6,
];
const FONTS = {
  small: { table: SMALL, other: 4 },
  normal: { table: NORMAL, other: 4 },
  bold: { table: BOLD, other: 4 },
  large: { table: LARGE, other: 5 },
};
export type Font = keyof typeof FONTS;

export const LINE_PX = 140;

/** Width in pixels in a font. The plugin sends ASCII; anything else counts as the font map's fallback width. */
export function widthOf(text: string, font: Font = "small"): number {
  const { table, other } = FONTS[font];
  let px = 0;
  for (let i = 0; i < text.length; i++) px += table[text.charCodeAt(i) - 32] ?? other;
  return px;
}

export function wrap(text: string, max = LINE_PX): string[] {
  const out: string[] = [];
  const paragraphs = text.split("\n");
  for (const paragraph of paragraphs) {
    if (paragraph === "") {
      out.push("");
      continue;
    }
    const indent = paragraph.indexOf("- ") === 0 ? "  " : "";
    let line = "";
    for (const word of paragraph.split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (widthOf(candidate) <= max || !line) {
        line = candidate;
      } else {
        out.push(line);
        line = indent + word;
      }
    }
    out.push(line);
  }
  return out;
}
