import { syncAll, type Calendar } from "./calendar";
import { runDormancy } from "./dormancy";
import { purgeLibrary } from "./library";
import { purgeTombstones } from "./memos";
import { purgeXCache } from "./xpost";

/** 毎日の処理を動かす Cron。wrangler.toml の triggers と同じ文字列にする。 */
export const DAILY_CRON = "0 18 * * *";

/**
 * 毎日の Cron で動かす処理。寝かせの後に、カレンダーの取りこぼしを拾い、メモの削除の印と X のキャッシュを掃除する。
 * 実体の届かないままのメディアと、メディアとブックマークの消した印も掃除する。
 * バックアップは別の Cron で動かす（src/export.ts の BACKUP_CRON）。CPU 時間の上限で止められても、ここの処理を巻き込まないため。
 */
export async function runDaily(env: Env, now: Date, calendar: Calendar | null): Promise<void> {
  await runDormancy(env.DB, now, dormantDays(env));
  if (calendar) await syncAll(env.DB, calendar, now);
  await purgeTombstones(env.DB, now.getTime());
  await purgeXCache(env.DB, now.getTime());
  await purgeLibrary({ db: env.DB, files: env.FILES }, now.getTime());
}

function dormantDays(env: Env): number {
  const days = Number(env.DORMANT_DAYS ?? "7");
  if (!Number.isInteger(days) || days < 1) {
    throw new Error(`DORMANT_DAYS は1以上の整数にする: ${env.DORMANT_DAYS}`);
  }
  return days;
}
