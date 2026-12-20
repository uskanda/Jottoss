import type { Calendar, CalendarEntry } from "./calendar";
import { addDays } from "./domain/time";

// Google Calendar API v3 を、ライブラリを使わずに fetch で呼ぶ。
// スコープは calendar.app.created で、このアプリが作った専用カレンダーにだけ書ける。
// https://developers.google.com/workspace/calendar/api/v3/reference/events

export type GoogleConfig = { clientId: string; clientSecret: string; refreshToken: string; calendarId: string };

const TOKEN_URL = "https://oauth2.googleapis.com/token";

/** env に4つの値がそろっていれば設定を返す。1つでも欠けていれば同期しない。 */
export function googleConfig(env: Env): GoogleConfig | null {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, GOOGLE_CALENDAR_ID } = env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REFRESH_TOKEN || !GOOGLE_CALENDAR_ID) return null;
  return {
    clientId: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
    refreshToken: GOOGLE_REFRESH_TOKEN,
    calendarId: GOOGLE_CALENDAR_ID,
  };
}

export function googleCalendar(config: GoogleConfig, fetcher: typeof fetch = fetch): Calendar {
  const events = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(config.calendarId)}/events`;
  let token: { value: string; expiresAt: number } | null = null;

  async function accessToken(): Promise<string> {
    if (token && Date.now() < token.expiresAt) return token.value;
    const res = await fetcher(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        refresh_token: config.refreshToken,
        grant_type: "refresh_token",
      }),
    });
    if (!res.ok) throw new Error(`Google のアクセストークンを取れない: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    // 切れる1分前に取り直す。
    token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in - 60) * 1000 };
    return token.value;
  }

  async function call(method: string, url: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { authorization: `Bearer ${await accessToken()}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    return fetcher(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  }

  async function fail(res: Response, what: string): Promise<never> {
    throw new Error(`Google カレンダーの${what}に失敗した: ${res.status} ${await res.text()}`);
  }

  return {
    async put(entry) {
      const event = eventBody(entry);
      // 置き直しは、消した予定も status を confirmed に戻して復活させる。
      const res = await call("PUT", `${events}/${entry.id}`, event);
      if (res.ok) return;
      if (res.status !== 404) return fail(res, "更新");
      const created = await call("POST", events, event);
      if (!created.ok) return fail(created, "作成");
    },
    async remove(eventId) {
      const res = await call("DELETE", `${events}/${eventId}`);
      // 404 と 410 は、すでに無いか消してある。
      if (!res.ok && res.status !== 404 && res.status !== 410) return fail(res, "削除");
    },
  };
}

/** 終日の予定にする。予定なし（transparent）にして、空き時間の計算を邪魔しない。 */
function eventBody(entry: CalendarEntry) {
  return {
    id: entry.id,
    summary: entry.summary,
    description: "Jottoss のハード期限",
    start: { date: entry.date },
    end: { date: addDays(entry.date, 1) },
    transparency: "transparent",
    status: "confirmed",
    extendedProperties: { private: { jottossTaskId: entry.taskId } },
  };
}
