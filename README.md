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
| クライアント | Web（PWA）と Android。PWA は Next.js・shadcn/ui で作り、静的に書き出して Worker から配る。Android は Quik（スマホのクイックメモ）のアプリを土台にする |
| CLI | `jt`（REST APIを呼ぶ） |
| 認証 | Cloudflare Access。CLIと外部エージェントは Access の Service Token を使う |

詳細は[設計ドキュメント](docs/design.md)に書く。

## 状態

フェーズ1（MVP）は `https://jottoss.uskan.dev` で動いている。
投入・寝かせ・週次レビューが使え、Cloudflare Access が全体を守る。

フェーズ2は前半を実装し、本番に出した。

| 機能 | 状態 |
| --- | --- |
| プロジェクトとタグ | 実装した（API・CLI・PWA） |
| PWA でのタスクの編集（メモ・期限・プロジェクト・タグ） | 実装した |
| PWA のオフライン投入 | 実装した |
| タグの提案（投入後に Workers AI が提案し、本人が承認・却下する） | 本番に出した（API・CLI・PWA） |
| アプリアイコン（採用案） | PWA に組み込んだ |
| Googleカレンダー同期（ハード期限を専用カレンダーへ片方向に流す） | 本番で動いている |
| Claude 用の MCP サーバー（`/mcp`） | 本番で動いている |
| 週次レビューのプッシュ通知（日曜20時、見直すものがある週だけ） | 本番に出し、鍵（`VAPID_KEY`）を置いた。通知を受け取る端末は、まだ登録していない |
| 繰り返しタスク（毎日・曜日・平日・毎月・毎年・一定の間隔。API・CLI・MCP・PWA・Android。[決定](plans/recurring-tasks/decisions.md)） | 本番に出した。Android の実機には、まだ入れていない |
| 全部の書き出し（JSON）と、R2 への毎日のバックアップ（新しい30日分。[決定](plans/export-backup/decisions.md)） | 本番で動いている。バックアップだけの Cron（毎日 02:30）が R2 に置き、止まったときは `jt stats` とレビューの画面で知らせる |
| 週ごとの統計と操作記録（`jt stats`、`jt log`、MCP。編集は変えた項目と前後の値も残す。[決定](plans/stats-log/decisions.md)） | 本番に出した |
| 単発タスクの「今やるに出す日」、繰り返しの「この回を飛ばす」、タイトルの日付の語からの期限の候補（[決定](plans/dates/decisions.md)） | 本番に出した。Android は、出す日の欄と飛ばすボタンを持ち、候補の表示は持たない。Android の実機には、まだ入れていない |
| メモ欄のチェックリスト（`- [ ]` の行をチェックでき、画面の操作でも作れる。PWA だけ。[決定](plans/memo-checklist/decisions.md)） | 本番に出した |
| プロジェクトの提案 | まだ |

決定の一覧は [plans/phase2-projects-tags/decisions.md](plans/phase2-projects-tags/decisions.md) にある。

フェーズ3では、Quik（スマホのクイックメモ）のメモを Jottoss に入れ、メモとタスクを1か所にまとめる。
段階1（サーバー）、段階2（Android）、段階3（PWA）を実装した。サーバーと PWA は本番に出した。
Android のアプリは実機に入れた。実機の版は、2026-12-27 に入れた main の `e096263` である。
決定は[段階1](plans/phase3-memos/decisions.md)、[段階2](plans/phase3-memos/stage2-android.md)、[段階3](plans/phase3-memos/stage3-web.md)の計画にある。

