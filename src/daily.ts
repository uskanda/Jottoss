import { syncAll, type Calendar } from "./calendar";
import { runDormancy } from "./dormancy";

/** 毎日の Cron で動かす処理。寝かせの後に、カレンダーの取りこぼしを拾う。 */
export async function runDaily(env: Env, now: Date, calendar: Calendar | null): Promise<void> {
  await runDormancy(env.DB, now, dormantDays(env));
  if (calendar) await syncAll(env.DB, calendar, now);
}

function dormantDays(env: Env): number {
  const days = Number(env.DORMANT_DAYS ?? "7");
  if (!Number.isInteger(days) || days < 1) {
    throw new Error(`DORMANT_DAYS は1以上の整数にする: ${env.DORMANT_DAYS}`);
  }
  return days;
}
