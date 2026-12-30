import assert from "node:assert/strict";
import { test } from "node:test";
import { eventLine, statsLines, type LoggedEvent, type WeekStats } from "./history.ts";

const zero = () => ({ user: 0, claude: 0, cron: 0 });
const week = (over: Partial<WeekStats>): WeekStats => ({
  week: "2026-W53",
  start: "2026-12-28",
  added: zero(),
  done: zero(),
  dropped: zero(),
  dormant: zero(),
  revived: zero(),
  ...over,
});

test("統計は、週の合計と、本人のほかの行為者がいる週の内訳を出す", () => {
  const lines = statsLines([
    week({ added: { user: 3, claude: 2, cron: 0 }, dormant: { user: 0, claude: 0, cron: 1 } }),
    week({ week: "2026-W52", start: "2026-12-21", done: { user: 4, claude: 0, cron: 0 } }),
    week({ week: "2026-W51", start: "2026-12-14" }),
  ]);
  assert.deepEqual(lines, [
    "2026-W53（2026-12-28〜）  投入 5  完了 0  捨てた 0  寝かせへ 1  寝かせから 0",
    "    本人: 投入 3",
    "    Claude: 投入 2",
    "    毎日の処理: 寝かせへ 1",
    "2026-W52（2026-12-21〜）  投入 0  完了 4  捨てた 0  寝かせへ 0  寝かせから 0",
    "2026-W51（2026-12-14〜）  動きなし",
  ]);
});

const event = (over: Partial<LoggedEvent>): LoggedEvent => ({
  task_id: "01JGABCDEFGHJKMNPQRSTVA1B2",
  title: "書類を出す",
  kind: "created",
  from_status: null,
  to_status: "active",
  actor: "user",
  changes: null,
  at: "2026-12-29T16:05:00.000Z",
  ...over,
});

test("操作記録の行は、東京の時刻・行為者・id の末尾・タイトル・したことを並べる", () => {
  assert.equal(eventLine(event({})), "2026-12-30 01:05  本人  tva1b2  書類を出す  投入");
  assert.equal(
    eventLine(event({ kind: "status_changed", from_status: "active", to_status: "done", actor: "claude" })),
    "2026-12-30 01:05  Claude  tva1b2  書類を出す  今やる → 完了",
  );
  assert.equal(
    eventLine(event({ kind: "edited", changes: { hard_due: { from: null, to: "2027-03-15" }, tags: { from: [], to: ["お金"] } } })),
    "2026-12-30 01:05  本人  tva1b2  書類を出す  編集（期限: なし → 2027-03-15、タグ: なし → #お金）",
  );
  assert.equal(
    eventLine(event({ kind: "edited", changes: { skipped: { from: "2026-12-03", to: "2026-12-10" }, soft_target: { from: "2026-12-03", to: "2026-12-10" } } })),
    "2026-12-30 01:05  本人  tva1b2  書類を出す  この回を飛ばした（2026-12-03 → 2026-12-10）",
  );
  assert.equal(eventLine(event({ kind: "edited" })), "2026-12-30 01:05  本人  tva1b2  書類を出す  編集");
});
