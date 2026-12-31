# Jottoss 設計ドキュメント

2026-12-15 時点の設計である。プロダクト名はJottoss、CLIのコマンド名は `jt` とする。
2026-12-15 の改訂で決めた事項の経緯は [plans/design-revision/decisions.md](../plans/design-revision/decisions.md) にある。

## 概要と目的

個人用のToDoアプリを、Cloudflare Workers + D1 上に自作する。
目的は機能の多さではなく「続けられること」である。
完璧なタスク消化ではなく、ゆるく回り続ける仕組みを最優先にする。

- 利用者: 本人1名（マルチユーザーは想定しない）
- クライアント: Web（PWA）を先行、Androidは後続
- 連携: API/CLIを必須とし、Claudeなど外部エージェントから操作できるようにする（MCPは任意）

## 続かない原因と設計原則

過去のToDoアプリが続かなかった原因は4つに整理できる。
それぞれに対応する原則を設計の判断基準にする。

| 続かない原因 | 設計原則 | 具体的な仕組み |
| --- | --- | --- |
| 見るのがつらい（溜まったタスクが責めてくる） | メイン画面には「今やるもの」しか出さない | 放置タスクは自動で「寝かせ」へ移動し、メインから消す |
| 整理の手間（プロジェクト・タグ・期限の入力が重い） | 投入は文字だけ、整理は後回し | LLMがプロジェクト/タグ/期限を提案し、ワンタップで承認 |
| 期限の形骸化（とりあえず付けた期限が守られない） | 本当の締切と目安を分ける | ハード期限（Googleカレンダー同期）とソフト目安を別フィールドにする |
| 次の一手が見えない | 見直しを小さく、定期的に | 週1回、3〜5件だけ「続ける/いつか/捨てる」を仕分ける |

「捨てる」は失敗ではなく成功として扱う。
やらないと決めたタスクを減らすことが、リストを信頼できる状態に保つ一番の方法だからである。

## 機能要件とスコープ

MVPは「投入・寝かせ・週次レビュー」の3つが回ることを完了条件とする。
完了条件に関わらない機能は後続フェーズに回す。

| 機能 | 内容 | フェーズ |
| --- | --- | --- |
| クイック投入 | タイトル1行だけで登録。Web/PWA、CLI、APIのどこからでも | MVP |
| 寝かせ処理 | 7日間操作のないタスクをcronで自動的に「寝かせ」へ移動 | MVP |
| 寝かせ件数の表示 | メイン画面の隅に寝かせの件数だけを出し、タップで一覧を開く | MVP |
| 週次レビュー | 週1回、3〜5件だけ提示して続ける/いつか/捨てるを仕分け | MVP |
| 期限 | ハード期限とソフト目安を分けて設定。どちらも日付だけ | MVP |
| 繰り返し | 曜日・日付・一定の間隔で繰り返す。完了にすると次の回ができる | 実装済み。本番にはまだ出していない |
| 検索 | 状態に関係なくタイトルの部分一致で探す | MVP |
| API/CLI | REST APIと、それを叩くCLI。Cloudflare Access の Service Token で認証 | MVP |
| プロジェクト | 複数プロジェクトを持てる。タスクは0〜1個のプロジェクトに属する（未分類も可） | フェーズ2（実装済み） |
| タグ | タスク・プロジェクトの両方に付与できる | フェーズ2（実装済み） |
| オフライン投入 | 通信できないときに入れたタスクを端末に置き、つながったら送る | フェーズ2（実装済み） |
| LLM提案 | プロジェクト・タグ・期限の候補を提案し、ワンタップ承認 | フェーズ2（タグは実装済み。プロジェクトと期限の提案は未着手） |
| Googleカレンダー連携 | ハード期限のあるタスクのみカレンダーへ同期 | フェーズ2（実装済み。本番で動いている） |
| 週次レビューの通知 | PWAプッシュで通知する。MVPでは通知しない | フェーズ2（実装済み。本番に鍵を置いた。端末の登録はまだ） |
| Androidアプリ | PWAで不足が出た場合にネイティブ化を検討 | フェーズ3 |
| MCPサーバー | API/CLIで足りない場合のみ | 任意 |

