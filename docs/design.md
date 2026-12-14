# Jottoss 設計ドキュメント

2026-12-14 時点の設計である。プロダクト名はJottoss、CLIのコマンド名は `jt` とする。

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
それ以外は後続フェーズに回す。

| 機能 | 内容 | フェーズ |
| --- | --- | --- |
| クイック投入 | タイトル1行だけで登録。Web/PWA、CLI、APIのどこからでも | MVP |
| プロジェクト | 複数プロジェクトを持てる。タスクは0〜1個のプロジェクトに属する（未分類も可） | MVP |
| タグ | タスク・プロジェクトの両方に付与できる | MVP |
| 寝かせ処理 | 一定期間操作のないタスクをcronで自動的に「寝かせ」へ移動 | MVP |
| 週次レビュー | 週1回、3〜5件だけ提示して続ける/いつか/捨てるを仕分け | MVP |
| 期限 | ハード期限とソフト目安を分けて設定 | MVP |
| API/CLI | REST APIと、それを叩くCLI。APIトークン認証 | MVP |
| LLM提案 | プロジェクト・タグ・期限の候補を提案し、ワンタップ承認 | フェーズ2 |
| Googleカレンダー連携 | ハード期限のあるタスクのみカレンダーへ同期 | フェーズ2 |
| Androidアプリ | PWAで不足が出た場合にネイティブ化を検討 | フェーズ3 |
| MCPサーバー | API/CLIで足りない場合のみ | 任意 |

## タスク状態遷移・寝かせ・週次レビュー

タスクの状態は inbox / active / 寝かせ / いつか / 完了 / 捨てた の6種である。
メイン画面に出るのは inbox と active だけにする。

| 状態 | 意味 | メイン画面 |
| --- | --- | --- |
| inbox | 投入直後。未整理でよい | 表示 |
| active | やると決めたもの | 表示 |
| 寝かせ | 一定期間触っていないため自動退避したもの | 非表示（週次レビューで少数だけ再提示） |
| いつか | やりたいが今ではないと自分で決めたもの | 非表示 |
| 完了 | やった | 非表示（履歴） |
| 捨てた | やらないと決めた。成功として扱う | 非表示（履歴） |

### 寝かせ処理

- Workers の Cron Trigger で1日1回実行する。
- inbox / active のうち、最終操作日時から一定日数（初期値は論点参照）経過したタスクを「寝かせ」へ移す。
- ハード期限が近いタスクは寝かせ対象から除外する。
- 寝かせへの移動は通知しない。気づかないうちにメインが軽くなっていることが狙いである。

### 週次レビュー

- 週1回、寝かせ・いつかから3〜5件だけを選んで提示する。全件は見せない。
- 1件ごとに「続ける（active へ）」「いつか」「捨てる」をワンタップで選ぶ。
- 選ばなかったタスクはそのまま残り、翌週以降の候補になる。スキップしても罰はない。
- 捨てた件数は成果として表示する。

## データモデル

D1（SQLite）上に task / project / tag と、タグの紐付けテーブルを置く。
LLMが提案したタグは「提案中」として保存し、承認で確定させる。

| テーブル | 主な列 | 備考 |
| --- | --- | --- |
| task | id, title, memo, status, project_id, hard_due, soft_target, last_touched_at, created_at, updated_at | status は6種。last_touched_at が寝かせ判定の基準 |
| project | id, name, memo, status, created_at, updated_at | アーカイブ用に status を持つ |
| tag | id, name | 名前は一意 |
| task_tag | task_id, tag_id, state, source | state = suggested / confirmed、source = user / llm |
| project_tag | project_id, tag_id, state, source | task_tag と同じ構造 |
| api_token | id, name, token_hash, last_used_at, revoked_at | トークンはハッシュのみ保存 |
| calendar_link | task_id, google_event_id, synced_at | フェーズ2で追加 |

```sql
CREATE TABLE task (
  id TEXT PRIMARY KEY,            -- ULID
  title TEXT NOT NULL,
  memo TEXT,
  status TEXT NOT NULL DEFAULT 'inbox'
    CHECK (status IN ('inbox','active','dormant','someday','done','dropped')),
  project_id TEXT REFERENCES project(id),
  hard_due TEXT,                  -- ISO 8601。Googleカレンダー同期対象
  soft_target TEXT,               -- 目安。同期しない
  last_touched_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE task_tag (
  task_id TEXT NOT NULL REFERENCES task(id),
  tag_id TEXT NOT NULL REFERENCES tag(id),
  state TEXT NOT NULL CHECK (state IN ('suggested','confirmed')),
  source TEXT NOT NULL CHECK (source IN ('user','llm')),
  PRIMARY KEY (task_id, tag_id)
);
```

コード上の状態名は英語（dormant = 寝かせ、someday = いつか、dropped = 捨てた）にする。

## システム構成

バックエンドはCloudflare Workers + D1に一本化し、新たな管理サービスを増やさない。

```mermaid
flowchart LR
  web["Web / PWA"] -->|Cloudflare Access| api
  cli["CLI (jt)"] -->|APIトークン| api
  agent["Claude / スクリプト"] -->|APIトークン| api
  subgraph cf["Cloudflare"]
    api["Workers (REST API)"] --> d1[("D1")]
    cron["Cron Trigger"] -->|毎日: 寝かせ処理| api
  end
  api -.->|フェーズ2| llm["LLM"]
  api -.->|フェーズ2| gcal["Googleカレンダー"]
```

