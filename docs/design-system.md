# デザイン規約

Jottoss の画面（`web/`）を作るときの決まりを書く。
画面を足すときや直すときは、この文書を読んでから手を付ける。
この文書と食い違うコードを見つけたら、コードをこの文書に合わせる。決まりそのものを変えるときは、この文書を先に直す。

## 前提にする道具

| 項目 | 内容 |
| --- | --- |
| 部品 | shadcn/ui（`web/src/components/ui/`）。Radix UI の上に Tailwind CSS v4 で組む |
| 図記号 | lucide-react だけを使う。絵文字を図記号の代わりに使わない |
| 設計の相談先 | UI/UX Pro Max skill（`.claude/skills/ui-ux-pro-max/`）。使い方は「skill の使い方」の節に書く |

## 方向性

- 様式は UI/UX Pro Max の「Minimalism & Swiss Style」と「Flat Design」を採る。skill が生産性ツールに勧める組み合わせである。
- 画面は静かにする。Jottoss は続けることを優先するアプリで、溜まったタスクで利用者を責めないことが設計の中心にある（[設計ドキュメント](design.md)）。
- 赤や点滅で急がせない。期限切れや件数の多さを強い色で示さない。
- 1画面に主な操作は1つにする。今やるの画面なら投入、レビューの画面なら仕分けである。

## 色

色は `web/src/app/globals.css` の変数だけで決める。部品には `bg-primary` や `text-muted-foreground` のような意味の名前で書く。
部品の中に `#476b5a` のような値や、`text-green-700` のような Tailwind の色名を直接書かない。

| 役割 | 変数 | ライト | ダーク | 使う所 |
| --- | --- | --- | --- | --- |
| 地 | `background` | `#f6f4ef` | `#1c1b19` | 画面の背景 |
| 面 | `card` | `#fffdf8` | `#262522` | 入力欄、ダイアログ、カード、下のタブ |
| 文字 | `foreground` | `#2b2a27` | `#ebe7df` | 本文 |
| 弱い文字 | `muted-foreground` | `#6b675f` | `#a59f94` | 補足、件数、空の一覧の案内 |
| 主色 | `primary` | `#476b5a` | `#8db4a0` | 主な操作のボタン、選んだタブ、フォーカスの枠 |
| 主色の上の文字 | `primary-foreground` | `#ffffff` | `#14201a` | 主色のボタンの文字 |
| 選んだ状態 | `accent` | `#e3ece6` | `#2c3a33` | 選んだチップ、押したときの背景、捨てた件数の欄 |
| 線 | `border` | `#e2ddd2` | `#3a3833` | 行の区切り、カードの枠 |
| 操作の枠 | `input` | `#8f897e` | `#8a8478` | 入力欄・チェックの丸など、押せる物の輪郭 |
| 失敗 | `destructive` | `#9a3b2f` | `#e59a8c` | 失敗の知らせ。取り消せない操作 |
| 印 | `brand` | `#f2583e` | `#f2583e` | アプリの印（アイコン）だけ |

- 主色は落ち着いた緑にする。アイコンの朱色（`brand`）を主色にすると、全部のボタンが急がせる色になるためである。朱色はアイコンにだけ使う。
- UI/UX Pro Max の `--design-system` は、紫を主色にする瞑想アプリ向けの配色を返した。アイコンとも既存の画面とも合わないので採らない。代わりに `--domain color` で「warm neutral calm green」を引き、その方向（暖かい中間色と緑）に沿う今の配色を残した。
- 文字と背景の明るさの比は 4.5:1 以上にする。押せる物の輪郭は 3:1 以上にする。上の表の組み合わせは、ライトとダークの両方でこの値を満たすことを確かめてある。
- 状態を色だけで示さない。選んだチップは枠と `aria-pressed` でも示す。仕分けた結果は文でも示す。
- ダークは OS の設定（`prefers-color-scheme`）に従う。アプリの中に切り替えは置かない。

## 文字

