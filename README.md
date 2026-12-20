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
| クライアント | Web（PWA）と Android アプリ。PWA は Next.js・shadcn/ui で作り、静的に書き出して Worker から配る。Android は Expo で作る。API の呼び出しと型は `packages/shared` で共有する |
| CLI | `jt`（REST APIを呼ぶ） |
| 認証 | Cloudflare Access。CLIと外部エージェントは Access の Service Token を使う |

詳細は[設計ドキュメント](docs/design.md)に書く。

## 状態

フェーズ1（MVP）は `https://jottoss.uskan.dev` で動いている。
投入・寝かせ・週次レビューが使え、Cloudflare Access が全体を守る。

フェーズ2は前半を実装した。本番にはまだ出していない。

| 機能 | 状態 |
| --- | --- |
| プロジェクトとタグ | 実装した（API・CLI・PWA） |
| PWA でのタスクの編集（メモ・期限・プロジェクト・タグ） | 実装した |
| PWA のオフライン投入 | 実装した |
| タグの提案（投入後に Workers AI が提案し、本人が承認・却下する） | 実装した（API・CLI・PWA）。本番にはまだ出していない |
| アプリアイコン（採用案） | PWA に組み込んだ |
| Googleカレンダー同期（ハード期限を専用カレンダーへ片方向に流す） | 本番で動いている |
| Claude 用の MCP サーバー（`/mcp`） | 実装した。本番にはまだ出していない |
| 週次レビューのプッシュ通知（日曜20時、見直すものがある週だけ） | 実装した。本番ではまだ設定していない |
| Android アプリ（Expo。投入・一覧・編集・探す・プロジェクト・レビュー・寝かせ・週次の通知） | 実装した。まだビルドして入れていない |
| プロジェクトと期限の提案 | まだ |

決定の一覧は [plans/phase2-projects-tags/decisions.md](plans/phase2-projects-tags/decisions.md) にある。

## 開発

Node 24 と pnpm を使う。

```sh
pnpm install
make verify   # 型検査と、ローカルのD1にマイグレーションを当てたテスト
make dev      # PWA を書き出し、ローカルのD1を用意し、認証を切って wrangler dev を起動する
make web-dev  # 画面を直しながら見る。make dev を動かしたまま別の端末で使う（http://localhost:3000）
```

`make dev` の後、`http://localhost:8787` で PWA と API が開く。
`make verify` は、型検査・ESLint・PWA の書き出し・テストの順に動く。
寝かせ処理は、別の端末から `curl "http://localhost:8787/__scheduled?cron=0+18+*+*+*"` で動かせる。
週次レビューの通知は `cron=0+11+*+*+SUN` で動く。

