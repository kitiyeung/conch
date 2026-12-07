# Conch on a real OpenClaw gateway

The plugin's tests drive `api.runtime.subagent` through a fake. This run uses a real one: OpenClaw 2026.11.4 from
npm, its own Telegram channel plugin, the Conch plugin (`openclaw-plugin/`) loaded by the gateway, and the plugin's
listener driven over HTTP the way the Bar app drives it (`/pads`, `/fire`, `/job`). It answers
#96.

Run on 2026-12-04 in a Linux container, Node 24. Clawback's run ([real-gateway-run.md](https://github.com/kitiyeung/clawback/blob/main/docs/real-gateway-run.md))
uses the same setup.

## Result

| Question from #96 | Answer on the real gateway |
|---|---|
| Is the session key `agent:<agent>:subagent:clawpad-<date>` accepted? | Yes. `subagent.run` returned `{runId, sessionKey: "agent:main:subagent:clawpad-2026-12-04"}` and every run used that one session. |
| Does `terminalReply` have the shape `runner.ts` reads? | Yes: `{"disposition":"visible","text":"..."}` on every finished run, and `{"disposition":"silent"}` when the agent says `NO_REPLY`. While the run is still going, `waitForRun` returns `{"status":"timeout"}` after its `timeoutMs`, and the runner waits again. |
| Two pads at once, same agent, daily session: do they collide? | No. The gateway runs turns of one session one after the other: pad B's turn started 90 ms after pad A's ended. Each pad got its own answer. |
| Can the `getSessionMessages` fallback return the other pad's answer? | It could, so it is no longer used when the run reports its reply (fixed here, see below). On this gateway a silent turn ends as status `error`, so the fallback was not reached in the run; the shared transcript showed what it would have read. |
| Does a long tool-using "Brief me" fit the subagent lane and the 180 s default? | Yes: 6 `exec` calls of 20 s each, 122 s from Start to the answer. |
| What is `ctx.senderIsOwner` in the owner's chat? | `true` when `commands.ownerAllowFrom` lists the user (`telegram:4242`): `clawpad_status` gave the address and token. Without that setting it is not `true`, and the token was withheld. |

## What was real and what was faked

| Part | In this run |
|---|---|
| OpenClaw gateway, `api.runtime.subagent` (run, waitForRun), session lane, transcript, tool search | Real: `openclaw@2026.11.4` from npm, `openclaw gateway run` |
| Conch plugin | Real: built `openclaw-plugin/dist`, loaded from `plugins.load.paths`, its listener on 127.0.0.1:18896 |
| Telegram channel | Real channel plugin, pointed at a fake Bot API (`channels.telegram.apiRoot`, `tools/real-gateway/fakes.mjs` at the repository root) |
| Model | Scripted OpenAI-compatible server, [`tools/real-gateway/model.mjs`](../tools/real-gateway/model.mjs), so the run repeats and needs no key. It answers from the user's words: the "Brief me" prompt becomes 6 `exec` calls, `pad-a:`/`pad-b:` answer after 8 s, `pad-silent` answers `NO_REPLY`, "conch status" calls `clawpad_status` through `tool_search` and `dispatch_action`. |
| The Bar | [`scenario.mjs`](../tools/real-gateway/scenario.mjs) makes the Bar's requests: it gets the address and token from the owner's chat, then fires pads and polls `/job` every 2 s |

Not proven here: a real model's own choices (whether it picks the right tools, how long a real brief takes, whether
it answers within the screen limits); the Bar app itself on this gateway (the emulator was not used in this run);
`fresh` session mode; other channels than Telegram.

## The run

`node scenario.mjs` after the fix (times from the start of the script). A clean rerun on a fresh state folder gave
the same result within a second. Before the fix the same script showed `silent: error in 9 s, error "failed"`.

```text
   4.6 s PASS owner's chat: clawpad_status gave the address and token (http://127.0.0.1:18896)
   4.6 s PASS GET /pads: brief, pad-a, pad-b, silent
   4.6 s --- two pads at once (daily session)
   4.6 s fire pad-a -> 202 job jtpi6d31
   4.6 s fire pad-b -> 202 job jtpi6d32
  22.8 s pad-a: done in 9 s, "ALPHA answer for pad A"
  22.8 s pad-b: done in 18 s, "BRAVO answer for pad B"
  22.8 s   model call pad-a: at +9.1 s
  22.8 s   model call pad-b: at +17.5 s
  22.8 s PASS pad A got its own answer
  22.8 s PASS pad B got its own answer
  22.8 s --- a silent turn next to a visible one
  22.8 s fire pad-a -> 202 job jtpi6dl3
  22.8 s fire silent -> 202 job jtpi6dl4
  32.8 s pad-a: done in 9 s, "ALPHA answer for pad A"
  32.8 s silent: done in 10 s, "(The agent had nothing to say.)"
  32.8 s PASS the silent pad did not show the other pad's answer
  32.8 s --- Brief me (tool calls) with pad B fired while it runs
  32.8 s fire brief -> 202 job jtpi6dv5
  37.8 s fire pad-b -> 202 job jtpi6e06
 164.1 s brief: done in 122 s, "Brief (6 tool calls, about 120 s): | - 10:00 design review, room 4 | ..."
 164.1 s pad-b: done in 126 s, "BRAVO answer for pad B"
 164.1 s   model calls: brief:exec@0s brief:exec@21s brief:exec@41s brief:exec@61s brief:exec@81s brief:exec@101s brief@121s pad-b:@130s
 164.1 s PASS Brief me finished within the 180 s default (122 s)
 164.1 s PASS pad B fired during the brief: done after 126 s
 164.1 s all checks passed
```