| 機能 | 状態 |
| --- | --- |
| メモ（Inbox）の保存と、Android のアプリとの同期（`/api/sync`、添付は R2） | 本番で動いている。スマホもつないだ |
| X のポストの読み取り（FxTwitter） | 実装した |
| 「ToDoにする」（メモから、元のメモを指すタスクを作る） | 実装した（API・MCP・Android・PWA） |
| メモとタスクの横断の検索 | 実装した（API・MCP・Android・PWA） |
| Android のアプリ（記録・メモ・今やる・ライブラリの4つのタブ。探すは、メモと今やるの検索欄から開く） | 実機に入れた |
| 画面を1分以上離れてから戻ったときの読み直し（PWA の全部の画面） | 本番に出した |
| PWA のメモ（画面の表記。コードでは Inbox。メモを書く・添付・見る・直す・消す・ToDoにする、アーカイブ） | 実装した |
| タスクをメモに戻す（確かめてから、タスクを消してタイトルだけをメモに残す。メモから作ったタスクは元のメモに戻す。PWA と Android） | 実装した |
| Android をサーバー主体にする（メモと ToDo をサーバーへ直接書き、端末は写しと送信待ちを持つ。[計画](plans/android-server-primary/decisions.md)） | 本番に出し、実機にも入れた |
| メモの転送（Webhook・Todoist・Notion。端末からサーバーのアクションに移した。[決まり](docs/forwarding.md)） | 本番に出した。転送先（Secret の `FORWARDING`）を置いていないので、まだ何も送らない |
| メモのタグ（タスクと同じタグ。足すだけ・外すだけの API と、タグでの絞り込み。API・MCP・CLI・PWA。[計画](plans/phase3-memos/memo-tags.md)） | 本番に出した |

メモの URL から作るメディア（画像と動画）とブックマーク（Web ページ）を持つ。
作るのは外のプログラム（jottoss-server-actions）で、Jottoss は置き場所と一覧を持つ。
決定は[計画](plans/media-bookmarks/decisions.md)、API は [plans/media-bookmarks/api.md](plans/media-bookmarks/api.md) にある。

| 機能 | 状態 |
| --- | --- |
| メディアとブックマークの保存（項目とタグは D1、実体とサムネイルは R2）と API | 本番に出した |
| PWA のメディアとブックマークの一覧（語・種類・タグでの絞り込み、見る・直す・消す） | 本番に出した |
| メディアとブックマークの並べ替え（新しい順・古い順・タイトル順。API・PWA・Android） | 本番に出し、実機にも入れた |
| 探すと、メモからたどるリンク（メモの行の件数、メモのダイアログの一覧、「元のメモを開く」） | 本番に出した（API・PWA） |
| Android・CLI・MCP からの操作 | Android は、ライブラリのタブで読める。直すことと消すこと、CLI と MCP はまだ |

PC の Chrome からは、[Chrome 拡張](extension/README.md)で、選んだ文字列・リンクの URL・開いているページの URL をメモに入れる。

## 開発

Node 24 と pnpm を使う。

```sh
pnpm install
make verify   # 型検査と、ローカルのD1にマイグレーションを当てたテスト
make dev      # PWA を書き出し、ローカルのD1を用意し、認証を切って wrangler dev を起動する
make web-dev  # 画面を直しながら見る。make dev を動かしたまま別の端末で使う（http://localhost:3000）
```

`make dev` の後、`http://localhost:8787` で PWA と API が開く。
`make verify` は、型検査・ESLint・PWA の書き出し・テスト・Android の検査・変更の確認の順に動く。
Android の検査は、`android/` を変えたときだけ動かし、Android SDK が無い環境では飛ばす。変更の確認の設定は `harness.conf` にある。作業の決まりは [AGENTS.md](AGENTS.md) にある。
寝かせ処理は、別の端末から `curl "http://localhost:8787/__scheduled?cron=0+18+*+*+*"` で動かせる。
週次レビューの通知は `cron=0+11+*+*+SUN` で動く。

