// A scripted OpenAI-compatible model for Conch's real-gateway run (see ../../docs/real-gateway-run.md).
// The gateway, its subagent runtime, the Telegram channel and the Conch plugin are real; only the model is scripted,
// so the run repeats exactly and needs no key. It answers from the text of the current turn:
//   the "Brief me" preset prompt    -> a long tool-using turn: BRIEF_STEPS exec calls, each `sleep BRIEF_SLEEP`
//   "pad-a: <tag>" / "pad-b: <tag>" -> waits SLOW_MS, then answers "<tag> answer for pad A|B"
//   "pad-silent"                    -> answers SILENT_TEXT (default NO_REPLY: the agent chose to say nothing)
//   "conch status"                  -> calls clawpad_status (through tool_search + dispatch_action, as a model does)
//   "run: <cmd>"                    -> runs a shell command with exec
// Usage: node model.mjs <port> <logDir>   Logs each call to <logDir>/model.jsonl; DUMP=1 also keeps last-request.json.
import http from "node:http";
import { appendFileSync, writeFileSync } from "node:fs";

const [port = "8182", logDir = "."] = process.argv.slice(2);
const BRIEF_STEPS = Number(process.env.BRIEF_STEPS ?? 6);
const BRIEF_SLEEP = Number(process.env.BRIEF_SLEEP ?? 20);
const SLOW_MS = Number(process.env.SLOW_MS ?? 8000);
const SILENT_TEXT = process.env.SILENT_TEXT ?? "NO_REPLY";
const log = (obj) => appendFileSync(`${logDir}/model.jsonl`, JSON.stringify({ t: new Date().toISOString(), ...obj }) + "\n");

const textOf = (m) => (typeof m.content === "string" ? m.content : (m.content ?? []).map((c) => c.text ?? "").join("\n"));
// The current turn starts after the last plain assistant reply.
function turnOf(messages) {
  let i = messages.length - 1;
  while (i >= 0 && !(messages[i].role === "assistant" && !messages[i].tool_calls?.length)) i--;
  return messages.slice(i + 1);
}
let callId = 1;
const call = (name, args) => ({ tool: { id: `call_${callId++}`, name, arguments: JSON.stringify(args) } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Calls a tool directly when the gateway offers it, else finds it with tool_search and runs it with dispatch_action. */
function useTool(name, args, tools, results) {
  const direct = tools.includes(name);
  const steps = direct ? 1 : 2;
  if (results.length >= steps) return { text: `Done. ${textOf(results[results.length - 1])}`.slice(0, 1500) };
  if (direct) return call(name, args);
  if (results.length === 0) return call("tool_search", { query: name.replace(/_/g, " ") });
  return call("dispatch_action", { id: name, args });
}

async function plan(messages, tools) {
  const turn = turnOf(messages);
  // Only the user's own words: the runtime context after them lists recent Conch runs (with their pad prompts).
  const user = turn.filter((m) => m.role === "user").map((m) => textOf(m).split("OpenClaw runtime context:")[0]).join("\n");
  const results = turn.filter((m) => m.role === "tool");
  let m;
  if (/Brief me for the next hour/.test(user)) {
    if (results.length < BRIEF_STEPS) return call("exec", { command: `sleep ${BRIEF_SLEEP}; echo step ${results.length + 1} of ${BRIEF_STEPS}`, yieldMs: (BRIEF_SLEEP + 30) * 1000 });
    return {
      text: [
        `Brief (${BRIEF_STEPS} tool calls, about ${BRIEF_STEPS * BRIEF_SLEEP} s):`,
        "- 10:00 design review, room 4",
        "- 2 messages need you: Sam, Priya",
        "- PR 31 waits for your review",
        "First: answer Sam about the launch date.",
      ].join("\n"),
    };
  }
  if ((m = /pad-(a|b): (\S+)/.exec(user))) {
    await sleep(SLOW_MS);
    return { text: `${m[2]} answer for pad ${m[1].toUpperCase()}` };
  }
  if (/pad-silent/.test(user)) return { text: SILENT_TEXT };
  if (/conch status/i.test(user)) return useTool("clawpad_status", {}, tools, results);
  if ((m = /run:\s*(.+)$/m.exec(user))) return useTool("exec", { command: m[1] }, tools, results);
  return { text: `ok (${user.slice(-80).replace(/\s+/g, " ")})` };
}

const json = (res, code, obj) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(obj));
};
http
  .createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && url.pathname.endsWith("/models")) return json(res, 200, { object: "list", data: [{ id: "scripted", object: "model" }] });
    if (!url.pathname.endsWith("/chat/completions")) return json(res, 404, { error: { message: "nope" } });
    const p = raw ? JSON.parse(raw) : {};
    const messages = p.messages ?? [];
    const tools = (p.tools ?? []).map((t) => t.function?.name);
    if (process.env.DUMP === "1") writeFileSync(`${logDir}/last-request.json`, raw);
    const out = await plan(messages, tools);
    const system = messages.filter((m) => m.role === "system").map(textOf).join("\n");
    const turn = turnOf(messages);
    const userText = turn.filter((m) => m.role === "user").map(textOf).join("\n");
    const lastTool = turn.filter((m) => m.role === "tool").at(-1);
    log({
      kind: /Brief me for the next hour/.test(userText) ? "brief" : (/pad-(a|b):|pad-silent|conch status|run:/i.exec(userText)?.[0] ?? "other"),
      user: userText.slice(-300),
      lastTool: lastTool ? textOf(lastTool).slice(0, 300) : undefined,
      roles: messages.map((m) => m.role).join(","),
      screenPrompt: system.includes("preset button called Conch"),
      tools,
      out,
    });
    const id = `chatcmpl-${Date.now()}`;
    const created = Math.floor(Date.now() / 1000);
    const delta = out.tool
      ? { role: "assistant", tool_calls: [{ index: 0, id: out.tool.id, type: "function", function: { name: out.tool.name, arguments: out.tool.arguments } }] }
      : { role: "assistant", content: out.text };
    const finish = out.tool ? "tool_calls" : "stop";
    const usage = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 };
    if (p.stream) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model: "scripted", choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model: "scripted", choices: [{ index: 0, delta: {}, finish_reason: finish }], usage })}\n\n`);
      res.end("data: [DONE]\n\n");
    } else {
      const message = out.tool ? { role: "assistant", content: null, tool_calls: delta.tool_calls } : { role: "assistant", content: out.text };
      json(res, 200, { id, object: "chat.completion", created, model: "scripted", choices: [{ index: 0, message, finish_reason: finish }], usage });
    }
  })
  .listen(Number(port), "127.0.0.1", () => console.log(`scripted Conch model on ${port}`));
