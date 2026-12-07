// The back screen's privacy rules (issue #95): a public back never shows text from the agent run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { back, front, type Model } from "../src/lib/views.ts";

const SECRET = "mail tool: login failed for sam.private@example.com";

function model(backPrivate: boolean, error: string): Model {
  return {
    loading: false,
    failure: null,
    demo: false,
    backPrivate,
    agents: ["main"],
    agent: "main",
    pads: [{ id: "inbox", label: "Sam's inbox", public: "Inbox", agent: "", last: null }],
    selected: 0,
    jobs: { inbox: { id: "j1", state: "error", firedAt: 1, endedAt: 1, read: false, seenMs: 0, startMs: 0 } },
    mode: "answer",
    answer: { pad: "inbox", lines: [], top: 0, error },
    note: null,
    snip: false,
    unread: 0,
    clockOffsetMs: null,
    timeoutS: 180,
    unreachable: false,
  };
}

/** Every string drawn on a list of elements. */
function drawn(elements: unknown[]): string {
  return elements.map((e) => JSON.stringify(e)).join("\n");
}

test("a public back shows a fixed line, never the run's error", () => {
  const out = drawn(back(model(false, SECRET)));
  assert.ok(!out.includes("sam.private"), out);
  assert.ok(!out.includes("login failed"), out);
  assert.ok(out.includes("The agent run failed."), out);
});

test("a public back shows the fixed line when the error is empty", () => {
  const out = drawn(back(model(false, "")));
  assert.ok(out.includes("The agent run failed."), out);
});

test("a private back shows the reason so the person can fix it", () => {
  const out = drawn(back(model(true, SECRET)));
  assert.ok(out.includes("login failed"), out);
});

test("the front never shows the run's error", () => {
  for (const backPrivate of [true, false]) {
    const out = drawn(front(model(backPrivate, SECRET)));
    assert.ok(!out.includes("login failed"), out);
    assert.ok(!out.includes("Sam's inbox"), out);
  }
});
