// What the two screens show. Pure functions: a model in, display elements out. Design: ../../../README.md, "Design".
//
// Screen roles come from the settings (lib/screens.ts): each screen is public or private. The front (72x16, colour)
// shows Ink, the selected pad's label and what it is doing, never an answer: its public label unless the front is
// private. The back (160x80, 16 grays) shows the pads, answers and errors when private (the default); when public,
// it shows public labels and fixed lines, and answers are hidden (and never fetched, ./fetching.ts).
import type { Element } from "./screen";
import type { Failure, JobInfo, PadInfo } from "./source";
import { busy as busyState } from "./asks";
import { widthOf, type Font } from "./wrap";

export interface Tracked extends JobInfo {
  /** Bar clock (ms) when this app saw the ask start or finish: the fallback age for a plugin that sends no clock. */
  seenMs: number;
  /** Bar clock (ms) the plugin's timeout counts from: the latest poll that saw it queued, else when it was fired. */
  startMs: number;
  /** Set when the Bar ended the ask itself: the plugin lost it, or it ran past the plugin's timeout (./asks.ts). */
  lost?: "gone" | "late";
}

export interface Model {
  loading: boolean;
  failure: Failure | null;
  demo: boolean;
  /** The back may show private text: pads' own labels, answers, errors. Answers are only fetched when it is true. */
  backPrivate: boolean;
  /** The front may show a pad's own label. Left out, it is public. */
  frontPrivate?: boolean;
  agents: string[];
  agent: string;
  pads: PadInfo[];
  selected: number;
  /** The latest ask per pad id, for the selected agent. */
  jobs: Record<string, Tracked>;
  mode: "pads" | "answer";
  /** The answer being read: its pad, lines and the first line shown. */
  answer: { pad: string; lines: string[]; top: number; error: string } | null;
  note: string | null;
  /** True for one frame after Start: Ink snaps once before thinking. */
  snip: boolean;
  unread: number;
  /** The gateway's clock minus the Bar's, in ms, from the last pads answer; null until a plugin sends its clock. */
  clockOffsetMs: number | null;
  /** The plugin's longest ask, in seconds, from the pads. */
  timeoutS: number;
  /** Polls of a running ask have failed several times in a row. */
  unreachable: boolean;
}

/** Front (colour). Status colour goes on one element only; other text stays white or gray. */
const F = { text: "#FFFFFFFF", dim: "#A0A0A0FF", info: "#5AB4FFFF", good: "#4CD964FF", warn: "#FFC400FF" };
/** Back (16 grays): meaning never rides on colour alone. */
const B = { text: "#FFFFFFFF", dim: "#AAAAAAFF", faint: "#666666FF", track: "#333333FF" };

/** Ink, packaged by art/build.py; the firmware plays the frames itself. */
const ANIM = { front: "animations/pinch.anim", back: "animations/pinch_back.anim" };
type Mood = "idle" | "think" | "ready" | "snip" | "sleep";

/** Answer view: 6 lines of the small font, 9 px apart, from y 13. */
export const ANSWER_ROWS = 6;
const BODY_Y = 13;
const ROW_H = 9;
/** Right edge for content: the firmware's status icons take the back's right column from x 148. */
const RIGHT = 144;

function pinch(id: string, display: "front" | "back", mood: Mood, x: number, y: number): Element {
  const element: Element = { id, type: "animation", path: display === "front" ? ANIM.front : ANIM.back, section: mood, loop: mood !== "snip", x, y, display };
  // After a one-shot, the loop waits for it to finish, so Ink never jumps.
  if (mood === "think") element.await_previous_end = true;
  return element;
}

function rect(id: string, x: number, y: number, width: number, height: number, color: string, display: "front" | "back"): Element {
  return { id, type: "rectangle", x, y, width, height, fill: "solid", fill_colors: [color], border_width: 0, display };
}

function text(id: string, value: string, font: string, x: number, y: number, color: string, display: "front" | "back", extra?: Record<string, unknown>): Element {
  return { id, type: "text", text: value || " ", font, x, y, align: "top_left", color, display, ...extra };
}

/** Shortens to a pixel width in a font (the small one unless named), ending in "~" when cut. A mark stays whole. */
function fit(value: string, px: number, font: Font = "small", mark = ""): string {
  if (widthOf(value + mark, font) <= px) return value + mark;
  let out = value;
  while (out.length > 1 && widthOf(`${out}~${mark}`, font) > px) out = out.slice(0, -1);
  return `${out}~${mark}`;
}

/**
 * How long ago a gateway time (epoch seconds) was, in ms. Counted on the gateway's clock, through the offset the
 * pads answer gave, so a skewed Bar clock doesn't matter; without a clock from the plugin, from when the app saw it.
 */
