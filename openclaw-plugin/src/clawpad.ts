// Conch's core, free of OpenClaw: the pads, the agents the Bar can pick, and the jobs it fired. index.ts wires it
// to the gateway; tests drive it directly.
import type { ClawpadConfig, Pad } from "./config.js";
import { Jobs, type Job, type Runner } from "./jobs.js";
import type { FireResult, ListenerHandlers } from "./listener.js";

/** How often the Bar re-reads the pads while it sits on them, in seconds. */
export const PADS_POLL_S = 300;

export interface ClawpadDeps {
  config: ClawpadConfig;
  run: Runner;
  /** Agents OpenClaw knows about, used when the config names none. */
  knownAgents: () => string[];
  log?: (msg: string) => void;
}

function summary(job: Job) {
  return { id: job.id, pad: job.pad, agent: job.agent, state: job.state, firedAt: job.firedAt, endedAt: job.endedAt, read: job.read };
}

export class Conch {
  readonly jobs: Jobs;
  private pads: Pad[];
  /** The gateway's clock in epoch seconds, shared with the jobs so `now` and `endedAt` agree. */
  private readonly now = () => Math.floor(Date.now() / 1000);

  constructor(private readonly deps: ClawpadDeps) {
    this.pads = deps.config.pads;
    this.jobs = new Jobs({
      now: this.now,
      run: deps.run,
      timeoutMs: deps.config.timeoutSeconds * 1000,
      maxLines: deps.config.maxLines,
      // Daily mode: one gateway session per agent runs one turn at a time, so its asks queue here (jobs.ts).
      lane: (job) => (deps.config.session === "daily" ? job.agent : null),
      log: deps.log,
    });
  }

  getPads(): Pad[] {
    return this.pads;
  }

  /** Replaces the pads (from the clawpad_set_pads tool, or saved ones at start). */
  setPads(pads: Pad[]): void {
    // A pad whose prompt changed (or that is gone) is a new ask under an old id: its old answers must not show.
    for (const old of this.pads) {
      if (pads.find((p) => p.id === old.id)?.prompt !== old.prompt) this.jobs.forget(old.id);
    }
    this.pads = pads;
  }

  agents(): string[] {
    const configured = this.deps.config.agents;
    if (configured.length > 0) return configured;
    const known = this.deps.knownAgents();
    return known.length > 0 ? known : ["main"];
  }

  /** The agent an ask goes to: the pad's own, else the Bar's pick when it is a known one, else the first agent. */
  agentFor(pad: Pad, picked: string): string {
    const agents = this.agents();
    if (pad.agent) return pad.agent;
    return agents.includes(picked) ? picked : agents[0]!;
  }

  readonly handlers: ListenerHandlers = {
    pads: (picked: string) => {
      const agents = this.agents();
      const agent = agents.includes(picked) ? picked : agents[0]!;
      return {
        v: 1,
        // The gateway's clock: the Bar ages answers as now - endedAt on this clock, whatever its own says.
        now: this.now(),
        agents,
        agent,
        pollS: PADS_POLL_S,
        timeoutS: this.deps.config.timeoutSeconds,
        unread: this.jobs.unread(),
        pads: this.pads.map((pad) => {
          const last = this.jobs.latest(pad.id, this.agentFor(pad, agent));
          return { id: pad.id, label: pad.label, public: pad.public, agent: pad.agent, last: last ? summary(last) : null };
        }),
      };
    },
    fire: (padId: string, picked: string): FireResult => {
      const pad = this.pads.find((p) => p.id === padId);
      if (!pad) return { ok: false, status: 404, error: "unknown_pad" };
      const job = this.jobs.fire(pad.id, this.agentFor(pad, picked));
      if (!job) return { ok: false, status: 429, error: "busy" };
      return { ok: true, job: summary(job) };
    },
    job: (id: string, read: boolean, status: boolean) => {
      const job = this.jobs.get(id);
      if (!job) return null;
      if (read) this.jobs.markRead(id);
      return status ? summary(job) : { ...summary(job), lines: job.lines, error: job.error };
    },
  };
}
