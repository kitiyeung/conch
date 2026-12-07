// Where pads and answers come from: the Conch plugin's listener (../../README.md, "Contract"), or a scripted demo.
import { baseUrl } from "@shared/address";
import { DEFAULT_TIMEOUT_S } from "./asks";

export type JobState = "queued" | "running" | "done" | "error";

export interface JobInfo {
  id: string;
  state: JobState;
  /** Gateway epoch seconds. */
  firedAt: number;
  /** Gateway epoch seconds; 0 while running. */
  endedAt: number;
  read: boolean;
}

export interface Job extends JobInfo {
  pad: string;
  agent: string;
  lines: string[];
  error: string;
}

export interface PadInfo {
  id: string;
  label: string;
  /** Safe for the front screen, which faces the room. */
  public: string;
  /** Set when the pad always asks one agent. */
  agent: string;
  last: JobInfo | null;
}

export interface Pads {
  agents: string[];
  agent: string;
  pads: PadInfo[];
  /** Answers ready and not opened that the plugin holds, for every pad and agent, not only the ones listed. */
  unread: number;
  pollS: number;
  /** The gateway's clock when it answered, epoch seconds; 0 from a plugin too old to send it. */
  now: number;
  /** The plugin's longest ask: the Bar stops waiting a little after it (./asks.ts). */
  timeoutS: number;
}

/** An answer that is ready and not opened yet. */
export const isUnread = (job: JobInfo): boolean => job.state === "done" && !job.read;

/**
 * How many of the plugin's unread answers the listed pads don't show (another agent's, or an older ask on a pad).
 * The front adds them to its count, as a number only, so an answer waiting elsewhere is never invisible.
 */
export function unreadElsewhere(pads: Pads): number {
  let here = 0;
  for (const pad of pads.pads) if (pad.last && isUnread(pad.last)) here++;
  return Math.max(0, pads.unread - here);
}

/**
 * `bad_address`: the listener address in settings can't be a URL, so nothing was sent.
 * `gone`: the plugin answered 404, it does not know that job or pad (it restarted, or the pad was removed).
 */
export type Failure = "unauthorized" | "offline" | "bad_answer" | "busy" | "bad_address" | "gone";

export type Result<T> = { ok: true; value: T } | { ok: false; failure: Failure; detail: string };

/** What a job request asks for: `lines` gets the answer's lines and the error text, `read` marks a finished job read. */
export interface JobQuery {
  lines: boolean;
  read: boolean;
}

export interface Source {
  readonly demo: boolean;
  pads(agent: string): Promise<Result<Pads>>;
  fire(pad: string, agent: string): Promise<Result<JobInfo>>;
  /** Without `lines` the plugin sends status only, and the job's lines and error are always empty. */
  job(id: string, query: JobQuery): Promise<Result<Job>>;
}

/** Answers larger than this are read but refused before parsing: the app heap is 128 KiB. */
const MAX_BODY_BYTES = 12 * 1024;

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);
const STATES: JobState[] = ["queued", "running", "done", "error"];

function readJobInfo(raw: unknown): JobInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const state = STATES.indexOf(o.state as JobState) >= 0 ? (o.state as JobState) : null;
  if (!state || !str(o.id)) return null;
  return { id: str(o.id), state, firedAt: num(o.firedAt), endedAt: num(o.endedAt), read: o.read === true };
}

