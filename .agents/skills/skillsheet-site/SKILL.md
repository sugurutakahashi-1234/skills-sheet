---
name: skillsheet-site
description: >-
  スキルシートの Web 版（GitHub Pages）を README.md から生成する仕組みの手順と前提。Use this skill whenever
  the user wants to change how the Web version looks or works, add/rename a
  section or a case and check it on the site, preview the site locally, or asks
  why something renders as plain Markdown on the site. "Web 版を直して" "サイトの見た目を変えて"
  "スマホで確認して" "目次に出ない" "チップにならない" のような依頼があったとき。
---
# Skillsheet Web 版

`scripts/build-site.ts` が README.md を `marked` でトークンにし、見出しと箇条書きの形を見て部品に配置する。
文章は加工しない。認識できない部分は普通の Markdown として描かれる（壊れない・消えない）。
公開先: https://sugurutakahashi-1234.github.io/skills-sheet/（`.github/workflows/pages.yml` が `main` への push で配信）。

## 基本の使い方

```bash
bun run dev               # http://localhost:3000/ で配信。README.md / build-site.ts の保存で自動再生成（ブラウザは手動で再読み込み）
bun run build:site        # dist/index.html・index.md（展開済み Markdown）・llms.txt を生成するだけ（最新 PDF も dist/ に同梱）
```

file:// で開くと PDF ビューワー（iframe）やアバター取得が動かないことがあるので、確認は `bun run dev` を使う。

- pre-commit（lefthook）が README.md か `scripts/build-site.ts` の変更時に `bun run build:site` を実行する。前提が崩れているとコミットが止まる
- `dist/` はコミットしない。push すると Actions がビルドして配信する。失敗したら前のページが残る（壊れたページは出ない）
- 見た目の確認は puppeteer（リポジトリの `node_modules` にある）で撮る。スクリプトはリポジトリ直下の `.tmp/` に置く（scratchpad からは puppeteer が解決できない）:

```ts
import puppeteer from "puppeteer";
const browser = await puppeteer.launch();
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 }); // スマホは { width: 390, height: 844, deviceScaleFactor: 2 }
await page.goto("file://" + process.cwd() + "/dist/index.html", { waitUntil: "networkidle0" });
await page.addStyleTag({ content: "html{scroll-behavior:auto!important}" }); // smooth scroll を切ってから scrollIntoView
await page.screenshot({ path: "/path/to/out.png" });
await browser.close();
```

## ビルドが前提にしている README の形

止まるもの（ビルド失敗 = コミットも失敗）:

- 職務経歴の一覧行 `[No.N] 案件名（客先）` と案件詳細の `### [No.N] 案件名（客先）` は同じ文字列（リンク記法だけ見出しになくてよい）。一覧行に対応する詳細がない番号も失敗
- README の案件詳細は `<details>` で畳む。`build-site.ts` は README 側の `<details>`/`</details>` トークンを読み飛ばし（Web 版は一覧行から独自に折りたたみを組む）、`dist/index.md` は `expandDetails()` を通した文字列（h1 直下の案内行は外す）。コピーボタンはこの `index.md` を取りに行く（HTML には埋め込まない。AI が HTML の URL を読んだときに本文が重複しないように）

警告だけ出して普通の描画に落ちるもの（`bun run build:site` の出力に `警告:` が出る）:

| 前提 | 外れたときの見え方 |
|---|---|
| h2 が `基本情報 / 強み / 職務経歴 / 案件詳細 / 技術スタック` | その節の専用の見せ方（プロフィール型・枠・折りたたみ）が外れる |
| 基本情報に `- **現職**: …` と `GitHub: https://github.com/<user>` | 大きい表示にならない / アバターが出ない |
| 職務経歴の会社見出しが `名前（YYYY年M月〜YYYY年M月）` か `（…〜現在）`（半角のかっこと `-` でもよい） | 目次に年が出ない |
| 案件の h4 が定型 6 節（期間 / チーム体制 / 案件概要・担当業務 / 経験した技術 / 取り組み・貢献 / 開発環境） | 節が増減してもそのまま描く。開発環境の名前を変えるとチップにならない |
| OSS の一覧が `[名前](URL)（説明）` の行 | 普通の箇条書きに戻る |

