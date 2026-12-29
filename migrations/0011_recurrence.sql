-- 繰り返しタスク。決まりは plans/recurring-tasks/decisions.md にある。
-- recurrence は規則の JSON（src/domain/recurrence.ts の Recurrence）。繰り返さないタスクは NULL。
ALTER TABLE task ADD COLUMN recurrence TEXT;
-- この回の、規則の上での日付（YYYY-MM-DD）。本人が日付をずらしても変えない。次の回を重ねないために使う。
ALTER TABLE task ADD COLUMN occurs_on TEXT;
-- 今やるに出し始める日（YYYY-MM-DD）。NULL はいつも出す。
ALTER TABLE task ADD COLUMN show_from TEXT;
-- 前の回のタスクの id。1つの回から次の回は1つしか作れない。
ALTER TABLE task ADD COLUMN previous_task_id TEXT;
CREATE UNIQUE INDEX task_previous ON task (previous_task_id);
