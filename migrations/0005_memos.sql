-- Quik のメモ（Inbox）を Jottoss に入れる。決まりは plans/phase3-memos/decisions.md にある。
-- 表と列を足すだけで、タスクの表の今の行には触らない。
-- メモの日時は、Quik の端末の DB と同じ Unix 時刻のミリ秒にする。タスクの表（ISO 8601）とは揃えない。

CREATE TABLE memo (
  id TEXT PRIMARY KEY,            -- 端末・Web・Claude が決める UUID
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,    -- 本文と添付を最後に変えた日時。両側で変えたとき新しい方を採る
  entry_point TEXT NOT NULL,      -- SHARE / WIDGET / TILE / APP / WEB
  source_app TEXT,                -- 共有元のアプリ。Claude が入れたメモは 'Claude'
  evaluated INTEGER NOT NULL DEFAULT 0,  -- 端末がルールを評価したか
  archived_at INTEGER,
  deleted_at INTEGER,             -- 削除の印。90日後に行ごと消す
  rev INTEGER NOT NULL            -- 変更の番号。端末はこれより後の変更だけを受け取る
);
CREATE INDEX memo_rev ON memo (rev);
CREATE INDEX memo_created ON memo (created_at);

-- 実体は R2 の <id> に置く。メモより先に届くので、memo への外部キーは張らない。
CREATE TABLE memo_attachment (
  id TEXT PRIMARY KEY,
  memo_id TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_name TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  stored INTEGER NOT NULL         -- 0 は、上限を超えて端末にだけある添付
);
CREATE INDEX memo_attachment_memo ON memo_attachment (memo_id);

-- 端末の送信（転送）の状態の写し。端末だけが書く。
CREATE TABLE memo_delivery (
  id TEXT PRIMARY KEY,
  memo_id TEXT NOT NULL,
  destination_name TEXT NOT NULL,
  status TEXT NOT NULL
    CHECK (status IN ('AWAITING_CONFIRMATION','PENDING','SENT','FAILED')),
  last_error TEXT,
  sent_at INTEGER
);
CREATE INDEX memo_delivery_memo ON memo_delivery (memo_id);

-- メモの変更の番号を数える1行だけの表。
CREATE TABLE memo_counter (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT INTO memo_counter (name, value) VALUES ('rev', 0);

-- サーバーが読んだ X のポストのキャッシュ。
-- 読めたときは post に XPostDto の JSON を、読めなかったときは post を NULL にして message を持つ。
CREATE TABLE x_post (
  id TEXT PRIMARY KEY,            -- ポストのid
  post TEXT,
  source TEXT,                    -- fxtwitter
  message TEXT,
  fetched_at INTEGER NOT NULL
);

-- 「ToDoにする」で作ったタスクの元のメモ。メモはそのまま残り、タスクから本文と添付をたどれる。
ALTER TABLE task ADD COLUMN source_memo_id TEXT;
CREATE INDEX task_source_memo ON task (source_memo_id);