## 見せ方の対応表（README → Web 版）

- h2 = 大節、h3 = 枠のタイトル帯（技術スタック）/ 会社（職務経歴）、`- **項目**` = 左バー付きの見出し、その子 = 字下げした箇条書き
- 技術スタックの分野の帯（h3）には Lucide の線画を付ける（`STACK_ICONS`。見出しの先頭の語で引く）。Web 版だけで README・PDF には入れない。分野を追加したら対応も追加する（ないとビルドで警告）
- 職務経歴の一覧行 = 折りたたみの見出し。同じ No. の案件詳細が中に入る（Web 版だけの合体。README は 2 節のまま）
- 一覧行の子行 `**役割**（技術）: 概要` は、役割・技術・概要の 3 つに分けて表示。この形でないとビルドが止まる（書き方は `.rulesync/rules/skillsheet-wording.md` の「職務経歴の一覧行」）
- バッククォートの名前 = チップ。対象は技術スタックの細目・案件の開発環境・職務経歴の行の技術部分だけ。それ以外の `code` は普通のインラインコード
- チップの間の `, ` `・` は表示しない（空白は残す。消すとダブルクリックの単語選択が隣のチップまで広がる）
- 目次: h2 と、職務経歴の会社 → 案件（No. バッジ + 案件名）。技術スタックは h2 だけ（分野まで出すと目次が長くなる）。案件を押すと折りたたみを開いて移動
- 現在位置: ヘッダーのすぐ下（+40px）の基準線を越えた最後の見出しだけを帯 + 左線で示す。親の節・会社には印を付けない（選択が 2 つに見える）。目次で押した項目がそのまま現在位置になる。押したリンクにはフォーカスを移さない（青枠が出るため）
- 日本語の改行: 本文は BudouX で文節の切れ目に `<wbr>` を入れ、`.bx { word-break: keep-all }` でそれ以外では折り返さない（Safari でも同じ位置で改行される）。BudouX が割りやすい複合助詞（`による` `として`）はつなぎ直し、数字と単位の間（`3 サービス`）は改行しないスペースにする
- ヘッダー: 「Markdown としてコピー」・Markdown（`index.md` を開く）・PDF・GitHub のボタンに線画（Markdown と GitHub は公式ロゴ）を付け、`title` で補足を出す。480px 以下は Markdown と GitHub をロゴだけにする（390px に収めるため）。README 冒頭の「同じ内容を 2 つの形式で公開」は Web 版には出さない（案内はヘッダーが担う）
- エンジニア歴の年数: 基本情報の `N 年目（YYYY年〜）` の数字を `data-career-from` 付きの span にし、ページを開いたときに `scripts/career.ts` の `careerYears` で計算し直す（関数は文字列でページに埋め込むので、外の変数を参照しない形に保つ）
- 印刷（Cmd+P）: `beforeprint` で案件をすべて開く。PDF ボタンは広い画面ではページ内ビューワー、狭い画面は新しいタブ
- 狭い画面（900px 未満）: 左端のハンバーガーで目次がスライド。ヘッダーは下スクロールで隠れ、上に戻すと出る

## 変えるときの決まりごと

- 見た目の案は `decision-page` スキルで比較 HTML を出してから決める（このリポジトリの CLAUDE.md の規則）。実装後は PC 1280px・スマホ 390px・ダーク（`page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }])`）で撮って確認する
- ファビコンは `assets/favicon.svg` が正。変えたら `bun run icons` で PNG（32px・ホーム画面用 180px）を作り直してコミットする（Pages の CI は Chromium がなく PNG を作れない）
- 色は `:root` の CSS 変数（`--accent` `--soft` `--muted` `--line` `--tag`）だけで決まる。アクセント色は線・帯・バッジ・現在位置に使い、文字には使わず、塗りのボタンだけは `--btn`（ダークの `--accent` は線用に明るく、白文字が沈むため #1f6feb）。印刷はテーマによらずライトの値に戻す（手動ダークのまま印刷すると白い紙に明るい文字が載る）
- README の書き方の規則は `.rulesync/rules/skillsheet-wording.md` が正。Web 版の都合で README の表現を変えない（表示側で吸収する）
- ユーザーが「push を控えて」と言ったセッションでは、コミットまでにして push しない（Actions が動くため）