- 書体は OS の日本語書体（Hiragino Sans、Noto Sans JP）を使う。Web フォントは読み込まない。オフラインで開くことと、表示の速さを優先するためである。
- 本文は 16px、行の高さは 1.7 にする。入力欄の文字も 16px にする。iPhone は 16px より小さい入力欄を拡大するためである。
- 補足は 14px（`text-sm`）、タブの名前だけ 12px（`text-xs`）にする。12px より小さい文字は使わない。
- 見出しは各画面に1つ（`PageTitle`、20px）にする。見た目に見出しを出さない画面にも、読み上げ用の `h1` を置く。
- 長いタイトルは途中で折り返す（`[overflow-wrap:anywhere]`）。省略記号で切らない。

## 寸法と配置

- 押せる物の高さと幅は 44px（`h-tap`、`size-tap`）以上にする。見た目を小さくしたい図記号は、押せる範囲だけを 44px に広げる（`CheckButton` の作り）。
- 間隔は 4px の倍数にする。Tailwind の目盛り（`gap-2` = 8px など）をそのまま使い、`mt-[13px]` のような半端な値を書かない。
- 本文の幅は最大 36rem（`max-w-xl`）にして中央に置く。
- 上下左右の余白は、端末の切り欠き（`env(safe-area-inset-*)`）を足して取る。
- 横に送る一覧を作らない。チップが並びきらないときは折り返す。
- 角丸は `--radius`（12px）を基にした `rounded-lg` を基本にする。チップだけ `rounded-full` にする。

## 画面の骨組み

| 位置 | 中身 | 部品 |
| --- | --- | --- |
| 上 | アプリの名前と、寝かせの件数 | `AppHeader` |
| 中 | 画面ごとの内容 | `web/src/features/` |
| 下 | 今やる・探す・プロジェクト・レビューのタブ | `BottomNav` |

- 下のタブは5つまでにする。寝かせは件数から開くので、タブに置かない。
- 画面は URL で開けるようにする。絞り込みのような状態も URL に入れる（例: `/?project=<id>`）。
- 以前の PWA の `#/review` のような URL は、`AppProvider` が新しい URL に読み替える。消さない。

## 操作と知らせ

- 取り消せる操作は確かめずにすぐ行い、トーストに「元に戻す」を付ける。完了やアーカイブがこれに当たる。
- 取り消せない操作だけ、ダイアログで確かめる。確かめる文には対象の名前を入れ、ボタンは「〇〇を消す」「残す」のように結果で書く。
- トーストは5秒で消す。下のタブに重ねない。
- 失敗は画面の上の帯（`ErrorBanner`）で知らせ、利用者が閉じるまで残す。ログイン切れのときは「再読み込み」を出す。
- 入れた文字を失わない。送れなかったときは入力欄に戻す。
- 一覧の読み込み中と空の一覧には、何が起きているかを1文で出す（`StatusText`）。空のときは次にすることを書く。
- 押した物には 150ms 以内に見た目の変化を返す。ボタンは押している間に薄くする。

## 動き

- 動きは状態の変化を伝えるときだけ使う。飾りの動きは足さない。
- 長さは次のとおりにする。押したときの変化は 150ms、行が消えるのは 300ms、ダイアログの開閉は 200ms である。
- 行が消えるときは、薄くしてから一覧から外す（`useLeaving`）。位置を跳ばさない。
- OS が動きを減らす設定のときは、すべての動きをほぼ0にする（`globals.css` の `prefers-reduced-motion`）。

## 読み上げとキーボード

- 図記号だけのボタンには `aria-label` を付ける。文字の横に置く飾りの図記号には `aria-hidden` を付ける。
- 入力欄には見える名前（`Label`）を付ける。見た目に出さないときも `sr-only` の名前を付ける。置き換え文字（placeholder）を名前の代わりにしない。
- フォーカスの枠を消さない。枠は主色の 3px にする。
- ダイアログのフォーカスは shadcn の `Dialog` に任せる。自分で `focus()` を呼ばない。
- 変わった件数や結果は `role="status"` の文で伝える。

## 言葉

- 画面の文はです・ます調で書く。短く、責めない言い方にする（例: 「今やるものはありません。思いついたら1行で入れてください。」）。
- 捨てることを失敗として書かない。「やらないと決められた」と書く。
- ボタンは動詞で終える（「入れる」「保存する」「今やるに戻す」）。

