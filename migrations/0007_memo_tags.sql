-- メモにもタグを付ける。決まりは plans/phase3-memos/memo-tags.md にある。
-- タグはタスク・プロジェクトと同じ tag の表を使う。表を足すだけで、今の行には触らない。
-- state と source はタスクと同じ形にそろえる。今は confirmed と user だけを書く。

CREATE TABLE memo_tag (
  memo_id TEXT NOT NULL REFERENCES memo(id),
  tag_id TEXT NOT NULL REFERENCES tag(id),
  state TEXT NOT NULL CHECK (state IN ('suggested','confirmed')),
  source TEXT NOT NULL CHECK (source IN ('user','llm')),
  PRIMARY KEY (memo_id, tag_id)
);
CREATE INDEX memo_tag_tag ON memo_tag (tag_id);
