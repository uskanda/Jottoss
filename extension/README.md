# Jottoss の Chrome 拡張

PC の Chrome から、Jottoss のメモに文字列や URL を入れる。

| 操作 | 入るもの |
| --- | --- |
| 文字列を選んで右クリック > 「選択した文字列をメモに入れる」 | 選んだ文字列。改行も残る |
| リンクを右クリック > 「リンクの URL をメモに入れる」 | リンク先の URL |
| ページの余白を右クリック > 「このページの URL をメモに入れる」 | 開いているページの URL |
| ツールバーのアイコンを押す | 開いているページの URL |

- 入れた結果は、Chrome の通知で5秒だけ出る。通知を押すと Jottoss のメモが開く。
- 選んだ文字列には、元のページの URL を付けない。URL を含むメモは、取り込みがブックマークにしてアーカイブに移すためである。
- PDF や、別のサイトを埋め込んだ枠の中では、選んだ文字列の改行が空白に変わる。
- メモの入り元は「Chrome」になる。

## 入れ方

1. `make extension` で `dist/jottoss-chrome.zip` を作る。
2. 使う PC で zip を展開する。Chrome はこのフォルダーを読み続けるので、消さない場所に置く。
3. Chrome で `chrome://extensions` を開き、右上の「デベロッパー モード」を有効にする。
4. 「パッケージ化されていない拡張機能を読み込む」を押し、展開した中の `app` フォルダーを選ぶ。
5. 同じ Chrome で `https://jottoss.uskan.dev` を開き、ログインする。
6. ツールバーのパズルの形のボタンから、Jottoss をピン留めする。

新しい版に替えるときは、同じ場所に上書きで展開し、`chrome://extensions` で Jottoss の再読み込みのボタンを押す。

## 認証

拡張は、ブラウザーの Cloudflare Access のログイン（Cookie）を使う。Service Token は使わず、秘密の値を持たない。
接続先は `app/manifest.json` の `host_permissions` だけに書く。

拡張は、メモを `chrome.storage.local` に置いてから送る。
ログインが切れたときや通信できないときは、アイコンに件数を出してメモを残し、5分ごとに送り直す。
ログインが切れたときは、通知を押して開いた画面でログインすれば、残ったメモも届く。

## 開発

`app/` がそのまま拡張になる。ビルドは要らない。
送信と送信待ちは `app/outbox.js`、Chrome との接続は `app/background.js` にある。
テストは `make extension-test` で動き、`make verify` にも含まれる。
