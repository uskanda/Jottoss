# Jottoss の Android アプリ

思いついたことを最小の手間で書き、メモと ToDo を1つのアプリで扱う。
Quik（スマホのクイックメモ）の Android アプリを土台にする。
振る舞いと見た目の決まりは [docs/android.md](../docs/android.md) に書く。

| 項目 | 内容 |
| --- | --- |
| 移した元 | Quik のリポジトリの `read-x-posts-via-server` ブランチ、コミット `3aadafe` |
| 一緒に持ち込んだもの | `Makefile`、`.editorconfig`（ktlint の設定）、`mise.toml`、`.gitignore`、`scripts/webhook-sink/` |
| 持ち込まなかったもの | サーバー、Web アプリ、OpenSpec の文書。サーバーはこのリポジトリの Worker が受け持つ |

## 置き場所

| 場所 | 中身 |
| --- | --- |
| `shared/` | Kotlin Multiplatform の共通のコード。データ型、ルールの評価、転送先、同期、DB を置く |
| `shared/src/commonMain/` | Android の API を使わないコード。iOS 向けのコンパイルで混入を見つける |
| `androidApp/` | 画面、ウィジェット、タイル、共有の受け口、通知、WorkManager の処理 |
| `scripts/webhook-sink/` | Webhook への送信を開発機で受けて確かめる道具 |

## 確かめ方

JDK 17、Node 24、Android SDK を使う。SDK の場所は環境変数 `ANDROID_HOME` で渡す。

```sh
cd android
make verify   # 単体テスト、Android Lint、ktlint、iOS 向けのコンパイル、道具のテスト、文書の検査
make format   # ktlint の指摘を直す
```

文書の検査は、textlint と設定ファイルが無いと飛ばす。設定ファイルの場所は `TEXTLINT_CONFIG` で渡す。

ルートの `make verify` は Worker と PWA だけを確かめる。Android SDK が無い環境でも動かすためである。

## ローカルのサーバーで動かす

debug のビルドだけが http のサーバーを許す。エミュレーターからは、開発機を `10.0.2.2` で呼ぶ。

1. ルートで `make dev` を動かす。
2. `cd android && ./gradlew :androidApp:assembleDebug` で APK を作り、エミュレーターに入れる。
3. アプリのメニュー > 同期で、サーバーの URL を `http://10.0.2.2:8787` にする。Client ID と Client Secret には仮の値を入れる。

## 実機に入れる

所有者の Mac でビルドした APK だけが、今のアプリに上書きで入る。Mac の debug の鍵（`~/.android/debug.keystore`）で署名しているためである。
`applicationId` は `app.quik` のままなので、端末のメモと設定を引き継ぐ。

```sh
cd android
./gradlew :androidApp:assembleDebug
adb install -r androidApp/build/outputs/apk/debug/androidApp-debug.apk
```

署名が違うという理由で入らないときも、今のアプリを消さない。消すと、端末だけにあるメモと認証情報を失う。
