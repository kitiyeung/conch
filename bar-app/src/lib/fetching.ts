// What the app asks the plugin for, by screen. Pure functions so the privacy rules can be tested off the Bar.
//
// The rule: an answer's lines and the run's error text leave the gateway only when a private back screen is about to
// draw them. Everything else uses a status-only request, which carries no lines and no error.
import type { JobQuery } from "./source";
import type { Model, Tracked } from "./views";

/** A status-only request that changes nothing on the plugin. */
export const STATUS: JobQuery = { lines: false, read: false };

/** Polling a running ask: lines (and read) only when a private back is showing that ask. */
export function pollQuery(m: Model, pad: string): JobQuery {
  const viewing = m.mode === "answer" && m.answer?.pad === pad;
  return m.backPrivate && viewing ? { lines: true, read: true } : STATUS;
}

/**
 * Opening a finished ask with OK. Null when there is nothing to fetch (still running, ended by the Bar, or a failed
 * ask on a public back, whose screen shows a fixed line). On a public back, opening a finished answer marks it read without fetching
 * its lines: the person saw "Answer hidden", and "N answers" on the front can clear without asking again.
 */
export function openQuery(m: Model, job: Tracked | undefined): JobQuery | null {
  // An ask the Bar ended itself (./asks.ts) has nothing on the plugin to fetch.
  if (!job || job.lost || (job.state !== "done" && job.state !== "error")) return null;
  if (m.backPrivate) return { lines: true, read: true };
  return job.state === "done" ? { lines: false, read: true } : null;
}
