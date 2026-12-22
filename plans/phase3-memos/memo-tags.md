# メモのタグ

メモ（Inbox）にも、タスクやプロジェクトと同じタグを付けられるようにする。
本人が画面から付けるほか、jottoss-server-actions のような外のプログラムが API から付け外しする。
たとえば X のポストを取り込むアクションは、取り込み終えたメモに「処理済み」を付け、リンク先の URL を「FromX」付きの新しいメモにする。

下の表は推奨として書いている。所有者は段階ごとの振り返りを求めていないので、この推奨で進め、変えたい行はマージの前に直す。

| 番号 | 決定 | 推奨 |
|---|---|---|
| T1 | タグの置き場所 | タスクとプロジェクトと同じ `tag` の表を使い、結びつきの表 `memo_tag` を足す（`migrations/0007`）。名前の空間は1つで、`#読む` はタスクにもメモにも同じタグとして付く。`GET /api/tags` の数にはメモも入る |
| T2 | 提案 | メモには提案（承認待ち）を作らない。`memo_tag` も `state` と `source` を持つが、今は `confirmed` と `user` だけを書く |
| T3 | 送信を始めたメモ | 本文と添付は直せないが、タグは付け外しできる。タグは Jottoss の中だけの印で、転送先に送るものではないからである。アーカイブしたメモにも付けられる |
| T4 | 付け外しの API | 付け直し（`PATCH` の `tags`）のほかに、足すだけ・外すだけの `POST /api/memos/:id/tags` を置く。外のプログラムが、本人の付けたタグを知らずに「処理済み」だけを足せるようにするためである |
| T5 | 同期 | `MemoDto` に `tags` を足し、端末の同期の応答にも入る。今の Android のアプリは知らない項目を読み飛ばす（`ignoreUnknownKeys`）。端末から届いた `tags` は読まない。タグを変えると変更の番号（rev）は進めるが、`updatedAt` は変えない。本文の競合の判定に関わらないようにするためである |
| T6 | 絞り込み | `GET /api/memos` に `tag`（そのタグが付いたもの）と `excludeTag`（そのタグが付いていないもの）を足す |
| T7 | 画面 | PWA のメモのダイアログにタスクと同じタグの欄を置き、一覧の行に `#タグ` を出す。Android の画面はこの変更に入れない |

## API

認証はほかの API と同じく Cloudflare Access の Service Token である。タグの名前は前後の空白を落とし、1つ50字まで、重複は1つにまとめる。

### メモの型

`MemoDto` に `tags: string[]` を足す。名前の順に並ぶ。

### `POST /api/memos`

```json
{ "id": "<UUID>", "body": "https://example.com/article", "sourceApp": "jottoss-server-actions", "tags": ["FromX"] }
```

`tags` は省ける。同じ `id` で送り直すと、すでにあるメモをそのまま返す（タグも変えない）。

### `PATCH /api/memos/:id`

```json
{ "body": "直した本文", "tags": ["読む", "仕事"] }
```

`body` と `tags` のどちらか一方でよい。`tags` は付け直しで、渡したタグだけが残る。
送信を始めたメモでは `body` を渡すと 409 になり、`tags` だけなら通る。

### `POST /api/memos/:id/tags`

```json
{ "add": ["処理済み"], "remove": ["要確認"] }
```

`add` と `remove` のどちらか一方でよい。付いているタグを足しても、付いていないタグを外しても誤りにしない。
応答は `{ "memo": MemoDto }`。消したメモは 404 になる。

### `GET /api/memos?tag=…&excludeTag=…`

ほかの条件（`view`・`q`・`limit`）と組み合わせられる。たとえば、まだ取り込んでいない X のポストは次で引ける。

```
GET /api/memos?view=all&q=x.com&excludeTag=処理済み&limit=200
```

`q` は本文の部分一致なので、`twitter.com` のポストは別に引くか、呼ぶ側で URL を確かめる。

## 入口ごとの対応

| 入口 | 対応 |
|---|---|
| REST API | 上の通り |
| MCP | `add_memo` と `edit_memo` に `tags`、`list_memos` に `tag` を足す |
| CLI | `jt memo add <本文> [--tag 名前]...`、`jt memo tag <id> [+足す] [-外す]...`、`jt memo [--tag 名前]` |
| PWA | メモのダイアログのタグの欄と、一覧の行の `#タグ` |
