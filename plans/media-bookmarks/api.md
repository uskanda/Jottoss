# メディアとブックマークの API

メディア（画像と動画）とブックマーク（Web ページ）を Jottoss に置く API である。
jottoss-server-actions のような外のプログラムが、メモの URL から作る。本人は PWA の一覧で見て、直す。
決めた理由は [decisions.md](decisions.md) にある。

## 共通の決まり

| 項目 | 決まり |
|---|---|
| 認証 | ほかの API と同じく Cloudflare Access の Service Token を使う |
| 形 | 要求と応答は JSON で、名前はメモの API と同じ camelCase にする。日時は Unix 時刻のミリ秒である |
| 失敗 | `{ "error": "<理由>" }` と HTTP の状態で返す |
| id | 呼ぶ側が決める。`A-Z a-z 0-9 _ -` の1〜64字で、UUID を勧める |
| URL | `http` か `https` で、2000字まで。サーバーは `new URL()` で整えた文字列を保存する。同じ URL かどうかも、整えた文字列で比べる |
| 文字の上限 | `title` は300字、`summary` は2000字、`note` は10000字。前後の空白は落とす。無いときは空文字にする |
| タグ | タスクやメモと同じタグを使う。名前は50字までで、前後の空白を落とし、重複は1つにまとめる |

追跡用の引数（`utm_source` など）を外すことと、転送先の URL に直すことは、呼ぶ側が行う。サーバーは URL の中身を変えない。

## メディア

### 型

```ts
type MediaDto = {
  id: string;
  /** 実体。まだ届いていなければ null。kind は mimeType から決まる。 */
  file: { kind: "image" | "video"; mimeType: string; fileName: string; sizeBytes: number } | null;
  /** 一覧に出す小さい画像。無ければ null。 */
  thumbnail: { mimeType: string; sizeBytes: number } | null;
  /** 実体の取得元の URL。同じ URL のメディアは1件だけ持つ。 */
  sourceUrl: string | null;
  /** 実体が載っていたページの URL（X のポストなど）。 */
  pageUrl: string | null;
  title: string;
  /** 補足文。 */
  note: string;
  /** タグの名前（名前の順）。 */
  tags: string[];
  /** tags のうち、LLM が付けたもの。 */
  llmTags: string[];
  /** 元のメモの id。メモが消えていれば null。 */
  sourceMemoId: string | null;
  createdAt: number;
  /** 項目、タグ、実体、サムネイルのどれかを最後に変えた日時。 */
  updatedAt: number;
};
```

### `POST /api/media`

メディアを作る。実体はこの後に `PUT /api/media/:id/file` で送る。

```json
{
  "id": "0b8f6f0e-3c5b-4a57-9d0e-2a2f6f1c9a11",
  "sourceUrl": "https://pbs.twimg.com/media/abc.jpg",
  "pageUrl": "https://x.com/someone/status/123",
  "title": "夕焼けの写真",
  "note": "ポストの本文など",
  "tags": ["風景", "夕焼け"],
  "tagSource": "llm",
  "sourceMemoId": "<メモの id>",
  "createdAt": 1766500000000
}
```

`id` のほかは省ける。

| 項目 | 意味 |
|---|---|
| `tagSource` | `tags` を付けたもの。`llm` か `user` で、省くと `user` になる |
| `sourceMemoId` | 元のメモの id。そのメモが無いか消えていれば 400 を返す |
| `createdAt` | 一覧の並びに使う日時。省くとサーバーの今の時刻になる。過去のメモをまとめて取り込むときは、元のメモの `createdAt` を渡す。未来の時刻は今の時刻に直す |

応答は `{ "media": MediaDto, "created": boolean }` である。

| 場合 | 応答 |
|---|---|
| 新しく作った | 201、`created: true` |
| 同じ `id` のメディアがある | 200、`created: false`。すでにあるメディアを返し、何も書き換えない |
| 同じ `sourceUrl` のメディアがある | 200、`created: false`。すでにあるメディアを返し、何も書き換えない |
| その `id` のメディアを本人が消した | 404。消してから90日の間、同じ `id` では作り直せない |

`created: false` のときは、応答の `media.id` が送った `id` と違うことがある。続きの要求には応答の `media.id` を使う。
応答の `media.file` が null でなければ実体は届いているので、取得し直さなくてよい。
`media.file` が null なら、前の取り込みが途中で止まっている。同じ `media.id` に実体を送れば続きから進む。

