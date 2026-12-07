// The agent turn through a fake `api.runtime.subagent`: the reply, the transcript fallback, errors, waiting, and the
// session each mode uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRESET_PADS } from "../src/config.js";
import { openclawRunner, SCREEN_PROMPT, sessionKeyFor, textOf, type SubagentApi } from "../src/runner.js";

function fakeSub(waits: any[], messages: unknown[] = []) {
  const calls: any[] = [];
  const sub: SubagentApi = {
    async run(p) {
      calls.push(["run", p]);
      return { runId: "r1", sessionKey: p.sessionKey };
    },
    async waitForRun(p) {
      calls.push(["wait", p]);
      return waits.shift() ?? { status: "pending" };
    },
    async getSessionMessages(p) {
      calls.push(["messages", p]);
      return { messages };
    },
    async deleteSession(p) {
      calls.push(["delete", p]);
    },
  };
  return { sub, calls };
}

const pads = () => [...PRESET_PADS];

test("the reply text is the run's terminal reply, asked without delivery to chat", async () => {
  const { sub, calls } = fakeSub([{ status: "pending" }, { status: "ok", terminalReply: { disposition: "visible", text: "Do the PR." } }]);
  const run = openclawRunner(sub, pads, () => "daily");
  assert.equal(await run({ pad: "next", agent: "research" }, 5000), "Do the PR.");
  const params = calls[0][1];
  assert.match(params.sessionKey, /^agent:research:subagent:clawpad-\d{4}-\d\d-\d\d$/);
  assert.equal(params.deliver, false);
  assert.equal(params.extraSystemPrompt, SCREEN_PROMPT);
  assert.equal(params.message, PRESET_PADS[1]!.prompt);
  assert.equal(calls.filter((c) => c[0] === "wait").length, 2);
  assert.ok(!calls.some((c) => c[0] === "delete"), "daily sessions are kept");
});

test("a host without terminalReply falls back to the last assistant message; fresh sessions are deleted", async () => {
  const messages = [
    { role: "user", content: "hi" },
    { role: "assistant", content: [{ type: "text", text: "From " }, { type: "tool_use" }, { type: "text", text: "the log" }] },
    { role: "assistant", content: [] },
  ];
  const { sub, calls } = fakeSub([{ status: "ok" }], messages);
  const run = openclawRunner(sub, pads, () => "fresh");
  assert.equal(await run({ pad: "brief", agent: "main" }, 5000), "From the log");
  assert.ok(calls.some((c) => c[0] === "delete"));
});

// Seen on a real gateway (docs/real-gateway-run.md): two pads share the daily session, so its transcript holds the
// other pad's answer; and a NO_REPLY turn ends as status "error" with a silent reply.
test("a run with no visible reply never shows another pad's answer from the shared session", async () => {
  const otherPad = [
    { role: "user", content: "pad-a: ALPHA" },
    { role: "assistant", content: "ALPHA answer for pad A" },
    { role: "user", content: "pad-silent" },
    { role: "assistant", content: "NO_REPLY" },
  ];
  for (const wait of [
    { status: "ok", terminalReply: { disposition: "empty" } },
    { status: "ok", terminalReply: { disposition: "silent" } },
    { status: "error", error: "failed", terminalReply: { disposition: "silent" } },
  ]) {
    const { sub, calls } = fakeSub([wait], otherPad);
    assert.equal(await openclawRunner(sub, pads, () => "daily")({ pad: "brief", agent: "main" }, 5000), "", JSON.stringify(wait));
    assert.ok(!calls.some((c) => c[0] === "messages"), "the shared transcript is not read");
  }
  const empty = fakeSub([{ status: "error", error: "failed", terminalReply: { disposition: "empty" } }]);
  await assert.rejects(openclawRunner(empty.sub, pads, () => "daily")({ pad: "brief", agent: "main" }, 5000), /failed/);
});

test("errors, unknown pads and the deadline reject", async () => {
  const failing = fakeSub([{ status: "error", error: "no credits" }]);
  await assert.rejects(openclawRunner(failing.sub, pads, () => "daily")({ pad: "brief", agent: "main" }, 5000), /no credits/);
  const blank = fakeSub([{ status: "error" }]);
  await assert.rejects(openclawRunner(blank.sub, pads, () => "daily")({ pad: "brief", agent: "main" }, 5000), /The agent run failed/);
  await assert.rejects(openclawRunner(failing.sub, pads, () => "daily")({ pad: "gone", agent: "main" }, 5000), /removed/);
  const slow = fakeSub([]);
  slow.sub.waitForRun = async () => {
    await new Promise((r) => setTimeout(r, 15));
    return { status: "timeout" };
  };
  await assert.rejects(openclawRunner(slow.sub, pads, () => "daily")({ pad: "brief", agent: "main" }, 40), /too long/);
});

test("a timed-out fresh run keeps its session until the run ends, then it is deleted", async () => {
  const { sub, calls } = fakeSub([]);
  let finished = false;
  sub.waitForRun = async () => {
    await new Promise((r) => setTimeout(r, 10));
    return finished ? { status: "ok" } : { status: "timeout" };
  };
  await assert.rejects(openclawRunner(sub, pads, () => "fresh")({ pad: "brief", agent: "main" }, 30), /too long/);
  assert.ok(!calls.some((c) => c[0] === "delete"), "never deleted under a run still going");
  finished = true;
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(calls.filter((c) => c[0] === "delete").length, 1);
});

test("a timed-out fresh run whose wait fails leaves its session", async () => {
  const { sub, calls } = fakeSub([]);
  let n = 0;
  sub.waitForRun = async () => {
    await new Promise((r) => setTimeout(r, 10));
    if (++n > 2) throw new Error("gateway gone");
    return { status: "timeout" };
  };
  await assert.rejects(openclawRunner(sub, pads, () => "fresh")({ pad: "brief", agent: "main" }, 15), /too long/);
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(!calls.some((c) => c[0] === "delete"));
});

test("session keys and message text", () => {
  const at = new Date(2026, 0, 5, 9, 0);
  assert.equal(sessionKeyFor("main", "daily", at), "agent:main:subagent:clawpad-2026-01-05");
  assert.match(sessionKeyFor("main", "fresh", at, "7"), /^agent:main:subagent:clawpad-[a-z0-9]+7$/);
  assert.equal(textOf({ text: "plain" }), "plain");
  assert.equal(textOf(null), "");
  assert.equal(textOf({ content: 5 }), "");
});