## タスク状態遷移・寝かせ・週次レビュー

タスクの状態は active / 寝かせ / いつか / 完了 / 捨てた の5種である。
メイン画面に出るのは active だけにする。
投入したタスクは active で始まる。

| 状態 | コード上の名前 | 意味 | メイン画面 |
| --- | --- | --- | --- |
| active | `active` | 投入したもの、またはやると決めたもの | 表示 |
| 寝かせ | `dormant` | 7日間触っていないため自動退避したもの | 非表示（件数だけ表示。週次レビューで少数だけ再提示） |
| いつか | `someday` | やりたいが今ではないと自分で決めたもの | 非表示（週次レビューで少数だけ再提示） |
| 完了 | `done` | やった | 非表示（履歴） |
| 捨てた | `dropped` | やらないと決めた。成功として扱う | 非表示（履歴） |

### 状態遷移

APIは次の表にある遷移だけを受け付け、それ以外を拒否する。

| 遷移元 | 遷移先 | 起こす者 |
| --- | --- | --- |
| active | dormant | Cron |
| active | someday, done, dropped | 本人 |
| dormant | active, someday, done, dropped | 本人（レビューまたは直接） |
| someday | active, done, dropped | 本人（レビューまたは直接） |
| done | active | 本人（やり直し） |
| dropped | active | 本人（取り消し） |

週次レビューでは、いつかのタスクに「いつか」をもう一度選べる。
状態は変わらず、仕分けたことを status_changed イベントとして記録する。

### 操作の定義

`last_touched_at` は寝かせ判定の基準であり、本人の操作でだけ更新する。

- 更新する: 編集（プロジェクトとタグの変更を含む）、状態の変更、週次レビューでの仕分け
- 更新しない: 閲覧、Cronによる寝かせへの移動、Claude（MCP）による編集と状態の変更
- Claude がタスクを active に戻したときだけは更新する。更新しないと、翌日の寝かせ処理ですぐ寝かせに戻るためである。

Claude の操作は `task_event.actor` を `claude` にして、本人の操作と分けて記録する。
`/mcp` は中で API を呼ぶときに `X-Jottoss-Actor: claude` を付け、API はこのヘッダーで見分ける。
MCP と CLI は同じ Service Token を使うので、トークンでは見分けない。決定は [plans/claude-actor/decisions.md](../plans/claude-actor/decisions.md) にある。

### 寝かせ処理

- Workers の Cron Trigger で1日1回実行する。
- 日付は Asia/Tokyo で数える。
- active のうち、`last_touched_at` から7日以上経過したタスクを寝かせへ移す。日数は設定値にする。
- ハード期限のあるタスクは寝かせない。寝かせたタスクは期限が近づいても戻らず、締切を過ぎるためである。
- 繰り返しのタスクは、目安の日が操作の日より後なら、目安の日から数える。まだ今やるに出していない回は寝かせない。
- 同じ日に2回実行しても結果は変わらない。
- 寝かせへの移動は通知しない。気づかないうちにメインが軽くなっていることが狙いである。
- メイン画面の隅に寝かせの件数だけを出す。タスクが消えたのではないと分かるようにするためである。

### 繰り返し

規則は `task.recurrence` に JSON で持つ。項目の意味と日付の計算は `src/domain/recurrence.ts` にある。
決定は [plans/recurring-tasks/decisions.md](../plans/recurring-tasks/decisions.md) にある。

- 規則は、単位（日・週・月・年）、間隔の数、曜日、月日、基準日、終了日からなる。
- 間隔は、基準日から数えるか（`basis: schedule`）、完了した日から数える（`basis: completion`）。
- 各回の日付は、`date_field` が指すほうの欄（ハード期限か目安）へ入れる。
- 完了にしたタスクは完了のまま残し、次の回のタスクを1件作る。次の回は `previous_task_id` で前の回を指す。
- 遅れて完了したときは、過ぎた回を作らず、今日より後の最初の回にする。
- 次の回は `show_from` の日まで今やるに出さない。`show_from` は、回の日付から `lead_days` を引いた日である。
- 完了を取り消すと、まだ触っていない次の回を消す。触っていれば次の回を残し、戻したタスクの繰り返しを外す。
- 捨てると、繰り返しも終わる。

