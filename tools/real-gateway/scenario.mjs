// Drives Conch on a real OpenClaw gateway the way the Bar app does: over the plugin's listener (pads, fire, job).
// Run it after the gateway, the fake Telegram Bot API and model.mjs are up (see ../../docs/real-gateway-run.md).
// Usage: node scenario.mjs            env: TG=http://127.0.0.1:8181  LOGDIR=<folder with model.jsonl>
// It gets the listener address and token the way a user does (asks the agent for clawpad_status in the owner's
// chat), then runs four checks and prints what happened. Exit code 1 if a check failed.
import { readFileSync } from "node:fs";

const TG = process.env.TG ?? "http://127.0.0.1:8181";
const LOGDIR = process.env.LOGDIR ?? ".";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const at = () => `${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s`;
const say = (...a) => console.log(at(), ...a);
let failed = 0;
const check = (ok, what) => {
  say(ok ? "PASS" : "FAIL", what);
  if (!ok) failed++;
};

// 1. The owner asks for Conch's status in their own chat; the reply carries the address and token.
async function ownerStatus() {
  const before = (await (await fetch(`${TG}/sent`)).json()).length;
  await fetch(`${TG}/inject`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "conch status" }) });
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    const sent = (await (await fetch(`${TG}/sent`)).json()).slice(before);
    const hit = sent.map((s) => String(s.text ?? "")).find((t) => /Conch app settings|shown only to the owner/.test(t));
    if (hit) {
      const m = /address (?:<a href="[^"]*">)?(http:\/\/[^\s<,]+)(?:<\/a>)?, token (\S+?)["\\]/.exec(hit);
      return m ? { address: m[1], token: m[2] } : { reply: hit };
    }
  }
  return {};
}

let base = "";
let auth = {};
const api = async (method, path, body) => {
  const res = await fetch(`${base}/clawpad/v1/${path}`, {
    method,
    headers: { ...auth, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
};
const fire = async (pad, agent = "main") => {
  const r = await api("POST", "fire", { pad, agent });
  say(`fire ${pad} -> ${r.status} job ${r.body.id ?? JSON.stringify(r.body)}`);
  return r.body;
};
/** Polls a job like the Bar does (every 2 s) until it is done or failed. */
async function settle(id, limitS = 400) {
  for (let i = 0; i < limitS / 2; i++) {
    const { body } = await api("GET", `job?id=${id}`);
    if (body.state === "done" || body.state === "error") return { ...body, seenAt: Date.now() };
    await sleep(2000);
  }
  return { id, state: "still running" };
}
const show = (j) => `${j.pad}: ${j.state} in ${j.endedAt - j.firedAt} s, ${j.state === "error" ? `error "${j.error}"` : JSON.stringify(j.lines.join(" | "))}`;

/** The model calls since a time, from model.jsonl: when each turn actually reached the model. */
function modelCalls(sinceMs) {
  let rows = [];
  try {
    rows = readFileSync(`${LOGDIR}/model.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  } catch {}
  return rows.filter((r) => Date.parse(r.t) >= sinceMs);
}
const tag = (r) => r.kind ?? "other";

const status = await ownerStatus();
check(Boolean(status.token), `owner's chat: clawpad_status gave the address and token (${status.address ?? JSON.stringify(status)})`);
if (!status.token) process.exit(1);
base = status.address;
auth = { authorization: `Bearer ${status.token}` };

const pads = await api("GET", "pads?agent=main");
check(pads.status === 200, `GET /pads: ${(pads.body.pads ?? []).map((p) => p.id).join(", ")}`);

// 2. Two pads at once for the same agent, daily session.
say("--- two pads at once (daily session)");
let since = Date.now();
const [a, b] = await Promise.all([fire("pad-a"), fire("pad-b")]);
const [ja, jb] = await Promise.all([settle(a.id), settle(b.id)]);
say(show(ja));
say(show(jb));
for (const r of modelCalls(since)) say(`  model call ${tag(r)} at +${((Date.parse(r.t) - since) / 1000).toFixed(1)} s`);
check(ja.state === "done" && /ALPHA answer for pad A/.test(ja.lines.join(" ")), "pad A got its own answer");
check(jb.state === "done" && /BRAVO answer for pad B/.test(jb.lines.join(" ")), "pad B got its own answer");

// 3. A pad whose turn ends with no visible reply, right after another pad in the same session.
say("--- a silent turn next to a visible one");
since = Date.now();
const [c, s] = await Promise.all([fire("pad-a"), fire("silent")]);
const [jc, js] = await Promise.all([settle(c.id), settle(s.id)]);
say(show(jc));
say(show(js));
check(!/answer for pad/.test(js.lines?.join(" ") ?? ""), "the silent pad did not show the other pad's answer");

// 4. A long tool-using "Brief me", with another pad fired while it runs.
say("--- Brief me (tool calls) with pad B fired while it runs");
since = Date.now();
const br = await fire("brief");
await sleep(5000);
const b2 = await fire("pad-b");
const [jbr, jb2] = await Promise.all([settle(br.id), settle(b2.id)]);
say(show(jbr));
say(show(jb2));
const calls = modelCalls(since);
say(`  model calls: ${calls.map((r) => `${tag(r)}${r.out?.tool ? `:${r.out.tool.name}` : ""}@${((Date.parse(r.t) - since) / 1000).toFixed(0)}s`).join(" ")}`);
check(jbr.state === "done" && /Brief \(/.test(jbr.lines.join(" ")), `Brief me finished within the 180 s default (${jbr.endedAt - jbr.firedAt} s)`);
check(jb2.state === "done", `pad B fired during the brief: ${jb2.state} after ${jb2.endedAt - jb2.firedAt} s`);

say(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
