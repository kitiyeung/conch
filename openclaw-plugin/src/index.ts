// Conch for OpenClaw: the BUSY Bar as a physical remote for your agents. The Bar app shows a few preset asks
// ("pads"); Start fires one at the selected agent, and the answer comes back to the Bar's private back screen.
// This plugin owns the pads, runs each ask as an agent turn, and formats the answer for the Bar. See ../README.md.
import { Type } from "typebox";
import { join } from "node:path";
import { readFile, writeFile, mkdir, rename, chmod } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { Conch } from "./clawpad.js";
import { agentsFromOpenClaw, MAX_PADS, readConfig, readPads, type Pad } from "./config.js";
import { createListener, listenerAddresses, listenWarnings, MIN_TOKEN_LENGTH } from "./listener.js";
import { openclawRunner, type SubagentApi } from "./runner.js";

const TOOLS = ["clawpad_status", "clawpad_set_pads"];

function text(content: string) {
  return { content: [{ type: "text" as const, text: content }], details: {} };
}

/**
 * True only in the owner's own direct chat with the agent, where the listener token may be shown. Group and channel
 * chats, cron, subagent and unknown sessions are refused: fail closed. The host's memory audience says this outright
 * when a memory provider is loaded; otherwise the session key's shape does (`agent:<id>:<mainKey>` is the collapsed
 * direct-message session, `...:direct:<peer>` / `...:dm:<peer>` a per-peer one).
 */
export function ownerDirectChat(
  ctx: { senderIsOwner?: boolean; sessionKey?: string; memoryAudience?: { kind: string } },
  mainKey = "main",
): boolean {
  if (ctx.senderIsOwner !== true) return false;
  if (ctx.memoryAudience?.kind === "owner-private") return true;
  const key = (ctx.sessionKey ?? "").trim().toLowerCase();
  const rest = /^agent:[^:]+:(.+)$/.exec(key)?.[1];
  if (!rest) return false;
  if (rest === mainKey.trim().toLowerCase()) return true;
  const parts = rest.split(":");
  if (parts.some((p) => p === "group" || p === "channel")) return false;
  return parts.some((p) => p === "direct" || p === "dm");
}

/** OpenClaw's `session.mainKey`, "main" unless the operator changed it. */
function mainKeyOf(cfg: unknown): string {
  const session = (cfg as { session?: { mainKey?: unknown } } | null)?.session;
  return typeof session?.mainKey === "string" && session.mainKey.trim() ? session.mainKey : "main";
}

/** The listener token: from config when it is long enough, else generated once and kept (mode 600) in the plugin's state folder. */
export async function loadToken(dir: string, configured: string): Promise<string> {
  if (configured.length >= MIN_TOKEN_LENGTH) return configured;
  const file = join(dir, "listener-token");
  try {
    const saved = (await readFile(file, "utf8")).trim();
    if (saved.length >= MIN_TOKEN_LENGTH) return saved;
  } catch {
    // first start
  }
  const token = randomBytes(18).toString("base64url");
  await mkdir(dir, { recursive: true });
  await writeFile(file, `${token}\n`, { encoding: "utf8", mode: 0o600 });
  return token;
}

async function loadPads(file: string): Promise<Pad[] | null> {
  try {
    return readPads(JSON.parse(await readFile(file, "utf8")));
  } catch {
    return null;
  }
}

