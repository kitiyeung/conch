// Answer ages (issue #107): counted on the gateway's clock, so reopening the app or a skewed Bar clock doesn't
// turn an old answer into "just now".
import { test } from "node:test";
import assert from "node:assert/strict";
import { back, type Model, type Tracked } from "../src/lib/views.ts";

const HOUR = 3600_000;

function model(job: Tracked, clockOffsetMs: number | null): Model {
  return {
    loading: false,
    failure: null,
    demo: false,
    backPrivate: true,
    agents: ["main"],
    agent: "main",
    pads: [{ id: "brief", label: "Brief me", public: "Brief", agent: "", last: null }],
    selected: 0,
    jobs: { brief: job },
    mode: "pads",
    answer: null,
    note: null,
    snip: false,
    unread: 0,
    clockOffsetMs,
  };
}

function textOf(m: Model, id: string): string {
  const el = back(m).find((e) => e.id === id) as { text?: string } | undefined;
  return el?.text ?? "";
}

// The Bar's clock runs an hour ahead of the gateway's; the answer ended three hours ago; the app just opened.
const barNow = Date.now();
const gatewayNow = barNow - HOUR;
const endedAt = Math.floor((gatewayNow - 3 * HOUR) / 1000);
const done: Tracked = { id: "j1", state: "done", firedAt: endedAt - 20, endedAt, read: true, seenMs: barNow };

test("an old answer shows its age on the gateway's clock, whatever the Bar's clock says", () => {
  assert.equal(textOf(model(done, gatewayNow - barNow), "b_status"), "Answered 3 h ago.");
});

test("the answer view's caption uses the same age", () => {
  const m = model(done, gatewayNow - barNow);
  m.mode = "answer";
  m.answer = { pad: "brief", lines: ["Hi"], top: 0, error: "" };
  assert.equal(textOf(m, "b_capR"), "MAIN, 3 H AGO");
});

test("without a clock from the plugin, the age counts from when the app saw it", () => {
  assert.equal(textOf(model(done, null), "b_status"), "Answered just now.");
});

test("a running ask counts its seconds from firedAt on the gateway's clock", () => {
  const firedAt = Math.floor((gatewayNow - 42_000) / 1000);
  const run: Tracked = { id: "j2", state: "running", firedAt, endedAt: 0, read: false, seenMs: barNow };
  assert.match(textOf(model(run, gatewayNow - barNow), "b_status"), /^Asking main\.\.\. 4[23] s$/);
});