### 週次レビュー

- 週1回、寝かせ・いつかから3〜5件だけを選んで提示する。全件は見せない。
- 週は Asia/Tokyo の ISO 週（月曜始まり）とする。
- 候補は、過去28日間に提示していない寝かせ・いつかのタスクである。古い順に並べ、一部をランダムに入れ替える。
- その週に初めてレビューを開いたとき、APIが対象を選んで `task_event` に記録する。同じ週の2回目以降は同じ対象を返す。
- 1件ごとに「続ける（active へ）」「いつか」「捨てる」をワンタップで選ぶ。
- 選ばなかったタスクはそのまま残り、28日後以降の候補になる。スキップしても罰はない。
- 捨てた件数は成果として表示する。
- MVPではアプリから通知しない。本人がGoogleカレンダーに毎週の予定を1件入れておく。
- フェーズ2で PWA のプッシュ通知を足した。日曜 20:00（Asia/Tokyo）に Cron が動き、今週見直すものがあるときだけ通知する。
  - 見直すものがあるとは、今週の対象をまだ選んでいなければ候補があること、選んだ後なら仕分けていないタスクが残っていることを言う。通知の時点では対象を選ばない。
  - 見直すものが無い週は通知しない。責めない通知にするためである。
  - 通知は本文を持たない Web Push で、VAPID（RFC 8292）で署名する。本文が無いので暗号化は要らない。文言は Service Worker が持つ。
  - 登録は端末ごとに `push_subscription` に置く。プッシュサービスが 404 か 410 を返した登録は消す。
  - 時刻は `wrangler.toml` の Cron の式で決める。

## データモデル

MVPでは D1（SQLite）上に task と task_event の2テーブルだけを置く。
プロジェクトとタグのテーブルはフェーズ2で追加する。

| テーブル | 主な列 | 備考 |
| --- | --- | --- |
| task | id, title, memo, status, hard_due, soft_target, last_touched_at, created_at, updated_at, recurrence, occurs_on, show_from, previous_task_id | status は5種。last_touched_at が寝かせ判定の基準。recurrence から後は `migrations/0011` で足した繰り返しの列 |
| task_event | id, task_id, kind, from_status, to_status, actor, review_week, at | 追記だけ。捨てた件数、レビューの提示履歴、利用の振り返りに使う |
| project | id, name, memo, status, created_at, updated_at | フェーズ2。アーカイブ用に status を持つ |
| tag | id, name | フェーズ2。名前は一意 |
| task_tag | task_id, tag_id, state, source | フェーズ2。state = suggested / confirmed、source = user / llm |
| project_tag | project_id, tag_id, state, source | フェーズ2。task_tag と同じ構造 |
| push_subscription | endpoint, p256dh, auth, created_at | フェーズ2。週次レビューの通知を受け取る端末 |
| calendar_link | task_id, google_event_id, fingerprint, synced_at | フェーズ2。fingerprint は最後に書いた見出しと日付 |

期限は日付だけ（YYYY-MM-DD）で持ち、Asia/Tokyo の日付として扱う。
時刻を持つ日時は ISO 8601 の UTC で保存する。

### MVPのスキーマ

```sql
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
  actor TEXT NOT NULL CHECK (actor IN ('user','claude','cron')),  -- claude は migrations/0006 で足した
  review_week TEXT,               -- presented のときだけ。例: 2026-W51
  at TEXT NOT NULL
);
```

task_event からは次の値を求める。

- 今週捨てた件数: `to_status = 'dropped'` かつ `actor = 'user'` のイベントを数える。Claude が捨てたものは数えない
- レビューの候補: 過去28日間に `presented` イベントが無いタスク
- 今週のレビュー対象: `review_week` が今週の `presented` イベントが指すタスク
- 使い続けたかの振り返り: 日ごとのイベント数。`actor` で本人と Claude を分けて数える

