-- task_event.actor に claude を足す。決まりは plans/claude-actor/decisions.md にある。
-- SQLite は CHECK 制約を変えられないので、表を作り直して行を写す。今ある行の actor はそのまま残す。
-- task_event を参照する外部キーは無い。

CREATE TABLE task_event_new (
  id TEXT PRIMARY KEY,            -- ULID
  task_id TEXT NOT NULL REFERENCES task(id),
  kind TEXT NOT NULL
    CHECK (kind IN ('created','edited','status_changed','presented')),
  from_status TEXT,
  to_status TEXT,
  actor TEXT NOT NULL CHECK (actor IN ('user','claude','cron')),
  review_week TEXT,               -- presented のときだけ。例: 2026-W51
  at TEXT NOT NULL
);

INSERT INTO task_event_new (rowid, id, task_id, kind, from_status, to_status, actor, review_week, at)
  SELECT rowid, id, task_id, kind, from_status, to_status, actor, review_week, at FROM task_event;

DROP TABLE task_event;
ALTER TABLE task_event_new RENAME TO task_event;
