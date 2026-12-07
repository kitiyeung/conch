// The asks the Bar fired, as a small queue. Pressing Start again on a pad that is still running gives back the same
// job instead of starting another agent run, and only a few runs go to the gateway at once.
import { toLines } from "./format.js";

export type JobState = "queued" | "running" | "done" | "error";

export interface Job {
  id: string;
  pad: string;
  agent: string;
  state: JobState;
  /** The answer, as back-screen lines. Empty until done. */
  lines: string[];
  /** A short, screen-safe reason when state is "error". */
  error: string;
  /** Epoch seconds. */
  firedAt: number;
  endedAt: number;
  /** The user opened the answer on the Bar. Only a done job has an answer to open, so only it is ever read. */
  read: boolean;
}

/** Runs one ask and resolves to the agent's answer text. Rejects with a reason the Bar can show. */
export type Runner = (job: { pad: string; agent: string }, timeoutMs: number) => Promise<string>;

export interface JobsOptions {
  run: Runner;
  timeoutMs: number;
  maxLines: number;
  /** Runs at the same time. */
  concurrency?: number;
  /** Jobs waiting beyond the running ones; more are refused. */
  maxQueued?: number;
  /** Finished jobs kept for the Bar to read. */
  keep?: number;
  /**
   * Asks with the same lane never run at the same time; null runs freely. Daily mode gives each agent one lane: its
   * asks share one gateway session, which runs turns one after another, so a second ask would spend its own timeout
   * waiting in the gateway's queue. Here it stays "queued" until the first ends, and its timeout starts when it runs.
   */
  lane?: (job: { pad: string; agent: string }) => string | null;
  now?: () => number;
  log?: (msg: string) => void;
}

export class TimeoutError extends Error {}

function reasonOf(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.replace(/[^\x20-\x7E]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "The agent run failed";
}

export class Jobs {
  private readonly jobs = new Map<string, Job>();
  private readonly waiting: Job[] = [];
  private running = 0;
  /** Lanes with a run going (see JobsOptions.lane). */
  private readonly lanes = new Set<string>();
  private counter = 0;
  private readonly concurrency: number;
  private readonly maxQueued: number;
  private readonly keep: number;
  private readonly now: () => number;
  /** Settles when no job is running or waiting; for tests and shutdown. */
  private idleWaiters: Array<() => void> = [];

  constructor(private readonly options: JobsOptions) {
    this.concurrency = options.concurrency ?? 2;
    this.maxQueued = options.maxQueued ?? 6;
    this.keep = options.keep ?? 24;
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
  }

  /** Starts an ask, or returns the one already running for this pad and agent. Null when the queue is full. */
  fire(pad: string, agent: string): Job | null {
    for (const job of this.jobs.values()) {
      if (job.pad === pad && job.agent === agent && (job.state === "queued" || job.state === "running")) return job;
    }
    if (this.waiting.length >= this.maxQueued) return null;
    this.counter += 1;
    const job: Job = {
      id: `j${this.now().toString(36)}${this.counter.toString(36)}`,
      pad,
      agent,
      state: "queued",
      lines: [],
      error: "",
      firedAt: this.now(),
      endedAt: 0,
      read: false,
    };
    this.jobs.set(job.id, job);
    this.waiting.push(job);
    this.prune();
    this.pump();
    return job;
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  /** The newest job for a pad and agent, whatever its state. */
  latest(pad: string, agent: string): Job | undefined {
    let found: Job | undefined;
    for (const job of this.jobs.values()) if (job.pad === pad && job.agent === agent) found = job;
    return found;
  }

  /** Marks an answer opened. Failed jobs have no answer, so they are neither unread nor read. */
  markRead(id: string): void {
    const job = this.jobs.get(id);
    if (job && job.state === "done") job.read = true;
  }

  /**
   * Drops every job of a pad, waiting ones included, so a redefined pad never shows the old one's answer. A run
   * already going keeps going on the gateway, but its answer is no longer kept.
   */
  forget(pad: string): void {
    for (const job of [...this.jobs.values()]) if (job.pad === pad) this.jobs.delete(job.id);
    for (let i = this.waiting.length - 1; i >= 0; i--) if (this.waiting[i]!.pad === pad) this.waiting.splice(i, 1);
  }

  /** How many answers are ready and not opened yet. */
  unread(): number {
    let n = 0;
    for (const job of this.jobs.values()) if (job.state === "done" && !job.read) n++;
    return n;
  }

  busy(): number {
    return this.running + this.waiting.length;
  }

  whenIdle(): Promise<void> {
    if (this.busy() === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private pump(): void {
    while (this.running < this.concurrency) {
      const at = this.waiting.findIndex((job) => {
        const lane = this.laneOf(job);
        return lane === null || !this.lanes.has(lane);
      });
      if (at < 0) return;
      const job = this.waiting.splice(at, 1)[0]!;
      const lane = this.laneOf(job);
      if (lane !== null) this.lanes.add(lane);
      this.running += 1;
      job.state = "running";
      void this.execute(job).finally(() => {
        this.running -= 1;
        if (lane !== null) this.lanes.delete(lane);
        this.pump();
        if (this.busy() === 0) {
          const waiters = this.idleWaiters;
          this.idleWaiters = [];
          for (const resolve of waiters) resolve();
        }
      });
    }
  }

  private laneOf(job: Job): string | null {
    return this.options.lane?.({ pad: job.pad, agent: job.agent }) ?? null;
  }

  private async execute(job: Job): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TimeoutError("The agent took too long")), this.options.timeoutMs);
      });
      const answer = await Promise.race([this.options.run({ pad: job.pad, agent: job.agent }, this.options.timeoutMs), timeout]);
      job.lines = toLines(answer, this.options.maxLines);
      job.state = "done";
    } catch (err) {
      job.state = "error";
      job.error = reasonOf(err);
      this.options.log?.(`ask ${job.id} (${job.pad} -> ${job.agent}) failed: ${job.error}`);
    } finally {
      if (timer) clearTimeout(timer);
      job.endedAt = this.now();
    }
  }

  /** Keeps the newest finished jobs; never drops one that is still running or waiting. */
  private prune(): void {
    const finished = [...this.jobs.values()].filter((j) => j.state === "done" || j.state === "error");
    const excess = this.jobs.size - this.keep;
    for (let i = 0; i < excess && i < finished.length; i++) this.jobs.delete(finished[i]!.id);
  }
}