### フェーズ2で追加するスキーマ

```sql
CREATE TABLE project (
  id TEXT PRIMARY KEY,            -- ULID
  name TEXT NOT NULL,
  memo TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE task ADD COLUMN project_id TEXT REFERENCES project(id);

CREATE TABLE tag (
  id TEXT PRIMARY KEY,            -- ULID
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE task_tag (
  task_id TEXT NOT NULL REFERENCES task(id),
  tag_id TEXT NOT NULL REFERENCES tag(id),
  state TEXT NOT NULL CHECK (state IN ('suggested','confirmed')),
  source TEXT NOT NULL CHECK (source IN ('user','llm')),
  PRIMARY KEY (task_id, tag_id)
);

CREATE TABLE project_tag (
  project_id TEXT NOT NULL REFERENCES project(id),
  tag_id TEXT NOT NULL REFERENCES tag(id),
  state TEXT NOT NULL CHECK (state IN ('suggested','confirmed')),
  source TEXT NOT NULL CHECK (source IN ('user','llm')),
  PRIMARY KEY (project_id, tag_id)
);

CREATE TABLE calendar_link (
  task_id TEXT PRIMARY KEY REFERENCES task(id),
  google_event_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,      -- 最後に書いた見出しと日付
  synced_at TEXT NOT NULL
);
```

## システム構成

バックエンドはCloudflare Workers + D1に一本化し、新たな管理サービスを増やさない。

```mermaid
flowchart LR
  web["Web / PWA"] -->|Cloudflare Access| api
  cli["CLI (jt)"] -->|Service Token| api
  agent["Claude / スクリプト"] -->|Service Token| api
  subgraph cf["Cloudflare"]
    api["Workers (REST API)"] --> d1[("D1")]
    cron["Cron Trigger"] -->|毎日: 寝かせ処理 / 日曜: レビューの通知| api
  end
  api -.->|フェーズ2| llm["LLM"]
  api -.->|フェーズ2| gcal["Googleカレンダー"]
```

Cloudflare内で完結し、外部はLLMとGoogleカレンダーのみである。
Web・CLI・Claudeは、すべて Cloudflare Access を通ってWorkers APIを呼ぶ。
Cron TriggerはWorkers内で寝かせ処理を毎日実行する。
LLMとGoogleカレンダーはフェーズ2で追加する外部連携である。

## API/CLIと認証

全機能をREST APIとして公開し、Web・CLI・Claudeはすべて同じAPIを使う。
認証は Cloudflare Access に任せ、アプリ独自のトークンは持たない。

| 経路 | 認証方式 | 備考 |
| --- | --- | --- |
| Web/PWA | Cloudflare Access（本人のアカウントのみ許可） | Workers側で Access のJWTを検証する |
| CLI / Claude / スクリプト | Cloudflare Access の Service Token | 用途ごとに発行し、Access で失効させる。Workers側の検証は Web と同じ |

Access は、Service Token の要求にも本人の要求と同じ `Cf-Access-Jwt-Assertion` を付ける（Cloudflare のドキュメントで確認した）。
Service Token のJWTは `sub` が空で、`common_name` に Client ID が入る。
Service Token を通すポリシーは、アクションを Service Auth にする。
本番で、CLI が Service Token で API を呼べることを確かめた。

### APIの初期エンドポイント

