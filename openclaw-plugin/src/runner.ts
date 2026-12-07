// Runs one ask as an agent turn through OpenClaw's plugin runtime (docs/plugins/sdk-runtime/background-work.md):
// `api.runtime.subagent.run` starts the turn on the agent's own session with its normal tools, `waitForRun` waits
// for it, and the answer is the run's terminal reply (or, on hosts without one, the session's last assistant message).
// `deliver: false` keeps the answer off the user's chat channels: it goes to the Bar only.
import type { Pad } from "./config.js";
import { TimeoutError, type Runner } from "./jobs.js";

/** The part of `api.runtime.subagent` this plugin uses. */
export interface SubagentApi {
  run(params: {
    sessionKey: string;
    message: string;
    extraSystemPrompt?: string;
    deliver?: boolean;
    idempotencyKey?: string;
  }): Promise<{ runId: string; sessionKey?: string }>;
  waitForRun(params: { runId: string; timeoutMs?: number }): Promise<{
    status: "ok" | "timeout" | "error" | "pending";
    error?: string;
    terminalReply?: { disposition: "visible"; text: string } | { disposition: "silent" } | { disposition: "empty" };
  }>;
  getSessionMessages(params: { sessionKey: string; limit?: number }): Promise<{ messages: unknown[] }>;
  deleteSession(params: { sessionKey: string }): Promise<void>;
}

/** Tells the agent where its answer goes. Kept short: it is added to every Conch turn. */
export const SCREEN_PROMPT = [
  "This request came from the user's BUSY Bar (a desk device), from a preset button called Conch.",
  "Your answer is shown on a small grayscale screen: about 35 characters per line, 6 lines visible, the user scrolls with a wheel.",
  "Answer in plain text: no Markdown, tables, emoji or links. Lead with the answer. Short lines, '- ' for lists.",
  "Aim for 12 lines or fewer. Do not ask follow-up questions; the user can't reply from the Bar.",
].join(" ");

/** "2026-11-30" in the gateway's local time. */
function day(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The session an ask runs in: one per agent per day (follow-ups have context), or a fresh one each time. */
export function sessionKeyFor(agent: string, mode: "daily" | "fresh", now = new Date(), nonce = ""): string {
  const tail = mode === "daily" ? day(now) : `${now.getTime().toString(36)}${nonce}`;
  return `agent:${agent}:subagent:clawpad-${tail}`;
}

/** The text of one transcript message, whatever shape the runtime gives it. */
export function textOf(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const m = message as Record<string, unknown>;
  const content = m.content ?? m.text;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part === "object" && (part as Record<string, unknown>).type === "text" ? String((part as Record<string, unknown>).text ?? "") : ""))
      .join("")
      .trim();
  }
  return "";
}

function lastAssistantText(messages: unknown[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as Record<string, unknown> | null;
    if (m && typeof m === "object" && m.role === "assistant") {
      const text = textOf(m);
      if (text) return text;
    }
  }
  return "";
}

/** After a timeout, how long a fresh-mode run may go on before its session is left in place: 30 waits of 30 s. */
const LINGER_WAITS = 30;

/**
 * The plugin SDK has no way to stop a run, so a fresh session is deleted only once its run has ended: never under
 * a turn that is still going. Gives up (and leaves the session) after LINGER_WAITS or if waiting fails.
 */
async function deleteWhenDone(sub: SubagentApi, runId: string, sessionKey: string): Promise<void> {
  try {
    for (let i = 0; i < LINGER_WAITS; i++) {
      const { status } = await sub.waitForRun({ runId, timeoutMs: 30_000 });
      if (status === "ok" || status === "error") {
        await sub.deleteSession({ sessionKey });
        return;
      }
    }
  } catch {
    // Leave the session: deleting it under a run that may still be going is worse than keeping it.
  }
}

export function openclawRunner(sub: SubagentApi, pads: () => Pad[], mode: () => "daily" | "fresh"): Runner {
  let nonce = 0;
  return async ({ pad: padId, agent }, timeoutMs) => {
    const pad = pads().find((p) => p.id === padId);
    if (!pad) throw new Error("That pad was removed");
    nonce += 1;
    const runMode = mode();
    const sessionKey = sessionKeyFor(agent, runMode, new Date(), String(nonce));
    const started = await sub.run({ sessionKey, message: pad.prompt, extraSystemPrompt: SCREEN_PROMPT, deliver: false });
    const key = started.sessionKey ?? sessionKey;
    const deadline = Date.now() + timeoutMs;
    let ended = false;
    try {
      for (;;) {
        const left = deadline - Date.now();
        if (left <= 0) throw new TimeoutError("The agent took too long");
        const result = await sub.waitForRun({ runId: started.runId, timeoutMs: Math.min(left, 30_000) });
        if (result.status === "pending" || result.status === "timeout") continue;
        ended = true;
        const reply = result.terminalReply;
        // OpenClaw 2026.11.4 ends a turn whose agent chose to stay silent (NO_REPLY) as an error ("failed") with a
        // silent reply. For the Bar that is "nothing to say", not a failure.
        if (result.status === "error" && reply?.disposition !== "silent") throw new Error(result.error || "The agent run failed");
        if (reply?.disposition === "visible" && reply.text.trim()) return reply.text;
        // The run says it has no visible answer. Don't look in the transcript: in daily mode it is shared with the
        // other pads, so its last assistant message can be another pad's answer (or the literal "NO_REPLY").
        if (reply) return "";
        // Hosts without terminalReply: the last assistant message of the session.
        const { messages } = await sub.getSessionMessages({ sessionKey: key, limit: 6 });
        return lastAssistantText(messages);
      }
    } finally {
      if (runMode === "fresh") {
        // A timeout doesn't stop the run (the SDK can't), so its session waits until the run ends.
        if (ended) await sub.deleteSession({ sessionKey: key }).catch(() => undefined);
        else void deleteWhenDone(sub, started.runId, key);
      }
    }
  };
}