| 場所 | 中身 |
| --- | --- |
| `src/` | Worker（Hono の REST API と Cron の寝かせ処理）。`src/domain/` に状態遷移表と日付の計算を置く |
| `packages/shared/` | Web と Android で共有する API の呼び出し・型・タグ・id の採番 |
| `mobile/` | Android アプリ（Expo・Expo Router）。作り方は[Android アプリ](#android-アプリ)にある |
| `web/` | PWA（Next.js・shadcn/ui）。`make web` で `web/out` に書き出し、同じ Worker が Workers Static Assets として配る。作るときの決まりは[デザイン規約](docs/design-system.md)にある |
| `.claude/skills/ui-ux-pro-max/` | 画面の設計の相談に使う UI/UX Pro Max skill（MIT ライセンス） |
| `migrations/` | D1 のスキーマ |
| `src/mcp.ts` | MCP サーバーのツール。REST API を同じ Worker の中で呼ぶ |
| `cli/jt.ts` | CLI |
| `test/` | API を通したテスト |

設定値は `wrangler.toml` の `[vars]` に置く。

| 名前 | 意味 |
| --- | --- |
| `DORMANT_DAYS` | 寝かせまでの日数。既定は7 |
| `AUTH_MODE` | `access` で Access の JWT を検証する。`off` はローカル開発とテストのためだけに使う |
| `ACCESS_TEAM_DOMAIN` | Access のチームドメイン（例: `example.cloudflareaccess.com`） |
| `ACCESS_AUD` | Access アプリの AUD タグ |
| `TAG_SUGGESTIONS` | `off` でタグの提案を止める。`make dev` では止めている |
| `AI_MODEL` | タグの提案に使う Workers AI のモデル |

Googleカレンダー同期の値は、`wrangler.toml` ではなく Worker の Secret に置く。4つそろったときだけ同期する。

| 名前 | 意味 |
| --- | --- |
| `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | Google Cloud の OAuth クライアント（デスクトップ アプリ） |
| `GOOGLE_REFRESH_TOKEN` | 本人が同意して得たリフレッシュトークン |
| `GOOGLE_CALENDAR_ID` | 書き込む専用カレンダーの id |

週次レビューの通知の鍵も Secret に置く。

| 名前 | 意味 |
| --- | --- |
| `VAPID_KEY` | Web Push の署名に使う P-256 の秘密鍵（JWK）。無ければ通知しない |
| `PUSH_SUBJECT` | `wrangler.toml` の `[vars]`。プッシュサービスに伝える連絡先 |

### CLI

`jt` は Node 24 でそのまま動く。
次の別名を置くと使いやすい。

```sh
alias jt="node ~/Apps/jottoss/cli/jt.ts"
```

設定は `~/.config/jottoss/config.json` に置く。
環境変数 `JOTTOSS_CONFIG` で別のファイルを指定できる。

```json
{ "url": "https://jottoss.uskan.dev", "clientId": "<Service Token の Client ID>", "clientSecret": "<Client Secret>" }
```

ローカルの `wrangler dev` に向けるときは `{"url": "http://localhost:8787"}` だけでよい。
| コマンド | 用途 |
| --- | --- |
| `jt add <タイトル> [--due 日付] [--soft 日付] [--project 名前] [--tag 名前]...` | 投入する |
| `jt ls [--all] [--project 名前\|none] [--tag 名前]` | 一覧。絞り込むと全状態から探す |
| `jt find <語>` | タイトルで探す |
| `jt edit <id> [--title 文] [--memo 文] [--due 日付\|none] [--project 名前\|none] [--tag 名前]... [--no-tags]` | 直す |
| `jt review` | 今週のレビュー |
| `jt done <id>` | 完了にする |
| `jt project`、`jt project add <名前>`、`jt project archive <名前>` | プロジェクトの一覧・作成・アーカイブ |
| `jt tags` | 使っているタグの一覧 |
| `jt suggest <id> --tag 名前...` | タグを提案する。承認待ちの提案を置き換える。エージェント向け |
| `jt accept <id> [タグ]...`、`jt dismiss <id> [タグ]...` | 提案を承認する・断る。タグを書かなければ全部 |
| `jt ls --suggested` | 承認待ちの提案があるタスク |
| `jt calendar sync` | ハード期限のあるタスクをすべてGoogleカレンダーと突き合わせる |

プロジェクトは名前の一部でも指定できる。`jt help` で使い方を表示する。

### Claude から使う（MCP）

同じ Worker が `https://jottoss.uskan.dev/mcp` で MCP サーバー（Streamable HTTP）を出す。
Claude はここから、タスクの一覧・検索・投入・編集・完了、プロジェクトとタグ、タグの提案、週次レビューの仕分けを行える。
タグの提案の承認と却下は本人の操作なので、ツールには入れていない。
ツールは REST API を呼ぶだけなので、検証・カレンダーへの反映・タグの提案は API と同じに動く。
入口は API と同じく Cloudflare Access が守り、Worker も Access の JWT を確かめる。

Claude Code からは、CLI と同じ Service Token で繋ぐ。

```sh
claude mcp add --transport http --scope user jottoss https://jottoss.uskan.dev/mcp \
  --header "CF-Access-Client-Id: <Service Token の Client ID>" \
  --header "CF-Access-Client-Secret: <Client Secret>"
```

ローカルの `make dev` に向けるときは、`http://localhost:8787/mcp` をヘッダー無しで登録する。

Claude のアプリ（Web・デスクトップ・モバイル）のカスタムコネクタは、ヘッダーを送れず OAuth だけに対応する。
使うには、Access のアプリで Managed OAuth を有効にする。まだ試していない。

1. Zero Trust の Access controls > Applications で Jottoss のアプリを開き、Advanced settings の「Managed OAuth」を有効にする。
   Allowed redirect URIs に Claude のコールバック URL を入れる。
2. CLI の Service Token が今までどおり通ることを `jt ls` で確かめる。
3. Claude の設定 > コネクタで、URL `https://jottoss.uskan.dev/mcp` のカスタムコネクタを足し、Access のログインを通す。

### 本番に出す

`make deploy` で、verify の後に本番のD1へマイグレーションを当てて Worker を出す。

1. `wrangler whoami` で、本番のあるアカウントにログインしていることを確かめる。
2. `wrangler d1 migrations list jottoss --remote` で、これから当たるマイグレーションを確かめる。
3. `wrangler d1 time-travel info jottoss` で今の bookmark を控える。マイグレーションを戻したいときは、これで復元する。
4. `make deploy` を実行する。
5. PWA を開き直してタスクを1件入れ、数秒後に提案のチップが出ることを確かめる。`jt ls` も通ることを確かめる。

タグの提案が出ないときは、`npx wrangler tail jottoss` を開いたまま、タグを付けずにタスクを1件入れる。
`タグの提案: <id> → お金, 役所` か `→ なし` の行が出れば提案は動いている。`タグの提案に失敗した` の行が出たら、その後のエラーが原因である。
何も出なければ、Worker が古いか、`TAG_SUGGESTIONS` が `off` になっている。

Workers AI は、Worker と同じアカウントで使える。API キーや Secret の追加は要らない。

### Googleカレンダー同期を設定する

ハード期限のあるタスクを、専用カレンダー「Jottoss」に終日の予定として書く。片方向で、カレンダー側の変更は Jottoss に戻らない。
Google 側の操作は本人が行う。

1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを選ぶか作り、「Google Calendar API」を有効にする。
2. 「Google Auth Platform」（OAuth 同意画面）を設定する。
   - 対象は「外部」、アプリ名は Jottoss にする。
   - データアクセスにスコープ `https://www.googleapis.com/auth/calendar.app.created` を足す。
   - 公開ステータスを「本番環境」にする。「テスト」のままだと、リフレッシュトークンが7日で切れて同期が止まる。
     審査は受けなくてよい。同意のときに「確認されていないアプリ」と出るので、「詳細」から進む。
3. 「クライアント」で OAuth クライアント ID を作る。種類は「デスクトップ アプリ」にする。Client ID と Client Secret を控える。
4. `wrangler whoami` で本番のアカウントにログインしていることを確かめてから、次を実行する。
   ```sh
   node cli/google-setup.ts
   ```
   Client ID と Client Secret を聞かれるので入れる。表示された URL をブラウザで開いて許可すると、専用カレンダーを作り、4つの値を Worker の Secret に置く。
   値は画面に出さない。
5. `make deploy` で、`migrations/0003` を当てて Worker を出す。
6. `jt calendar sync` で、今あるハード期限をカレンダーに載せる。Google カレンダーに「Jottoss」が増え、予定が並ぶことを確かめる。

以後は、タスクを変えるたびにすぐ反映し、毎日の Cron でも取りこぼしを拾う。
同期が止まったときは、`npx wrangler tail jottoss` に出る `カレンダーの同期に失敗した` の行で原因を見る。
`invalid_grant` なら、リフレッシュトークンが切れたか取り消されている。手順4をやり直す。

### 週次レビューの通知を設定する

日曜 20:00（Asia/Tokyo）に、今週見直すものがあるときだけ、登録した端末へ通知する。見直すものが無い週は通知しない。
通知を押すとレビューの画面が開く。

1. `npx wrangler whoami` で本番のアカウントにログインしていることを確かめてから、`node cli/push-setup.ts` を実行する。鍵を作って `VAPID_KEY` に置く。
2. `make deploy` で、`migrations/0004` を当てて Worker を出す。
3. 通知を受け取りたい端末で PWA を開き、レビューの画面の下にある「日曜20時に通知を受け取る」を押して、通知を許可する。
   iPhone と iPad では、先に PWA をホーム画面に追加しておく必要がある。

曜日と時刻は、`wrangler.toml` の `crons` の2つ目（`0 11 * * SUN`、UTC で書く）を書き換えて `make deploy` すれば変わる。
画面の「日曜20時」の文言は `web/src/features/review.tsx` の `PUSH_NOTE` にある。

### Android アプリ

`mobile/` の Expo アプリである。サーバーは PWA と同じ Worker を使う。
端末からは、CLI と同じく Access の Service Token で API に入る。トークンは端末の SecureStore に置く。
週次レビューの通知は、Expo の通知サービス（`exp.host`）を通して送る。Web Push と別に、日曜20時に両方へ送る。

手元で画面を見るときは、`make dev` を動かしたまま次を実行し、Android の Expo Go で QR コードを読む。
接続先には、Mac の LAN の IP（例: `http://192.168.1.10:8787`）を入れる。
Expo Go では通知は試せない。

```sh
cd mobile && npx expo start
```

#### 自分用の APK を作って入れる

ここは本人のアカウントで行う。

1. Android 用の Service Token を Zero Trust で新しく発行し、Jottoss のアプリの Service Auth のポリシーに足す。
   CLI と分けておくと、端末をなくしたときにこれだけ取り消せる。
2. `make deploy` で `migrations/0005` を当てて Worker を出す。通知の送り先を置く表ができる。
3. [expo.dev](https://expo.dev) のアカウントを作り、`mobile/` で次を実行する。
   ```sh
   npx eas-cli@latest login
   npx eas-cli@latest init
   ```
   `init` が `app.json` を書き換えられないと言ったときは、表示された `projectId` を `app.json` の `expo.extra.eas.projectId` に書く。
4. 通知を使うなら、Firebase の設定をする。通知が要らなければ飛ばしてよい。
   1. [Firebase Console](https://console.firebase.google.com/) でプロジェクトを作り、Android アプリをパッケージ名 `dev.uskan.jottoss` で足す。`google-services.json` を落として `mobile/` に置く（Git には入れない）。
   2. EAS に渡す。
      ```sh
      npx eas-cli@latest env:set --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --environment preview --visibility secret
      ```
   3. Firebase の 設定 > サービス アカウント で「新しい秘密鍵を生成」し、JSON を落とす。
   4. `npx eas-cli@latest credentials` で Android > Google Service Account > 「Manage your Google Service Account Key for Push Notifications (FCM V1)」と進み、その JSON を上げる。
5. APK を作る。
   ```sh
   npx eas-cli@latest build --platform android --profile preview
   ```
   終わると URL と QR コードが出る。端末で開いて APK を入れる。提供元不明のアプリの許可を求められたら、ブラウザに許す。
6. アプリを開き、接続先 `https://jottoss.uskan.dev` と、手順1の Client ID・Client Secret を入れる。
7. 通知を使うなら、レビューのタブの下で通知を有効にする。

コードを直したら、手順5からやり直す。

### 本番を一から用意する手順

今の本番は用意済みである。作り直すときは次の順に行う。

1. `wrangler login` で Cloudflare にログインする。
2. `wrangler d1 create jottoss` でD1を作り、`wrangler.toml` の `database_id` を置き換える。
3. `make deploy` で、スキーマを本番のD1に当ててから Worker を出す。
   この時点では `ACCESS_AUD` が空なので、API はすべて 401 を返す。
4. Cloudflare Zero Trust で、`jottoss.uskan.dev` 全体を守る Access のアプリ（Self-hosted）を作る。
   本人のメールアドレスだけを通す Allow のポリシーを付ける。
5. CLI 用の Service Token を発行し、同じアプリに、アクションが Service Auth のポリシーで許可する。
   Allow のポリシーに Service Token を入れても、ログイン画面に飛ばされる。
6. `wrangler.toml` の `ACCESS_TEAM_DOMAIN` と `ACCESS_AUD` を設定し、もう一度 `make deploy` する。
7. Service Token を `~/.config/jottoss/config.json` に置き、`jt ls` が通ることを確かめる。