| メソッド | パス | 用途 |
| --- | --- | --- |
| POST | `/api/tasks` | 投入（title だけで可） |
| GET | `/api/tasks` | 一覧。既定は active。応答に寝かせの件数を含める |
| GET | `/api/tasks?status=dormant` | 状態を指定した一覧 |
| GET | `/api/tasks?upcoming=1` | まだ今やるに出ていないもの（繰り返しの先の回と、`show_from` を決めたタスク）。既定の応答には件数の `upcoming_count` だけを含める |
| GET | `/api/tasks?q=税金` | 状態に関係なくタイトルの部分一致で検索。次の回ができた完了済みの回は出さない |
| PATCH | `/api/tasks/{id}` | 状態・期限・繰り返し・今やるに出す日（`show_from`）の変更。日付は `明日`・`来週金曜`・`12/31` のような語でも渡せる。状態遷移表に無い遷移は拒否する。完了で次の回ができたら `next` に入れて返す |
| POST | `/api/tasks/{id}/skip` | 繰り返しのこの回を飛ばす。完了の記録を作らず、日付を次の回へ進める。`{"undo": true}` で直前に飛ばしたのを戻す（[決定](../plans/dates/decisions.md)） |
| POST | `/api/tasks/{id}/date-suggestion/accept`、`dismiss` | タイトルの日付の語から読んだ候補（`date_suggestion`）を、付けるか消す |
| GET | `/api/stats?weeks=8` | 週ごとの投入・完了・捨てた・寝かせに落ちた・寝かせから戻した件数。行為者で分ける（[決定](../plans/stats-log/decisions.md)） |
| GET | `/api/events` | 操作の記録。`by`・`since`・`until`・`task`・`limit` で絞る。編集は `changes` に前後の値が入る |
| GET | `/api/export` | 全部の書き出し（JSON。[決定](../plans/export-backup/decisions.md)） |
| GET・POST | `/api/backups`、GET `/api/backups/{date}` | R2 のバックアップの一覧、今すぐ置く、その日の中身。毎日 02:30 の Cron が1つ置く。止まっていれば `/api/stats` と `/api/review` の `backup.stale` が真になる |
| GET | `/api/review` | 今週のレビュー対象3〜5件 |
| POST | `/api/review/{id}` | keep / someday / drop の仕分け |
| GET | `/api/push/key` | 通知の購読に使う公開鍵。鍵を設定していなければ 503 |
| POST | `/api/push/subscriptions` | 端末の購読（`PushSubscription.toJSON()`）を登録する |
| DELETE | `/api/push/subscriptions` | `{"endpoint": ...}` の登録を外す |
| POST | `/api/calendar/sync` | ハード期限のあるタスクをすべてGoogleカレンダーと突き合わせる。連携していなければ 503 |

### プロジェクトとタグのエンドポイント

| メソッド | パス | 用途 |
| --- | --- | --- |
| POST | `/api/projects` | 作る（name だけで可。memo と tags も渡せる） |
| GET | `/api/projects` | 一覧。既定は active。`?status=all` でアーカイブも返す。今やるタスクの件数を含める |
| PATCH | `/api/projects/{id}` | 名前・メモ・タグの変更、アーカイブ（`status: archived`）と復帰 |
| GET | `/api/tags` | 使っているタグと、付いているタスクとプロジェクトの数 |
| GET | `/api/tasks?project={id}` | プロジェクトで絞り込む。`project=none` は未分類。全状態から探す |
| GET | `/api/tasks?tag=お金` | タグで絞り込む。全状態から探す |

### タグの提案のエンドポイント

提案を作る側（LLM や外部のエージェント）と、承認する側（本人）を分ける。
提案は投入のたびに Workers AI が作る（次の節）。Claude などの外部エージェントも、同じ受け口から提案できる。

| メソッド | パス | 用途 |
| --- | --- | --- |
| POST | `/api/tasks/{id}/suggestions` | `{"tags": [...]}` で承認待ちの提案を置き換える。すでに確定したタグは提案にしない |
| POST | `/api/tasks/{id}/suggestions/accept` | `{"tag": "名前"}` の提案を確定にする |
| POST | `/api/tasks/{id}/suggestions/dismiss` | `{"tag": "名前"}` の提案を消す |
| GET | `/api/tasks?suggested=1` | 承認待ちの提案があるタスク。全状態から探す |

- タスクの応答は、確定したタグの `tags` と、承認待ちの `suggested_tags` を返す。
- 提案は `task_tag` に state = suggested、source = llm で置く。承認すると state だけが confirmed になる。
- 提案が届くことと断ることは本人の操作に数えず、`last_touched_at` を動かさない。承認はタグを付けるのと同じ操作として数える。
- 本人がタグを付け直しても、承認待ちの提案は残る。提案と同じ名前を付けると、その提案は確定に変わる。

