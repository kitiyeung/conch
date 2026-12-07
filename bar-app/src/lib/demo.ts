// A scripted Conch: three agents, five pads and canned answers that arrive after a few seconds, like a real agent
// turn. Runs whenever no listener address is set, so catalog reviewers and judges can try every screen offline.
import type { Job, JobInfo, PadInfo, Pads, Source } from "./source";
import { wrap } from "./wrap";

const AGENTS = ["main", "research", "home"];

const PADS: Array<Omit<PadInfo, "last">> = [
  { id: "brief", label: "Brief me", public: "Brief me", agent: "" },
  { id: "next", label: "What's next?", public: "Next?", agent: "" },
  { id: "inbox", label: "Triage inbox", public: "Inbox", agent: "" },
  { id: "today", label: "Summarise today", public: "Today", agent: "" },
  { id: "home", label: "House check", public: "House", agent: "home" },
];

const ANSWERS: Record<string, string> = {
  brief:
    "Three things need you before lunch.\n" +
    "- 10:30 design review: the Bar screenshots are still missing.\n" +
    "- Sam asked twice about the invoice; it is due Friday.\n" +
    "- PR #44 passed CI and waits for your merge.\n\n" +
    "Do first: merge #44 (2 min), then the screenshots.",
  next:
    "Finish the catalog screenshots.\n\n" +
    "Why: the review at 10:30 needs them, it is a 25 minute job, and nothing else on your list blocks it.\n\n" +
    "After that: answer Sam about the invoice.",
  inbox:
    "4 need you, 17 skipped.\n" +
    "- Sam (email): invoice due Friday.\n" +
    "- GitHub: review requested on #46.\n" +
    "- Mia (Telegram): dinner at 7?\n" +
    "- Bank: card renewal, confirm address.\n\n" +
    "Skipped: newsletters, 9 CI mails, 2 calendar updates.",
  today:
    "Done: merged #41 and #43, wrote the README, cleared 12 mails.\n" +
    "Open: screenshots, the invoice, review #46.\n\n" +
    "Tomorrow: start with the screenshots while it is quiet.",
  home:
    "All good at home.\n" +
    "- Front door locked, garage closed.\n" +
    "- Washing finished 20 min ago.\n" +
    "- 21 deg inside, heating off.\n" +
    "- Bins go out tonight.",
};

interface DemoJob {
  id: string;
  pad: string;
  agent: string;
  firedMs: number;
  readyMs: number;
  read: boolean;
}

export function demoSource(): Source {
  const jobs: DemoJob[] = [];
  let counter = 0;
  const now = () => Date.now();

  const stateOf = (job: DemoJob): JobInfo => {
    const done = now() >= job.readyMs;
    return { id: job.id, state: done ? "done" : "running", firedAt: Math.round(job.firedMs / 1000), endedAt: done ? Math.round(job.readyMs / 1000) : 0, read: job.read };
  };
  const latest = (pad: string, agent: string): DemoJob | undefined => {
    for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i]!.pad === pad && jobs[i]!.agent === agent) return jobs[i];
    return undefined;
  };
  const agentFor = (pad: string, picked: string): string => PADS.find((p) => p.id === pad)?.agent || picked;

  return {
    demo: true,
    async pads(agent): Promise<{ ok: true; value: Pads }> {
      const picked = AGENTS.indexOf(agent) >= 0 ? agent : AGENTS[0]!;
      let unread = 0;
      for (const job of jobs) if (!job.read && now() >= job.readyMs) unread++;
      const pads = PADS.map((p) => {
        const job = latest(p.id, agentFor(p.id, picked));
        return { ...p, last: job ? stateOf(job) : null };
      });
      return { ok: true, value: { agents: AGENTS, agent: picked, pads, unread, pollS: 300, timeoutS: 180, now: Math.round(now() / 1000) } };
    },
    async fire(pad, agent): Promise<{ ok: true; value: JobInfo }> {
      const to = agentFor(pad, agent);
      const running = latest(pad, to);
      if (running && now() < running.readyMs) return { ok: true, value: stateOf(running) };
      counter++;
      // Between 2.5 and 4.5 seconds, like a quick agent turn.
      const job: DemoJob = { id: `d${counter}`, pad, agent: to, firedMs: now(), readyMs: now() + 2500 + ((counter * 700) % 2000), read: false };
      jobs.push(job);
      if (jobs.length > 12) jobs.shift();
      return { ok: true, value: stateOf(job) };
    },
    async job(id, query) {
      const job = jobs.find((j) => j.id === id);
      if (!job) return { ok: false, failure: "bad_answer", detail: "unknown job" };
      const info = stateOf(job);
      if (query.read && info.state === "done") job.read = true;
      let lines: string[] = [];
      if (query.lines && info.state === "done") {
        const text = ANSWERS[job.pad] ?? "Done.";
        lines = wrap(job.agent === "research" ? `(research) ${text}` : text);
      }
      const value: Job = { ...info, read: job.read, pad: job.pad, agent: job.agent, lines, error: "" };
      return { ok: true, value };
    },
  };
}
