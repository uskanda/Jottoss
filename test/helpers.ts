import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createApp, type Deps } from "../src/app";
import worker from "../src/index";
import type { Calendar } from "../src/calendar";
import type { Suggester } from "../src/suggest";
import type { PostSource } from "../src/xpost";
import type { Forwarder } from "../src/forwarding";

type Json = Record<string, any>;
export type Reply = { status: number; body: Json };

const DAY_MS = 24 * 60 * 60 * 1000;

// API を外から叩く利用者の視点で、時計と乱数だけを差し替えたアプリを作る。
export function jottoss(
  start: string,
  options: {
    env?: Partial<Env>;
    accessKeys?: Deps["accessKeys"];
    suggester?: Suggester;
    calendar?: Calendar;
    xSource?: PostSource;
    forwarder?: Forwarder;
  } = {},
) {
  let now = new Date(start);
  let random = () => 0.5;
  const app = createApp({
    now: () => now,
    random: () => random(),
    accessKeys: options.accessKeys,
    suggester: () => options.suggester ?? null,
    calendar: () => options.calendar ?? null,
    // テストは外に問い合わせない。X のポストを読むテストは偽物を渡す。
    xSource: options.xSource ?? (async () => ({ kind: "failed", message: "テストでは X を読まない" })),
    // テストは外へ転送しない。転送のテストは偽物の送り先を渡す。
    forwarder: () => options.forwarder ?? null,
  });
  const bindings = { ...env, ...options.env };
  // 応答の後に動く処理（waitUntil）。settle で終わるのを待つ。
  const contexts: ExecutionContext[] = [];

  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      init.headers = { ...headers, "content-type": "application/json" };
      init.body = JSON.stringify(body);
    }
    const ctx = createExecutionContext();
    contexts.push(ctx);
    const res = await app.request(path, init, bindings, ctx);
    const isJson = res.headers.get("content-type")?.includes("application/json");
    return { status: res.status, body: isJson ? await res.json() : { text: await res.text() } };
  }

  /** Request をそのまま Worker に渡す。MCP のクライアントの fetch に使う。 */
  async function fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const ctx = createExecutionContext();
    contexts.push(ctx);
    return app.request(new Request(input, init), undefined, bindings, ctx);
  }

  return {
    /** 今の時刻（Unix 時刻のミリ秒）。メモの日時と比べる。 */
    nowMs: () => now.getTime(),
    advanceSeconds(seconds: number) {
      now = new Date(now.getTime() + seconds * 1000);
    },
    setNow(iso: string) {
      now = new Date(iso);
    },
    advanceDays(days: number) {
      now = new Date(now.getTime() + days * DAY_MS);
    },
    async settle() {
      await Promise.all(contexts.splice(0).map((ctx) => waitOnExecutionContext(ctx)));
    },
    setRandom(next: () => number) {
      random = next;
    },
    add: (title: string, extra: Json = {}) => call("POST", "/api/tasks", { title, ...extra }),
    list: (query = "") => call("GET", `/api/tasks${query}`),
    patch: (id: string, body: Json) => call("PATCH", `/api/tasks/${id}`, body),
    review: () => call("GET", "/api/review"),
    sort: (id: string, action: string) => call("POST", `/api/review/${id}`, { action }),
    call,
    fetch,
  };
}

// Cron Trigger と同じ入口（Worker の scheduled ハンドラ）を、指定した時刻で動かす。
export async function runCron(iso: string, cron = "0 18 * * *") {
  const controller = createScheduledController({ scheduledTime: new Date(iso), cron });
  const ctx = createExecutionContext();
  await worker.scheduled!(controller, env, ctx);
  await waitOnExecutionContext(ctx);
}

export const titles = (reply: Reply) => (reply.body.tasks as Json[]).map((t) => t.title);