- タスクの `project_id` と `tags` は、POST と PATCH の `/api/tasks` で渡す。
- `tags` は名前の配列で、渡した集合に置き換わる。無い名前のタグは作り、どこからも使われなくなったタグは消す。
- プロジェクトをアーカイブしても、タスクとその所属は残る。プロジェクトの削除は無い。
- POST `/api/tasks` は、端末が決めた `id`（ULID）を受け取れる。同じ id のタスクがあれば、作らずにそれを返す。
  オフラインで入れたタスクを送り直しても、1件にしかならない。

### CLI

- 例: `jt add "税金の書類を出す"`、`jt ls`、`jt ls --all`、`jt find 税金`、`jt review`、`jt done <id>`
- フェーズ2の例: `jt add 領収書を集める --project 確定申告 --tag お金`、`jt ls --project 確定申告`、`jt edit <id> --due 2027-03-15`、`jt project`、`jt tags`
- 設定ファイルにAPIのURLと Service Token を置く。ClaudeはこのCLIか、APIを直接叩いて操作する。
- MCPサーバーは作らない前提とし、CLIで不足を感じたら薄いラッパーとして追加する。

## LLM提案とGoogleカレンダー連携

どちらもフェーズ2の機能である。
LLMは「整理を後回しにする」ための補助で、勝手に確定はしない。
カレンダーにはハード期限だけを流す。

### LLM提案

- 投入後に非同期で、プロジェクト候補・タグ候補・期限候補を生成する。投入の応答は待たせない。
- タグは既存タグからの選択を優先し、新規タグの乱立を防ぐ。
- 提案は state = suggested で保存し、UIでは薄いチップとして表示する。タップで confirmed になり、無視しても害はない。
- 送信先は Workers AI とする（論点6、2026-12-19 に所有者が決定）。タスクの本文は Cloudflare の外に出ない。

実装済みの範囲はタグの提案である。

- POST `/api/tasks` で、本人がタグを付けずに入れたタスクだけを対象にする。応答を返した後に `waitUntil` で動かす。
- モデルには、タイトル・メモ・使っているタグの名前を渡し、`{"tags": [...]}` の JSON モードで最大3件を受け取る。
- 読めない応答と失敗は、提案なしとして扱う。投入は失敗させない。
- モデルは `wrangler.toml` の `AI_MODEL`（既定は `@cf/meta/llama-3.3-70b-instruct-fp8-fast`）で、止めるときは `TAG_SUGGESTIONS = "off"` にする。
- Workers AI は使った分だけ課金される（無料枠あり）。個人の投入件数なら無料枠に収まる見込みだが、本番で確かめていない。
- テストと `make dev` は Cloudflare に繋がない。テストは提案を作る部分を差し替え、`make dev` は提案を止める。

### Googleカレンダー連携