function elapsedMs(m: Model, gatewayS: number, seenMs: number): number {
  if (m.clockOffsetMs !== null && gatewayS > 0) return Date.now() + m.clockOffsetMs - gatewayS * 1000;
  return Date.now() - seenMs;
}

function ago(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  return `${Math.round(min / 60)} h ago`;
}

const answeredAgo = (m: Model, job: Tracked) => ago(elapsedMs(m, job.endedAt, job.seenMs));
const askingFor = (m: Model, job: Tracked) => Math.max(0, Math.round(elapsedMs(m, job.firedAt, job.seenMs) / 1000));

export function running(m: Model): boolean {
  for (const id in m.jobs) if (busyState(m.jobs[id])) return true;
  return false;
}

/** The pad the screens talk about: the one being read, else the selected one. */
function currentPad(m: Model): PadInfo | undefined {
  return m.mode === "answer" && m.answer ? m.pads.find((p) => p.id === m.answer!.pad) : m.pads[m.selected];
}

function frontMood(m: Model): Mood {
  if (m.snip) return "snip";
  if (m.failure && m.pads.length === 0) return "sleep";
  const pad = currentPad(m);
  if (pad && busyState(m.jobs[pad.id])) return "think";
  if (m.unread > 0) return "ready";
  return "idle";
}

/** Front: Ink, the pad's label (its public one unless the front is private), and what it is doing. Never an answer. */
export function front(m: Model): Element[] {
  const elements: Element[] = [pinch("f_pinch", "front", frontMood(m), 0, 0)];
  const line = (one: string, oneColor: string, two: string, twoColor: string) => {
    elements.push(text("f_l1", fit(one, 52), "small", 19, 0, oneColor, "front"));
    elements.push(text("f_l2", fit(two, 52), "small", 19, 8, twoColor, "front"));
  };
  if (m.loading) {
    line("Conch", F.text, "--", F.dim);
  } else if (m.failure && m.pads.length === 0) {
    line(m.failure === "unauthorized" ? "Token?" : m.failure === "bad_address" ? "Address?" : "Offline", F.warn, "See back", F.dim);
  } else {
    const pad = currentPad(m);
    const job = pad ? m.jobs[pad.id] : undefined;
    const label = pad ? (m.frontPrivate ? pad.label : pad.public) : "No pads";
    if (busyState(job)) line(label, F.text, "Asking...", F.info);
    else if (m.unread > 0) line(label, F.text, m.unread === 1 ? "Answer ready" : `${m.unread} answers`, F.good);
    else if (job?.state === "done" && m.mode === "answer") line(label, F.text, "Answered", F.good);
    else if (job?.state === "error") line(label, F.text, "No answer", F.warn);
    else line(label, F.text, pad ? "Start to ask" : "See back", F.dim);
  }
  return elements;
}

// --- Back ---

/** A caption on the top row, small caps: left in gray, right-aligned in faint gray. */
function caption(m: Model, left: string, right: string): Element[] {
  const tag = m.demo && m.mode === "pads" ? " (DEMO)" : "";
  const elements: Element[] = [text("b_cap", fit(`${left}${tag}`.toUpperCase(), right ? 100 : 140), "small", 2, 1, B.dim, "back")];
  if (right) elements.push(text("b_capR", right.toUpperCase(), "small", RIGHT, 1, B.faint, "back", { align: "top_right" }));
  elements.push(rect("b_rule", 0, 11, 146, 1, B.track, "back"));
  return elements;
}

/** The key hints on the bottom row: each key in white, its action in gray, small caps. A note replaces them. */
function hints(m: Model, pairs: Array<[string, string]>): Element[] {
  if (m.note) return [text("b_h0k", fit(m.note, 142), "small", 2, 70, B.text, "back")];
  // Drop pairs from the end until the row fits left of the status icons; the first pair is the main action.
  const width = (list: Array<[string, string]>) =>
    list.reduce((sum, [k, a]) => sum + widthOf(k.toUpperCase()) + 3 + widthOf(a.toUpperCase()) + 7, -7);
  let shown = pairs;
  while (shown.length > 1 && 2 + width(shown) > 144) shown = shown.slice(0, -1);
  const elements: Element[] = [];
  let x = 2;
  shown.forEach(([key, action], i) => {
    const k = key.toUpperCase();
    const a = action.toUpperCase();
    elements.push(text(`b_h${i}k`, k, "small", x, 70, B.text, "back"));
    x += widthOf(k) + 3;
    elements.push(text(`b_h${i}a`, a, "small", x, 70, B.faint, "back"));
    x += widthOf(a) + 7;
  });
  return elements;
}

function agentOf(m: Model, pad: PadInfo | undefined): string {
  return pad?.agent || m.agent;
}