| 場所 | 中身 |
| --- | --- |
| `src/` | Worker（Hono の REST API と Cron の寝かせ処理）。`src/domain/` に状態遷移表と日付の計算を置く |
| `web/` | PWA（Next.js・shadcn/ui）。`make web` で `web/out` に書き出し、同じ Worker が Workers Static Assets として配る。作るときの決まりは[デザイン規約](docs/design-system.md)にある |
| `.claude/skills/ui-ux-pro-max/` | 画面の設計の相談に使う UI/UX Pro Max skill（MIT ライセンス） |
| `migrations/` | D1 のスキーマ |
| `src/export.ts`、`src/history.ts` | 書き出しとバックアップ、統計と操作記録 |
| `src/domain/dateword.ts`、`src/domain/checklist.ts` | 日付の語の読み方、メモ欄のチェックリスト |
| `src/mcp.ts` | MCP サーバーのツール。REST API を同じ Worker の中で呼ぶ |
| `src/memos.ts`、`src/memo-routes.ts` | メモ（Inbox）の保存と API。Quik のサーバーから引き継いだ。型は `src/memo-contract.ts` |
| `src/library.ts`、`src/library-routes.ts` | メディアとブックマークの保存と API。型は `src/library-contract.ts` |
| `src/files.ts` | R2 への保存と、範囲（`Range`）を付けた配信。メディアとサムネイルが使う |
| `src/xpost.ts` | X のポストを FxTwitter で読む |
| `android/` | Android アプリ。ビルドと確かめ方は [android/README.md](android/README.md)、振る舞いは [docs/android.md](docs/android.md) にある |
| `cli/jt.ts` | CLI |
| `extension/` | Chrome 拡張。`make extension` で zip にする。入れ方は [extension/README.md](extension/README.md) にある |
| `test/` | API を通したテスト |

設定値は `wrangler.toml` の `[vars]` に置く。

| 名前 | 意味 |
| --- | --- |
| `DORMANT_DAYS` | 寝かせまでの日数。既定は7 |
| `AUTH_MODE` | `access` で Access の JWT を検証する。`off` はローカル開発とテストのためだけに使う |
| `ACCESS_TEAM_DOMAIN` | Access のチームドメイン（例: `example.cloudflareaccess.com`） |
| `ACCESS_AUD` | Access アプリの AUD タグ |
| `FEED_ACCESS_AUD` | `/api/feed/now` だけを守る Access アプリの AUD タグ。空なら、本体のアプリの JWT だけを通す |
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

接続先の正は、1Passwordの保管庫`aimac`の項目`jottoss`である。mac-serverの定期実行と同じ項目を使う。

| 欄 | 中身 |
| --- | --- |
| `JOTTOSS_URL` | `https://jottoss.uskan.dev` |
| `JOTTOSS_CLIENT_ID` | Service Token の Client ID |
| `JOTTOSS_CLIENT_SECRET` | Service Token の Client Secret |

aiminiでは、mac-serverの`deploy`がこの項目から`~/.config/jottoss/env`（usknの0600）を書き、`jt`はそれを読む。
実行時に1Passwordへ接続しないので、解錠の確認が要らず、エージェントからも動く。
値を変える場所は1Passwordだけで、次の`deploy`でファイルに反映される。

`jt`は次の順に探し、最初に見つかったものを使う。

1. 環境変数`JOTTOSS_URL`（と`JOTTOSS_CLIENT_ID`、`JOTTOSS_CLIENT_SECRET`）。`op run`で渡すときに使う。
2. 環境変数`JOTTOSS_CONFIG`で指した設定ファイル。読めなければ失敗する。
3. `~/.config/jottoss/config.json`。ローカルの`make dev`に向けるときは、URLだけを書く。
4. `~/.config/jottoss/env`。mac-serverの`deploy`が書く。
5. `op item get jottoss --vault aimac`。mac-serverの無いマシン向けで、解錠の確認が要る。
   60秒待っても解錠されなければ、`jt`は失敗して終わる。

```json
{ "url": "http://localhost:8787" }
```

以前のService Tokenを書いた`config.json`が残っていると、`env`より先にそちらを読む。
`deploy`で`env`ができたことを確かめてから、`rm ~/.config/jottoss/config.json`で消す。

