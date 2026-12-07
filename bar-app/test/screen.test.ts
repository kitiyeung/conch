// The frame differ (issue #108): a reset during a draw must not leave the next frame sending too little.
import { test, after } from "node:test";
import assert from "node:assert/strict";

interface Call {
  method: string;
  body: { element_ids?: string[]; elements?: { id: string }[] };
}

const calls: Call[] = [];
let hold: Promise<void> | null = null;

const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
});
globalThis.fetch = (async (_url: string, init: { method: string; body?: string }) => {
  calls.push({ method: init.method, body: init.body ? JSON.parse(init.body) : {} });
  if (hold) await hold;
  return { ok: true, status: 200, text: async () => "" };
}) as unknown as typeof fetch;
(globalThis as Record<string, unknown>).__BUSY_ADDR__ = "bar.test";

const { createScreen } = await import("../src/lib/screen.ts");

const A = { id: "a", type: "text", text: "one" };
const B = { id: "b", type: "text", text: "two" };

test("a reset while a frame is being sent makes the next frame send everything", async () => {
  const screen = createScreen("app", (err) => assert.fail(String(err)));
  await screen.draw([A, B]);

  // The next frame is on its way when Back resets the screen.
  let release!: () => void;
  hold = new Promise((resolve) => (release = resolve));
  const B2 = { ...B, text: "three" };
  const sending = screen.draw([A, B2]);
  screen.reset();
  release();
  await sending;
  hold = null;

  calls.length = 0;
  await screen.draw([A, B2]);
  assert.equal(calls[0]!.method, "DELETE");
  assert.equal(calls[0]!.body.element_ids, undefined, "the whole screen is cleared first");
  const sent = calls.filter((c) => c.method === "POST").flatMap((c) => c.body.elements!.map((e) => e.id));
  assert.deepEqual(sent.sort(), ["a", "b"]);
});

test("without a reset only what changed is sent", async () => {
  const screen = createScreen("app", (err) => assert.fail(String(err)));
  await screen.draw([A, B]);
  calls.length = 0;
  await screen.draw([A, { ...B, text: "four" }]);
  const sent = calls.filter((c) => c.method === "POST").flatMap((c) => c.body.elements!.map((e) => e.id));
  assert.deepEqual(sent, ["b"]);
});
