-- メディア（画像と動画）とブックマーク（Web ページ）。決まりは plans/media-bookmarks/decisions.md にある。
-- 表を足すだけで、今の行には触らない。日時はメモと同じ Unix 時刻のミリ秒にする。
-- URL は、サーバーが整えた文字列（new URL().href）を入れる。同じ URL かどうかは、この文字列で比べる。

CREATE TABLE media (
  id TEXT PRIMARY KEY,            -- 呼ぶ側が決める
  source_url TEXT,                -- 実体の取得元。同じ URL のメディアは1件だけ持つ
  page_url TEXT,                  -- 実体が載っていたページ（X のポストなど）
  title TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',  -- 補足文
  source_memo_id TEXT,            -- 元のメモ。メモを消すと NULL にする
  mime_type TEXT,                 -- 実体（R2 の media/<id>）。届くまでは NULL
  file_name TEXT,
  size_bytes INTEGER,
  thumb_mime_type TEXT,           -- サムネイル（R2 の media-thumb/<id>）。無ければ NULL
  thumb_size_bytes INTEGER,
  created_at INTEGER NOT NULL,    -- 一覧の並びに使う。呼ぶ側が過去の日時を渡せる
  updated_at INTEGER NOT NULL     -- 項目、タグ、実体、サムネイルを最後に変えた日時
);
CREATE UNIQUE INDEX media_source_url ON media (source_url) WHERE source_url IS NOT NULL;
CREATE INDEX media_created ON media (created_at, id);
CREATE INDEX media_source_memo ON media (source_memo_id);

CREATE TABLE bookmark (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,       -- 同じ URL のブックマークは1件だけ持つ
  title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',  -- 要約文
  note TEXT NOT NULL DEFAULT '',     -- 補足文
  source_memo_id TEXT,
  thumb_mime_type TEXT,           -- サムネイル（R2 の bookmark-thumb/<id>）
  thumb_size_bytes INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX bookmark_created ON bookmark (created_at, id);
CREATE INDEX bookmark_source_memo ON bookmark (source_memo_id);

-- タグはタスク・プロジェクト・メモと同じ tag の表を使う。state と source も同じ形にそろえる。
-- LLM が付けたタグは承認を待たずに confirmed で入れ、source を llm にする。
CREATE TABLE media_tag (
  media_id TEXT NOT NULL REFERENCES media(id),
  tag_id TEXT NOT NULL REFERENCES tag(id),
  state TEXT NOT NULL CHECK (state IN ('suggested','confirmed')),
  source TEXT NOT NULL CHECK (source IN ('user','llm')),
  PRIMARY KEY (media_id, tag_id)
);
CREATE INDEX media_tag_tag ON media_tag (tag_id);

CREATE TABLE bookmark_tag (
  bookmark_id TEXT NOT NULL REFERENCES bookmark(id),
  tag_id TEXT NOT NULL REFERENCES tag(id),
  state TEXT NOT NULL CHECK (state IN ('suggested','confirmed')),
  source TEXT NOT NULL CHECK (source IN ('user','llm')),
  PRIMARY KEY (bookmark_id, tag_id)
);
CREATE INDEX bookmark_tag_tag ON bookmark_tag (tag_id);

-- 本人が消したメディアとブックマークの id。90日の間、同じ id では作り直させない。
-- 取り込みをやり直したときに、消したものが戻らないようにするためである。
CREATE TABLE library_tombstone (
  kind TEXT NOT NULL CHECK (kind IN ('media','bookmark')),
  id TEXT NOT NULL,
  deleted_at INTEGER NOT NULL,
  PRIMARY KEY (kind, id)
);
