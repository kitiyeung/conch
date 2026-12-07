// The answer formatter: whatever an agent writes, the Bar gets printable ASCII lines that fit its back screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { label, LINE_PX, stripMarkdown, toAscii, toLines, widthOf, wrap } from "../src/format.js";

const printable = (s: string) => /^[\x20-\x7E]*$/.test(s);

test("typography folds to ASCII and emoji and accents go", () => {
  assert.equal(toAscii("“Ship it” — now… ✅ café 🚀"), '"Ship it" - now...  cafe ');
  assert.equal(toAscii("a\tb\nc"), "a b\nc");
  assert.equal(toAscii("温度 20°C"), " 20 degC");
});

test("Markdown flattens to plain text", () => {
  const md = [
    "# Today",
    "**Two** things need *you*:",
    "* Review [PR #31](https://x.test/31) `now`",
    "- [x] Done ~~old~~",
    "> quoted",
    "```",
    "code line",
    "```",
    "| who | what |",
    "|---|---|",
    "| Sam | call |",
    "---",
    "![logo](a.png) <https://example.com>",
  ].join("\n");
  assert.deepEqual(stripMarkdown(md).split("\n"), [
    "Today",
    "Two things need you:",
    "- Review PR #31 now",
    "- Done old",
    "quoted",
    "code line",
    "who, what",
    "Sam, call",
    "logo https://example.com",
  ]);
  assert.equal(stripMarkdown("snake_case_name and 2*3*4"), "snake_case_name and 2*3*4", "no false emphasis");
});

test("widths follow the Bar's proportional small font", () => {
  assert.equal(widthOf("i"), 2);
  assert.equal(widthOf("m"), 6);
  assert.equal(widthOf("WW"), 12);
  assert.equal(widthOf("\u00e9"), 4, "outside ASCII counts as an average glyph");
});

test("wrap keeps every line within the screen and keeps paragraphs and lists readable", () => {
  const text = "First paragraph with quite a few words that will need to wrap over more than one line.\n\n\n- a list item that is long enough to wrap onto a second line here\nSupercalifragilisticexpialidocious-and-even-longer-words-get-broken";
  const lines = wrap(text);
  for (const line of lines) assert.ok(widthOf(line) <= LINE_PX, `too wide: ${line}`);
  assert.equal(lines.filter((l) => l === "").length, 1, "blank runs collapse to one");
  const item = lines.findIndex((l) => l.startsWith("- a list"));
  assert.ok(lines[item + 1]!.startsWith("  "), "list continuation is indented");
  assert.ok(lines.some((l) => l.startsWith("Supercali")));
  assert.deepEqual(wrap("\n\nhi\n\n"), ["hi"]);
});

test("toLines caps long answers and never returns nothing", () => {
  const long = Array.from({ length: 40 }, (_, i) => `Line ${i}`).join("\n");
  const lines = toLines(long, 10);
  assert.equal(lines.length, 10);
  assert.equal(lines[9], "... (answer cut)");
  assert.deepEqual(toLines("🚀🚀", 10), ["(The agent had nothing to say.)"]);
  const random = toLines("Ünïcödé “mess” — with **bold** and a | table | row |\n" + "x".repeat(300), 60);
  for (const line of random) assert.ok(printable(line) && widthOf(line) <= LINE_PX);
});

test("labels are one short ASCII line", () => {
  assert.equal(label("  Brief\n me  ", 18), "Brief me");
  assert.equal(label("Summarise everything today", 10), "Summarise~");
});
