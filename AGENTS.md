# AGENTS.md

個人用のToDoアプリ。Cloudflare Workers + D1のサーバー、PWA、Androidアプリ、CLI（`jt`）、Chrome拡張を1つのリポジトリに置く。
全体像と置き場所の表は [README.md](README.md) にある。ここには、作業の決まりだけを書く。

## Branch model

```yaml
default: main
integration: main
qa: none
protected: none
```

`main` にはブランチ保護が無い。直接pushせず、ブランチからPRを出す。

## どこを読むか

- 画面（PWA）：[docs/design-system.md](docs/design-system.md)。色、寸法、言葉をここに合わせる。
- Android：[android/README.md](android/README.md) と、振る舞いの決まりの [docs/android.md](docs/android.md)。
- メモの転送：[docs/forwarding.md](docs/forwarding.md)。
- 過去の決定の理由：`plans/<題材>/decisions.md`。今の振る舞いは、READMEとテストで読む。

## 検証

- 入口は `make verify`。型検査、ESLint、PWAの書き出し、テスト、Androidの検査、変更の確認を順に動かす。
- Androidの検査は、`android/` を変えたときだけ動く。JDK 17とAndroid SDKが要り、SDKの無い環境では飛ばす。飛ばすと `android-check:` で始まる1行を出す。
  SDKが無くて飛ばしたまま `android/` を変えたときは、Androidを検査していないことをPRに書く。
- `make verify` は、`android/` を変えたときも、MacのClaude Codeのsandboxの中で動かす。
  `KONAN_DATA_DIR` が要る。Kotlin/Nativeの部品の置き場で、`uskn-harness` の端末の設定が渡す。無い端末では `~/.konan` に書けずに落ちるので、sandboxの外で動かす。
- `android/` の依存やSDKの版を変えると、まだ手元に無い物の取得で、sandboxの中の検査が止まることがある。
  - `https://download.jetbrains.com/` のURLを出して止まったとき：そのファイルを、同じ名前で `$KONAN_DATA_DIR/dependencies/cache/` に `curl -fL -o` で置き、動かし直す。別の部品で止まったら繰り返す。
  - ほかの取得（Gradleのプラグインとライブラリ、RobolectricのJAR、Android SDK）で止まったとき：`make verify` をsandboxの外で1回動かして取る。
    外で動かせないときは、所有者に端末で動かしてもらう。取った後は、sandboxの中で動く。
- 新しい振る舞いは、先にテストを書き、失敗するテストだけをコミットしてから実装する。
  テストの無い変更には、コミットに `Test-Exempt: <種類>: <理由>` の行を書く。種類は `refactor`、`config`、`generated`、`ui-visual`、`removal`、`spike` である。
- 変更の確認（`check-change`）は、今は報告だけである。指摘が出たら、`fix:` の行のとおりに直すか、直さない理由をPRに書く。
- `scripts/harness/` は `uskn-harness` の検査の写しである。ここでは直さず、`uskn-harness` で直して写し直す。

## 実物での確かめ方

`make verify` は、画面、実機、本番の連携先を確かめない。変えた物は、渡す前に次の方法で動かす。動かせなかったときは、試していないとPRと返事に書く。

| 変えた物 | 確かめ方 |
| --- | --- |
| PWA、API、CLI | `make dev` で起動し、`http://localhost:8787` で変えた操作を最後まで行う。`jt` は `JOTTOSS_URL=http://localhost:8787` を付けて動かす |
| Android | エミュレーターのAVD `quik-verify` に `:androidApp:assembleDebug` のAPKを入れ、`make dev` のサーバー（`http://10.0.2.2:8787`）につなぐ |
| Cronの処理 | `make dev` の後、READMEの「開発」にある `/__scheduled` の `curl` で動かす |
| 人が端末で打つ手順 | 書いたコマンドを、そのまま1回動かす |
| Google、Cloudflare、転送先との連携 | 手元では動かない。試していないと書き、本番に出した後に見る点を挙げる |

- 所有者の AVD `play` と実機には触らない。
- 本番のサーバーで試さない。`make deploy` は、所有者の指示があった時だけ実行する。
