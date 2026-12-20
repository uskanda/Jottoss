-- 週次レビューの通知を受け取る Android アプリ（Expo）の端末。token は Expo の通知サービスが決める。
CREATE TABLE expo_push_token (
  token TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);