### `PUT /api/media/:id/file`

実体を送る。要求の本体がファイルである。すでに実体があれば置き換える。

| 項目 | 決まり |
|---|---|
| `content-type` | ファイルの種類。`image/*` か `video/*` だけを受ける |
| `content-length` | 要る。分割転送（chunked）は受けない |
| 大きさ | 100MB（104857600バイト）まで |
| `?fileName=` | 保存するときの名前。200字を超える分は切る。省くと `id` になる |

応答は `{ "media": MediaDto }` である。

| 状態 | 場合 |
|---|---|
| 400 | 画像でも動画でもない。本体の長さが `content-length` と違う |
| 404 | その `id` のメディアが無い |
| 411 | `content-length` が無い |
| 413 | 100MB を超える |

### `POST /api/media/:id/file`

メモの添付を写して、メディアの実体にする。同じファイルを取得し直して送らずに済む。

```json
{ "attachmentId": "<添付の id>" }
```

添付の種類・名前・大きさをそのまま引き継ぐ。添付は残り、メディアは別の写しを持つ。後で添付を外しても、メモを消しても、メディアの実体は残る。
応答は `{ "media": MediaDto }` である。

| 状態 | 場合 |
|---|---|
| 400 | 添付が画像でも動画でもない |
| 404 | その `id` のメディアが無い。添付が無いか、実体がサーバーに無い |

### `GET /api/media/:id/file`

実体を返す。`Range` を付けると、その範囲だけを 206 で返す。`If-None-Match` が合えば 304 を返す。
実体がまだ届いていなければ 404 を返す。

### `PUT`・`GET`・`DELETE /api/media/:id/thumbnail`

一覧に出す小さい画像である。付けなくてもよい。動画には付けることを勧める（X の動画なら、ポストの `media` の `thumbnailUrl` の画像）。
画像にも、長辺を640pxほどに縮めたものを付けることを勧める。付けないと一覧は実体をそのまま読むので、大きい画像が並ぶと表示が遅くなる。
`PUT` は `image/*` だけを 5MB（5242880バイト）まで受ける。`content-length` が要るのは実体と同じである。
`PUT` と `DELETE` の応答は `{ "media": MediaDto }` である。

### `GET /api/media`

実体の届いているメディアを返す。並びは `sort` で選ぶ。省くと `createdAt` の新しい順に返す。

| 引数 | 意味 |
|---|---|
| `q` | タイトル、補足文、`sourceUrl`、`pageUrl` の部分一致。英字の大小は区別しない |
| `tag` | そのタグが付いたもの |
| `kind` | `image` か `video` |
| `sourceUrl` | 取得元の URL が同じもの |
| `memoId` | 元のメモがその id のもの |
| `sort` | 並び。`newest`、`oldest`、`title` のどれか。省くと `newest` |
| `limit` | 1〜200。省くと60 |
| `cursor` | 前の応答の `nextCursor`。その続きを返す。`sort` は前の要求と同じにする |

応答は `{ "media": MediaDto[], "nextCursor": string | null }` である。続きが無ければ `nextCursor` は null になる。

`sort` の値は次のとおりである。ブックマークの一覧も同じ値を受ける。

| 値 | 並び |
|---|---|
| `newest` | `createdAt` の新しい順 |
| `oldest` | `createdAt` の古い順 |
| `title` | タイトルの順。文字コードの順に並べ、英字の大文字と小文字は区別しない。タイトルの無いものは最後に置く |

`title` では、同じタイトルのものと、タイトルの無いものを、`createdAt` の新しい順に並べる。
どの並びでも、`createdAt` まで同じものは id の順に並べる。続きを読むときに、飛ばさず重ねないためである。
知らない `sort` は 400 で断る。別の `sort` の応答の `nextCursor` を `cursor` に渡したときも、400 で断る。

### `GET /api/media/:id`

`{ "media": MediaDto }` を返す。実体の届いていないメディアも返す。

### `PATCH /api/media/:id`

```json
{ "title": "直したタイトル", "note": "直した補足文", "sourceUrl": null, "pageUrl": "https://example.com/", "tags": ["風景"] }
```

