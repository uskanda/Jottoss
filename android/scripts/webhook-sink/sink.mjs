#!/usr/bin/env node
// A local HTTPS endpoint that records what Quik's webhook connector sends. It only listens; it sends nothing on.
//
//   POST /hook            -> 200
//   POST /status/<code>   -> that status, every time (e.g. /status/500, /status/401)
//   POST /flaky/<n>       -> 503 for the first n requests of each Idempotency-Key, then 200
//
// Each request is appended to requests.jsonl as one JSON line. Header values that may be secrets are masked, and
// attachment contents are replaced by their length.
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = process.env.QUIK_SINK_DIR ?? join(process.env.TMPDIR ?? tmpdir(), "quik-webhook-sink");
const port = Number(process.env.QUIK_SINK_PORT ?? 8443);
const host = process.env.QUIK_SINK_HOST ?? "127.0.0.1";
const log = join(dir, "requests.jsonl");

/** Headers whose values are safe to record as they are. Every other value is masked. */
const PLAIN_HEADERS = new Set([
  "accept",
  "accept-charset",
  "accept-encoding",
  "connection",
  "content-length",
  "content-type",
  "host",
  "idempotency-key",
  "user-agent",
]);

export function maskHeaders(headers) {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name, PLAIN_HEADERS.has(name) ? value : `<masked ${String(value).length} chars>`]),
  );
}

export function summarizeBody(text) {
  try {
    const body = JSON.parse(text);
    if (Array.isArray(body?.attachments)) {
      body.attachments = body.attachments.map((a) =>
        typeof a?.contentBase64 === "string" ? { ...a, contentBase64: `<${a.contentBase64.length} base64 chars>` } : a,
      );
    }
    return body;
  } catch {
    return { unparsed: text.slice(0, 2000) };
  }
}

const seen = new Map();

/** The status to answer with. `seen` counts the requests of each Idempotency-Key for /flaky. */
export function statusFor(path, key, counts = seen) {
  const fixed = /^\/status\/(\d{3})$/.exec(path);
  if (fixed) return Number(fixed[1]);
  const flaky = /^\/flaky\/(\d+)$/.exec(path);
  if (flaky) {
    const id = `${path} ${key}`;
    const count = (counts.get(id) ?? 0) + 1;
    counts.set(id, count);
    return count > Number(flaky[1]) ? 200 : 503;
  }
  return path === "/hook" ? 200 : 404;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createServer(
    { key: readFileSync(join(dir, "server.key")), cert: readFileSync(join(dir, "server.pem")) },
    (req, res) => {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        const path = new URL(req.url, "https://sink").pathname;
        const status = req.method === "POST" ? statusFor(path, req.headers["idempotency-key"] ?? "") : 405;
        const entry = {
          at: new Date().toISOString(),
          method: req.method,
          path,
          status,
          headers: maskHeaders(req.headers),
          body: summarizeBody(Buffer.concat(chunks).toString("utf8")),
        };
        appendFileSync(log, `${JSON.stringify(entry)}\n`);
        console.log(`${entry.at} ${req.method} ${path} -> ${status}`);
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ status }));
      });
    },
  );
  server.listen(port, host, () => console.log(`webhook sink: https://${host}:${port}/hook, recording to ${log}`));
}