/** Keeps only the fields the app shows, so the parsed answer can be dropped. */
function readPads(raw: unknown): Pads {
  const o = (raw ?? {}) as Record<string, unknown>;
  const pads: PadInfo[] = [];
  if (Array.isArray(o.pads)) {
    for (const p of o.pads as Record<string, unknown>[]) {
      if (!p || !str(p.id) || !str(p.label)) continue;
      pads.push({ id: str(p.id), label: str(p.label), public: str(p.public) || "Ask", agent: str(p.agent), last: readJobInfo(p.last) });
    }
  }
  const agents = Array.isArray(o.agents) ? (o.agents as unknown[]).filter((a): a is string => typeof a === "string" && a !== "") : [];
  if (agents.length === 0) agents.push("main");
  return { agents, agent: str(o.agent) || agents[0]!, pads, unread: num(o.unread), pollS: Math.max(30, num(o.pollS) || 300), now: num(o.now),
    // An older plugin sends no timeoutS: assume its config default. The bounds match the plugin's config.
    timeoutS: Math.min(900, Math.max(10, num(o.timeoutS) || DEFAULT_TIMEOUT_S)),
  };
}

function readJob(raw: unknown, withLines: boolean): Job {
  const info = readJobInfo(raw);
  if (!info) throw new Error("not a job");
  const o = raw as Record<string, unknown>;
  // An older plugin ignores status=1 and still sends lines and error: they are dropped here, never kept.
  const lines = withLines && Array.isArray(o.lines) ? (o.lines as unknown[]).filter((l): l is string => typeof l === "string") : [];
  return { ...info, pad: str(o.pad), agent: str(o.agent), lines, error: withLines ? str(o.error) : "" };
}

/** The job route for a query: `status=1` asks for the state only, without lines or error. */
export function jobPath(id: string, query: JobQuery): string {
  return `job?id=${encodeURIComponent(id)}${query.lines ? "" : "&status=1"}${query.read ? "&read=1" : ""}`;
}

/** The plugin's listener at the address from settings. Never throws: every failure is a value the screen can show. */
export function remoteSource(address: string, token: string): Source {
  const base = baseUrl(address);
  const root = `${base}/clawpad/v1/`;
  const auth = { Authorization: `Bearer ${token}` };
  const authJson = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  async function call<T>(path: string, read: (raw: unknown) => T, body?: unknown): Promise<Result<T>> {
    if (base === null) return { ok: false, failure: "bad_address", detail: `not a URL: ${address}` };
    let response: Response;
    try {
      response =
        body === undefined
          ? await fetch(root + path, { headers: auth })
          : await fetch(root + path, { method: "POST", headers: authJson, body: JSON.stringify(body) });
    } catch (err) {
      // On the Bar, fetch rejects with a plain string such as "Inactivity timeout" or "Failed to connect to server",
      // or "Invalid URL" for an address that baseUrl let through.
      const detail = reason(err);
      return { ok: false, failure: /invalid url/i.test(detail) ? "bad_address" : "offline", detail };
    }
    // Always read the body so the request settles and frees its buffer, even one that is then refused.
    const text = await response.text();
    if (response.status === 401 || response.status === 403) return { ok: false, failure: "unauthorized", detail: `HTTP ${response.status}` };
    if (response.status === 429) return { ok: false, failure: "busy", detail: "HTTP 429" };
    if (response.status === 404) return { ok: false, failure: "gone", detail: "HTTP 404" };
    if (!response.ok) return { ok: false, failure: "offline", detail: `HTTP ${response.status}` };
    // A chunked answer has no length header, so the text is measured too, in characters (what the heap holds).
    if (Number(response.headers.get("content-length") ?? "0") > MAX_BODY_BYTES || text.length > MAX_BODY_BYTES) {
      return { ok: false, failure: "bad_answer", detail: "answer too large" };
    }
    try {
      return { ok: true, value: read(JSON.parse(text)) };
    } catch (err) {
      return { ok: false, failure: "bad_answer", detail: reason(err) };
    }
  }

  return {
    demo: false,
    pads: (agent) => call(`pads?agent=${encodeURIComponent(agent)}`, readPads),
    fire: (pad, agent) =>
      call(
        "fire",
        (raw) => {
          const info = readJobInfo(raw);
          if (!info) throw new Error("not a job");
          return info;
        },
        { pad, agent },
      ),
    job: (id, query) => call(jobPath(id, query), (raw) => readJob(raw, query.lines)),
  };
}
