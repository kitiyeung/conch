// The pads wheel on the back (issue #105): the selected pad's name stays clear of the firmware's status icons.
import { test } from "node:test";
import assert from "node:assert/strict";
import { back, type Model, type Tracked } from "../src/lib/views.ts";
import { widthOf, type Font } from "../src/lib/wrap.ts";

/** Centred on x 73, the name must end before x 144 (the icons start at 148). */
const MAX_PX = 140;

function model(label: string, job?: Partial<Tracked>): Model {
  return {
    loading: false,
    failure: null,
    demo: false,
    backPrivate: true,
    agents: ["main"],
    agent: "main",
    pads: [
      { id: "a", label, public: "A", agent: "", last: null },
      { id: "b", label, public: "B", agent: "", last: null },
      { id: "c", label, public: "C", agent: "", last: null },
    ],
    selected: 1,
    jobs: job ? { a: { id: "ja", state: "done", endedAt: 1, read: false, seenMs: 0, ...job }, b: { id: "jb", state: "done", endedAt: 1, read: false, seenMs: 0, ...job } } : {},
    mode: "pads",
    answer: null,
    note: null,
    snip: false,
    unread: 0,
  };
}

function element(m: Model, id: string): { text: string; font: Font } {
  const e = back(m).find((x) => x.id === id);
  assert.ok(e, `no ${id}`);
  return e as unknown as { text: string; font: Font };
}

test("a short name stays whole in the large font", () => {
  const sel = element(model("Brief me"), "b_sel");
  assert.equal(sel.text, "Brief me");
  assert.equal(sel.font, "large");
});

test("a name too wide for large steps down to normal before it is cut", () => {
  // 133 px in large: the asking mark takes it to 147, past the room; 119 in normal.
  assert.equal(element(model("WHATS NEW AT HOME"), "b_sel").font, "large");
  const sel = element(model("WHATS NEW AT HOME", { state: "running" }), "b_sel");
  assert.equal(sel.font, "normal");
  assert.equal(sel.text, "WHATS NEW AT HOME ~");
});

test("an 18-character W label is shortened with ~ and fits", () => {
  const sel = element(model("WWWWWWWWWWWWWWWWWW"), "b_sel");
  assert.ok(sel.text.endsWith("~"), sel.text);
  assert.ok(widthOf(sel.text, sel.font) <= MAX_PX, `${sel.text}: ${widthOf(sel.text, sel.font)} px`);
});

test("the unread and asking marks are kept whole and counted", () => {
  for (const [job, mark] of [[{ state: "done" }, " *"], [{ state: "running" }, " ~"]] as const) {
    const m = model("WWWWWWWWWWWWWWWWWW", job);
    const sel = element(m, "b_sel");
    assert.ok(sel.text.endsWith(`~${mark}`), sel.text);
    assert.ok(widthOf(sel.text, sel.font) <= MAX_PX, sel.text);
    // The neighbour above, in the small font, holds all 18 Ws and the mark.
    assert.equal(element(m, "b_prev").text, `WWWWWWWWWWWWWWWWWW${mark}`);
  }
});

test("a public back names the pad by its public label", () => {
  const m = { ...model("WWWWWWWWWWWWWWWWWW"), backPrivate: false };
  assert.equal(element(m, "b_sel").text, "B");
});

test("the font tables agree with busy-lib's maps on a few known widths", () => {
  // From @busy-app/busy-lib's maps: W is 6 / 8 / 11 / 10 px in small / normal / bold / large.
  assert.deepEqual((["small", "normal", "bold", "large"] as Font[]).map((f) => widthOf("W", f)), [6, 8, 11, 10]);
});
