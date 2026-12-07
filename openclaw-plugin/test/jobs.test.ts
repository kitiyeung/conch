// The ask queue: one run per pad and agent at a time, a cap on runs and waiting asks, timeouts and errors the Bar
// can show, and old answers dropped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Jobs, type Runner } from "../src/jobs.js";

function deferredRunner() {
  const pending: Array<{ pad: string; agent: string; resolve: (s: string) => void; reject: (e: unknown) => void }> = [];
  const run: Runner = (job) => new Promise((resolve, reject) => pending.push({ ...job, resolve, reject }));
  return { run, pending };
}

const tick = () => new Promise((r) => setImmediate(r));

test("a second Start on a running pad gives back the same job", async () => {
  const r = deferredRunner();
  const jobs = new Jobs({ run: r.run, timeoutMs: 5000, maxLines: 20 });
  const a = jobs.fire("brief", "main")!;
  const b = jobs.fire("brief", "main")!;
  assert.equal(a.id, b.id);
  assert.equal(r.pending.length, 1);
  const c = jobs.fire("brief", "research")!;
  assert.notEqual(c.id, a.id, "another agent is another job");
  r.pending[0]!.resolve("**Done.** All good");
  r.pending[1]!.resolve("ok");
  await jobs.whenIdle();
  assert.equal(jobs.get(a.id)!.state, "done");
  assert.deepEqual(jobs.get(a.id)!.lines, ["Done. All good"]);
  assert.equal(jobs.unread(), 2);
  jobs.markRead(a.id);
  assert.equal(jobs.unread(), 1);
  assert.equal(jobs.latest("brief", "main")!.id, a.id);
  const again = jobs.fire("brief", "main")!;
  assert.notEqual(again.id, a.id, "a finished pad fires anew");
});

test("runs are capped, extra asks wait, and a full queue refuses", async () => {
  const r = deferredRunner();
  const jobs = new Jobs({ run: r.run, timeoutMs: 5000, maxLines: 20, concurrency: 1, maxQueued: 2 });
  jobs.fire("p1", "main");
  jobs.fire("p2", "main");
  jobs.fire("p3", "main");
  assert.equal(jobs.fire("p4", "main"), null);
  assert.equal(r.pending.length, 1);
  assert.equal(jobs.busy(), 3);
  r.pending[0]!.resolve("one");
  await tick();
  await tick();
  assert.equal(r.pending.length, 2, "the next waiting ask starts");
  r.pending[1]!.reject(new Error("model — overloaded"));
  await tick();
  await tick();
  r.pending[2]!.resolve("three");
  await jobs.whenIdle();
  const p2 = jobs.latest("p2", "main")!;
  assert.equal(p2.state, "error");
  assert.equal(p2.error, "model overloaded");
  jobs.markRead(p2.id);
  assert.equal(p2.read, false, "a failed job has no answer to read, the same rule unread() counts by");
  assert.equal(jobs.unread(), 2);
});

test("a run that takes too long ends as an error", async () => {
  const jobs = new Jobs({ run: () => new Promise(() => undefined), timeoutMs: 30, maxLines: 20 });
  const job = jobs.fire("brief", "main")!;
  assert.equal(job.state, "running");
  jobs.markRead(job.id);
  assert.equal(job.read, false, "a running job can't be read");
  await jobs.whenIdle();
  assert.equal(job.state, "error");
  assert.equal(job.error, "The agent took too long");
  assert.ok(job.endedAt >= job.firedAt);
});

test("old finished jobs are dropped, running ones never", async () => {
  let n = 0;
  const jobs = new Jobs({ run: async () => `answer ${++n}`, timeoutMs: 1000, maxLines: 5, keep: 3, now: () => 1000 });
  const first = jobs.fire("p0", "main")!;
  await jobs.whenIdle();
  for (let i = 1; i <= 4; i++) {
    jobs.fire(`p${i}`, "main");
    await jobs.whenIdle();
  }
  assert.equal(jobs.get(first.id), undefined);
  assert.ok(jobs.latest("p4", "main"));
});

test("forgetting a pad drops its answers and its waiting asks, and nothing else", async () => {
  const r = deferredRunner();
  const jobs = new Jobs({ run: r.run, timeoutMs: 5000, maxLines: 20, concurrency: 1 });
  const done = jobs.fire("brief", "main")!;
  r.pending[0]!.resolve("old answer");
  await jobs.whenIdle();
  const other = jobs.fire("next", "main")!;
  const waiting = jobs.fire("brief", "research")!;
  assert.equal(waiting.state, "queued");
  jobs.forget("brief");
  assert.equal(jobs.get(done.id), undefined);
  assert.equal(jobs.latest("brief", "main"), undefined);
  assert.equal(jobs.get(waiting.id), undefined);
  assert.equal(jobs.busy(), 1, "the waiting ask is gone, the other pad's run stays");
  r.pending[1]!.resolve("next");
  await jobs.whenIdle();
  assert.equal(r.pending.length, 2, "the forgotten ask never ran");
  assert.equal(jobs.get(other.id)!.state, "done");
});

test("a forgotten run keeps the queue moving, and its's late answer is not kept", async () => {
  const r = deferredRunner();
  const jobs = new Jobs({ run: r.run, timeoutMs: 5000, maxLines: 20, concurrency: 1 });
  jobs.fire("a", "main");
  jobs.fire("b", "main");
  const idle = jobs.whenIdle();
  jobs.forget("a");
  r.pending[0]!.resolve("late");
  jobs.forget("b");
  await idle;
  assert.equal(jobs.busy(), 0);
  assert.equal(r.pending.length, 1, "b never ran");
  assert.equal(jobs.unread(), 0);
});

test("asks in one lane run one at a time, and a waiting ask's timeout starts when it runs", async () => {
  const r = deferredRunner();
  let clock = 100;
  const jobs = new Jobs({ run: r.run, timeoutMs: 5000, maxLines: 20, now: () => clock, lane: (job) => job.agent });
  const a = jobs.fire("brief", "main")!;
  const b = jobs.fire("next", "main")!;
  const c = jobs.fire("brief", "research")!;
  assert.equal(r.pending.length, 2, "another agent's lane runs alongside");
  assert.deepEqual(r.pending.map((p) => p.pad + ">" + p.agent), ["brief>main", "brief>research"]);
  assert.equal(b.state, "queued", "the second ask for main waits on the Bar's side, not in the gateway's queue");
  clock = 200;
  r.pending[0]!.resolve("first");
  await tick();
  await tick();
  assert.equal(a.state, "done");
  assert.equal(b.state, "running");
  assert.equal(r.pending[2]!.pad, "next");
  r.pending[1]!.resolve("other");
  r.pending[2]!.resolve("second");
  await jobs.whenIdle();
  assert.equal(c.state, "done");
  assert.equal(b.state, "done");
});

test("a forgotten run frees its lane", async () => {
  const r = deferredRunner();
  const jobs = new Jobs({ run: r.run, timeoutMs: 5000, maxLines: 20, lane: (job) => job.agent });
  jobs.fire("old", "main");
  const next = jobs.fire("next", "main")!;
  jobs.forget("old");
  r.pending[0]!.resolve("late");
  await tick();
  await tick();
  assert.equal(next.state, "running");
  r.pending[1]!.resolve("ok");
  await jobs.whenIdle();
  assert.equal(next.state, "done");
});
