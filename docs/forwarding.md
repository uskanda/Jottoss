# メモの転送

サーバーは、規則に合ったメモを外部のサービスへ送る。以前は Android のアプリが端末で行っていた。
コードは `src/forwarding.ts` にある。

## 設定

秘密の値 `FORWARDING` に JSON で置く。無ければサーバーは何も送らない。
形が違えば読まずにログへ理由を残し、何も送らない。

```sh
npx wrangler secret put FORWARDING < forwarding.json
```

```json
{
  "destinations": [
    { "name": "hook", "type": "webhook", "url": "https://example.com/in", "headers": { "Authorization": "Bearer ..." } },
    { "name": "買い物", "type": "todoist", "token": "...", "projectId": "...", "sectionId": "...", "labels": ["jottoss"], "priority": 1 },
    { "name": "読書メモ", "type": "notion", "token": "...", "target": "dataSource", "targetId": "...", "titleProperty": "Name" }
  ],
  "rules": [
    { "name": "読む", "destination": "読書メモ", "when": { "tags": ["読む"] } },
    { "name": "買い物", "destination": "買い物", "when": { "keywords": ["買う"] }, "continue": true }
  ]
}
```

## 規則

規則は上から順に見る。`continue` が true でない規則に合ったところで止める。

`when` に書いた項目は、すべて合う必要がある。1つの項目の中の値は、どれか1つに合えばよい。項目が1つも無い規則は合わない。

| 項目 | 合う条件 |
| --- | --- |
| `tags` | メモに付いたタグの名前 |
| `keywords` | 本文に含む語。英字の大小は区別しない |
| `entryPoints` | 記録の入口（`SHARE`、`WIDGET`、`TILE`、`APP`、`WEB`） |
| `sourceApps` | 共有元のアプリのパッケージ名 |
| `urlDomains` | 本文の URL のホスト。下位のドメインも合う |
| `kinds` | `text`（添付なし）、`image`、`pdf`、`video` |

## 送る時機

- メモを書き換える要求（記録、編集、タグ、アーカイブ、同期など）の応答の後に動く。
- 10分ごとの Cron でも動き、送り直しと取りこぼしを拾う。
- 前回より後に変わったメモを規則に当てる。タグを付けると、付けた時点で規則に合う。
- メモと転送先の組は一度だけ送る。
- 設定を初めて入れた時刻より前に記録したメモは、後で変わっても送らない。前の版の端末が送り直すメモも、これで送らない。

## 失敗と送り直し

- 通信の失敗、408、429、5xx は、5分から倍に延ばした間隔で、5回まで送り直す。6回目で失敗にする。
- ほかの 4xx は、送り直さずに失敗とする。
- 状態はメモの `deliveries` にあり、PWA のメモの画面に出る。サーバーの送信は `origin` が `SERVER` である。
- 送ったメモは、本文を直せず、削除もできない。アーカイブとタグは変えられる。
- 送信待ちのメモは直せる。サーバーは、送るときのメモを送る。

## 転送先ごとの違い

| 転送先 | 送るもの | 添付 |
| --- | --- | --- |
| Webhook | メモを JSON で POST する。`Idempotency-Key` に送信の id を付ける | 合計10MB まで base64 で載せる。超えたら失敗 |
| Todoist | 本文の最初の行をタスクにし、残りを説明にする | 送らず、件数を説明に書く |
| Notion | ページの末尾への追記か、データソースへの1行 | 送らず、件数を書き添える |

Webhook の JSON の項目は、`id`、`text`、`urls`、`createdAt`、`entryPoint`、`sourceApp`、`tags`、`attachments` である。
`attachments` の各要素は、`fileName`、`mimeType`、`contentBase64` を持つ。

以前の端末にあった Google Drive、端末への保存、LLM による振り分けは移していない。
