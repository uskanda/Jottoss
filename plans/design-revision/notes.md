# 作業メモ

所有者が決めなくてよい事項を、実装者の判断としてここに書く。
`/ok` の後、これらを `docs/design.md` に反映する。
Q番号は [decisions.md](decisions.md) の行を指す。

## 状態遷移

Q4により、状態は active / dormant / someday / done / dropped の5種になる。

| 遷移元 | 遷移先 | 起こす者 |
| --- | --- | --- |
| active | dormant | Cron |
| active | someday, done, dropped | 所有者 |
| dormant | active, someday, done, dropped | 所有者（レビューまたは直接） |
| someday | active, done, dropped | 所有者（レビューまたは直接） |
| done | active | 所有者（やり直し） |
| dropped | active | 所有者（取り消し） |

表に無い遷移を、APIは拒否する。

## 「操作」の定義

`last_touched_at` は、所有者がタスクを編集したとき、状態を変えたとき、レビューで仕分けたときに更新する。
閲覧したときと、Cronが寝かせに移したときは更新しない。
これで `updated_at` との違いが決まる。

## task_event テーブル

追記だけのイベント記録を置く。
次の3つを、このテーブル1つで求める。

- 今週捨てた件数（`to_status = 'dropped'` のイベントを数える）
- レビューで提示した日時（Q3の28日判定に使う）
- 2週間使い続けたかの振り返り（日ごとのイベント数）

```sql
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
```

## 週次レビューの固定

週は Asia/Tokyo の ISO 週（月曜始まり）とする。
その週に初めて `GET /api/review` が呼ばれたとき、APIは候補を3〜5件選び、`presented` イベントを書く。
同じ週の2回目以降は、その週の `presented` イベントが指すタスクを返す。
このため、ランダムを入れても週の中で中身が変わらない。
候補は dormant と someday のうち、28日以内に `presented` イベントが無いタスクである。
古い順に並べ、一部をランダムに入れ替える。

## MVPのスキーマ

Q5とQ6により、MVPのテーブルは task と task_event だけになる。
task から `project_id` を外す。
project / tag / task_tag / project_tag のDDLは、フェーズ2の節に書く。
`api_token` テーブルは作らない。

```sql
CREATE TABLE task (
  id TEXT PRIMARY KEY,            -- ULID
  title TEXT NOT NULL,
  memo TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','dormant','someday','done','dropped')),
  hard_due TEXT,                  -- YYYY-MM-DD（Asia/Tokyo）
  soft_target TEXT,               -- YYYY-MM-DD（Asia/Tokyo）
  last_touched_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

## Cron

Cronは毎日1回、Asia/Tokyo の日付で7日以上触られていない active のタスクを dormant に移す。
`hard_due` のあるタスクは対象にしない。
同じ日に2回動いても結果は変わらない。

## 論点表の更新

- 確定にする: #1（7日）、#2（上記の定義）、#3（古い順と一部ランダム、28日除外）、#4（MVPは手動のカレンダー予定）、#5（Service Token。要確認）
- 未決のまま残す: #6、#8、#9、#10
