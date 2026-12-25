---
root: true
targets: ["*"]
description: "スキルシートリポジトリの前提"
---

# スキルシート

- `README.md` が正本。PDF（`*_高橋俊スキルシート.pdf`）は pre-commit フックが README の変更時に自動生成する。PDF を手で編集しない
- **README は 1 ファイルに保つ。案件ごとの分割はしない**。表記の不統一や案件間の形式のずれは全文を通して読んで初めて見つかる（「基点 / 起点」の混在、No.11 だけ節の形式が違う、`Mise` と `mise` の不統一はいずれも横断比較で見つけた）。案件が 20 件に増えても 2 万トークン程度で、必要な節だけ読むのは `grep` と `<details>` の区切りで足りる
- 案件詳細は `## N. 案件詳細` の下で 1 案件ずつ `<details>` に包む。GitHub で README を開いたときに 600 行超が展開されたまま並ぶのを避けるため。`<summary>` は `[No.N] 案件名（客先） — 役割（技術）`（職務経歴の一覧行と同じ情報）、その中に `### [No.N] 案件名（客先）` の見出しを残す。見出しを残すのは GitHub の目次（Outline）に案件を出すため。案件の中は `#### 期間` から始まる定型 6 節（期間 / チーム体制 / 案件概要・担当業務 / 経験した技術 / 取り組み・貢献 / 開発環境）。`</summary>` の直後には空行を入れる（ないと中の Markdown が解釈されない）。`<details>` と `<summary>` の間、`</details>` の前は空行なしで揃えている（なくても崩れない）
- 基本情報のエンジニア歴「N 年目（2017年〜）」は手で直さない。pre-commit（`scripts/update-career.ts`）が毎回今日の日付で計算し直し、変わったら README と PDF を更新して同じコミットに含める（4 月 1 日に 1 つ上がる）。Web 版は開いたときにページ内のスクリプトが同じ計算で表示し直す。計算は `scripts/career.ts` の 1 か所
- 見出しには番号を付ける。大節（`##`）は `## 1. 基本情報`、その下の小節（`###`）は `### 3.1 フリーランス（…）` `### 5.1 AI`。案件の見出し（`### [No.N]`）は独自の番号を持つので振らない。番号は pre-commit（`scripts/number-sections.ts`、計算は `scripts/section-numbers.ts` の 1 か所）が上から振り直すので、手で直さない。番号なしで書いても、書き間違えても、節を追加しても並べ替えても直る。GitHub の画面で直接直すなど pre-commit を通らない変更で番号がずれたときは、Web 版のビルドが警告する（GitHub Actions では注釈に出る）。Web 版は案件詳細を職務経歴に統合して節として出さないので、表示する節だけで振り直す（`scripts/build-site.ts`。README と Web 版で技術スタックの番号が 1 つ違う）。節の id には番号を含めない（並びが変わってもリンクが切れないように）
- 折りたたみを展開した Markdown は `scripts/expand-details.ts` が作る。PDF 生成（`<details>` のままだと Chromium が閉じた状態で描画して内容が消える）と、Web 版の「Markdown としてコピー」と `index.md`（コピー先や AI に HTML タグを持ち込まない）の両方がこれを通す
- Web 版は展開済みの Markdown を `index.md` としても配信する（https://sugurutakahashi-1234.github.io/skills-sheet/index.md。ページの URL + `.md`）。AI に URL で渡して読ませるためのもので、ヘッダーの「Markdown」ボタンがここを開く。コピーボタンもこのファイルを取りに行く（HTML には埋め込まない）。h1 直下の「2 つの形式で公開」の案内行と紹介動画の行（GitHub の添付の URL だけの行）は外してある。HTML の URL を渡された AI にも見つかるよう、head の `<link rel="alternate" type="text/markdown">` とルートの `llms.txt` からも指す。`<title>` と description / og は基本情報の氏名・現職から組み立てる
- 紹介動画（`.tmp/videos/` で作った 45 秒の動画）は 4 か所に出す。Web 版は `assets/video/intro.mp4` と `intro-poster.jpg`（サムネ）を h1 の下・基本情報の上に幅 640px で置き、共有したときの画像（og:image・大きいカード）もそのサムネにする。README は案内行の括弧に「45 秒の紹介動画つき」と書き、その下に GitHub の画面で添付した動画の URL を 1 行置く（GitHub でだけ再生ボタン付きで出る。リポジトリの mp4 を相対パスで書いてもリンクになるだけ）。GitHub の動画にはサムネを指定できず最初のコマが最初の画像になるので、README には最初の 1 コマ（1/60 秒）をサムネにした動画を添付する（音も 1 コマ遅らせる）。添付の URL の行は `expandDetails()` が外すので、PDF・`index.md`・コピーには出ない。GitHub のプロフィール README（sugurutakahashi-1234/sugurutakahashi-1234）にも同じ添付の URL をタイピング表示の直下に置いている（添付は公開リポジトリのものなら別のリポジトリの Markdown でも再生される）。動画を差し替えたら、この 4 か所（`assets/video/`・README の添付 URL・案内行の秒数・プロフィール README の URL）を合わせる
- Web 版（https://sugurutakahashi-1234.github.io/skills-sheet/）は `scripts/build-site.ts` が README から `dist/` に生成し、`.github/workflows/pages.yml` が `main` への push で GitHub Pages に配信する。`dist/` はコミットしない。ローカルで確認するときは `bun run build:site` を実行して `dist/index.html` を開く
- README の本文を変えたら pre-commit の textlint（`@textlint-ja/preset-ai-writing`）を通す。誇張表現や内容のない強調は指摘に従って直す
- 表記のルール（`Mise`→`mise`、`スクラムマスター`→`Scrum Master` など）は `prh.yml` に書く。textlint-rule-prh が pre-commit で検査するので、通読で見つけた表記ゆれは直すだけでなくここに追加して、次から機械で止める
- 「太字 + コロン + 箇条書き」の様式はスキルシートとして意図したもの。textlint の該当検査（list-formatting / emphasis-patterns）と、「適切な」のような一般語まで指摘する tech-writing-guideline は `.textlintrc.json` で無効化してあり、文章らしく書き直す対象ではない
- 実績は役割・規模・数値で書く。「一気通貫」「単独で」のような同じ強調語を繰り返さない
- 「ここを直しませんか」と提案するときは、行数や規模にかかわらず必ず適用前に HTML を出して承認を得る。現状と提案を並べ、その行がどの節・どの項目にあるか（前後の兄弟行）も一緒に見せる。作り方は `decision-page` スキルに従う（現状を最初に置き、差分を色で示し、実際の描画幅で並べる）。ユーザーが具体的に指示した変更・誤字や記法の修正・1 行に収めるための幅の調整は、そのまま適用してよい
- 製品名・サービス名は略さない（`Firebase Authentication` を `Firebase Auth` にしない）。1 行に収めるために名前を削るのではなく、他の語を削るか、その行は複数行を許容する
- 一覧の箇条書きは 1 行に収める。`bun run check:width` が実際の描画幅で計測し、数文字はみ出しているだけの行を報告する（既定の本文幅 730px は GitHub 表示の実測値）。報告された行は語を削って 1 行にする。段落として複数行になる行は対象外
- README に書く前の候補は `bun run check:width --text "候補" --text "別の候補"` で測る。一時ファイルを作らない。深さは `--depth`（既定 2 = `  - ` の説明行、1 = `- ` の項目行）
- 案を出す段階では毎回測らず、文字数で足切りする。使える幅は深さ 2 が 666px・深さ 1 が 698px で、文字幅は全角 16px・半角英数 8.7px・半角スペース 2.8px（42 行の実測から算出、平均誤差 3.9px）。バッククォートで囲んだ名前は等幅フォントで描かれ、1 文字 8.2px に左右の余白 11px が付く（`Swift` で約 52px。普通の文字として数えると狭く見積もる）。全角だけなら 41 文字が上限。半角英数は全角の 0.55 倍あり「2 文字で全角 1 文字」と丸めると溢れを見逃すので、英数が多い行は測る。確定した案は適用後に `bun run check:width` で確認する
- 動画（モーショングラフィックス）は `video-motion`（進め方と道具）と `skillsheet-video`（この題材の決め・作業場所・現在地）のスキルと HyperFrames で作る。題材は README で、README に無い数字・期間・社名・成果は足さない。HyperFrames のスキルは rulesync で取り、`npx hyperframes` 自身の更新は mise の `HYPERFRAMES_SKIP_SKILLS` で止めてある
- セッション開始時に rulesync の遅れの通知が出て上げるときは `GITHUB_TOKEN=$(gh auth token) bunx rulesync install --update && bunx rulesync generate` を使う。HyperFrames はファイル数が多く、トークンなしでは GitHub の回数制限で途中で止まる
- このリポジトリは公開なので、自分の共有ルール・スキル（`decision-page`・`video-motion`・`skill-layering` と、言語・git のルール）は取り込まない。動画を作るときはローカルの配布元の `~/git/harness-ai-rules/skills/video-motion/SKILL.md` を読み、他はグローバルの設定を使う。`rulesync.jsonc` に追加してよいのは、元から公開されている外部のスキルだけ（コピーをコミットすると公開されるため）
- `CLAUDE.md` / `AGENTS.md` / `.claude/skills` / `.agents/skills` は `.rulesync/` からの生成物。編集するのは `.rulesync/` と `rulesync.jsonc`
- `git add` / `git commit` / `git push`（`main` への直接 push を含む）は確認を取らずに実行してよい。コミットの分け方や粒度の判断も任せる。このリポジトリでは、グローバル設定と `git-safety` の「明示的な指示があるまで実行しない」よりこの行を優先する
- ただし `git push --force` / `git reset --hard` / `git branch -D` など `git-safety` が挙げる破壊的操作は対象外で、従来どおり指示を待つ