function padStatus(m: Model, pad: PadInfo): { line: string; color: string } {
  const job = m.jobs[pad.id];
  const who = agentOf(m, pad);
  if (!job) return { line: pad.agent && pad.agent !== m.agent ? `Not asked yet. Always asks ${who}.` : "Not asked yet.", color: B.dim };
  if (job.state === "queued") return { line: `Waiting for ${who}...`, color: B.text };
  if (job.state === "running") return { line: `Asking ${who}... ${askingFor(m, job)} s`, color: B.text };
  if (job.state === "error") return { line: "No answer last time.", color: B.dim };
  if (!job.read) return { line: `Answer from ${who} is ready.`, color: B.text };
  return { line: `Answered ${answeredAgo(m, job)}.`, color: B.dim };
}

/** A pad's name on the back: its private label, or its public one when the back faces the room, and a mark: " ~"
 * while it asks, " *" for an unread answer. Kept apart so a long label is shortened and the mark never is. */
function nameOf(m: Model, p: PadInfo): { label: string; mark: string } {
  const job = m.jobs[p.id];
  const mark = busyState(job) ? " ~" : job && job.state === "done" && !job.read ? " *" : "";
  return { label: m.backPrivate ? p.label : p.public, mark };
}

/** Room for a name in the pads wheel: centred on x 73, clear of the firmware's status icons from x 148. */
const WHEEL_PX = 140;

function wheelName(m: Model, p: PadInfo): string {
  const { label, mark } = nameOf(m, p);
  return fit(label, WHEEL_PX, "small", mark);
}

/** The selected pad: large when it fits, else a step down to normal, shortened with "~" only when that is too wide. */
function selectedName(m: Model, p: PadInfo): { value: string; font: Font } {
  const { label, mark } = nameOf(m, p);
  if (widthOf(label + mark, "large") <= WHEEL_PX) return { value: label + mark, font: "large" };
  return { value: fit(label, WHEEL_PX, "normal", mark), font: "normal" };
}

/** The pads as a vertical wheel: the selected one large in the middle, its neighbours above and below. */
function padsView(m: Model): Element[] {
  const elements = caption(m, `Ask ${m.agent}`, m.pads.length > 1 ? `${m.selected + 1}/${m.pads.length}` : "");
  const pad = m.pads[m.selected];
  if (!pad) {
    elements.push(text("b_title", "No pads yet", "bold", 2, 16, B.text, "back"));
    elements.push(text("b_body1", "Ask your agent to add some.", "small", 2, 32, B.dim, "back"));
    elements.push(text("b_body2", "It uses clawpad_set_pads.", "small", 2, 41, B.dim, "back"));
    elements.push(...hints(m, [["Start", "reload"], ["Back", "quit"]]));
    return elements;
  }
  const prev = m.pads[m.selected - 1];
  const next = m.pads[m.selected + 1];
  if (prev) elements.push(text("b_prev", wheelName(m, prev), "small", 73, 14, B.faint, "back", { align: "top_mid" }));
  const sel = selectedName(m, pad);
  // Normal's line is 2 px shorter than large's: one lower keeps it centred between the neighbours.
  elements.push(text("b_sel", sel.value, sel.font, 73, sel.font === "large" ? 25 : 26, B.text, "back", { align: "top_mid" }));
  if (next) elements.push(text("b_next", wheelName(m, next), "small", 73, 41, B.faint, "back", { align: "top_mid" }));
  elements.push(rect("b_rule2", 0, 52, 146, 1, B.track, "back"));
  const status = padStatus(m, pad);
  elements.push(text("b_status", fit(status.line, 142), "small", 2, 56, status.color, "back"));
  const job = m.jobs[pad.id];
  const pairs: Array<[string, string]> = [["Start", "ask"]];
  if (job && job.state !== "queued" && job.state !== "running") pairs.push(["OK", "read"]);
  if (m.agents.length > 1) pairs.push(["Hold OK", "agent"]);
  else pairs.push(["Back", "quit"]);
  elements.push(...hints(m, pairs));
  return elements;
}

/** Ink at 2x on the left, a title and up to two lines beside it: asking, no answer, hidden, offline. */
function poster(m: Model, cap: [string, string], mood: Mood, title: string, lines: string[], keys: Array<[string, string]>): Element[] {
  const elements = caption(m, cap[0], cap[1]);
  elements.push(pinch("b_pinch", "back", mood, 6, 22));
  elements.push(text("b_title", fit(title, 98, "bold"), "bold", 46, 21, B.text, "back"));
  lines.slice(0, 2).forEach((line, i) => elements.push(text(`b_body${i + 1}`, fit(line, 98), "small", 46, 36 + i * 9, B.dim, "back")));
  elements.push(...hints(m, keys));
  return elements;
}

