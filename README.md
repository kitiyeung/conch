# Conch

**A physical remote for your OpenClaw agents.** Turn the BUSY Bar's wheel to pick a pad (a preset ask such as
"Brief me"), press Start, and the agent's answer lands on the Bar's private back screen. The front screen, which faces
the room, only ever shows the pad's public label and whether an answer is on its way or ready, with Ink the octopus
tapping a claw while the agent thinks and holding up a note when the answer is in.

| Front (public) | Back (private) |
|---|---|
| ![idle](screenshots/1-front-idle.png) | ![pads](screenshots/4-back-pads.png) |
| ![asking](screenshots/2-front-asking.png) | ![asking](screenshots/5-back-asking.png) |
| ![ready](screenshots/3-front-answer-ready.png) | ![answer](screenshots/6-back-answer.png) |

**Try it without a gateway:** install Conch and open it. With no address set it runs a demo (three agents, five
pads, canned answers after a few seconds) and makes no network requests at all.

What is in this folder:

- [`bar-app/`](bar-app/): the BUSY Bar JS app (`io.github.kitiyeung.conch`).
- [`openclaw-plugin/`](openclaw-plugin/): the OpenClaw plugin (`clawpad`) that owns the pads, runs each ask as an agent
  turn and formats the answer for the Bar.
- [`tools/mock-clawpad.mjs`](tools/mock-clawpad.mjs): the plugin's real routes with a fake agent, for trying the Bar app
  without OpenClaw. [`tools/real-gateway/`](tools/real-gateway/): the end-to-end run on a real gateway
  ([results](docs/real-gateway-run.md)).
- [`PRIVACY.md`](PRIVACY.md): what leaves the Bar and the gateway, and what never does.

## Why

Asking an agent "what's next?" means unlocking a phone or switching windows, which is exactly the distraction the Bar
exists to cut. Conch makes the most common asks one press on the device that already sits on your desk, and the
answer waits on a screen that only you face. Nothing in the BUSY catalog sends asks to an agent from the Bar
(checked Dec 2026); the existing agent apps show status or approvals.

## How it uses the Bar

| Part | Use |
|---|---|
| Wheel | Turns the pad list (a vertical wheel: the selected pad large, its neighbours dim), scrolls an answer |
| Start | Asks the selected pad; on an answer, asks again |
| OK | Opens the pad's latest answer |
| Hold OK | Switches agent (when more than one is set up); the choice is remembered |
| Back | From an answer back to the pads; on the pads, quits |
| Front 72x16 | Ink, the pad's public label, "Asking..." with a seconds counter, then "Answer ready" (or "3 answers") |
| Back 160x80 | Pads, the asking screen, the answer with a scroll bar, key hints along the bottom |
| Speaker | A tap on Start, a rising three-note chime when an answer lands, a falling two notes when an ask fails (setting "Sounds") |

Asks keep running when you go back to the pads or quit: a pad with an answer waiting shows `*`, one still running
shows `~`, and the front says "answer ready" next time. Pressing Start again on a running pad never starts a second
run.

Focus is respected without any code: the firmware stops JS apps when BUSY starts and blocks drawing during a block,
so Conch only exists between blocks. Answers never reach a chat channel; they go to the Bar only.

### Screen roles

Setting "Who can see the screens":

- **Front public, back private** (default): answers on the back, the front shows the pad's *public* label only.
- **Back public, front private**: for a Bar turned with its back to the room. The back shows public labels and
  "Answer hidden" instead of any answer; the front may show the pad's own label. The app does not fetch the answer text.
- **Both private**: for a private office. Answers on the back, and the front shows the pad's own label.
- **Both public**: the back shows public labels and "Answer hidden" instead of any answer
  ([screenshot](screenshots/11-back-public-hidden.png)). The app never fetches an answer's text or a failed run's
  reason: it asks the plugin for each ask's state only. Opening a finished answer there marks it read, so the front's
  "N answers" clears; set the back to private to read it.

Answers and run errors only ever draw on the back, and only when it is private; the front never shows them.