## コードの置き場所

| 場所 | 中身 |
| --- | --- |
| `web/src/app/` | URL ごとの入口。`features/` の画面を置くだけにする |
| `web/src/features/` | 画面ごとの部品とその状態 |
| `web/src/components/app/` | 2つ以上の画面で使う、Jottoss の部品 |
| `web/src/components/ui/` | shadcn/ui の部品。`pnpm exec shadcn add <名前>` で足す |
| `web/src/lib/` | API の呼び出し、型、送信待ち、通知など、画面を持たない処理 |
| `web/src/hooks/` | 2つ以上の画面で使う React のフック |

- API はすべて `web/src/lib/api.ts` の `api` を通して呼ぶ。画面から `fetch` を直接呼ばない。
- API の呼び出し・型・タグの扱い・id の採番・タスクの補足行は `packages/shared`（`@jottoss/shared`）に置き、Web と Android で共有する。サーバーの型と合わせる。
- shadcn の部品を足したら、高さを `h-tap`、文字を `text-base` に直し、Close のような英語の文を日本語に直す。
- サーバーで描く機能（Server Actions、`next/image` の最適化、middleware）は使わない。静的に書き出すためである。

## Android アプリ

Android アプリ（`mobile/`、Expo）も、この規約の色・文字・寸法・言葉に従う。
Web の部品は使えないので、同じ見た目の部品を React Native で作り直してある。

| 場所 | 中身 |
| --- | --- |
| `mobile/src/app/` | Expo Router の画面。タブは 今やる・探す・プロジェクト・レビュー |
| `mobile/src/components/` | ボタン・入力欄・チップ・タスクの行など、画面をまたぐ部品 |
| `mobile/src/lib/theme.ts` | 色と寸法。上の「色」の表と同じ値にする |
| `mobile/src/lib/` | 接続先の保存、送信待ち、通知など、画面を持たない処理 |

- 色は `useColors()` から取る。端末のダークモードに従う。
- 押せるものは高さ 44 以上にする（`size.tap`）。
- 文言は Web と揃える。Web だけ直したときは Android も直す。

## skill の使い方

UI/UX Pro Max は、リポジトリの `.claude/skills/ui-ux-pro-max/` に入れてある（版 2.15.0、MIT ライセンス）。
Claude Code は画面の作業のときにこの skill を読む。結果は勧めとして扱い、この文書と食い違うときはこの文書に従う。

画面を足すときは、次の順に引く。

```sh
S=.claude/skills/ui-ux-pro-max/scripts/search.py
python3 $S "<気にしている点>" --domain ux      # 例: "undo toast destructive action"
python3 $S "<部品や書き方>" --stack shadcn      # 例: "dialog form focus"
python3 $S "<書き方>" --stack nextjs            # 例: "static export app router"
```

画面を出す前に、`references/quick-reference.md` の §1〜§3 と、`references/pro-rules.md` の確認表で見直す。
375px の幅、ライトとダークの両方で画面を開いて確かめる。

この文書を作るときに引いた結果は次のとおりである。

| 引いたもの | 結果 | 採ったか |
| --- | --- | --- |
| `--design-system`（personal todo productivity calm minimal mobile） | Minimalism & Swiss Style、紫と緑の配色、Lora と Raleway | 様式だけ採った。配色はアイコンと合わず、書体は日本語を持たない |
| `--domain product`（todo task manager productivity） | Flat Design + Micro-interactions、副に Minimalism | 採った |
| `--domain color`（warm neutral calm green） | 暖かい中間色と緑・青緑 | 方向として採った |
| `--domain ux`（undo toast destructive action） | 取り消せる操作は元に戻すを付け、確かめない。トーストは3〜5秒 | 採った |
| `--domain ux`（bottom navigation mobile app） | 戻る操作を壊さない。固定の帯で中身を隠さない | 採った |
| `--stack shadcn`（dialog form focus） | ダイアログのフォーカスは部品に任せる | 採った |
