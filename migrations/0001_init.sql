CREATE TABLE task (
  id TEXT PRIMARY KEY,            -- ULID
  title TEXT NOT NULL,
  memo TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','dormant','someday','done','dropped')),
  hard_due TEXT,                  -- YYYY-MM-DD。Googleカレンダー同期対象
  soft_target TEXT,               -- YYYY-MM-DD。同期しない
  last_touched_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE task_event (
  id TEXT PRIMARY KEY,            -- ULID
  task_id TEXT NOT NULL REFERENCES task(id),
  kind TEXT NOT NULL
    CHECK (kind IN ('created','edited','status_changed','presented')),
  from_status TEXT,
  to_status TEXT,
  actor TEXT NOT NULL CHECK (actor IN ('user','cron')),
  review_week TEXT,               -- presented のときだけ。例: 2026-W51
  at TEXT NOT NULL
);
