// The plugin client (issue #108): answer size limits, and the unread answers the listed pads don't show.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { remoteSource, unreadElsewhere, type Pads, type PadInfo } from "../src/lib/source.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answers every request with this body; records whether the body was read. */
function serve(status: number, body: string, headers: Record<string, string> = {}): { read: boolean } {
  const seen = { read: false };
  globalThis.fetch = (async () => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    text: async () => {
      seen.read = true;
      return body;
    },
  })) as unknown as typeof fetch;
  return seen;
}

const PADS = JSON.stringify({ agents: ["main"], agent: "main", pads: [], unread: 0, pollS: 300 });
const source = () => remoteSource("http://gateway.test", "token");

test("a small answer is parsed", async () => {
  serve(200, PADS, { "content-length": String(PADS.length) });
  const result = await source().pads("main");
  assert.ok(result.ok);
});

test("an answer declared too large is still read, then refused", async () => {
  const seen = serve(200, PADS, { "content-length": String(64 * 1024) });
  const result = await source().pads("main");
  assert.deepEqual(result, { ok: false, failure: "bad_answer", detail: "answer too large" });
  assert.ok(seen.read, "the body must be read so the request settles");
});

test("a chunked answer with no length header is measured", async () => {
  serve(200, JSON.stringify({ pads: [], filler: "x".repeat(20 * 1024) }));
  const result = await source().pads("main");
  assert.deepEqual(result, { ok: false, failure: "bad_answer", detail: "answer too large" });
});

test("a refused token wins over the size of its error page", async () => {
  serve(401, "x".repeat(20 * 1024));
  const result = await source().pads("main");
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.failure, "unauthorized");
});

function pad(id: string, last: PadInfo["last"]): PadInfo {
  return { id, label: id, public: id, agent: "", last };
}

function pads(unread: number, list: PadInfo[]): Pads {
  return { agents: ["main", "research"], agent: "main", pads: list, unread, pollS: 300 };
}

test("unread answers shown on the listed pads are not counted twice", () => {
  const done = { id: "j1", state: "done" as const, endedAt: 1, read: false };
  assert.equal(unreadElsewhere(pads(1, [pad("inbox", done)])), 0);
});

test("unread answers for another agent are counted", () => {
  const read = { id: "j1", state: "done" as const, endedAt: 1, read: true };
  const running = { id: "j2", state: "running" as const, endedAt: 0, read: false };
  assert.equal(unreadElsewhere(pads(2, [pad("inbox", read), pad("news", running), pad("cal", null)])), 2);
});

test("the count never goes below zero", () => {
  const done = { id: "j1", state: "done" as const, endedAt: 1, read: false };
  assert.equal(unreadElsewhere(pads(0, [pad("inbox", done)])), 0);
});
