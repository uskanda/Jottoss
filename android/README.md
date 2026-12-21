# Jottoss の Android アプリ

思いついたことを最小の手間で書き、メモと ToDo を1つのアプリで扱う。
Quik（スマホのクイックメモ）の Android アプリを土台にする。

| 項目 | 内容 |
| --- | --- |
| 移した元 | Quik のリポジトリの `read-x-posts-via-server` ブランチ、コミット `3aadafe` |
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

ルートの `make verify` は Worker と PWA だけを確かめる。Android SDK が無い環境でも動かすためである。