ローカルの `wrangler dev` に向けるときは `{"url": "http://localhost:8787"}` だけでよい。
| コマンド | 用途 |
| --- | --- |
| `jt add <タイトル> [--due 日付] [--soft 日付] [--show 日付] [--project 名前] [--tag 名前]... [繰り返しの指定]` | 投入する。`--show` は今やるに出す日（繰り返しには使えない） |
| `jt ls [--all] [--project 名前\|none] [--tag 名前]` | 一覧。絞り込むと全状態から探す |
| `jt ls --upcoming` | まだ今やるに出ていないもの（繰り返しの先の回と、出す日を決めたタスク） |
| `jt find <語>` | タイトルで探す |
| `jt edit <id> [--title 文] [--memo 文] [--due 日付\|none] [--soft 日付\|none] [--show 日付\|none] [--project 名前\|none] [--tag 名前]... [--no-tags] [繰り返しの指定]` | 直す |
| `jt date <id> [--dismiss]` | タイトルから読んだ日付の候補を付ける。`--dismiss` は候補を消す |
| `jt skip <id> [--undo]` | 繰り返しのこの回を飛ばす。完了にせず、日付を次の回へ進める。`--undo` で直前に飛ばしたのを戻す |
| `jt review` | 今週のレビュー |
| `jt done <id>` | 完了にする |
| `jt drop <id>` | 捨てる。データは残り、`jt find` で見つかる |
| `jt restore <id>` | 今やるに戻す |
| `jt project`、`jt project add <名前>`、`jt project archive <名前>` | プロジェクトの一覧・作成・アーカイブ |
| `jt tags` | 使っているタグの一覧 |
| `jt suggest <id> --tag 名前...` | タグを提案する。承認待ちの提案を置き換える。エージェント向け |
| `jt accept <id> [タグ]...`、`jt dismiss <id> [タグ]...` | 提案を承認する・断る。タグを書かなければ全部 |
| `jt ls --suggested` | 承認待ちの提案があるタスク |
| `jt calendar sync` | ハード期限のあるタスクをすべてGoogleカレンダーと突き合わせる |
| `jt memo [--archive\|--all]` | メモの一覧。既定は Inbox |
| `jt memo add <本文>`、`jt memo find <語>` | メモを書く・アーカイブも含めて探す |
| `jt memo task <id> [--title 文]` | メモからタスクを作る。メモは残り、同じメモからは1つだけ |
| `jt stats [--weeks 数]` | 週ごとの件数（投入・完了・捨てた・寝かせへ・寝かせから）。本人のほかの行為者がいる週は内訳も出す。毎日のバックアップが止まっていれば、最後に知らせる |
| `jt log [--by user\|claude\|cron] [--since 日付] [--until 日付] [--task id] [--limit 数]` | 操作の記録を新しい順に出す。編集は、変えた項目と前後の値も出す |
| `jt export [--out ファイル]` | 全部を JSON で書き出す。添付とメディアの実体は入らない |
| `jt backup`、`jt backup get <日付> [--out ファイル]`、`jt backup now` | R2 のバックアップの一覧・取り出し・今すぐ置く |

プロジェクトは名前の一部でも指定できる。`jt help` で使い方を表示する。

繰り返しは、次の指定で決める。

| 指定 | 意味 |
| --- | --- |
| `--repeat 規則` | `毎日`、`平日`、`毎週月水`、`毎月19日`、`毎年10月31日`、`2週間ごとの土曜`、`完了の6か月後` のように書く。`jt edit` では `none` でやめる |
| `--hard`、`--soft-date` | 各回の日付をハード期限にするか、目安にするか |
| `--from 日付` | 間隔を数える基準日 |
| `--until 日付` | 終了日。この日の回までを作る |
| `--lead 日数` | 何日前から今やるに出すか。既定は当日 |

最初の回の日付は `--due` か `--soft` で決める。省くと、今日以降の最初の回になる。

日付（`--due`・`--soft`・`--show`）は、`YYYY-MM-DD` のほか、`明日`、`金曜`、`来週金曜`、`12/31`、`月末`、`3日後` のような語でも書ける。
読むのはサーバーで、決まった規則で今日（日本時間）を基準に日付にする。
タイトルにこうした語があると、日付の候補として出る。候補は `jt date <id>` か PWA のチップで付けるまで、日付にならない。

