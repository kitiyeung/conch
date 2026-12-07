// The plugin as a whole (src/index.ts) through a fake OpenClaw API: the Bar's routes over HTTP with the token, an ask
// end to end, the tools, saved pads across a restart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import entry, { ownerDirectChat } from "../src/index.js";

/** The owner in their direct chat with the agent (the default dmScope collapses DMs into the agent's main session). */
const OWNER = { senderIsOwner: true, sessionKey: "agent:main:main" };

async function harness(pluginConfig: Record<string, unknown>, opts: { stateDir?: string; reply?: string; config?: unknown } = {}) {
  let factory: ((ctx: any) => any[]) | null = null;
  let service: any = null;
  const logs: string[] = [];
  const runs: any[] = [];
  const api: any = {
    pluginConfig,
    config: opts.config ?? { agents: { entries: { main: {}, research: {} } } },
    logger: { info: (m: string) => logs.push(m), warn: (m: string) => logs.push(`WARN ${m}`) },
    registerTool: (f: any) => (factory = f),
    registerService: (s: any) => (service = s),
    runtime: {
      subagent: {
        run: async (p: any) => (runs.push(p), { runId: `r${runs.length}` }),
        waitForRun: async () => ({ status: "ok", terminalReply: { disposition: "visible", text: opts.reply ?? "## Brief\n- **9:30** standup\n- Reply to Sam" } }),
        getSessionMessages: async () => ({ messages: [] }),
        deleteSession: async () => undefined,
      },
    },
  };
  (entry as any).register(api);
  const dir = opts.stateDir ?? (await mkdtemp(join(tmpdir(), "clawpad-plugin-")));
  let url = "";
  let token = (pluginConfig.listen as any)?.token ?? "";
  const tool = async (name: string, params: Record<string, unknown>, ctx: any = OWNER) =>
    (await factory!(ctx).find((t) => t.name === name).execute("call", params)).content[0].text as string;
  return {
    logs,
    runs,
    dir,
    tool,
    async start() {
      await service.start({ stateDir: dir });
      url = /listener for the Bar app on (\S+)/.exec(logs.join("\n"))![1]!.replace("0.0.0.0", "127.0.0.1");
      if (!token) token = /token (\S+)/.exec(await tool("clawpad_status", {}))![1]!;
    },
    stop: () => service.stop(),
    async bar(method: string, path: string, body?: unknown, auth = true) {
      const res = await fetch(`${url}${path}`, {
        method,
        headers: auth ? { authorization: `Bearer ${token}` } : {},
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, json: (await res.json()) as any };
    },
  };
}

const listen = { host: "127.0.0.1", port: 0 };

test("an ask from the Bar, end to end", async () => {
  const p = await harness({ listen });
  await p.start();
  try {
    assert.equal((await p.bar("GET", "/clawpad/v1/health", undefined, false)).status, 200);
    assert.equal((await p.bar("GET", "/clawpad/v1/pads", undefined, false)).status, 401);
    assert.equal((await p.bar("GET", "/nope")).status, 404);

    const pads = (await p.bar("GET", "/clawpad/v1/pads?agent=research")).json;
    assert.deepEqual(pads.agents, ["main", "research"]);
    assert.equal(pads.timeoutS, 180, "the default timeout goes to the Bar (#98)");
    assert.equal(pads.agent, "research");
    assert.equal(pads.pads[0].label, "Brief me");
    assert.equal(pads.pads[0].last, null);
    const nowS = Math.floor(Date.now() / 1000);
    assert.ok(Math.abs(pads.now - nowS) <= 1, "pads carry the gateway's clock in epoch seconds");
    assert.equal((await p.bar("GET", "/clawpad/v1/pads?agent=nobody")).json.agent, "main");

    assert.equal((await p.bar("POST", "/clawpad/v1/fire", { pad: "nope", agent: "main" })).status, 404);
    assert.equal((await p.bar("POST", "/clawpad/v1/fire", { agent: "main" })).status, 400);
    assert.equal((await p.bar("POST", "/clawpad/v1/fire", "junk")).status, 400);
    const fired = await p.bar("POST", "/clawpad/v1/fire", { pad: "brief", agent: "research" });
    assert.equal(fired.status, 202);
    assert.equal(fired.json.agent, "research");
    assert.equal(p.runs[0].deliver, false);
    assert.match(p.runs[0].sessionKey, /^agent:research:subagent:clawpad-/);

    await new Promise((r) => setTimeout(r, 20));
    const unreadJob = (await p.bar("GET", `/clawpad/v1/job?id=${fired.json.id}`)).json;
    assert.equal(unreadJob.state, "done");
    assert.deepEqual(unreadJob.lines, ["Brief", "- 9:30 standup", "- Reply to Sam"]);
    // A public back asks for status only: the answer's lines and the error never leave the gateway.
    const status = await p.bar("GET", `/clawpad/v1/job?id=${fired.json.id}&status=1`);
    assert.equal(status.json.state, "done");
    assert.equal("lines" in status.json, false);
    assert.equal("error" in status.json, false);
    assert.doesNotMatch(JSON.stringify(status.json), /standup/);
    assert.equal((await p.bar("GET", "/clawpad/v1/pads?agent=research")).json.unread, 1);
    // Opening it on a public back marks it read, still without the lines.
    const opened = await p.bar("GET", `/clawpad/v1/job?id=${fired.json.id}&status=1&read=1`);
    assert.equal(opened.json.read, true);
    assert.equal("lines" in opened.json, false);
    const after = (await p.bar("GET", "/clawpad/v1/pads?agent=research")).json;
    assert.equal(after.unread, 0);
    assert.equal(after.pads[0].last.state, "done");
    assert.ok(after.now >= after.pads[0].last.endedAt, "an age is now - endedAt on the same clock");
    assert.equal((await p.bar("GET", "/clawpad/v1/job?id=zzz")).status, 404);
    assert.equal((await p.bar("DELETE", "/clawpad/v1/job")).status, 404);
  } finally {
    await p.stop();
  }
});

test("the token is generated once, private to the owner, and kept", async () => {
  const p = await harness({ listen });
  await p.start();
  const status = await p.tool("clawpad_status", {});
  assert.match(status, /Pads \(5\): Brief me, What's next\?/);
  assert.match(status, /Agents on the Bar: main, research/);
  assert.doesNotMatch(await p.tool("clawpad_status", {}, { senderIsOwner: false }), /token [A-Za-z0-9_-]{16}/);
  assert.doesNotMatch(await p.tool("clawpad_status", {}, {}), /token [A-Za-z0-9_-]{16}/, "an unproven sender never sees the token");
  const file = join(p.dir, "clawpad", "listener-token");
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const token = (await readFile(file, "utf8")).trim();
  await p.stop();
  const again = await harness({ listen }, { stateDir: p.dir });
  await again.start();
  assert.match(await again.tool("clawpad_status", {}), new RegExp(`token ${token}`));
  await again.stop();
});

test("agents set the pads, the Bar sees them, they survive a restart, reset goes back", async () => {
  const p = await harness({ listen: { ...listen, token: "configured-token-123456" }, agents: ["home"], timeoutSeconds: 300 }, { config: {} });
  await p.start();
  try {
    assert.match(await p.tool("clawpad_set_pads", { pads: [{ label: "Lights", prompt: "Turn the lights off" }] }, { senderIsOwner: false }), /Only the owner/);
    assert.match(await p.tool("clawpad_set_pads", { pads: [{ label: "Lights", prompt: "Turn the lights off" }] }, {}), /Only the owner/, "unproven is not the owner");
    assert.match(await p.tool("clawpad_set_pads", { pads: [{ label: "", prompt: "" }] }), /No usable pads/);
    const set = await p.tool("clawpad_set_pads", {
      pads: [
        { label: "Lights off", prompt: "Turn the lights off", public: "Lights" },
        { label: "Weather", prompt: "Weather now?", agent: "home" },
      ],
    });
    assert.match(set, /2 pads: Lights off, Weather/);
    assert.match(set, /^1\. Lights off \(front: Lights\): Turn the lights off$/m, "the reply lists every prompt in full");
    assert.match(set, /^2\. Weather \(front: Pad 2\) \[home\]: Weather now\?$/m);
    assert.equal((await stat(join(p.dir, "clawpad", "pads.json"))).mode & 0o777, 0o600, "pads.json is private to the gateway's user");
    const pads = (await p.bar("GET", "/clawpad/v1/pads")).json;
    assert.deepEqual(pads.agents, ["home"]);
    assert.equal(pads.timeoutS, 300, "the Bar caps its wait at the configured timeout (#98)");
    assert.deepEqual(pads.pads.map((x: any) => x.public), ["Lights", "Pad 2"], "no public label falls back to Pad N, never the private label");
  } finally {
    await p.stop();
  }
  const again = await harness({ listen: { ...listen, token: "configured-token-123456" } }, { stateDir: p.dir, config: {} });
  await again.start();
  try {
    assert.match(await again.tool("clawpad_status", {}), /Pads \(2\): Lights off, Weather \[home\]/);
    assert.match(await again.tool("clawpad_status", {}), /Agents on the Bar: main/, "no roster at all falls back to main");
    const reset = await again.tool("clawpad_set_pads", { reset: true });
    assert.match(reset, /5 pads: Brief me/);
    assert.match(reset, /^5\. Standup notes \(front: Standup\): Write my standup/m, "a reset lists the prompts too");
  } finally {
    await again.stop();
  }
});

test("saved pads win over the config pads until a reset", async () => {
  const p = await harness({ listen, pads: [{ label: "From config", prompt: "Config ask" }] });
  await p.start();
  await p.tool("clawpad_set_pads", { pads: [{ label: "From chat", prompt: "Chat ask" }] });
  await p.stop();
  const edited = [{ label: "Edited config", prompt: "New config ask" }];
  const again = await harness({ listen, pads: edited }, { stateDir: p.dir });
  await again.start();
  try {
    assert.match(await again.tool("clawpad_status", {}), /Pads \(1\): From chat/, "a config edit does nothing while pads are saved");
    assert.match(await again.tool("clawpad_set_pads", { reset: true }), /1 pads: Edited config/);
  } finally {
    await again.stop();
  }
  const third = await harness({ listen, pads: edited }, { stateDir: p.dir });
  await third.start();
  try {
    assert.match(await third.tool("clawpad_status", {}), /Pads \(1\): Edited config/, "after a reset the config pads load again");
  } finally {
    await third.stop();
  }
});

test("a pad redefined with a new prompt never shows the old answer; a relabel keeps it", async () => {
  const p = await harness({ listen });
  await p.start();
  try {
    await p.tool("clawpad_set_pads", { pads: [{ id: "brief", label: "Brief", prompt: "Old ask" }] });
    const fired = await p.bar("POST", "/clawpad/v1/fire", { pad: "brief", agent: "main" });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await p.bar("GET", "/clawpad/v1/pads?agent=main")).json.pads[0].last.state, "done");
    await p.tool("clawpad_set_pads", { pads: [{ id: "brief", label: "Brief me", prompt: "Old ask" }] });
    assert.equal((await p.bar("GET", "/clawpad/v1/pads?agent=main")).json.pads[0].last.id, fired.json.id, "same prompt, same answer");
    await p.tool("clawpad_set_pads", { pads: [{ id: "brief", label: "Brief me", prompt: "A different ask" }] });
    const after = (await p.bar("GET", "/clawpad/v1/pads?agent=main")).json;
    assert.equal(after.pads[0].last, null);
    assert.equal(after.unread, 0);
    assert.equal((await p.bar("GET", `/clawpad/v1/job?id=${fired.json.id}`)).status, 404);
  } finally {
    await p.stop();
  }
});

