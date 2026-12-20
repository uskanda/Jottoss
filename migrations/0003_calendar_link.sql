-- Googleカレンダーへ同期した予定と、そのとき書いた中身。
-- fingerprint が今のタスクと同じなら、Google を呼ばずに済ませる。
CREATE TABLE calendar_link (
  task_id TEXT PRIMARY KEY REFERENCES task(id),
  google_event_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  synced_at TEXT NOT NULL
);