What `waitForRun` returned for each run (logged by a temporary line in the built `runner.js`, not committed):

| Pad | Run started | Run ended | `terminalReply` | `status` |
|---|---|---|---|---|
| pad-a | 04:12:40.300 | 04:12:48.847 | `{"disposition":"visible","text":"ALPHA answer for pad A"}` | ok |
| pad-b | 04:12:48.935 | 04:12:57.274 | `{"disposition":"visible","text":"BRAVO answer for pad B"}` | ok |
| pad-a | 04:12:58.006 | 04:13:06.388 | visible, "ALPHA answer for pad A" | ok |
| silent | 04:13:06.476 | 04:13:07.080 | `{"disposition":"silent"}` | error, `"failed"` |
| brief | 04:13:08.021 | 04:15:09.083 | visible, the brief | ok |
| pad-b | 04:15:09.174 | 04:15:18.223 | visible, "BRAVO answer for pad B" | ok |

All six ran in session `agent:main:subagent:clawpad-2026-12-04` (one session id), strictly one after another. The
session's transcript, in order: `pad-a: ALPHA`, its answer, `pad-b: BRAVO`, its answer, `pad-a: ALPHA`, its answer,
`pad-silent`, `NO_REPLY`, the gateway's "produce the visible answer now" retry, `NO_REPLY`, the brief prompt, 6 tool
calls and results, the brief, `pad-b: BRAVO`, its answer. No turn interleaves with another.

## Bug found and fixed

**A pad with no visible answer could show another pad's answer, or "NO_REPLY", or "failed".** `runner.ts` read the
last assistant message of the session whenever the run had no visible reply. In `daily` mode that transcript is shared
by every pad of the agent, so for a turn with no assistant text of its own the last assistant message is the previous
pad's answer; for a `NO_REPLY` turn it is the literal text `NO_REPLY`. And on this gateway a `NO_REPLY` turn ends as
`status: "error"`, `error: "failed"`, so the Bar said "failed" for an agent that chose to say nothing. Now: a run that
reports a reply is trusted (no visible text means "(The agent had nothing to say.)"), a silent error is treated the
same way, and the transcript is read only on a host that gives no `terminalReply`. Tests in
`openclaw-plugin/test/runner.test.ts`.

## Found, fixed after the run

- **In daily mode a pad fired while another is running waited for it, and the wait counted against its timeout.** The
  plugin runs two asks at once (`jobs.ts`), but the gateway queues turns of one session, and both pads use the same
  session. In the run, pad B fired 5 s into the brief finished after 126 s: 120 s of that was waiting. If the brief had
  taken 175 s, pad B would have shown "The agent took too long" at 180 s while the gateway still ran it afterwards (the
  plugin does not cancel a run), and its answer would be lost. Fixed in #191: in daily mode the plugin now runs one
  ask at a time per agent (`jobs.ts`, `lane`), so a second ask stays "queued" on the Bar and its timeout starts when
  it runs.

## Found, not fixed

- The main chat session sees Conch runs: its runtime context lists "Recently Completed Subagents" with the pad's
  prompt (`task_json="pad-b: BRAVO"`, `label_json="plugin:clawpad"`), not the answer. That is the owner's own agent, so
  no private text reaches anyone else, but an agent may mention that a pad ran.
- `exec` returns "Command still running" after 10 s and moves the command to the background unless the model passes
  `yieldMs`. A real brief that runs slow commands may poll them with `process`, which takes longer; the scripted model
  passes `yieldMs` so each call waits for its command.

## Run it yourself

Needs Node 24 and `jq`; no model key or Telegram account. `<repo>` is the absolute path of your checkout.

```sh
mkdir -p ~/rg96/gw ~/rg96/state && cd ~/rg96/gw && npm init -y >/dev/null && npm i --ignore-scripts openclaw@2026.11.4
(cd <repo>/openclaw-plugin && npm ci --ignore-scripts && npm run build)
sed "s|<repo>|/abs/path/to/repo|; s|replace-with-a-local-test-token|my-local-token|" \
  <repo>/tools/real-gateway/openclaw.example.json > ~/rg96/openclaw.json
cd ~/rg96
node <repo>/tools/real-gateway/fakes.mjs 8181 8183 ~/rg96 &                    # fake Telegram on 8181
node <repo>/tools/real-gateway/model.mjs 8182 ~/rg96 &       # scripted model on 8182
OPENCLAW_STATE_DIR=~/rg96/state OPENCLAW_CONFIG_PATH=~/rg96/openclaw.json \
  ~/rg96/gw/node_modules/.bin/openclaw gateway run > gateway.log 2>&1 &
# wait for "clawpad: listener for the Bar app" in gateway.log, then:
LOGDIR=~/rg96 node <repo>/tools/real-gateway/scenario.mjs
```

The owner check: remove `commands` from `openclaw.json` (the gateway reloads it), send "conch status" with
`curl -XPOST 127.0.0.1:8181/inject -d '{"text":"conch status"}'`, and the reply ends "The listener address and token
are shown only to the owner". The reload restarts the Telegram channel, and the fake Bot API can lose a message sent
during that restart: send it again if no reply comes. `BRIEF_STEPS`, `BRIEF_SLEEP` and `SLOW_MS` change the scripted timings; `DUMP=1` keeps
the last request the gateway sent to the model in `last-request.json`.
