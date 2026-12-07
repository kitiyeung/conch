// Conch: the BUSY Bar as a remote for your OpenClaw agents.
//
// Turn the wheel to pick a pad (a preset ask such as "Brief me"), press Start, and the agent's answer lands on the
// back screen; the wheel scrolls it. The front shows only the pad's label (its public one unless the settings make
// the front private) and whether an ask is running or an answer is ready. Long-press OK switches agent. With no
// listener address set the app runs a scripted demo.
import { device } from "@shared/device";
import { loadValues, text, flag } from "@shared/settings";
import manifest from "./appmeta/manifest.json";
import { createScreen } from "./lib/screen";
import { privacyOf } from "./lib/screens";
import { demoSource } from "./lib/demo";
import { BACKOFF_S, busy, DEFAULT_TIMEOUT_S, lose, merge, overdue, pollDelayMs, started, UNREACHABLE_AFTER } from "./lib/asks";
import { openQuery, pollQuery } from "./lib/fetching";
import { isUnread, remoteSource, unreadElsewhere, type Pads, type Source } from "./lib/source";
import { ANSWER_ROWS, back, front, running, type Model } from "./lib/views";

const APP = manifest.id;
const NOTE_MS = 2500;
/** While an ask runs, the seconds counter on the back ticks once a second. Ink animates by itself. */
const TICK_MS = 1000;
const AGENT_KEY = "agent";

function report(err: unknown): void {
  console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);
}