/** Wraps a short message to the width beside Ink. */
function lines2(message: string): string[] {
  const words = message.split(" ");
  const out = [""];
  for (const word of words) {
    const at = out.length - 1;
    const candidate = out[at] ? `${out[at]} ${word}` : word;
    if (widthOf(candidate) <= 98 || !out[at]) out[at] = candidate;
    else out.push(word);
  }
  return out;
}

function answerView(m: Model): Element[] {
  const a = m.answer!;
  const pad = m.pads.find((p) => p.id === a.pad);
  const job = m.jobs[a.pad];
  const who = agentOf(m, pad);
  const name = pad ? (m.backPrivate ? pad.label : pad.public) : "Answer";

  if (busyState(job)) {
    const wait = job!.state === "queued" ? "Waiting for a free slot." : `${askingFor(m, job!)} s so far.`;
    const second = m.unreachable ? "Can't reach the plugin." : "Back keeps it running.";
    return poster(m, [name, who], m.snip ? "snip" : "think", `Asking ${who}`, [wait, second], [["Back", "pads"]]);
  }
  if (job?.lost) {
    // The Bar's own words, never the run's: safe on a public back.
    const why = job.lost === "gone" ? ["The answer is gone.", "Press Start."] : ["No word from the plugin.", "Press Start."];
    return poster(m, [name, who], "sleep", "No answer", why, [["Start", "try again"], ["Back", "pads"]]);
  }
  if (job?.state === "error" || a.error) {
    // The reason is raw text from the agent run (it can name accounts or files): only a private back shows it.
    const reason = m.backPrivate && a.error ? a.error : "The agent run failed.";
    return poster(m, [name, who], "sleep", "No answer", lines2(reason), [["Start", "try again"], ["Back", "pads"]]);
  }
  if (!m.backPrivate) {
    return poster(m, [name, who], "ready", "Answer hidden", ["This screen is public.", "Make it private to read."], [["Back", "pads"]]);
  }

  const elements = caption(m, name, job ? `${who}, ${answeredAgo(m, job)}` : who);
  const total = a.lines.length;
  if (total === 0) {
    // Fetching the lines: a skeleton in their place, so nothing jumps.
    for (let r = 0; r < 3; r++) elements.push(rect(`b_sk${r}`, 2, BODY_Y + 2 + r * ROW_H, [120, 96, 108][r]!, 4, B.track, "back"));
  }
  for (let r = 0; r < ANSWER_ROWS; r++) {
    const line = a.lines[a.top + r];
    if (line !== undefined) elements.push(text(`b_row${r}`, line, "small", 2, BODY_Y + r * ROW_H, B.text, "back"));
  }
  if (total > ANSWER_ROWS) {
    const track = ANSWER_ROWS * ROW_H - 1;
    const thumb = Math.max(6, Math.round((track * ANSWER_ROWS) / total));
    const y = BODY_Y + Math.round(((track - thumb) * a.top) / (total - ANSWER_ROWS));
    elements.push(rect("b_track", 145, BODY_Y, 1, track, B.track, "back"));
    elements.push(rect("b_thumb", 144, y, 2, thumb, B.text, "back"));
  }
  const end = a.top + ANSWER_ROWS >= total;
  elements.push(...hints(m, end ? [["Start", "ask again"], ["Back", "pads"]] : [["Wheel", "more"], ["Back", "pads"], ["Start", "again"]]));
  return elements;
}

/** Back: loading, offline, the pads, or an answer. */
export function back(m: Model): Element[] {
  if (m.loading) {
    // A skeleton of the pads view: nothing jumps when the pads arrive.
    const elements = caption(m, "Ask --", "");
    elements.push(rect("b_sk0", 52, 17, 42, 4, B.track, "back"));
    elements.push(rect("b_sk1", 36, 28, 74, 7, B.track, "back"));
    elements.push(rect("b_sk2", 48, 43, 50, 4, B.track, "back"));
    elements.push(rect("b_rule2", 0, 52, 146, 1, B.track, "back"));
    elements.push(text("b_status", "Finding your agents...", "small", 2, 56, B.dim, "back"));
    return elements;
  }
  if (m.failure === "bad_address") {
    // Nothing was sent, and trying again can't help until the setting changes.
    return poster(m, ["Conch", ""], "sleep", "Bad address", ["Address looks wrong.", "Fix it in the settings."], [["Back", "quit"]]);
  }
  if (m.failure && m.pads.length === 0) {
    const title = m.failure === "unauthorized" ? "Token refused" : m.failure === "bad_answer" ? "Odd answer" : "Can't reach it";
    return poster(m, ["Conch", ""], "sleep", title, ["Check address and token", "in the app's settings."], [["Start", "try now"], ["Back", "quit"]]);
  }
  return m.mode === "answer" && m.answer ? answerView(m) : padsView(m);
}