Cloudflare内で完結し、外部はLLMとGoogleカレンダーのみである。
WebはCloudflare Accessを経由し、CLIとClaudeはAPIトークンで直接Workers APIを呼ぶ。
Cron TriggerはWorkers内で寝かせ処理を毎日実行する。
LLMとGoogleカレンダーはフェーズ2で追加する外部連携である。

## API/CLIと認証

全機能をREST APIとして公開し、Web・CLI・Claudeはすべて同じAPIを使う。
認証は経路ごとに分ける。

| 経路 | 認証方式 | 備考 |
| --- | --- | --- |
| Web/PWA | Cloudflare Access（本人のアカウントのみ許可） | Workers側で Access のJWTを検証する |
| CLI / Claude / スクリプト | APIトークン（Bearer） | トークンはハッシュで保存、失効可能。用途ごとに発行 |

### APIの初期エンドポイント

| メソッド | パス | 用途 |
| --- | --- | --- |
| POST | `/api/tasks` | 投入（title だけで可） |
| GET | `/api/tasks?status=active` | 一覧。既定は inbox + active |
| PATCH | `/api/tasks/{id}` | 状態・期限・プロジェクトの変更 |
| GET | `/api/review` | 今週のレビュー対象3〜5件 |
| POST | `/api/review/{id}` | keep / someday / drop の仕分け |
| GET / POST | `/api/projects` | プロジェクトの一覧・作成 |
| POST | `/api/tasks/{id}/tags/{tag}/confirm` | 提案タグの承認 |

### CLI

- 例: `jt add "税金の書類を出す"`、`jt ls`、`jt review`、`jt done <id>`
- 設定ファイルにAPIのURLとトークンを置く。ClaudeはこのCLIか、APIを直接叩いて操作する。
- MCPサーバーは作らない前提とし、CLIで不足を感じたら薄いラッパーとして追加する。

## LLM提案とGoogleカレンダー連携

LLMは「整理を後回しにする」ための補助で、勝手に確定はしない。
カレンダーにはハード期限だけを流す。

### LLM提案

- 投入後に非同期で、プロジェクト候補・タグ候補・期限候補を生成する。投入の応答は待たせない。
- タグは既存タグからの選択を優先し、新規タグの乱立を防ぐ。
- 提案は state = suggested で保存し、UIでは薄いチップとして表示する。タップで confirmed になり、無視しても害はない。
- タスク本文を外部LLMに送るため、送信先は論点で決める。

### Googleカレンダー連携

- 同期対象は hard_due があるタスクのみである。soft_target は同期しない。
- 方向はアプリからカレンダーへの片方向を初期値とする。完了・捨てたで予定を削除または更新する。
- OAuthのリフレッシュトークンは Workers の Secret に置くか、暗号化してD1に保存する。
- 本体カレンダーを汚さないよう、専用カレンダーへの書き込みを推奨する。

## フェーズ計画

最初のゴールは「自分が2週間使い続けられること」で、機能は使いながら足していく。

1. **フェーズ1（MVP）**: D1スキーマ、REST API、APIトークン、CLI、最小のPWA（投入・一覧・完了）、Cronによる寝かせ、週次レビュー画面。
2. **フェーズ2**: LLMによるプロジェクト/タグ/期限提案、Googleカレンダー同期、PWAのオフライン投入。
3. **フェーズ3**: Androidアプリ（必要なら）、共有インテントからの投入、必要に応じてMCPサーバー。

各フェーズの終わりに「実際に使って続いたか」を振り返り、次に作るものを決め直す。

## 論点（未決事項）

#7は確定済みで、残り9点が未決である。案はたたき台としての推奨である。
上から順にフェーズ1に影響が大きい。

| # | 論点 | 推奨案 |
| --- | --- | --- |
| 1 | 寝かせまでの日数 | 14日で開始し、使いながら調整。設定値にする |
| 2 | 「操作」の定義（閲覧だけで last_touched_at を更新するか） | 編集・状態変更のみ。閲覧では更新しない |
| 3 | 週次レビューの対象の選び方（古い順、ランダム、LLMによる優先度付け） | 古い順 + 少しランダム。LLMはフェーズ2以降 |
| 4 | 週次レビューの通知手段（PWAプッシュ、メール、カレンダー予定） | PWAプッシュ。届かない端末向けにカレンダー予定を保険に |
| 5 | Cloudflare Access と APIトークンの共存方法 | API用パスは Access をバイパスしトークン検証。または Access の Service Token を使う。要検証 |
| 6 | LLMの送信先（Workers AI、Claude API など）とタスク内容を外部に送る是非 | 要検討。管理サービスを増やさない観点では Workers AI が有力 |
| 7 | タスクとプロジェクトの関係（1対多か多対多か） | 確定: 1対多（タスクは0〜1プロジェクト）。タグはタスク・プロジェクトの両方に多対多 |
| 8 | サブタスク・繰り返しタスクの扱い | MVPでは持たない。必要になってから追加 |
| 9 | カレンダー同期の方向（片方向か双方向か） | 片方向（アプリ→カレンダー） |
| 10 | フロントエンドの技術とホスティング | Cloudflare Pages + 軽量フレームワーク。具体的な選定は未定 |
