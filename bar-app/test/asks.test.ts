// An ask never stays "Asking..." for good (issue #98): a lost job ends, a silent plugin is shown and polled less,
// and the wait is capped at the plugin's timeout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BACKOFF_S, JOB_POLL_MS, lose, MARGIN_S, merge, overdue, pollDelayMs, started, UNREACHABLE_AFTER } from "../src/lib/asks.ts";
import { openQuery } from "../src/lib/fetching.ts";
import { remoteSource } from "../src/lib/source.ts";
import { back, front, type Model, type Tracked } from "../src/lib/views.ts";

const info = (state: Tracked["state"], id = "j1") => ({ id, state, endedAt: 0, read: false });

function model(backPrivate: boolean, job: Tracked, unreachable = false): Model {
  return {
    loading: false,
    failure: null,
    demo: false,
    backPrivate,
    agents: ["main"],
    agent: "main",
    pads: [{ id: "inbox", label: "Sam's inbox", public: "Inbox", agent: "", last: null }],
    selected: 0,
    jobs: { inbox: job },
    mode: "answer",
    answer: { pad: "inbox", lines: [], top: 0, error: "" },
    note: null,
    snip: false,
    unread: 0,
    timeoutS: 180,
    unreachable,
  };
}

const drawn = (elements: unknown[]) => elements.map((e) => JSON.stringify(e)).join("\n");

test("polls follow the normal schedule, then back off once the plugin stops answering", () => {
  assert.equal(pollDelayMs(0, 0), JOB_POLL_MS[0]);
  assert.equal(pollDelayMs(99, UNREACHABLE_AFTER - 1), JOB_POLL_MS[JOB_POLL_MS.length - 1]);
  assert.equal(pollDelayMs(0, UNREACHABLE_AFTER), BACKOFF_S[0]! * 1000);
  assert.equal(pollDelayMs(0, UNREACHABLE_AFTER + 1), BACKOFF_S[1]! * 1000);
  assert.equal(pollDelayMs(0, 99), BACKOFF_S[BACKOFF_S.length - 1]! * 1000);
});

test("the timeout clock restarts while queued and holds once running", () => {
  let job = started(info("queued"), 1000);
  job = merge(job, info("queued"), 50_000).job;
  assert.equal(job.startMs, 50_000, "a queued ask waits for a slot: its run has not started");
  job = merge(job, info("running"), 60_000).job;
  assert.equal(job.startMs, 50_000);
  job = merge(job, info("running"), 90_000).job;
  assert.equal(job.startMs, 50_000);
  assert.equal(job.seenMs, 1000, "the seconds counter still counts from Start");
  const end = merge(job, info("done"), 95_000);
  assert.ok(end.finished);
  assert.equal(end.job.seenMs, 95_000);
});

test("an ask is overdue only past the plugin's timeout plus the margin", () => {
  const job = started(info("running"), 0);
  const limit = (180 + MARGIN_S) * 1000;
  assert.equal(overdue(job, 180, limit), false);
  assert.equal(overdue(job, 180, limit + 1), true);
  assert.equal(overdue(job, 600, limit + 1), false, "a longer plugin timeout waits longer");
  assert.equal(overdue({ ...job, state: "done" }, 180, limit * 10), false, "a finished ask never times out");
});

test("a lost ask ends: no longer running, so Start may fire again, and nothing is fetched for it", () => {
  for (const why of ["gone", "late"] as const) {
    const job = lose(started(info("running"), 0), why, 5000);
    assert.equal(job.state, "error");
    assert.equal(job.lost, why);
    assert.equal(job.seenMs, 5000);
    for (const backPrivate of [true, false]) assert.equal(openQuery(model(backPrivate, job), job), null);
  }
});

test("a lost ask's screens use the Bar's own words, on both backs, and the front stays generic", () => {
  for (const backPrivate of [true, false]) {
    const gone = drawn(back(model(backPrivate, lose(started(info("running"), 0), "gone", 0))));
    assert.ok(gone.includes("The answer is gone."), gone);
    assert.ok(gone.includes("Press Start."), gone);
    assert.ok(gone.includes("TRY AGAIN"), gone);
    const late = drawn(back(model(backPrivate, lose(started(info("running"), 0), "late", 0))));
    assert.ok(late.includes("No word from the plugin."), late);
    const f = drawn(front(model(backPrivate, lose(started(info("running"), 0), "gone", 0))));
    assert.ok(f.includes("No answer"), f);
    assert.ok(!f.includes("Sam"), f);
  }
});

test("after failed polls the asking screen says the plugin can't be reached; the front still says Asking", () => {
  const job = started(info("running"), Date.now());
  const ok = drawn(back(model(true, job)));
  assert.ok(ok.includes("Back keeps it running."), ok);
  const away = drawn(back(model(true, job, true)));
  assert.ok(away.includes("Can't reach the plugin."), away);
  assert.ok(drawn(front(model(false, job, true))).includes("Asking..."));
});

test("a 404 from the plugin is its own failure, not offline; other errors stay offline", async (t) => {
  const statuses = [404, 500];
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: statuses.shift()! }));
  const source = remoteSource("http://bar.invalid", "t");
  const gone = await source.job("j1", { lines: false, read: false });
  assert.ok(!gone.ok && gone.failure === "gone");
  const down = await source.job("j1", { lines: false, read: false });
  assert.ok(!down.ok && down.failure === "offline");
});

test("the pads carry the plugin's timeout, with the config default for an older plugin", async (t) => {
  const bodies = [{ pads: [], timeoutS: 300 }, { pads: [] }, { pads: [], timeoutS: 99999 }];
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(bodies.shift()), { status: 200 }));
  const source = remoteSource("http://bar.invalid", "t");
  const timeouts: number[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await source.pads("main");
    assert.ok(r.ok);
    timeouts.push(r.value.timeoutS);
  }
  assert.deepEqual(timeouts, [300, 180, 900]);
});