test("the token is shown only in the owner's direct chat, never in a group", async () => {
  const p = await harness({ listen }, { config: { agents: { entries: { main: {} } }, session: { mainKey: "home" } } });
  await p.start();
  try {
    const shown = /token [A-Za-z0-9_-]{24}/;
    const owner = (sessionKey: string, extra: Record<string, unknown> = {}) => ({ senderIsOwner: true, sessionKey, ...extra });
    assert.match(await p.tool("clawpad_status", {}, owner("agent:main:home")), shown, "the configured main key is the direct session");
    assert.match(await p.tool("clawpad_status", {}, owner("agent:main:telegram:direct:42")), shown);
    const group = await p.tool("clawpad_status", {}, owner("agent:main:telegram:group:-1001"));
    assert.doesNotMatch(group, shown);
    assert.match(group, /only to the owner, in their own direct chat/);
    assert.doesNotMatch(await p.tool("clawpad_status", {}, owner("agent:main:main")), shown, "main is not the main key here");
    assert.match(await p.tool("clawpad_status", {}, owner("agent:main:whatever", { memoryAudience: { kind: "owner-private" } })), shown);
  } finally {
    await p.stop();
  }
});

test("which chats count as the owner's direct chat", () => {
  const yes = ["agent:main:main", "AGENT:Main:Main", "agent:x:telegram:direct:1", "agent:x:discord:acct:dm:9", "agent:x:telegram:direct:1:thread:3"];
  for (const sessionKey of yes) assert.equal(ownerDirectChat({ senderIsOwner: true, sessionKey }), true, sessionKey);
  const no = [
    "agent:main:telegram:group:1",
    "agent:main:slack:channel:c1",
    "agent:main:slack:channel:c1:direct:x",
    "agent:main:subagent:clawpad-2026-12-01",
    "agent:main:cron:daily",
    "global",
    "main",
    "agent:main:",
    "",
  ];
  for (const sessionKey of no) assert.equal(ownerDirectChat({ senderIsOwner: true, sessionKey }), false, sessionKey);
  assert.equal(ownerDirectChat({ senderIsOwner: true }), false, "no session key: unknown, refused");
  assert.equal(ownerDirectChat({ sessionKey: "agent:main:main" }), false, "unproven sender");
  assert.equal(ownerDirectChat({ senderIsOwner: false, sessionKey: "agent:main:main", memoryAudience: { kind: "owner-private" } }), false);
  assert.equal(ownerDirectChat({ senderIsOwner: true, sessionKey: "agent:main:telegram:group:1", memoryAudience: { kind: "conversation" } }), false);
});

test("a short configured token is ignored, with a warning, and a generated one is used", async () => {
  const p = await harness({ listen: { ...listen, token: "abc" } });
  await p.start();
  try {
    assert.match(p.logs.join("\n"), /WARN clawpad: listen\.token is shorter than 16 characters/);
    const status = await p.tool("clawpad_status", {});
    const token = /token (\S+)/.exec(status)![1]!;
    assert.notEqual(token, "abc");
    assert.equal(token, (await readFile(join(p.dir, "clawpad", "listener-token"), "utf8")).trim());
    const res = await fetch(/address (\S+),/.exec(status)![1]! + "/clawpad/v1/pads", { headers: { authorization: "Bearer abc" } });
    assert.equal(res.status, 401, "the short token does not open the listener");
  } finally {
    await p.stop();
  }
});
