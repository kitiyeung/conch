// Plugin settings with their defaults. The schema the gateway validates is in openclaw.plugin.json; this file reads
// the resolved values defensively, so a missing block still gives a working plugin.
import { label } from "./format.js";

/** One button on the pad: what the Bar shows and what the agent is asked. */
export interface Pad {
  /** Stable id: lowercase letters, digits and dashes. */
  id: string;
  /** Shown on the back screen (private by default), up to 18 characters. */
  label: string;
  /** Shown on the front screen, which faces the room: keep it harmless. Up to 10 characters. */
  public: string;
  /** What the agent is asked. */
  prompt: string;
  /** Always ask this agent, whichever one the Bar has selected. Empty: the Bar's choice. */
  agent: string;
}

export interface ClawpadConfig {
  listen: {
    host: string;
    port: number;
    /** Empty: generated once and kept in the plugin's state folder. */
    token: string;
  };
  /** Agents the Bar can switch between (long-press OK). Empty: every agent configured in OpenClaw. */
  agents: string[];
  pads: Pad[];
  /** How long one ask may run before the Bar is told it timed out. */
  timeoutSeconds: number;
  /** The longest answer kept for the Bar, in lines of the back screen. */
  maxLines: number;
  /** "daily": one Conch session per agent per day, so follow-up asks have context. "fresh": a new session per ask. */
  session: "daily" | "fresh";
}

export const MAX_PADS = 12;

/** The presets: useful on day one with any agent that has the usual tools. */
export const PRESET_PADS: readonly Pad[] = [
  {
    id: "brief",
    label: "Brief me",
    public: "Brief me",
    prompt:
      "Brief me for the next hour: what needs me today (calendar, messages, open tasks you know about) and the one thing to do first.",
    agent: "",
  },
  {
    id: "next",
    label: "What's next?",
    public: "Next?",
    prompt: "What should I work on next, and why? Pick one thing from what you know about my day and open work.",
    agent: "",
  },
  {
    id: "inbox",
    label: "Triage inbox",
    public: "Inbox",
    prompt:
      "Triage my unread messages and email: list only what needs me, most urgent first, one line each with who and what. Say how many you skipped.",
    agent: "",
  },
  {
    id: "today",
    label: "Summarise today",
    public: "Today",
    prompt: "Summarise what got done today and what is still open, from what you know. End with one suggestion for tomorrow.",
    agent: "",
  },
  {
    id: "standup",
    label: "Standup notes",
    public: "Standup",
    prompt: "Write my standup: yesterday, today, blockers. Three short bullets each at most.",
    agent: "",
  },
];

export const DEFAULTS: ClawpadConfig = {
  listen: { host: "0.0.0.0", port: 18795, token: "" },
  agents: [],
  pads: [...PRESET_PADS],
  timeoutSeconds: 180,
  maxLines: 60,
  session: "daily",
};

function obj(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown, fallback: string): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

/** An agent or pad id: what OpenClaw session keys accept. */
export function cleanId(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

/** Reads a list of pads, dropping broken ones and duplicates; null when nothing usable is there. */
export function readPads(raw: unknown): Pad[] | null {
  if (!Array.isArray(raw)) return null;
  const pads: Pad[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const o = obj(entry);
    const name = label(str(o.label, ""), 18);
    const prompt = str(o.prompt, "").slice(0, 2000);
    if (!name || !prompt) continue;
    const id = cleanId(str(o.id, "") || name) || `pad-${pads.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    // The front faces the room: never fall back to the private label, use a neutral "Pad N".
    const pub = label(str(o.public, ""), 10) || `Pad ${pads.length + 1}`;
    pads.push({ id, label: name, public: pub, prompt, agent: cleanId(str(o.agent, "")) });
    if (pads.length >= MAX_PADS) break;
  }
  return pads.length > 0 ? pads : null;
}

export function readConfig(raw: unknown): ClawpadConfig {
  const o = obj(raw);
  const listen = obj(o.listen);
  const agents = Array.isArray(o.agents)
    ? [...new Set(o.agents.filter((a): a is string => typeof a === "string").map(cleanId).filter((a) => a !== ""))]
    : DEFAULTS.agents;
  return {
    listen: {
      host: str(listen.host, DEFAULTS.listen.host) || DEFAULTS.listen.host,
      port: num(listen.port, DEFAULTS.listen.port, 0, 65535),
      token: str(listen.token, DEFAULTS.listen.token),
    },
    agents,
    pads: readPads(o.pads) ?? [...DEFAULTS.pads],
    timeoutSeconds: num(o.timeoutSeconds, DEFAULTS.timeoutSeconds, 10, 900),
    maxLines: num(o.maxLines, DEFAULTS.maxLines, 6, 200),
    session: o.session === "fresh" ? "fresh" : "daily",
  };
}

/** Agent ids from OpenClaw's own config: keyed `agents.entries`, or the older `agents.list` roster. */
export function agentsFromOpenClaw(cfg: unknown): string[] {
  const agents = obj(obj(cfg).agents);
  const ids: string[] = Object.keys(obj(agents.entries));
  if (Array.isArray(agents.list)) {
    for (const entry of agents.list) {
      const id = str(obj(entry).id, "");
      if (id) ids.push(id);
    }
  }
  return [...new Set(ids.map(cleanId).filter((id) => id !== ""))];
}