function readAgent(): string {
  try {
    return localStorage.getItem(AGENT_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveAgent(agent: string): void {
  try {
    localStorage.setItem(AGENT_KEY, agent);
  } catch {
    // Not fatal: the next start picks the first agent.
  }
}

function main(): void {
  const screen = createScreen(APP, report);
  const model: Model = {
    loading: true,
    failure: null,
    demo: true,
    backPrivate: true,
    frontPrivate: false,
    agents: [],
    agent: readAgent(),
    pads: [],
    selected: 0,
    jobs: {},
    mode: "pads",
    answer: null,
    note: null,
    snip: false,
    unread: 0,
    clockOffsetMs: null,
    timeoutS: DEFAULT_TIMEOUT_S,
    unreachable: false,
  };

  let source: Source | null = null;
  let sound = true;
  let stopped = false;
  let failures = 0;
  let padsTimer: ReturnType<typeof setTimeout> | null = null;
  let jobTimer: ReturnType<typeof setTimeout> | null = null;
  let jobPolls = 0;
  /** Poll rounds in a row in which the plugin did not answer. */
  let jobFailures = 0;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  let padsInFlight = false;
  let jobsInFlight = false;

  const render = () => {
    if (!stopped) void screen.draw([...front(model), ...back(model)]);
  };

  const note = (value: string) => {
    model.note = value;
    if (noteTimer !== null) clearTimeout(noteTimer);
    noteTimer = setTimeout(() => {
      noteTimer = null;
      model.note = null;
      render();
    }, NOTE_MS);
    render();
  };

  /** Sounds made by art/build.py: tap (Start), answer (an answer arrived), fail (no answer). */
  const play = (name: "tap" | "answer" | "fail") => {
    if (sound) void device.AudioPlay({ application_name: APP, path: `sounds/${name}.snd` }).catch(report);
  };

  /** Ends asks that outlived the plugin's timeout: while the plugin is away, no poll answer will ever end them. */
  const expire = () => {
    const now = Date.now();
    let ended = false;
    for (const pad in model.jobs) {
      if (!overdue(model.jobs[pad]!, model.timeoutS, now)) continue;
      model.jobs[pad] = lose(model.jobs[pad]!, "late", now);
      ended = true;
    }
    if (ended) {
      play("fail");
      animate();
    }
  };

  /** The seconds counter ticks only while an ask runs; each tick also checks the timeout. */
  const animate = () => {
    const want = !stopped && running(model);
    if (want && tickTimer === null) {
      tickTimer = setInterval(() => {
        expire();
        render();
      }, TICK_MS);
    } else if (!want && tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  };

  /** Unread answers the listed pads don't show (another agent's), as of the last pads answer; counted on the front. */
  let elsewhere = 0;

  const unreadCount = () => {
    let n = elsewhere;
    for (const id in model.jobs) if (isUnread(model.jobs[id]!)) n++;
    return n;
  };

  // --- Pads. ---

  const schedulePads = (seconds: number) => {
    if (stopped) return;
    if (padsTimer !== null) clearTimeout(padsTimer);
    padsTimer = setTimeout(() => {
      padsTimer = null;
      void loadPads().catch(report);
    }, seconds * 1000);
  };

  const applyPads = (pads: Pads) => {
    const selectedId = model.pads[model.selected]?.id;
    // The Bar's and the gateway's clocks may differ: keep the gap, so ages are now - endedAt on the gateway's clock.
    model.clockOffsetMs = pads.now > 0 ? pads.now * 1000 - Date.now() : null;
    model.agents = pads.agents;
    model.agent = pads.agent;
    model.pads = pads.pads;
    const at = selectedId ? pads.pads.findIndex((p) => p.id === selectedId) : -1;
    model.selected = at >= 0 ? at : Math.min(model.selected, Math.max(0, pads.pads.length - 1));
    model.timeoutS = pads.timeoutS;
    const now = Date.now();
    const jobs: Model["jobs"] = {};
    for (const pad of pads.pads) {
      if (!pad.last) continue;
      const before = model.jobs[pad.id];
      const same = before !== undefined && before.id === pad.last.id;
      // An ask the Bar gave up on stays ended until Start, unless the plugin says it finished after all.
      if (same && before.lost && busy(pad.last)) {
        jobs[pad.id] = before;
        continue;
      }
      // An answer already finished when the app opened counts from when the app first saw it.
      jobs[pad.id] = same ? merge(before, pad.last, now).job : started(pad.last, now);
    }
    model.jobs = jobs;
    elsewhere = unreadElsewhere(pads);
    model.unread = unreadCount();
  };

  async function loadPads(): Promise<void> {
    if (!source || padsInFlight || stopped) return;
    padsInFlight = true;
    const asked = model.agent;
    let again = false;
    try {
      const result = await source.pads(asked);
      if (stopped) return;
      // The agent was switched while this answer was on its way: it is for the old one, so ask again.
      if (model.agent !== asked) {
        again = true;
        return;
      }
      model.loading = false;
      if (result.ok) {
        failures = 0;
        jobFailures = 0;
        model.failure = null;
        model.unreachable = false;
        applyPads(result.value);
        if (model.agent) saveAgent(model.agent);
        schedulePads(result.value.pollS);
        if (running(model)) scheduleJobs(true);
      } else {
        console.error(`${APP}: ${result.failure}: ${result.detail}`);
        model.failure = result.failure;
        // A bad address stays bad until the settings change, and a save there restarts the app.
        if (result.failure !== "bad_address") schedulePads(BACKOFF_S[Math.min(failures, BACKOFF_S.length - 1)]!);
        failures++;
      }
      animate();
      render();
    } finally {
      padsInFlight = false;
      if (again) void loadPads().catch(report);
    }
  }

  // --- Asks. ---

  const scheduleJobs = (restart: boolean) => {
    if (stopped) return;
    if (restart) jobPolls = 0;
    if (jobTimer !== null) clearTimeout(jobTimer);
    jobTimer = setTimeout(() => {
      jobTimer = null;
      void pollJobs().catch(report);
    }, pollDelayMs(jobPolls, jobFailures));
    jobPolls++;
  };

  /** Opens a finished ask and marks it read. Lines and the run's error are fetched only for a private back. */
  async function openAnswer(pad: string): Promise<void> {
    const job = model.jobs[pad];
    model.mode = "answer";
    model.answer = { pad, lines: model.answer?.pad === pad ? model.answer.lines : [], top: 0, error: "" };
    render();
    const query = openQuery(model, job);
    if (!source || !job || !query) return;
    const result = await source.job(job.id, query);
    if (stopped || model.answer?.pad !== pad) return;
    if (result.ok) {
      model.answer.lines = result.value.lines;
      model.answer.error = result.value.state === "error" ? result.value.error : "";
      job.read = true;
      model.unread = unreadCount();
    } else {
      model.answer.error = result.failure === "offline" ? "Can't reach the plugin" : "The answer is gone";
    }
    render();
  }

  async function pollJobs(): Promise<void> {
    if (!source || jobsInFlight || stopped) return;
    jobsInFlight = true;
    try {
      let answered = false;
      let failed = false;
      const jobs = model.jobs;
      for (const pad in jobs) {
        const job = jobs[pad]!;
        if (!busy(job)) continue;
        const viewing = model.mode === "answer" && model.answer?.pad === pad;
        // Status only unless a private back shows this ask: on a public back nothing is fetched or marked read.
        const query = pollQuery(model, pad);
        const result = await source.job(job.id, query);
        if (stopped) return;
        // The agent was switched or the pads reloaded meanwhile: this job may not belong on the screen any more.
        if (model.jobs !== jobs) break;
        // The ask may have changed while the request was out (agent switch, pads refresh, the timeout ended it).
        const current = model.jobs[pad];
        if (!current || current.id !== job.id || !busy(current)) continue;
        if (!result.ok && result.failure === "gone") {
          // The plugin answered but no longer knows the ask (it restarted): end it, so Start works again.
          answered = true;
          model.jobs[pad] = lose(model.jobs[pad]!, "gone", Date.now());
          play("fail");
          continue;
        }
        if (!result.ok) {
          failed = true;
          model.failure = result.failure === "unauthorized" ? "unauthorized" : null;
          continue;
        }
        answered = true;
        model.failure = null;
        const merged = merge(model.jobs[pad], result.value, Date.now());
        model.jobs[pad] = merged.job;
        if (merged.finished) {
          play(result.value.state === "done" ? "answer" : "fail");
          if (viewing && model.answer) {
            // On a public back the poll was status only (no lines, no error), and the run's text is never held anyway.
            model.answer.lines = model.backPrivate ? result.value.lines : [];
            model.answer.error = model.backPrivate ? result.value.error : "";
            model.answer.top = 0;
            if (query.read && result.value.state === "done") model.jobs[pad]!.read = true;
          }
        }
      }
      if (answered) jobFailures = 0;
      else if (failed) jobFailures++;
      model.unreachable = jobFailures >= UNREACHABLE_AFTER;
      expire();
      model.unread = unreadCount();
      if (running(model)) scheduleJobs(false);
      animate();
      render();
    } finally {
      jobsInFlight = false;
    }
  }

  async function fire(): Promise<void> {
    if (!source) return;
    const pad = model.mode === "answer" && model.answer ? model.pads.find((p) => p.id === model.answer!.pad) : model.pads[model.selected];
    if (!pad) return;
    const before = model.jobs[pad.id];
    if (busy(before)) {
      note("Still asking. Hang on.");
      return;
    }
    const result = await source.fire(pad.id, model.agent);
    if (stopped) return;
    if (!result.ok) {
      if (result.failure === "gone") {
        // The plugin no longer has this pad: show the pads it has now.
        note("That pad is gone.");
        void loadPads().catch(report);
        return;
      }
      note(result.failure === "busy" ? "Too many asks running. Try soon." : result.failure === "unauthorized" ? "Token refused." : "Not sent. Is the plugin up?");
      return;
    }
    model.jobs[pad.id] = started(result.value, Date.now());
    jobFailures = 0;
    model.unreachable = false;
    model.mode = "answer";
    model.answer = { pad: pad.id, lines: [], top: 0, error: "" };
    play("tap");
    animate();
    scheduleJobs(true);
    // Ink snaps once, then thinks: the second frame waits for the snap to finish (await_previous_end).
    model.snip = true;
    render();
    model.snip = false;
    render();
  }

  const switchAgent = () => {
    if (model.agents.length < 2) {
      note(`Only ${model.agent || "one agent"} is set up.`);
      return;
    }
    const at = model.agents.indexOf(model.agent);
    model.agent = model.agents[(at + 1) % model.agents.length]!;
    model.jobs = {};
    model.mode = "pads";
    model.answer = null;
    note(`Now asking ${model.agent}`);
    void loadPads().catch(report);
  };

  const quit = () => {
    if (stopped) return;
    stopped = true;
    // Timer handles on the Bar start at 0: test them against null, never for truth (#57).
    for (const t of [padsTimer, jobTimer, noteTimer]) if (t !== null) clearTimeout(t);
    if (tickTimer !== null) clearInterval(tickTimer);
    padsTimer = jobTimer = noteTimer = null;
    tickTimer = null;
    // Not detached from inside the handler: with nothing else left, the unbind stops the app on the spot.
    setTimeout(unbind, 0);
  };

  const unbind = listen("input", (event) => {
    if (stopped) return;
    if (event.key === "encoder") {
      // Clockwise (delta 1) is "up" on the Bar: turning down moves down the list or the answer.
      if (model.mode === "answer" && model.answer) {
        const last = Math.max(0, model.answer.lines.length - ANSWER_ROWS);
        model.answer.top = Math.min(last, Math.max(0, model.answer.top - event.delta));
      } else {
        model.selected = Math.min(Math.max(0, model.pads.length - 1), Math.max(0, model.selected - event.delta));
      }
      render();
      return;
    }
    if (event.key === "back" && event.action === "long") {
      quit();
      return;
    }
    if (event.key === "ok" && event.action === "long") {
      switchAgent();
      return;
    }
    if (event.action !== "short") return;
    if (event.key === "back") {
      // Firmware 1.3.1 clears the app's screen on a short Back and later ones may not: start from a clean screen.
      screen.reset();
      if (model.mode === "answer") {
        model.mode = "pads";
        model.answer = null;
        render();
      } else {
        quit();
      }
    } else if (event.key === "start") {
      if (model.pads.length === 0) void loadPads().catch(report);
      else void fire().catch(report);
    } else if (event.key === "ok") {
      if (model.mode === "answer") return;
      const pad = model.pads[model.selected];
      if (!pad) return;
      if (!model.jobs[pad.id]) note("Not asked yet. Press Start.");
      else void openAnswer(pad.id).catch(report);
    }
  });

  animate();
  render();
  void (async () => {
    const values = await loadValues();
    const address = text(values, "address", "");
    const token = text(values, "token", "");
    Object.assign(model, privacyOf(values?.["screens"]));
    sound = flag(values, "sound", true);
    model.demo = flag(values, "demo", false) || address === "";
    source = model.demo ? demoSource() : remoteSource(address, token);
    await loadPads();
  })().catch(report);
}

main();
