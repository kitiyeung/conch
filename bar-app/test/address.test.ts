// The listener address from settings (issue #104): a missing scheme is added, an address that can't be a URL says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { baseUrl, withScheme } from "../shared/address.ts";
import { remoteSource } from "../src/lib/source.ts";
import { back, front, type Model } from "../src/lib/views.ts";

test("withScheme adds http:// only when no scheme is given, and drops trailing slashes", () => {
  assert.equal(withScheme("127.0.0.1:18801"), "http://127.0.0.1:18801");
  assert.equal(withScheme("localhost"), "http://localhost");
  assert.equal(withScheme("https://gw.example.com/"), "https://gw.example.com");
  assert.equal(withScheme("HTTP://10.0.0.2:80//"), "HTTP://10.0.0.2:80");
});

test("baseUrl accepts host names, IPv4 and [IPv6] hosts with an optional port and path", () => {
  assert.equal(baseUrl("127.0.0.1:18801"), "http://127.0.0.1:18801");
  assert.equal(baseUrl("  192.168.1.20:18795/ "), "http://192.168.1.20:18795");
  assert.equal(baseUrl("https://gw.example.com/conch"), "https://gw.example.com/conch");
  assert.equal(baseUrl("[::1]:18795"), "http://[::1]:18795");
  assert.equal(baseUrl("my-box.local"), "http://my-box.local");
});

test("baseUrl refuses what can't be a listener URL", () => {
  for (const bad of ["", ":18801", "192.168.1.20 :18795", "ftp://host", "http://host?x=1", "http://host:123456", "http://"]) {
    assert.equal(baseUrl(bad), null, bad);
  }
});

function withFetch(fake: (url: string) => Promise<Response>, run: () => Promise<void>): Promise<void> {
  const real = globalThis.fetch;
  globalThis.fetch = ((input: string) => fake(input)) as typeof fetch;
  return run().finally(() => {
    globalThis.fetch = real;
  });
}

test("an address without a scheme is asked with http://", async () => {
  const asked: string[] = [];
  await withFetch(
    async (url) => {
      asked.push(url);
      return new Response(JSON.stringify({ agents: ["main"], agent: "main", pads: [], unread: 0, pollS: 300 }), { status: 200 });
    },
    async () => {
      const result = await remoteSource("127.0.0.1:18801", "t").pads("main");
      assert.equal(result.ok, true);
    },
  );
  assert.deepEqual(asked, ["http://127.0.0.1:18801/clawpad/v1/pads?agent=main"]);
});

test("an address that can't be a URL fails as bad_address without a request", async () => {
  let calls = 0;
  await withFetch(
    async () => {
      calls++;
      return new Response("{}");
    },
    async () => {
      const result = await remoteSource("192.168.1.20 :18795", "t").pads("main");
      assert.equal(result.ok, false);
      assert.equal(!result.ok && result.failure, "bad_address");
    },
  );
  assert.equal(calls, 0);
});

test("the Bar's \"Invalid URL\" rejection counts as a bad address, other rejections as offline", async () => {
  for (const [reason, failure] of [["Invalid URL", "bad_address"], ["Failed to connect to server", "offline"]] as const) {
    await withFetch(
      () => Promise.reject(reason),
      async () => {
        const result = await remoteSource("http://host:1", "t").pads("main");
        assert.equal(!result.ok && result.failure, failure);
      },
    );
  }
});

test("both screens say the address looks wrong, and the back offers no retry", () => {
  const m: Model = {
    loading: false,
    failure: "bad_address",
    demo: false,
    backPrivate: true,
    agents: [],
    agent: "",
    pads: [],
    selected: 0,
    jobs: {},
    mode: "pads",
    answer: null,
    note: null,
    snip: false,
    unread: 0,
  };
  const backText = JSON.stringify(back(m));
  assert.ok(backText.includes("Bad address") && backText.includes("Address looks wrong."), backText);
  assert.ok(!backText.includes("TRY NOW"), backText);
  assert.ok(JSON.stringify(front(m)).includes("Address?"));
});