Each pad has two labels: `label` for the back (e.g. "Triage inbox") and `public` for the front (e.g. "Inbox"), so a
pad like "Ask about Sam's review" can show as "Ask" to the room.

## Design

- **Ink the octopus** (from Clawback's character set, so Conch has its own face, not Clawback's crab) has four moods
  drawn as `.anim` files: idle (a slow sway and blink), thinking (legs sway while three blue dots pulse), ready (a note
  held up in both arms, bobbing) and a quick curl when you press Start. The back screen uses the same octopus at 2x in grays for the posters (asking,
  answer hidden, offline, token refused). All art and sounds come from one script, `bar-app/art/build.py`, so they
  can be regenerated and tuned.
- **Fonts and layout follow the firmware's design notes:** the back never uses the tiny font, captions are small caps
  in gray with a rule under them, the selected pad is large and centred with its neighbours dim, and key hints sit on
  the bottom row and drop from the end rather than run under the status icons. Loading uses skeleton bars, not a
  spinner. The front keeps to two lines with a 1px margin.
- **Icons:** an 8x8 front icon (a slate remote with a red button, three tones, lit from the top right) and an 11x11
  back icon in #888888, both made by `build.py`.
- **Colour means state on the front:** white for the pad, blue while asking, green when an answer is ready, amber for
  a problem.

## Set it up

Everything location-specific is a setting; the gateway and the Bar can run anywhere as long as the Bar can reach the
plugin's listener on its network.

**You need** an OpenClaw gateway at 2026.11.4 or later, running on Node.js 24.22.1 or later (the plugin's `engines`;
`node -v` on the gateway machine), and a BUSY Bar on a network that can reach the gateway machine.

