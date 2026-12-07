// The plugin's own small HTTP listener for the Bar app (see ../README.md, "Contract"), so the gateway itself can stay
// on loopback. Every route but health needs the Bearer token.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { networkInterfaces } from "node:os";

export type FireResult = { ok: true; job: Record<string, unknown> } | { ok: false; status: number; error: string };

export interface ListenerHandlers {
  pads(agent: string): Record<string, unknown>;
  fire(pad: string, agent: string): FireResult;
  /** `status` leaves out the answer's lines and the error: the Bar asks for that when its back screen is public. */
  job(id: string, read: boolean, status: boolean): Record<string, unknown> | null;
}

const MAX_BODY = 1024;

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
    // The Bar speaks HTTP/1.0 and reads to the end of the body.
    connection: "close",
  });
  res.end(text);
}

export function authorized(header: string | undefined, token: string): boolean {
  const value = header ?? "";
  const given = Buffer.from(value.startsWith("Bearer ") ? value.slice(7).trim() : "");
  const want = Buffer.from(token);
  return token.length > 0 && given.length === want.length && timingSafeEqual(given, want);
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
        resolve(parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null);
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}

export function createListener(token: string, handlers: ListenerHandlers, log: (msg: string) => void): Server {
  return createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://bar.invalid");
      const path = url.pathname;
      if (req.method === "GET" && path === "/clawpad/v1/health") return send(res, 200, { ok: true, v: 1 });
      if (!path.startsWith("/clawpad/v1/")) return send(res, 404, { error: "not_found" });
      if (!authorized(req.headers.authorization, token)) return send(res, 401, { error: "unauthorized" });

      if (req.method === "GET" && path === "/clawpad/v1/pads") {
        return send(res, 200, handlers.pads(url.searchParams.get("agent") ?? ""));
      }
      if (req.method === "GET" && path === "/clawpad/v1/job") {
        const q = url.searchParams;
        const job = handlers.job(q.get("id") ?? "", q.get("read") === "1", q.get("status") === "1");
        return job ? send(res, 200, job) : send(res, 404, { error: "not_found" });
      }
      if (req.method === "POST" && path === "/clawpad/v1/fire") {
        const body = await readBody(req);
        const pad = typeof body?.pad === "string" ? body.pad : "";
        const agent = typeof body?.agent === "string" ? body.agent : "";
        if (!pad) return send(res, 400, { error: "bad_request" });
        const fired = handlers.fire(pad, agent);
        return fired.ok ? send(res, 202, fired.job) : send(res, fired.status, { error: fired.error });
      }
      return send(res, 404, { error: "not_found" });
    })().catch((err: unknown) => {
      log(`listener error: ${err instanceof Error ? err.message : String(err)}`);
      if (!res.headersSent) send(res, 500, { error: "internal" });
    });
  });
}

/**
 * Addresses the Bar app could use to reach the listener. A wildcard bind ("0.0.0.0", "::") is not an address anyone
 * can dial, so it is expanded to this machine's non-internal IPv4 addresses. Nothing here assumes a network: every
 * interface is offered and the user picks the one their Bar is on.
 */
export function listenerAddresses(host: string, port: number, nets = networkInterfaces()): string[] {
  if (host !== "0.0.0.0" && host !== "::" && host !== "") return [`http://${host.includes(":") ? `[${host}]` : host}:${port}`];
  const out: string[] = [];
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === "IPv4" && !net.internal) out.push(`http://${net.address}:${port}`);
    }
  }
  return out.length > 0 ? out : [`http://127.0.0.1:${port}`];
}

/** The shortest listener token the plugin accepts from config; generated ones are 24 characters (144 bits). */
export const MIN_TOKEN_LENGTH = 16;

/**
 * True for an address only a local network can reach: private, loopback, link-local and CGNAT IPv4 (Tailscale and
 * other VPNs use 100.64/10), IPv6 loopback, ULA and link-local, and host names that only resolve locally.
 */
export function isPrivateHost(address: string): boolean {
  const host = address
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, "");
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (host.includes(":")) return host === "::1" || /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
  return host === "localhost" || !host.includes(".") || /\.(local|lan|home\.arpa|internal)$/.test(host);
}

/**
 * Plain-language warnings about the listener settings, logged once at start. The bind itself is left alone: the
 * default (every interface) is what lets a Bar on the LAN reach the plugin wherever the gateway runs, so a public
 * address is only pointed out. `port` is the bound port.
 */
export function listenWarnings(listen: { host: string; port: number; token: string }, nets = networkInterfaces()): string[] {
  const warnings: string[] = [];
  if (listen.token && listen.token.length < MIN_TOKEN_LENGTH) {
    warnings.push(
      `listen.token is shorter than ${MIN_TOKEN_LENGTH} characters, so anyone on the network could guess it; it is ignored and a generated token is used instead. Set a longer one, or leave it empty.`,
    );
  }
  const host = listen.host;
  const fix = `Set listen.host to this machine's address on the Bar's network, or keep port ${listen.port} closed to the internet with a firewall.`;
  if (host === "0.0.0.0" || host === "::" || host === "") {
    // "0.0.0.0" binds IPv4 only; "::" usually takes IPv6 too.
    const exposed: string[] = [];
    for (const list of Object.values(nets)) {
      for (const net of list ?? []) {
        if (net.internal || (host === "0.0.0.0" && net.family !== "IPv4")) continue;
        if (!isPrivateHost(net.address)) exposed.push(net.address);
      }
    }
    if (exposed.length > 0) {
      warnings.push(
        `listen.host is ${host || "every interface"} and this machine has a public address (${exposed.join(", ")}): the listener is plain HTTP and may be reachable from the internet. ${fix}`,
      );
    }
  } else if (!isPrivateHost(host)) {
    warnings.push(`listen.host ${host} is not a private network address: the listener is plain HTTP and may be reachable from the internet. ${fix}`);
  }
  return warnings;
}