送った項目だけを変える。`sourceUrl` と `pageUrl` は null で消せる。
`tags` は付け直しで、渡したタグだけが残る。残したタグが LLM のものかどうかは変えず、新しく付いたタグは `user` になる。
`sourceUrl` がほかのメディアと同じになるときは 409 を返す。
応答は `{ "media": MediaDto }` である。

### `POST /api/media/:id/tags`

```json
{ "add": ["猫"], "remove": ["犬"], "tagSource": "llm" }
```

足すだけ・外すだけの変更である。`add` と `remove` のどちらか一方でよい。
付いているタグを足しても、付いていないタグを外しても誤りにしない。
`tagSource` は `add` のタグを付けたもので、省くと `user` になる。すでに付いているタグの付けたものは変えない。
応答は `{ "media": MediaDto }` である。

LLM のタグを付け直すときは、応答の `llmTags` を `remove` に、新しいタグを `add` に渡す。本人が付けたタグは残る。

### `DELETE /api/media/:id`

メディアと、その実体とサムネイルを消す。元に戻せない。応答は `{ "deleted": true }` である。

## ブックマーク

### 型

```ts
type BookmarkDto = {
  id: string;
  /** 同じ URL のブックマークは1件だけ持つ。 */
  url: string;
  title: string;
  /** 要約文。 */
  summary: string;
  /** 補足文。 */
  note: string;
  /** サムネイル。無ければ null。 */
  thumbnail: { mimeType: string; sizeBytes: number } | null;
  tags: string[];
  llmTags: string[];
  sourceMemoId: string | null;
  createdAt: number;
  updatedAt: number;
};
```

### `POST /api/bookmarks`

```json
{
  "id": "5e0d2a6c-8f43-4a0e-b0c5-0e7a8d1b2c33",
  "url": "https://example.com/article",
  "title": "記事のタイトル",
  "summary": "300字ほどの要約文",
  "note": "",
  "tags": ["読む", "技術"],
  "tagSource": "llm",
  "sourceMemoId": "<メモの id>",
  "createdAt": 1766500000000
}
```

`id` と `url` が要る。ほかは省ける。`tagSource`・`sourceMemoId`・`createdAt` の意味はメディアと同じである。
応答は `{ "bookmark": BookmarkDto, "created": boolean }` である。

| 場合 | 応答 |
|---|---|
| 新しく作った | 201、`created: true` |
| 同じ `id` か同じ `url` のブックマークがある | 200、`created: false`。すでにあるブックマークを返し、何も書き換えない |
| その `id` のブックマークを本人が消した | 404。消してから90日の間、同じ `id` では作り直せない |

別々のメモが同じ URL を指すときは、2件目から `created: false` になる。`sourceMemoId` は最初のメモのままである。

`created: false` のときに要約文やタグを新しくしたいなら、応答の `bookmark.id` に `PATCH` する。

### `PUT`・`GET`・`DELETE /api/bookmarks/:id/thumbnail`

サムネイルの画像である。決まりはメディアのサムネイルと同じで、`image/*` だけを 5MB まで受ける。
一覧では小さく出すので、長辺を640pxほどに縮めてから送ることを勧める。
`PUT` と `DELETE` の応答は `{ "bookmark": BookmarkDto }` である。

### `GET /api/bookmarks`

並びは `sort` で選ぶ。省くと `createdAt` の新しい順に返す。

| 引数 | 意味 |
|---|---|
| `q` | タイトル、要約文、補足文、URL の部分一致。英字の大小は区別しない |
| `tag` | そのタグが付いたもの |
| `url` | URL が同じもの |
| `memoId` | 元のメモがその id のもの |
| `sort` | 並び。値と決まりは `GET /api/media` と同じである。省くと `newest` |
| `limit` | 1〜200。省くと50 |
| `cursor` | 前の応答の `nextCursor`。`sort` は前の要求と同じにする |

応答は `{ "bookmarks": BookmarkDto[], "nextCursor": string | null }` である。

### `GET`・`PATCH`・`DELETE /api/bookmarks/:id`、`POST /api/bookmarks/:id/tags`

メディアの同じ名前の API と同じに動く。応答の名前は `bookmark` になる。
`PATCH` で直せる項目は `url`・`title`・`summary`・`note`・`tags` である。
`url` がほかのブックマークと同じになるときは 409 を返す。

## タグの一覧

`GET /api/tags` は今までどおり、タスク・プロジェクト・メモに付いたタグを数える。
メディアとブックマークのタグは、`kind` を付けて引く。

