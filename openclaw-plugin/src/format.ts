// Turns an agent's answer into lines for the Bar's back screen: 160x80 pixels, grayscale, bitmap ASCII fonts.
//
// The Bar only draws printable ASCII (its text element rejects anything else), so typography is folded to ASCII and
// the rest dropped. Markdown is flattened to plain text. Lines are wrapped by pixel width in the Bar's "small" font,
// not by character count, because the font is proportional.

/**
 * Advance widths in pixels of the Bar's "small" font, ASCII 32..126, read from @busy-app/busy-lib's font map
 * (MIT). Letter spacing is included.
 */
const SMALL = [
  2, 2, 4, 6, 4, 5, 5, 2, 3, 3, 4, 4, 2, 3, 2, 3, 4, 3, 4, 4, 4, 4, 4, 4, 4, 4, 2, 3, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 2,
  4, 5, 4, 6, 5, 5, 5, 5, 5, 5, 4, 5, 4, 6, 4, 4, 4, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 3, 4, 4, 2, 3, 4, 2, 6, 4, 4, 4, 4, 3, 4,
  3, 4, 4, 6, 4, 4, 4, 4, 2, 4, 5,
];

/** Width of the text area on the back screen: x 2..143, clear of the scroll bar and the firmware's status icons. */
export const LINE_PX = 140;

export function widthOf(text: string): number {
  let px = 0;
  for (let i = 0; i < text.length; i++) px += SMALL[text.charCodeAt(i) - 32] ?? 4;
  return px;
}

const FOLD: Record<string, string> = {
  "\u2018": "'", "\u2019": "'", "\u201A": "'", "\u201B": "'", "\u2032": "'",
  "\u201C": '"', "\u201D": '"', "\u201E": '"', "\u2033": '"',
  "\u2013": "-", "\u2014": "-", "\u2015": "-", "\u2212": "-", "\u2010": "-", "\u2011": "-",
  "\u2026": "...", "\u2022": "-", "\u25CF": "-", "\u25E6": "-", "\u2023": "-", "\u00B7": "-",
  "\u2192": "->", "\u2190": "<-", "\u21D2": "=>", "\u2264": "<=", "\u2265": ">=", "\u00D7": "x",
  "\u00A0": " ", "\u2009": " ", "\u202F": " ", "\u2007": " ",
  "\u00B0": " deg", "\u20AC": "EUR", "\u00A3": "GBP", "\u00A5": "JPY", "\u2122": "(TM)", "\u00A9": "(c)",
};

/** Folds typography to ASCII, strips accents, and drops what the Bar can't draw (emoji, other scripts). */
export function toAscii(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFKD")) {
    const code = ch.codePointAt(0)!;
    if (code === 10) out += "\n";
    else if (code === 9) out += " ";
    else if (code >= 32 && code <= 126) out += ch;
    else if (FOLD[ch] !== undefined) out += FOLD[ch];
    // Combining accents (from NFKD), emoji, variation selectors and other scripts are dropped.
  }
  return out;
}

/** Flattens Markdown to plain text lines: headings, emphasis, links, code fences, tables, quotes and lists. */
export function stripMarkdown(text: string): string {
  const lines: string[] = [];
  for (let line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*```/.test(line)) continue; // code fences: keep the code, drop the fence
    if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)) continue; // table rule
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) continue; // horizontal rule
    line = line
      .replace(/^\s{0,3}#{1,6}\s+/, "") // heading
      .replace(/^\s*>\s?/, "") // quote
      .replace(/^(\s*)[*+]\s+/, "$1- ") // bullets become "- "
      .replace(/^(\s*)- \[[ xX]\]\s+/, "$1- ") // task list
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1") // image
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // link
      .replace(/<(https?:\/\/[^>]+)>/g, "$1")
      .replace(/(\*\*|__)(.+?)\1/g, "$2") // bold
      .replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, "$1$2") // italic
      .replace(/(^|[^\w_])_([^_\n]+)_(?=[^\w_]|$)/g, "$1$2")
      .replace(/~~(.+?)~~/g, "$1")
      .replace(/`([^`]+)`/g, "$1");
    if (/^\s*\|.*\|\s*$/.test(line)) {
      // A table row becomes "a, b, c".
      line = line
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => cell.trim())
        .filter((cell) => cell !== "")
        .join(", ");
    }
    lines.push(line.replace(/\s+$/, ""));
  }
  return lines.join("\n");
}

/** Breaks one word that is wider than a line into pieces that fit. */
function breakWord(word: string, max: number): string[] {
  const parts: string[] = [];
  let part = "";
  for (const ch of word) {
    if (part && widthOf(part + ch) > max) {
      parts.push(part);
      part = "";
    }
    part += ch;
  }
  if (part) parts.push(part);
  return parts;
}

/**
 * Wraps plain text to lines no wider than `max` pixels. Paragraphs keep their breaks, runs of blank lines collapse to
 * one, and a list item's continuation lines are indented so the list stays readable.
 */
export function wrap(text: string, max = LINE_PX): string[] {
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (paragraph.trim() === "") {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      continue;
    }
    const bullet = /^(\s*)(- |\d+[.)] )/.exec(paragraph);
    const indent = bullet ? "  " : "";
    const words = paragraph.trim().split(/\s+/);
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (widthOf(candidate) <= max) {
        line = candidate;
        continue;
      }
      if (line) out.push(line);
      const lead = out.length > 0 && line ? indent : "";
      if (widthOf(lead + word) <= max) {
        line = lead + word;
      } else {
        const pieces = breakWord(word, max - widthOf(lead));
        for (let i = 0; i < pieces.length - 1; i++) out.push(lead + pieces[i]);
        line = lead + pieces[pieces.length - 1];
      }
    }
    if (line) out.push(line);
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out;
}

/** The whole path from an agent's answer to the Bar's lines, capped at `maxLines` (the last one says it was cut). */
export function toLines(answer: string, maxLines: number, max = LINE_PX): string[] {
  const lines = wrap(stripMarkdown(toAscii(answer)), max);
  if (lines.length === 0) return ["(The agent had nothing to say.)"];
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, Math.max(1, maxLines - 1));
  kept.push("... (answer cut)");
  return kept;
}

/** Short labels for the screens: ASCII, one line, at most `max` characters. */
export function label(text: string, max: number): string {
  const flat = toAscii(text).replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}~`;
}
