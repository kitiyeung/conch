// What the app fetches for which screen (issues #97, #106): with a public back, an answer's lines and the run's error
// never leave the gateway, and a poll nobody could read never marks an answer read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openQuery, pollQuery, STATUS } from "../src/lib/fetching.ts";
import { jobPath, remoteSource } from "../src/lib/source.ts";
import type { Model, Tracked } from "../src/lib/views.ts";

function model(backPrivate: boolean, viewing: boolean): Model {
  return {
    loading: false,
    failure: null,
    demo: false,
    backPrivate,
    agents: ["main"],
    agent: "main",
    pads: [{ id: "brief", label: "Brief me", public: "Brief", agent: "", last: null }],
    selected: 0,
    jobs: {},
    mode: viewing ? "answer" : "pads",
    answer: viewing ? { pad: "brief", lines: [], top: 0, error: "" } : null,
    note: null,
    snip: false,
    unread: 0,
    timeoutS: 180,
    unreachable: false,
  };
}

const job = (state: Tracked["state"]): Tracked => ({ id: "j1", state, endedAt: 0, read: false, seenMs: 0, startMs: 0 });

test("polling: lines and read only when a private back shows the ask", () => {
  assert.deepEqual(pollQuery(model(true, true), "brief"), { lines: true, read: true });
  assert.deepEqual(pollQuery(model(true, true), "other"), STATUS);
  assert.deepEqual(pollQuery(model(true, false), "brief"), STATUS);
  assert.deepEqual(pollQuery(model(false, true), "brief"), STATUS, "a public back never fetches or marks read");
  assert.deepEqual(pollQuery(model(false, false), "brief"), STATUS);
});

test("opening on a private back fetches the answer, and a failed ask's reason (#106)", () => {
  assert.deepEqual(openQuery(model(true, false), job("done")), { lines: true, read: true });
  assert.deepEqual(openQuery(model(true, false), job("error")), { lines: true, read: true });
});

test("opening on a public back marks an answer read without its lines, and fetches nothing for a failure", () => {
  assert.deepEqual(openQuery(model(false, false), job("done")), { lines: false, read: true });
  assert.equal(openQuery(model(false, false), job("error")), null);
});

test("opening a running ask fetches nothing: the poll does", () => {
  for (const backPrivate of [true, false]) {
    assert.equal(openQuery(model(backPrivate, false), job("running")), null);
    assert.equal(openQuery(model(backPrivate, false), job("queued")), null);
    assert.equal(openQuery(model(backPrivate, false), undefined), null);
  }
});

test("the job route asks for status only unless lines are wanted", () => {
  assert.equal(jobPath("j 1", { lines: true, read: true }), "job?id=j%201&read=1");
  assert.equal(jobPath("j1", { lines: true, read: false }), "job?id=j1");
  assert.equal(jobPath("j1", { lines: false, read: false }), "job?id=j1&status=1");
  assert.equal(jobPath("j1", { lines: false, read: true }), "job?id=j1&status=1&read=1");
});

test("a status-only answer from an older plugin that still sends lines is dropped", async (t) => {
  const body = JSON.stringify({ id: "j1", state: "error", endedAt: 5, read: false, lines: ["secret"], error: "login failed for sam" });
  const seen: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    seen.push(url);
    return new Response(body, { status: 200 });
  });
  const source = remoteSource("http://bar.invalid/", "t");
  const status = await source.job("j1", STATUS);
  assert.ok(status.ok);
  assert.deepEqual(status.value.lines, []);
  assert.equal(status.value.error, "");
  assert.equal(status.value.state, "error");
  const full = await source.job("j1", { lines: true, read: true });
  assert.ok(full.ok);
  assert.equal(full.value.error, "login failed for sam");
  assert.deepEqual(seen, ["http://bar.invalid/clawpad/v1/job?id=j1&status=1", "http://bar.invalid/clawpad/v1/job?id=j1&read=1"]);
});
