import { expect, it } from "vitest";
import { googleCalendar } from "../src/google";

type Sent = { method: string; url: string; body: any };

/** Google の API の代わり。送られた要求を覚え、answer が決めた応答を返す。 */
function fakeGoogle(answer: (req: Sent) => Response | undefined = () => undefined) {
  const sent: Sent[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    const raw = init?.body;
    const body = raw instanceof URLSearchParams ? Object.fromEntries(raw) : raw ? JSON.parse(String(raw)) : null;
    const req = { method: init?.method ?? "GET", url, body };
    sent.push(req);
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: `token-${sent.length}`, expires_in: 3600 });
    }
    return answer(req) ?? Response.json({});
  };
  return { sent, fetcher, api: () => sent.filter((r) => r.url.startsWith("https://www.googleapis.com/")) };
}

const config = { clientId: "id", clientSecret: "secret", refreshToken: "refresh", calendarId: "jottoss@group.calendar.google.com" };
const entry = { id: "jt0123", taskId: "01KCG5Z3X0ABCDEFGHJKMNPQRS", summary: "確定申告を出す", date: "2027-03-15" };
const EVENTS = "https://www.googleapis.com/calendar/v3/calendars/jottoss%40group.calendar.google.com/events";

it("予定は終日・予定なし扱いで置き直し、まだ無ければ同じ id で作る", async () => {
  const google = fakeGoogle((req) => (req.method === "PUT" ? new Response("", { status: 404 }) : undefined));

  await googleCalendar(config, google.fetcher).put(entry);

  const [put, post] = google.api();
  expect(put).toMatchObject({ method: "PUT", url: `${EVENTS}/jt0123` });
  expect(put!.body).toMatchObject({
    id: "jt0123",
    summary: "確定申告を出す",
    start: { date: "2027-03-15" },
    end: { date: "2027-03-16" },
    transparency: "transparent",
    status: "confirmed",
    extendedProperties: { private: { jottossTaskId: entry.taskId } },
  });
  expect(post).toMatchObject({ method: "POST", url: EVENTS, body: put!.body });
});

it("消した予定がもう無くても失敗にしない", async () => {
  const google = fakeGoogle(() => new Response("", { status: 410 }));

  await googleCalendar(config, google.fetcher).remove("jt0123");

  expect(google.api()).toMatchObject([{ method: "DELETE", url: `${EVENTS}/jt0123` }]);
});

it("アクセストークンはリフレッシュトークンで取り、切れるまで使い回す", async () => {
  const google = fakeGoogle();
  const calendar = googleCalendar(config, google.fetcher);

  await calendar.put(entry);
  await calendar.put({ ...entry, summary: "✓ 確定申告を出す" });

  const tokens = google.sent.filter((r) => r.url === "https://oauth2.googleapis.com/token");
  expect(tokens).toEqual([
    {
      method: "POST",
      url: "https://oauth2.googleapis.com/token",
      body: { client_id: "id", client_secret: "secret", refresh_token: "refresh", grant_type: "refresh_token" },
    },
  ]);
});

it("Google がエラーを返したら例外にする", async () => {
  const google = fakeGoogle(() => new Response("rate limited", { status: 429 }));

  await expect(googleCalendar(config, google.fetcher).put(entry)).rejects.toThrow(/429/);
});
