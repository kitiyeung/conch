// How the Bar follows a running ask, and when it gives up on one (issue #98). Pure functions, tested off the Bar.
//
// An ask ends on the Bar when the plugin says it ended, when the plugin no longer knows it (a 404: the gateway
// restarted and its jobs were in memory), or when it has run longer than the plugin's own timeout plus a margin
// (the plugin went away for good). After a few failed polls in a row the asking screen says so and polling backs off.
import type { JobInfo } from "./source";
import type { Tracked } from "./views";

/** How often a running ask is checked, in ms: soon at first, then every few seconds. */
export const JOB_POLL_MS = [1000, 1500, 2000, 2500, 3000, 4000, 5000];
/** Waits after failures, in seconds. */
export const BACKOFF_S = [10, 20, 40, 80, 160];
/** Failed polls in a row before the asking screen says the plugin can't be reached and polling backs off. */
export const UNREACHABLE_AFTER = 3;
/** Added to the plugin's timeout before the Bar gives up: polls are seconds apart and clocks drift. */
export const MARGIN_S = 30;
/** The plugin's timeout when it does not send one (its config default). */
export const DEFAULT_TIMEOUT_S = 180;

export const busy = (job: JobInfo | undefined): boolean => job !== undefined && (job.state === "queued" || job.state === "running");

/** Delay before the next poll: the normal schedule, or the backoff once the plugin has stopped answering. */
export function pollDelayMs(polls: number, failures: number): number {
  if (failures >= UNREACHABLE_AFTER) return BACKOFF_S[Math.min(failures - UNREACHABLE_AFTER, BACKOFF_S.length - 1)]! * 1000;
  return JOB_POLL_MS[Math.min(polls, JOB_POLL_MS.length - 1)]!;
}

/** A newly fired (or newly seen) ask. */
export function started(info: JobInfo, nowMs: number): Tracked {
  return { ...info, seenMs: nowMs, startMs: nowMs };
}

/**
 * Merges the plugin's view of an ask into what the Bar holds; `finished` is true when it just ended. The timeout clock
 * (`startMs`) restarts while the plugin says the ask is still queued: it waits for a free slot before its run starts.
 */
export function merge(before: Tracked | undefined, info: JobInfo, nowMs: number): { job: Tracked; finished: boolean } {
  const same = before !== undefined && before.id === info.id;
  const wasRunning = same && busy(before);
  const finished = wasRunning && !busy(info);
  // seenMs is when this app saw the ask start or finish: the age fallback for a plugin that sends no clock (views.ts).
  const seenMs = !same || finished ? nowMs : before.seenMs;
  const startMs = !same || info.state === "queued" ? nowMs : before.startMs;
  const job: Tracked = { ...info, read: info.read || (same ? before.read : false), seenMs, startMs };
  return { job, finished };
}

/** True when a running ask has outlived the plugin's timeout by the margin: the Bar stops waiting for it. */
export function overdue(job: Tracked, timeoutS: number, nowMs: number): boolean {
  return busy(job) && nowMs - job.startMs > (timeoutS + MARGIN_S) * 1000;
}

/** Ends an ask on the Bar: the plugin lost it ("gone") or never answered in time ("late"). Start can fire again. */
export function lose(job: Tracked, why: "gone" | "late", nowMs: number): Tracked {
  return { ...job, state: "error", endedAt: 0, read: true, seenMs: nowMs, lost: why };
}