1. **Plugin.** One line on the gateway machine, from ClawHub:

   ```sh
   openclaw plugins install clawhub:@kitiyeung/openclaw-conch
   ```

   Or download `kitiyeung-openclaw-conch-<version>.tgz` from the repo's
   [Releases page](https://github.com/kitiyeung/conch/releases) (the "Conch plugin" release) and install the
   file:

   ```sh
   openclaw plugins install ./kitiyeung-openclaw-conch-0.1.0.tgz --accept-capabilities --force
   ```

   For the file, both flags are needed: without `--force` OpenClaw cancels, because the file isn't from ClawHub; without
   `--accept-capabilities` it stops and asks for consent. OpenClaw also warns that it can't verify where the plugin
   came from (`provenance-invalid`) and that the plugin id `clawpad` differs from the package name; both are expected
   for a file install. The plugin is enabled once installed; restart the gateway so it loads
   (`openclaw plugins inspect clawpad --runtime` then lists `clawpad_status` and `clawpad_set_pads`). It starts a
   small HTTP listener (default: every interface, port 18795) with a generated token. If the gateway machine has a
   public address (a VPS, say), it warns at start: set `listen.host` to its address on the Bar's network, or firewall
   the port (see "Contract" below).

   To build the file yourself instead: in `openclaw-plugin/`, `npm ci --ignore-scripts && npm run build && npm pack`
   (needs Node 24.22.1+), and install the `.tgz` it writes as above. Install the packed file, not the folder: a
   `--link` of the folder fails on a clean OpenClaw 2026.11.4 with "conflicting child rows". Every CI run also keeps
   the packed plugin as a build artifact, and a `conch-plugin-v<version>` tag publishes it as a release.

2. **Ask your agent for `clawpad_status`** in your own direct chat with it. Only the owner gets the listener address
   (every address of the machine when it listens on all of them: pick the one on the Bar's network) and the token,
   and never in a group chat. The token stays in that chat's transcript and goes to your model provider with it.
3. **Bar app.** Install Conch, open its settings on the Bar's web page (Apps, Conch) and paste the address (use an
   address of the gateway machine the Bar can reach, e.g. its LAN address) and the token.
4. **Pads.** The presets work out of the box: Brief me, What's next?, Triage inbox, Summarise today, Standup notes.
   Ask your agent to change them ("give my Conch a 'House check' pad that asks home about doors and heating"); it
   uses the `clawpad_set_pads` tool, and the Bar picks them up next time the app opens. Or set `pads` in the plugin
   config. **Pads set from chat win:** they are saved in the plugin's state folder (`pads.json`) and load at every
   start in place of the config `pads`, so later edits to the config do nothing until you ask your agent to reset the
   pads (`clawpad_set_pads` with `reset`), which clears the saved ones and goes back to the config `pads` (or the
   presets). Changing a pad's prompt drops that pad's old answers.

With no address set the app runs a **demo**: three agents, five pads, canned answers after a few seconds. No network
requests at all.

### Plugin config (`plugins.entries.clawpad.config`)

| Key | Default | Meaning |
|---|---|---|
| `listen.host` | `0.0.0.0` | Interface the listener binds. The default (every IPv4 interface) works wherever the gateway runs; set it to the gateway's address on the Bar's network to keep the listener off any other one. The plugin warns at start when it binds a public address |
| `listen.port` | `18795` | Listener port |
| `listen.token` | generated | Bearer token, at least 16 characters (a shorter one is ignored with a warning, and the generated one is used); generated once and kept (mode 600) in the plugin's state folder |
| `agents` | all configured | Agents the Bar can switch between |
| `pads` | presets | Up to 12 `{ label, prompt, public?, agent? }`; `agent` pins a pad to one agent |
| `timeoutSeconds` | 180 | Longest the Bar waits for an ask (see the timeout note below) |
| `maxLines` | 60 | Longest answer kept for the Bar |
| `session` | `daily` | `daily`: one Conch session per agent per day (follow-ups have context); `fresh`: a new session per ask |

## How an ask runs (OpenClaw SDK)

The plugin calls `api.runtime.subagent.run({ sessionKey, message, extraSystemPrompt, deliver: false })`
(OpenClaw `docs/plugins/sdk-runtime/background-work.md`, "api.runtime.subagent"), then `waitForRun` until it ends, and
takes the run's `terminalReply` text (falling back to the last assistant message from `getSessionMessages`).

- The session key is `agent:<agent>:subagent:clawpad-<date>`, the documented subagent shape, so the agent runs with
  its own model and normal tools (a brief can read calendar and mail if the agent can).
- `deliver: false`: the answer is not sent to any chat channel.
- `extraSystemPrompt` tells the agent where the answer goes: plain text, short lines, about 12 lines, no follow-up
  questions.
- A timeout ends the ask on the Bar but does not stop the agent turn: the plugin SDK has no way to cancel a run, so
  it finishes on the gateway (and keeps spending). In `fresh` mode the ask's session is deleted only once that run
  has ended, never under it; if the run is still going after another 15 minutes, the session is left in place.
- A small queue (`src/jobs.ts`) runs at most two asks at once, holds up to six more, and returns the running job when
  a pad is pressed twice. In `daily` mode one agent's asks run one at a time, because they share a session that the
  gateway runs turn by turn; a waiting ask stays "queued" and its timeout starts when it runs.
- The formatter (`src/format.ts`) folds typography to ASCII (the Bar's fonts are ASCII-only and its text element
  rejects anything else), flattens Markdown (headings, emphasis, links, tables, code fences), and wraps by pixel width
  using the Bar's own "small" font metrics, so lines fill the screen without being cut.

## Contract (Bar app <-> plugin)

All routes but `health` need `Authorization: Bearer <token>`. The Bar can only fire pads the owner set up, never
send its own prompt, so a leaked token lets someone run your preset asks and read their answers. Those answers can be
digests of your mail, messages and calendar.

**The listener is plain HTTP, with no encryption.** The token and every answer cross the network in the clear, so
anyone who can watch traffic between the Bar and the gateway can read them. Keep the listener on a network you trust
(your home LAN, or a VPN such as Tailscale between the Bar's network and the gateway), never open its port to the
internet, and bind `listen.host` to the gateway's address on that network when it has others.

Pads are standing prompts: one press runs a pad's prompt with the agent's full tools, and the Bar only ever shows the
label. So `clawpad_set_pads` always replies with every new prompt in full, for you to check, and the pads file in the
plugin's state folder is written with mode 600.

| Route | Answer |
|---|---|
| `GET /clawpad/v1/health` | `{ ok, v }` |
| `GET /clawpad/v1/pads?agent=<id>` | `{ v, now, agents, agent, pollS, timeoutS, unread, pads: [{ id, label, public, agent, last }] }`; `last` is the newest job for that pad and agent; `now` is the gateway's clock; `timeoutS` is `timeoutSeconds` |
| `POST /clawpad/v1/fire` `{ pad, agent }` | `202` job summary `{ id, pad, agent, state, firedAt, endedAt, read }`; `404` unknown pad; `429` queue full |
| `GET /clawpad/v1/job?id=<id>[&status=1][&read=1]` | summary plus `lines` (ASCII, wrapped to the back screen) and `error`; `status=1` sends the summary only (the Bar asks for that unless a private back shows the answer); `read=1` marks it read |

`state` is `queued`, `running`, `done` or `error`. Times (`now`, `firedAt`, `endedAt`) are the gateway's epoch seconds;
the Bar keeps the gap between its clock and `now` from each pads answer and ages answers as `now - endedAt`, so a Bar
whose clock is off still shows the right age. The Bar polls a running job after 1, 1.5, 2, 2.5, 3, 4, then every
5 seconds, and re-reads the pads every 5 minutes (backing off on failures). Jobs live in memory, so after a gateway
restart `job` answers `404`: the Bar ends that ask ("The answer is gone") and Start works again. After 3 failed polls
in a row the asking screen says "Can't reach the plugin" and polls back off (10 s up to 160 s), and an ask still
running `timeoutS` + 30 seconds after it left the queue ends on the Bar as "No answer".

## What was checked

- **A real agent turn, end to end.** A real agent turn has run end to end on a real OpenClaw gateway (2026.11.4,
  scripted model): the daily session key and `terminalReply` work, two pads at once don't mix answers, a 6-tool brief
  fits the 180 s default, and the token is shown only in an owner's chat (`commands.ownerAllowFrom`). See
  [docs/real-gateway-run.md](docs/real-gateway-run.md).
- **Plugin:** 38 `node --test` tests (formatter, queue, runner over a fake `api.runtime.subagent`, listener hardening,
  the whole plugin over HTTP with a fake OpenClaw API): 98.7% lines, 95.7% branches. `npm run typecheck` clean. CI
  also runs ClawHub's package checks and keeps the packed plugin.
- **Bar app:** 60 `node --test` tests for the screens, screen roles, what is fetched on a public back, ask timeouts
  and lost asks, answer ages on the gateway's clock and the listener address. CI runs them and builds the app.
- **Catalog checks:** the busy-apps-catalog's own tools pass on the manifest (`check_manifest`), the description and
  changelog (`check_markdown`), every screenshot and icon (`check_png`), the lockfile pin and the package as the
  pipeline repacks it (`lib_package`, `validate_main_script`).
- **Bar app on the headless emulator** (firmware 1.5.1 and 1.3.1, API 27.16.0 and 27.14.0): demo mode, every screen,
  the wheel, Start, OK, Back, Hold OK (agent switch, remembered across restarts), all three sounds, a failed ask, a wrong
  token ([screenshot](screenshots/12-back-token-refused.png)), the gateway offline
  ([back](screenshots/8-back-offline.png), [front](screenshots/10-front-offline.png)), a pad pinned to another agent
  ([screenshot](screenshots/9-back-pinned-pad.png)), both screens public, and live against
  `tools/mock-clawpad.mjs` (the plugin's own listener and formatter with a fake agent:
  [screenshot](screenshots/7-back-live-plugin-answer.png)). No crash; heap peak about 44 KiB of 128.

## Known limits

- A timeout ends the ask on the Bar, but the agent turn keeps running on the gateway: the plugin SDK can't cancel a
  run.
- Answers live in memory on the gateway (the last 24 asks), so a gateway restart forgets them. The Bar then says "The
  answer is gone" and Start works again.
- The listener is plain HTTP: keep it on a network you trust (see "Contract").
- Not yet tried on a physical Bar: wheel direction, sound volume and how readable six lines of the small font are at
  desk distance.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE).