### Claude から使う（MCP）

同じ Worker が `https://jottoss.uskan.dev/mcp` で MCP サーバー（Streamable HTTP）を出す。
Claude はここから、タスクの一覧・検索・投入・編集・完了と、繰り返しの指定、回を飛ばすことを行える。プロジェクトとタグ、タグの提案、週次レビューの仕分けも行える。
週ごとの統計（`get_stats`）と操作の記録（`list_events`）も読める。日付の候補を付けることと断ることは本人の操作なので、ツールには入れていない。
メモ（Inbox）の一覧・取得・投入・本文の編集・タスクにする（ToDoにする）と、メモとタスクの横断の検索も行える。メモの削除は置いていない。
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

### メモ（Inbox）を本番に出し、Android のアプリをつなぐ

1. `npx wrangler whoami` で本番のアカウントにログインしていることを確かめてから、添付の置き場所を作る。
   ```sh
   npx wrangler r2 bucket create jottoss-attachments
   ```
2. 「本番に出す」の手順で `make deploy` する。`migrations/0005` が当たり、メモの表とタスクの `source_memo_id` が増える。
3. スマホ用の Service Token を Zero Trust で発行し、Jottoss の Access のアプリの Service Auth のポリシーに足す。
   CLI と別のトークンにしておくと、スマホを無くしたときにそれだけを失効できる。
4. [android/README.md](android/README.md) の手順で、Jottoss のアプリを今の Quik のアプリに上書きで入れる。メモと設定はそのまま残る。
5. アプリのメニュー > 設定で、サーバーの URL を `https://jottoss.uskan.dev` に、Service Token をスマホ用のものに替える。
   古い Quik のアプリのままつなぐと、保持期間を過ぎたアーカイブのメモがサーバーからも消える。先にアプリを入れ替える。
6. 「今すぐ読み込む」の後、`jt memo` か Claude の `list_memos` で、スマホのメモが見えることを確かめる。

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

### 今やるを外のジョブから読む（読み取り専用）

`GET /api/feed/now` は、今やるに出ているタスクを、画面と同じ順で返す。書き換える操作は無い。
返すのは次の形だけで、メモ、タグ、プロジェクトは出さない。

```json
{
  "generated_at": "2027-01-01T15:00:00.000Z",
  "items": [
    { "id": "…", "title": "…", "hard_due": null, "soft_target": "2027-01-05", "url": "https://jottoss.uskan.dev/?task=…" }
  ]
}
```

`url` は、画面でそのタスクを直すダイアログを開くリンクである。開くには、本人のログインが要る。

dashboard のような外のジョブには、このパスだけを通れる Service Token を渡す。
CLI の Service Token は全データを読み書きできるので、外のジョブには置かない。用意は次の順に行う。

1. Zero Trust で、外のジョブ専用の Service Token を発行する。
2. Access のアプリ（Self-hosted）を新しく作り、対象を `jottoss.uskan.dev` のパス `api/feed/now` にする。
   Access は、パスが細かいほうのアプリだけを使う。本体のアプリのポリシーは、このパスに引き継がれない。
3. そのアプリに、アクションが Service Auth のポリシーを1つ付け、セレクターの Service Token で1のトークンだけを選ぶ。
4. 本体のアプリのポリシーを見て、1のトークンを通さないことを確かめる。
   Any Access Service Token を選んだポリシーがあると、1のトークンで全データに届く。
5. 新しいアプリの AUD タグを `wrangler.toml` の `FEED_ACCESS_AUD` に書き、`make deploy` する。
6. 1のトークンで `/api/feed/now` が200を返し、`/api/tasks` が通らないことを確かめる。

Worker は、`FEED_ACCESS_AUD` の JWT を `/api/feed/now` でだけ受け付ける。ほかの `/api/*` と `/mcp` では401を返す。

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
7. Service Token を1Passwordの保管庫`aimac`の項目`jottoss`に入れ、mac-server の `deploy` の後で `jt ls` が通ることを確かめる。
