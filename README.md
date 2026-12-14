# Jottoss

Jottossは、続けることを最優先にした個人用のToDoアプリである。
コマンドラインからは `jt` で操作する。

## 考え方

- メイン画面には今やるタスクだけを出す。7日間操作しなかったタスクは自動で「寝かせ」に移る。
- 投入はタイトル1行で済ませ、整理は後回しにする。
- 本当の締切（ハード期限）と目安（ソフト目安）を別の項目として持つ。
- 週1回、3〜5件だけを「続ける」「いつか」「捨てる」に仕分ける。捨てることは成功として扱う。

## 構成

| 項目 | 内容 |
| --- | --- |
| バックエンド | Cloudflare Workers + D1 |
| クライアント | Web（PWA）を先行し、Androidは後続とする |
| CLI | `jt`（REST APIを呼ぶ） |
| 認証 | Cloudflare Access。CLIと外部エージェントは Access の Service Token を使う |

詳細は[設計ドキュメント](docs/design.md)に書く。

## 状態

フェーズ1（MVP）を実装した。
投入・寝かせ・週次レビューは、ローカルの `wrangler dev` で動く。
本番のD1・Cloudflare Access・デプロイは、まだ用意していない。
認証は仮の実装で、Service Token の動作を確かめた後に見直す。

## 開発

Node 24 と pnpm を使う。

```sh
pnpm install
make verify   # 型検査と、ローカルのD1にマイグレーションを当てたテスト
make dev      # ローカルのD1を用意し、認証を切って wrangler dev を起動する
```

`make dev` の後、`http://localhost:8787` で PWA と API が開く。
寝かせ処理は、別の端末から `curl "http://localhost:8787/__scheduled?cron=0+18+*+*+*"` で動かせる。

| 場所 | 中身 |
| --- | --- |
| `src/` | Worker（Hono の REST API と Cron の寝かせ処理）。`src/domain/` に状態遷移表と日付の計算を置く |
| `public/` | PWA。同じ Worker が Workers Static Assets として配る |
| `migrations/` | D1 のスキーマ |
| `cli/jt.ts` | CLI |
| `test/` | API を通したテスト |

設定値は `wrangler.toml` の `[vars]` に置く。

| 名前 | 意味 |
| --- | --- |
| `DORMANT_DAYS` | 寝かせまでの日数。既定は7 |
| `AUTH_MODE` | `access` で Access の JWT を検証する。`off` はローカル開発とテストのためだけに使う |
| `ACCESS_TEAM_DOMAIN` | Access のチームドメイン（例: `example.cloudflareaccess.com`） |
| `ACCESS_AUD` | Access アプリの AUD タグ |

### CLI

`jt` は Node 24 でそのまま動く。
次の別名を置くと使いやすい。

```sh
alias jt="node ~/Apps/jottoss/cli/jt.ts"
```

設定は `~/.config/jottoss/config.json` に置く。
環境変数 `JOTTOSS_CONFIG` で別のファイルを指定できる。

```json
{ "url": "https://jottoss.example.com", "clientId": "<Service Token の Client ID>", "clientSecret": "<Client Secret>" }
```

ローカルの `wrangler dev` に向けるときは `{"url": "http://localhost:8787"}` だけでよい。
コマンドは `jt add`、`jt ls [--all]`、`jt find`、`jt review`、`jt done <id>` である。
`jt help` で使い方を表示する。

### 本番に出す前に必要なこと

1. `wrangler d1 create jottoss` でD1を作り、`wrangler.toml` の `database_id` を置き換える。
2. `wrangler d1 migrations apply jottoss --remote` でスキーマを当てる。
3. Cloudflare Access のアプリで Worker のホスト名全体を守り、`ACCESS_TEAM_DOMAIN` と `ACCESS_AUD` を設定する。
4. CLI 用の Service Token を発行し、Access のポリシーで許可する。
