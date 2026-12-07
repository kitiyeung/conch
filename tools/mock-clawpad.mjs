// A stand-in for the Conch plugin, for trying the Bar app without OpenClaw (dev tool, not shipped).
//
// It serves the plugin's real routes with the plugin's own code (openclaw-plugin/dist: run `npm run build` there
// first); only the agent turn is faked, with Markdown and Unicode answers that the plugin's formatter has to clean up.
//
//   node tools/mock-clawpad.mjs [--port 18801] [--token dev-token] [--slow]
//
// Then set the Bar app's address to http://<this machine's address>:<port> and its token. On the emulator, allow
// the port first (`busy-emulator allow-local <port>`, or `--allow-local` when the emulator starts).
import { Conch } from "../openclaw-plugin/dist/clawpad.js";
import { readConfig } from "../openclaw-plugin/dist/config.js";
import { createListener } from "../openclaw-plugin/dist/listener.js";

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? process.argv[at + 1] : fallback;
};
const port = Number(arg("port", "18801"));
const token = arg("token", "dev-token");
const slow = process.argv.includes("--slow");

const ANSWERS = {
  brief:
    "## Your next hour\n\n**Three things** need you:\n\n1. *10:30* design review — screenshots still missing\n2. Sam asked about the invoice (due **Friday**) 💸\n3. PR [#44](https://github.com/x/y/pull/44) is green ✅\n\nDo first: merge #44, then the screenshots.",
  next: "Finish the **catalog screenshots**.\n\nWhy: the 10:30 review needs them and nothing blocks you. ~25 min.",
  inbox:
    "| Who | What |\n|---|---|\n| Sam | invoice due Friday |\n| GitHub | review on #46 |\n| Mia | dinner at 7? |\n\n17 skipped (newsletters, CI mail).",
  today: "Done: merged #41, #43; README.\nOpen: screenshots, invoice, #46.\n\n> Tomorrow: screenshots first, while it’s quiet.",
  standup: "**Yesterday**\n- plugin tests\n- heap fix\n\n**Today**\n- Conch on the Bar\n\n**Blockers**\n- none",
};

const config = readConfig({ agents: ["main", "research", "home"] });
const clawpad = new Conch({
  config,
  knownAgents: () => [],
  log: (msg) => console.log(msg),
  run: async ({ pad, agent }) => {
    const ms = (slow ? 12000 : 2500) + Math.round(Math.random() * 2000);
    console.log(`ask ${pad} -> ${agent} (${ms} ms)`);
    await new Promise((r) => setTimeout(r, ms));
    if (agent === "home" && pad === "inbox") throw new Error("home has no email access");
    return ANSWERS[pad] ?? "Done.";
  },
});

const server = createListener(token, clawpad.handlers, (msg) => console.error(msg));
server.on("request", (req) => console.log(req.method, req.url));
server.listen(port, "0.0.0.0", () => console.log(`Conch mock on :${port}, token ${token}`));