/** Writes the pads (mode 600: a pad's prompt runs with the agent's full tools, so only the gateway's user may change it). */
async function savePads(file: string, pads: Pad[] | null): Promise<void> {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, `${JSON.stringify(pads ?? [], null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  // `mode` only applies when the file is created; a temp file left by a crash keeps its old mode otherwise.
  await chmod(tmp, 0o600);
  await rename(tmp, file);
}

/** Every pad with its full prompt, so the owner sees exactly what a press will ask (the Bar only shows labels). */
function describePads(pads: Pad[]): string {
  return pads
    .map((p, i) => `${i + 1}. ${p.label}${p.public !== p.label ? ` (front: ${p.public})` : ""}${p.agent ? ` [${p.agent}]` : ""}: ${p.prompt}`)
    .join("\n");
}

export default definePluginEntry({
  id: "clawpad",
  name: "Conch",
  description: "Your BUSY Bar as a remote for your agents: turn the wheel to pick an ask, press Start, read the answer on the back.",
  register(api) {
    const config = readConfig(api.pluginConfig);
    const log = (msg: string) => api.logger.info?.(`clawpad: ${msg}`);
    const warn = (msg: string) => api.logger.warn?.(`clawpad: ${msg}`);

    let padsFile = "";
    let listenerUrls: string[] = [];
    let listenerToken = "";

    const clawpad: Conch = new Conch({
      config,
      run: openclawRunner(api.runtime.subagent as unknown as SubagentApi, () => clawpad.getPads(), () => config.session),
      knownAgents: () => agentsFromOpenClaw(api.config),
      log: warn,
    });

    api.registerTool(
      (ctx) => [
        {
          name: "clawpad_status",
          label: "Conch status",
          description:
            "The BUSY Bar Conch: its pads (preset asks), the agents the Bar can pick, asks in flight, and (for the owner) the listener address and token to paste into the Conch app's settings on the Bar.",
          parameters: Type.Object({}),
          async execute() {
            const pads = clawpad.getPads();
            const lines = [
              `Pads (${pads.length}): ${pads.map((p) => `${p.label}${p.agent ? ` [${p.agent}]` : ""}`).join(", ")}`,
              `Agents on the Bar: ${clawpad.agents().join(", ")}`,
              `Asks running or waiting: ${clawpad.jobs.busy()}; answers not read yet: ${clawpad.jobs.unread()}`,
            ];
            // The token runs asks as the user's agents, so only a proven owner sees it (a missing flag is unproven), and
            // only in their direct chat: in a group it would be posted to everyone there.
            if (ownerDirectChat(ctx, mainKeyOf(api.config)) && listenerUrls.length > 0) {
              lines.push(`Conch app settings: address ${listenerUrls[0]}, token ${listenerToken}`);
              if (listenerUrls.length > 1) {
                lines.push(`This machine has several addresses; use the one on the Bar's network: ${listenerUrls.join(", ")}`);
              }
            } else if (listenerUrls.length > 0) {
              lines.push("The listener address and token are shown only to the owner, in their own direct chat with the agent (not in a group).");
            }
            return text(lines.join("\n"));
          },
        },
        {
          name: "clawpad_set_pads",
          label: "Set the Conch pads",
          description:
            `Replace the preset asks ("pads") on the user's BUSY Bar Conch, up to ${MAX_PADS}. Each pad has a label (back screen, up to 18 characters), ` +
            "a public label for the front screen that faces the room (up to 10 characters, keep it harmless; without one the front shows \"Pad N\", never the label), the prompt the agent gets, " +
            "and optionally an agent id to always ask. Set reset to true to go back to the presets.",
          parameters: Type.Object({
            pads: Type.Optional(
              Type.Array(
                Type.Object({
                  label: Type.String({ minLength: 1, maxLength: 18 }),
                  prompt: Type.String({ minLength: 1, maxLength: 2000 }),
                  public: Type.Optional(Type.String({ maxLength: 10 })),
                  agent: Type.Optional(Type.String({ maxLength: 32 })),
                  id: Type.Optional(Type.String({ maxLength: 32 })),
                }),
                { minItems: 1, maxItems: MAX_PADS },
              ),
            ),
            reset: Type.Optional(Type.Boolean()),
          }),
          async execute(_id: string, params: { pads?: unknown[]; reset?: boolean }) {
            if (ctx.senderIsOwner !== true) return text("Only the owner can change the Conch pads.");
            const next = params.reset ? null : readPads(params.pads);
            if (!params.reset && !next) return text("No usable pads: each needs a label and a prompt.");
            // Reset goes back to the pads in the plugin's config (the presets unless the operator set their own).
            clawpad.setPads(next ?? [...config.pads]);
            if (padsFile) await savePads(padsFile, next).catch((err: unknown) => warn(`could not save pads: ${String(err)}`));
            const pads = clawpad.getPads();
            return text(
              `Conch now has ${pads.length} pads: ${pads.map((p) => p.label).join(", ")}. The Bar picks them up when the app next opens.\n` +
                "Show the user every prompt below: one press runs it with the agent's full tools, and the Bar only shows the label.\n" +
                describePads(pads),
            );
          },
        },
      ],
      { names: TOOLS },
    );

    let server: Server | null = null;
    api.registerService({
      id: "clawpad",
      async start(ctx) {
        const dir = join(ctx.stateDir, "clawpad");
        await mkdir(dir, { recursive: true });
        padsFile = join(dir, "pads.json");
        const saved = await loadPads(padsFile);
        if (saved) clawpad.setPads(saved);
        listenerToken = await loadToken(dir, config.listen.token);
        server = createListener(listenerToken, clawpad.handlers, warn);
        await new Promise<void>((resolve, reject) => {
          server!.once("error", reject);
          server!.listen(config.listen.port, config.listen.host, () => resolve());
        });
        const bound = server.address();
        const port = bound && typeof bound === "object" ? bound.port : config.listen.port;
        listenerUrls = listenerAddresses(config.listen.host, port);
        for (const w of listenWarnings({ ...config.listen, port })) warn(w);
        log(`listener for the Bar app on ${listenerUrls.join(", ")} (ask an agent for clawpad_status to get the token)`);
      },
      async stop() {
        await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
        server = null;
      },
    });
  },
});
