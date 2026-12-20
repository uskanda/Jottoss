-- 週次レビューの通知を受け取る端末。endpoint はブラウザのプッシュサービスが決める URL である。
CREATE TABLE push_subscription (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);