- 同期対象は hard_due があるタスクのみである。soft_target は同期しない。
- hard_due は日付だけなので、終日の予定として作る。予定は「予定なし」（transparent）にして、空き時間の計算を邪魔しない。
- 方向はアプリからカレンダーへの片方向である（論点9）。カレンダー側で予定を直しても、Jottoss には戻らない。次にそのタスクを変えたときに上書きされる。
- 完了にしたタスクは、見出しの頭に「✓ 」を付けて残す。捨てたタスクと、期限を外したタスクの予定は消す。いつか・寝かせのタスクは期限があれば載せたままにする。
- 繰り返しのタスクは、次の1回だけを載せる。完了した回は「✓ 」付きで残る。
- 専用カレンダー「Jottoss」に書く。スコープは `calendar.app.created` で、このアプリが作ったカレンダーにしか触れない。
- OAuth のクライアントとリフレッシュトークン、カレンダーの id は Workers の Secret に置く（`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`GOOGLE_REFRESH_TOKEN`、`GOOGLE_CALENDAR_ID`）。4つそろっていなければ同期しない。
- 予定の id はタスクの id から決める（`jt` と、ULID を16進にしたもの）。書いた後に記録を残せずに終わっても、次の同期で同じ予定を置き直せる。

同期は2か所で動く。

- タスクを作る・直す・状態を変える・レビューで仕分けるたびに、応答を返した後（`waitUntil`）にそのタスクだけを同期する。失敗しても操作は失敗にしない。
- 毎日の Cron で、寝かせ処理の後に全件を突き合わせ、取りこぼしを拾う。`POST /api/calendar/sync`（`jt calendar sync`）で同じ処理をすぐに動かせる。

`calendar_link` に最後に書いた見出しと日付を残し、変わっていなければ Google を呼ばない。
同期は本人の操作ではないので、`last_touched_at` もイベントも書かない。

## フェーズ計画

最初のゴールは「自分が2週間使い続けられること」で、機能は使いながら足していく。
寝かせまでを7日にしたので、2週間のうちに寝かせと週次レビューが少なくとも1回ずつ動く。

1. **フェーズ1（MVP）**: 次のものを作る。
   - D1スキーマ（task, task_event）、REST API、Service Token による認証、CLI
   - 最小のPWA（投入・一覧・完了・検索・寝かせ件数）
   - Cronによる寝かせ、週次レビュー画面
2. **フェーズ2**: プロジェクトとタグ、LLMによるプロジェクト/タグ/期限提案、Googleカレンダー同期、週次レビューのプッシュ通知、PWAのオフライン投入。
   - 前半（実装済み）: プロジェクトとタグ、PWAでのタスクの編集、PWAのオフライン投入。決定は [plans/phase2-projects-tags/decisions.md](../plans/phase2-projects-tags/decisions.md) にある。
   - 後半: LLM提案（タグは実装済み）、Googleカレンダー同期（実装済み）、プッシュ通知（実装済み）。
3. **フェーズ3**: Androidアプリ（必要なら）、共有インテントからの投入、必要に応じてMCPサーバー。

各フェーズの終わりに「実際に使って続いたか」を振り返り、次に作るものを決め直す。
振り返りには task_event の日ごとのイベント数を使う。

## 論点（未決事項）

#8 のサブタスク以外は確定済みである。

| # | 論点 | 推奨案 |
| --- | --- | --- |
| 1 | 寝かせまでの日数 | 確定: 7日。設定値にする |
| 2 | 「操作」の定義（閲覧だけで last_touched_at を更新するか） | 確定: 編集・状態変更・レビューでの仕分けで更新する。閲覧とCronでは更新しない |
| 3 | 週次レビューの対象の選び方 | 確定: 古い順と一部ランダム。過去28日間に提示したタスクは除く。LLMはフェーズ2以降 |
| 4 | 週次レビューの通知手段 | 確定: MVPでは本人がカレンダーに毎週の予定を入れる。PWAプッシュはフェーズ2 |
| 5 | Cloudflare Access と CLI 用の認証の共存方法 | 確定: Access の Service Token を使う。実装前に動作を確かめる |
| 6 | LLMの送信先（Workers AI、Claude API など）とタスク内容を外部に送る是非 | 確定: Workers AI。Cloudflare の外に出さない |
| 7 | タスクとプロジェクトの関係（1対多か多対多か） | 確定: 1対多（タスクは0〜1プロジェクト）。タグはタスク・プロジェクトの両方に多対多 |
| 8 | サブタスク・繰り返しタスクの扱い | 繰り返しは 2026-12-29 に所有者が追加を決めた（[決定](../plans/recurring-tasks/decisions.md)）。サブタスクは持たない。必要になってから追加 |
| 9 | カレンダー同期の方向（片方向か双方向か） | 確定: 片方向（アプリ→カレンダー） |
| 10 | フロントエンドの技術とホスティング | 確定: APIと同じ Worker から Workers Static Assets で配る。Access のアプリ1つで両方を守れるため。フレームワークは使わず、素のHTML・CSS・JSで書く |
