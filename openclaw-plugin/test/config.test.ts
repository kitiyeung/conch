// Config reading: defaults, clamping, and pads from config or the clawpad_set_pads tool.
import { test } from "node:test";
import assert from "node:assert/strict";
import { agentsFromOpenClaw, cleanId, DEFAULTS, MAX_PADS, PRESET_PADS, readConfig, readPads } from "../src/config.js";

test("an empty config gives the presets and safe defaults", () => {
  const c = readConfig(undefined);
  assert.deepEqual(c, DEFAULTS);
  assert.equal(c.pads.length, PRESET_PADS.length);
  for (const pad of c.pads) assert.ok(pad.public.length <= 10 && pad.label.length <= 18);
});

test("values are clamped and cleaned", () => {
  const c = readConfig({
    listen: { host: " ", port: 99999, token: " t " },
    agents: ["Main", "main", "Research Bot", 4, ""],
    timeoutSeconds: 1,
    maxLines: 1000,
    session: "fresh",
  });
  assert.deepEqual(c.listen, { host: "0.0.0.0", port: 65535, token: "t" });
  assert.deepEqual(c.agents, ["main", "research-bot"]);
  assert.equal(c.timeoutSeconds, 10);
  assert.equal(c.maxLines, 200);
  assert.equal(c.session, "fresh");
});

test("pads: broken ones dropped, ids made unique and safe, labels shortened", () => {
  const pads = readPads([
    { label: "Weather & commute ☔ today", prompt: "How is it out?" },
    { label: "No prompt" },
    "junk",
    { id: "weather-commute", label: "Dupe", prompt: "x" },
    { label: "Ping", prompt: "p", public: "A very long public label", agent: "Home" },
  ])!;
  assert.deepEqual(
    pads.map((p) => [p.id, p.label, p.public, p.agent]),
    [
      ["weather-commute", "Weather & commute~", "Pad 1", ""],
      ["ping", "Ping", "A very lo~", "home"],
    ],
  );
  assert.equal(readPads([]), null);
  assert.equal(readPads("x"), null);
  const many = readPads(Array.from({ length: 20 }, (_, i) => ({ label: `P${i}`, prompt: "x" })))!;
  assert.equal(many.length, MAX_PADS);
  assert.equal(readPads([{ label: "!!!", prompt: "x" }])![0]!.id, "pad-1");
});

test("agents come from OpenClaw's roster, new or old format", () => {
  assert.deepEqual(agentsFromOpenClaw({ agents: { entries: { main: {}, home: {} }, list: [{ id: "research" }, { id: "main" }, {}] } }), [
    "main",
    "home",
    "research",
  ]);
  assert.deepEqual(agentsFromOpenClaw(null), []);
  assert.equal(cleanId("--A b--"), "a-b");
});
