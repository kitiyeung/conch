// The listener's settings checks (src/listener.ts): which addresses count as private, and the start-up warnings for a
// public bind or a short token. Interfaces are passed in, so nothing here depends on the test machine's network.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { NetworkInterfaceInfo } from "node:os";
import { isPrivateHost, listenerAddresses, listenWarnings, MIN_TOKEN_LENGTH } from "../src/listener.js";

function nets(...addrs: Array<[string, "IPv4" | "IPv6", boolean?]>): NodeJS.Dict<NetworkInterfaceInfo[]> {
  return {
    eth0: addrs.map(([address, family, internal]) => ({ address, family, internal: internal ?? false }) as NetworkInterfaceInfo),
  };
}

test("private, loopback, link-local, CGNAT and local names are private; the rest is public", () => {
  for (const host of ["10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.30", "127.0.0.1", "169.254.1.1", "100.64.0.1", "100.127.1.1"]) {
    assert.equal(isPrivateHost(host), true, host);
  }
  for (const host of ["::1", "[::1]", "fd12::1", "fc00::2", "fe80::1", "::ffff:192.168.1.2", "localhost", "gateway", "box.local", "nas.lan", "pi.home.arpa", "x.internal"]) {
    assert.equal(isPrivateHost(host), true, host);
  }
  for (const host of ["8.8.8.8", "172.32.0.1", "172.15.0.1", "100.128.0.1", "203.0.113.5", "2001:db8::1", "::ffff:8.8.8.8", "gateway.example.com"]) {
    assert.equal(isPrivateHost(host), false, host);
  }
});

test("a wildcard bind warns only when this machine has a public address", () => {
  const ok = { host: "0.0.0.0", port: 18795, token: "" };
  assert.deepEqual(listenWarnings(ok, nets(["192.168.1.30", "IPv4"], ["127.0.0.1", "IPv4", true])), [], "a LAN-only machine is quiet");
  assert.deepEqual(listenWarnings(ok, nets(["192.168.1.30", "IPv4"], ["2001:db8::5", "IPv6"])), [], "0.0.0.0 does not bind IPv6");
  const [w, ...more] = listenWarnings(ok, nets(["10.0.0.4", "IPv4"], ["203.0.113.5", "IPv4"]));
  assert.equal(more.length, 0);
  assert.match(w!, /listen\.host is 0\.0\.0\.0 and this machine has a public address \(203\.0\.113\.5\)/);
  assert.match(w!, /plain HTTP/);
  assert.match(w!, /port 18795/);
  assert.match(listenWarnings({ ...ok, host: "::" }, nets(["2001:db8::5", "IPv6"]))[0]!, /\(2001:db8::5\)/, ":: takes IPv6 too");
  assert.match(listenWarnings({ ...ok, host: "" }, nets(["8.8.4.4", "IPv4"]))[0]!, /every interface/);
});

test("a specific bind warns when it is not a private address", () => {
  const none = nets();
  assert.deepEqual(listenWarnings({ host: "192.168.1.30", port: 1, token: "" }, none), []);
  assert.deepEqual(listenWarnings({ host: "127.0.0.1", port: 1, token: "" }, none), []);
  assert.match(listenWarnings({ host: "203.0.113.5", port: 1, token: "" }, none)[0]!, /listen\.host 203\.0\.113\.5 is not a private network address/);
  assert.match(listenWarnings({ host: "gateway.example.com", port: 1, token: "" }, none)[0]!, /not a private/);
});

test("a configured token shorter than the minimum is called out", () => {
  const none = nets();
  assert.equal(MIN_TOKEN_LENGTH, 16);
  assert.match(listenWarnings({ host: "10.0.0.1", port: 1, token: "abc" }, none)[0]!, /listen\.token is shorter than 16 characters.*ignored and a generated token is used/);
  assert.deepEqual(listenWarnings({ host: "10.0.0.1", port: 1, token: "x".repeat(16) }, none), []);
});

test("listener addresses expand a wildcard to this machine's IPv4 addresses", () => {
  assert.deepEqual(listenerAddresses("10.0.0.2", 80, nets()), ["http://10.0.0.2:80"]);
  assert.deepEqual(listenerAddresses("fd00::2", 80, nets()), ["http://[fd00::2]:80"]);
  assert.deepEqual(listenerAddresses("0.0.0.0", 80, nets(["192.168.1.30", "IPv4"], ["fe80::1", "IPv6"])), ["http://192.168.1.30:80"]);
  assert.deepEqual(listenerAddresses("0.0.0.0", 80, nets()), ["http://127.0.0.1:80"]);
});
