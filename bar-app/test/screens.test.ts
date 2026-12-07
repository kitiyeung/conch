// Screen layouts (issue #110): every "Who can see the screens" choice, and nothing private on a public screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { back, front, type Model, type Tracked } from "../src/lib/views.ts";
import { privacyOf } from "../src/lib/screens.ts";

const LABEL = "Sam's review notes";
const PUBLIC = "Ask";
const ANSWER = "Sam missed the deadline twice";
const ERROR = "mail tool: login failed for sam.private@example.com";
const PRIVATE_TEXT = [LABEL, ANSWER, "login failed", "sam.private"];

const settings = JSON.parse(readFileSync(new URL("../src/appmeta/settings.json", import.meta.url), "utf8"));
const LAYOUTS: string[] = settings.fields.screens.options.map((o: { value: string }) => o.value);

function job(state: Tracked["state"], read = false): Tracked {
  return { id: "j1", state, endedAt: state === "done" || state === "error" ? 1 : null, read, seenMs: Date.now() } as Tracked;
}

/** The states a screen can be in that involve the pad, with private data in the model wherever it could be. */
function states(layout: string): Array<[string, Model]> {
  const base = (): Model => ({
    loading: false,
    failure: null,
    demo: false,
    ...privacyOf(layout),
    agents: ["main"],
    agent: "main",
    pads: [
      { id: "p0", label: LABEL, public: PUBLIC, agent: "", last: null },
      { id: "p1", label: LABEL, public: PUBLIC, agent: "", last: null },
      { id: "p2", label: LABEL, public: PUBLIC, agent: "", last: null },
    ],
    selected: 1,
    jobs: {},
    mode: "pads",
    answer: null,
    note: null,
    snip: false,
    unread: 0,
  });
  const out: Array<[string, Model]> = [];
  out.push(["pads, not asked", base()]);
  for (const [name, j] of [["asking", job("running")], ["queued", job("queued")], ["unread", job("done")], ["read", job("done", true)], ["failed", job("error")]] as const) {
    const pads = base();
    pads.jobs = { p0: j, p1: j, p2: j };
    pads.unread = j.state === "done" && !j.read ? 3 : 0;
    out.push([`pads, ${name}`, pads]);
    const reading = { ...pads, mode: "answer" as const, answer: { pad: "p1", lines: [ANSWER], top: 0, error: j.state === "error" ? ERROR : "" } };
    out.push([`answer, ${name}`, reading]);
  }
  const offline = base();
  offline.jobs = { p1: job("done") };
  offline.mode = "answer";
  offline.answer = { pad: "p1", lines: [], top: 0, error: ERROR };
  out.push(["answer, fetch failed", offline]);
  return out;
}

/** Every string drawn, lower-cased: captions draw in capitals, and a label in capitals is still the label. */
function drawn(elements: unknown[]): string {
  return elements.map((e) => JSON.stringify(e)).join("\n").toLowerCase();
}

test("the setting offers all four layouts, and the default is front public, back private", () => {
  assert.deepEqual([...LAYOUTS].sort(), ["back_private", "both_private", "both_public", "front_private"]);
  assert.equal(settings.fields.screens.default, "back_private");
  assert.ok(settings.version >= 2, "adding options bumps the settings version");
});

test("each layout maps to its screens; version 1's values keep their meaning", () => {
  assert.deepEqual(privacyOf("back_private"), { frontPrivate: false, backPrivate: true });
  assert.deepEqual(privacyOf("front_private"), { frontPrivate: true, backPrivate: false });
  assert.deepEqual(privacyOf("both_private"), { frontPrivate: true, backPrivate: true });
  assert.deepEqual(privacyOf("both_public"), { frontPrivate: false, backPrivate: false });
});

test("no saved setting, or an unknown one, is the default", () => {
  for (const value of [undefined, null, "", "toString", "__proto__", 3, "Both private"]) {
    assert.deepEqual(privacyOf(value), { frontPrivate: false, backPrivate: true }, String(value));
  }
});

for (const layout of LAYOUTS) {
  const { frontPrivate, backPrivate } = privacyOf(layout);

  test(`${layout}: nothing private on a public screen`, () => {
    for (const [name, m] of states(layout)) {
      for (const [screen, isPrivate, out] of [["front", frontPrivate, drawn(front(m))], ["back", backPrivate, drawn(back(m))]] as const) {
        if (isPrivate) continue;
        for (const secret of PRIVATE_TEXT) assert.ok(!out.includes(secret.toLowerCase()), `${layout}, ${name}: "${secret}" on the public ${screen}\n${out}`);
        assert.ok(out.includes(PUBLIC.toLowerCase()), `${layout}, ${name}: the public ${screen} names the pad by its public label`);
      }
    }
  });

  test(`${layout}: the front never shows an answer or an error`, () => {
    for (const [name, m] of states(layout)) {
      const out = drawn(front(m));
      for (const secret of [ANSWER, "login failed"]) assert.ok(!out.includes(secret.toLowerCase()), `${layout}, ${name}\n${out}`);
    }
  });

  test(`${layout}: a private screen gets the pad's own label`, () => {
    const [, m] = states(layout)[0]!;
    // The front only has 52 px for it, so look for the start of the label.
    if (frontPrivate) assert.ok(drawn(front(m)).includes("sam's"), layout);
    if (backPrivate) assert.ok(drawn(back(m)).includes(LABEL.toLowerCase()), layout);
  });
}

test("a private back shows the answer and the run's error", () => {
  const all = states("both_private");
  const reading = all.find(([n]) => n === "answer, read")![1];
  assert.ok(drawn(back(reading)).includes(ANSWER.toLowerCase()));
  const failed = all.find(([n]) => n === "answer, failed")![1];
  assert.ok(drawn(back(failed)).includes("login failed"));
});