```
GET /api/tags?kind=media
GET /api/tags?kind=bookmark
```

応答は `{ "tags": [{ "name": "風景", "count": 12 }] }` で、その種類に付いた数である。
LLM にタグを作らせるときは、この一覧を渡して今あるタグを先に使わせると、似た名前のタグが増えにくい。

## 探す

`GET /api/search?q=` の応答に、`media`（`MediaDto[]`）と `bookmarks`（`BookmarkDto[]`）を足す。
それぞれ新しい50件までである。今までの `tasks` と `memos` は変えない。

## メモからたどる

`GET /api/memos` の応答に、メモの id から数を引く表を2つ足す。今までの `memos` と `taskIds` は変えない。

```ts
type MemoListResponse = {
  memos: MemoDto[];
  taskIds: Record<string, string>;
  /** そのメモから作った、実体の届いているメディアの数。0件のメモは載せない。 */
  mediaCounts: Record<string, number>;
  /** そのメモから作ったブックマークの数。0件のメモは載せない。 */
  bookmarkCounts: Record<string, number>;
};
```

そのメモのメディアとブックマークそのものは、`GET /api/media?memoId=<id>` と `GET /api/bookmarks?memoId=<id>` で引く。
数えるのは `sourceMemoId` がそのメモのものだけである。同じ URL を2件目のメモから送ったときは、最初のメモにだけ数える。

## X のポスト

`GET /api/x/posts/:id` の `post` に、任意の項目を3つ足す。メディアのタイトルや補足文に使える。

| 項目 | 中身 |
|---|---|
| `text` | ポストの本文。短縮 URL は解いてある |
| `authorName` | 書いた人の表示名 |
| `authorHandle` | 書いた人のアカウント名。`@` は付かない |

`post.media` の各要素にも、任意の項目を1つ足す。

| 項目 | 中身 |
|---|---|
| `thumbnailUrl` | 動画と GIF の静止画の URL。`twimg.com` の下の画像だけである。画像（`video: false`）には付かない |

メディアのサムネイルには、この URL の画像を取得して `PUT /api/media/:id/thumbnail` で送る。

FxTwitter の応答に無ければ、その項目は付かない。足す前にキャッシュしたポスト（7日まで）にも付かない。
今までの `id`・`media`・`links` と、`media` の `key`・`video`・`urls` は変えない。

## 取り込みの流れ

メモの URL からブックマークを作るときは、次の順に呼ぶ。

1. `POST /api/bookmarks` に `url`・`title`・`summary`・`tags`・`sourceMemoId` を送る。
2. サムネイルがあれば、応答の `bookmark.id` に `PUT /api/bookmarks/:id/thumbnail` で送る。
3. 元のメモに `POST /api/memos/:id/tags` で「処理済み」を付ける。

メモの URL からメディアを作るときは、次の順に呼ぶ。

1. `POST /api/media` に `sourceUrl`・`pageUrl`・`title`・`note`・`sourceMemoId` を送る。
2. 応答の `media.file` が null でなければ、すでに取り込んである。ここで終える。
3. 実体を取得し、応答の `media.id` に `PUT /api/media/:id/file` で送る。メモの添付にもしてあるなら、`POST /api/media/:id/file` で添付から写す。
4. LLM のタグは `POST /api/media/:id/tags` に `tagSource: "llm"` を付けて足す。
5. 動画には `PUT /api/media/:id/thumbnail` でサムネイルを送る。
6. 添付から写したなら、`media.file` が入った応答を確かめてから、`DELETE /api/memos/:id/attachments/:attachmentId` で添付を外す。
7. 元のメモに「処理済み」を付ける。

実体の届かないまま24時間たったメディアは、毎日の処理が消す。途中で止まった取り込みは、24時間以内なら同じ `sourceUrl` で続けられる。

## 変えていない API

添付と同期の API（`/api/attachments`、`/api/sync`）は変えていない。メモを作る・直す・消す API も変えていない。
`GET /api/memos`・`/api/x/posts`・`/api/tags`・`/api/search` には、上に書いた項目と引数を足しただけである。今までの項目の名前と中身は変えていない。

メディアに保存した画像や動画をメモの添付から外すときは、今までの `DELETE /api/memos/:id/attachments/:attachmentId` を使う。
この API は、送信を始めたメモには 409 を返し、本文が空で添付が最後の1つのメモには 400 を返す。
