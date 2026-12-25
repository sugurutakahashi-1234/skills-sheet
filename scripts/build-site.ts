#!/usr/bin/env bun
/**
 * README.md から GitHub Pages 用の静的サイトを dist/ に生成する。
 * 使い方: bun run build:site
 *
 * README の文章は加工しない。marked.lexer のトークンを、見出しの規約
 * （h2 = 大節 / h3 = グループ / h4 = 案件内の定型節 / `- **項目**` = 細目）に従って部品へ配置するだけ。
 * - 左に目次（h2 / h3）。現在位置を強調し、狭い画面ではボタンで開閉
 * - 基本情報はプロフィール型（外部リンクの GitHub からアバターを引く）。強み・技術スタックは節ごとの枠
 * - 技術スタック・案件の開発環境・職務経歴の行では、バッククォートで囲んだ名前（<code>）をタグ表示
 * - 職務経歴の一覧行と案件詳細は `[No.N]` で突き合わせ、一覧行を <details> の見出しにして詳細を中に入れる（Web 版だけの合体）
 * - 印刷時は案件詳細をすべて開く。右上に「Markdown としてコピー」「Markdown」「PDF」「GitHub」。PDF は広い画面ではページ内のビューワーで開く
 * - 同じ内容を展開済みの Markdown として dist/index.md にも書き出す（ページの URL + .md。AI に URL で渡して読ませるため）。
 *   コピーボタンが渡すのと同じ文字列。HTML の URL を渡された AI が index.md を見つけられるよう、head の
 *   <link rel="alternate" type="text/markdown"> と、ルートの llms.txt（llmstxt.org の慣習）からも指す
 * - <title> と description / og は基本情報の氏名・現職から組み立てる（タブやリンクのプレビューで誰の文書か分かるように）
 */
import { $, Glob } from "bun";
import { existsSync } from "node:fs";
import { HTMLProcessingParser, jaModel } from "budoux";
import { Cloud, Copy, FileText, MonitorSmartphone, Server, ShieldCheck, Sparkles, SquareTerminal } from "lucide-static";
import { parseHTML } from "linkedom";
import { marked, type Token, type Tokens } from "marked";
import { siGithub, siMarkdown, siQiita, siX, siZenn, type SimpleIcon } from "simple-icons";
import { CAREER_RE, careerYears } from "./career";
import { renumber } from "./section-numbers";
import { expandDetails } from "./expand-details";

const SOURCE = "README.md";
const OUT_DIR = "dist";
const REPO_URL = "https://github.com/sugurutakahashi-1234/skills-sheet";
const PDF_GLOB = "*_高橋俊スキルシート.pdf";
/** 展開済み Markdown の配信先。ページ（index.html）の URL に .md を足した形 */
const MD_NAME = "index.md";
/** 配信先の URL（canonical・og:url・llms.txt のリンクに使う）。末尾のスラッシュ込み */
const SITE_URL = "https://sugurutakahashi-1234.github.io/skills-sheet/";
/** 職務経歴の所属見出しの期間。半角 `(2021年7月 - 現在)` と全角 `（2021年7月〜現在）` の両方を受ける */
const PERIOD_RE = /^(.*?)\s*[（(](\d{4})年\d+月\s*[-–—〜～]\s*(?:(\d{4})年\d+月|(現在))[）)]$/;

const md = await Bun.file(SOURCE).text();
// README の案件詳細は <details> で畳んである（GitHub で開いたときの長さを抑えるため）。
// Web 版は職務経歴の一覧行から自前で <details> を組み立てるので、折りたたみを展開してから解析する。
// タグを残したまま marked に渡すと、リストの直後に置いた </details> がリストアイテムの中身として
// 取り込まれ、閉じタグが本文の途中に出力されて以降のレイアウトが崩れる。
const expanded = expandDetails(md);
const tokens = marked.lexer(expanded);

// ---- 描画の小道具 ----------------------------------------------------------

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inline = (src: string) => marked.parseInline(src, { async: false }) as string;
const block = (ts: Token[]) => (ts.length ? marked.parser(ts) : "");
/** 見出しの先頭の番号（`1. ` `5.1 `）を外す。README の番号は pre-commit が振り、Web 版は表示する節で振り直す */
const stripNo = (text: string) => text.replace(/^\d+(?:\.\d+)*\.?\s+/, "");
const idOf = (text: string) => text.replace(/\s+/g, "-").replace(/[^\p{L}\p{N}\-_.]/gu, "");
const isHeading = (t: Token, depth: number): t is Tokens.Heading => t.type === "heading" && (t as Tokens.Heading).depth === depth;

/** `- **項目**（: 補足）` 形式の箇条書きなら、太字の項目名と残りの文と子要素に分ける */
function splitBoldItem(item: Tokens.ListItem): { label: string; rest: string; children: Token[] } | null {
  const [first, ...children] = item.tokens;
  if (!first || (first.type !== "text" && first.type !== "paragraph")) return null;
  const inl = (first as Tokens.Text).tokens ?? [];
  if (inl[0]?.type !== "strong") return null;
  const rest = inl.slice(1).map((t) => t.raw).join("").replace(/^[:：]\s*/, "").trim();
  return { label: (inl[0] as Tokens.Strong).text, rest, children };
}

/**
 * タグ表示。README でバッククォートで囲んだ名前（<code>）をチップにする。
 * 対象は技術スタックの細目・案件の開発環境・職務経歴の行の技術部分だけで、文中のバッククォートは普通のコード表示のまま。
 * 隣り合うチップの間の区切り（", " "・"）は落とし、行頭の `ラベル:` は薄い色にする。
 */
function tagify(html: string): string {
  // 区切りを空白にするのは、ダブルクリックの単語選択が隣のチップまで広がらないようにするため
  return html
    .replace(/<\/code>(?:, |・)<code>/g, "</code> <code>")
    .replace(/<li>([^<]{1,40}?:)\s*(?=<code>)/g, '<li><span class="tl">$1</span>');
}

/** 子要素を描く。tags なら <code> をチップにする */
const children = (ts: Token[], tags: boolean) => (tags ? `<div class="tags">${tagify(block(ts))}</div>` : block(ts));

/**
 * `[名前](URL)（説明）` の行が並ぶ一覧（OSS の自作ツールなど）は、説明を薄い色にした箇条書きにする。
 * 形が合わない行（配布の説明など）は箇条書きの外の注記にまとめる。
 */
function linkList(list: Tokens.List): string | null {
  const rows: string[] = [];
  const notes: string[] = [];
  for (const item of list.items) {
    const text = (item.tokens[0] as Tokens.Text).text;
    const m = text.match(/^\[([^\]]+)\]\(([^)]+)\)（(.+)）$/);
    if (m) rows.push(`<li><a href="${esc(m[2])}">${inline(m[1])}</a><span class="d">（${inline(m[3])}）</span></li>`);
    else notes.push(`<p class="note">${inline(text)}</p>`);
  }
  if (rows.length < 2) return null;
  return `<div class="items"><div class="item"><ul class="link-rows">${rows.join("")}</ul>${notes.join("")}</div></div>`;
}

/** 箇条書きを「太字の項目 = 左バー付きの見出し + 字下げした子」に並べる。太字でない項目が混ざる一覧はそのまま置く */
function items(list: Tokens.List, tags = false): string {
  const parts = list.items.map(splitBoldItem);
  if (parts.some((p) => p === null)) return linkList(list) ?? `<div class="items"><div class="item">${block([list])}</div></div>`;
  return `<div class="items">${parts
    .map((p) => {
      const { label, rest, children: kids } = p!;
      const head = `<h4 class="item-title">${inline(label)}${rest ? `<span class="item-rest">${inline(rest)}</span>` : ""}</h4>`;
      return `<div class="item">${head}${children(kids, tags)}</div>`;
    })
    .join("")}</div>`;
}

/** 節（h3 があればその帯付き）を 1 枚の枠にまとめる */
const group = (body: string, heading?: Tokens.Heading, icon = "", label?: string) =>
  `<div class="group"${heading ? ` id="${idOf(stripNo(heading.text))}"` : ""}>${heading ? `<h3>${icon}${label ?? inline(heading.text)}</h3>` : ""}${body}</div>`;

// ---- 見出しでトークンを区切る ---------------------------------------------

type Group = { heading: Tokens.Heading; body: Token[] };
/** name は見出しから番号（`1. `）を外した節の名前。節の見分けと id に使い、番号は Web 版で振り直す */
type Section = Group & { subs: Group[]; name: string };

function groupBy(ts: Token[], depth: number): { lead: Token[]; groups: Group[] } {
  const lead: Token[] = [];
  const groups: Group[] = [];
  for (const t of ts) {
    if (isHeading(t, depth)) groups.push({ heading: t, body: [] });
    else if (groups.length) groups.at(-1)!.body.push(t);
    else lead.push(t);
  }
  return { lead, groups };
}

const titleToken = tokens.find((t) => isHeading(t, 1)) as Tokens.Heading | undefined;
const title = titleToken?.text ?? "スキルシート";
// h1 直下の冒頭文（「同じ内容を 2 つの形式で公開 — Markdown ・ Web」）は GitHub で読む人向けの案内なので Web 版には出さない。
// 別の形式への案内はヘッダーの PDF / GitHub ボタンが担う（Web へのリンクは Web 版では自分自身を指してしまう）
const { groups: h2Groups } = groupBy(tokens.filter((t) => t !== titleToken), 2);
const sections: Section[] = h2Groups.map((g) => {
  const { lead, groups } = groupBy(g.body, 3);
  return { heading: g.heading, name: stripNo(g.heading.text), body: lead, subs: groups };
});

// ---- 節ごとの描画 ------------------------------------------------------------

const CASE_RE = /^\[No\.(\d+)\]\s*(.*)$/;

/** 案件見出し `[No.N] 案件名 - 役割（技術）` を分解する */
function parseCaseHeading(text: string) {
  const m = text.match(CASE_RE);
  const no = m?.[1] ?? "";
  const [name, ...roleParts] = (m?.[2] ?? text).split(" - ");
  return { no, name: name.trim(), role: roleParts.join(" - ").trim() };
}

/**
 * 外部リンクのチップに付ける公式ロゴ（Simple Icons）。URL のホストで引く。
 * 黒いロゴ（GitHub・X）は文字色に合わせ、ダークモードで背景に沈まないようにする。
 */
const LINK_ICONS: [RegExp, SimpleIcon, boolean][] = [
  [/^https:\/\/github\.com\//, siGithub, false],
  [/^https:\/\/(x|twitter)\.com\//, siX, false],
  [/^https:\/\/qiita\.com\//, siQiita, true],
  [/^https:\/\/zenn\.dev\//, siZenn, true],
];
function linkIcon(url: string) {
  const hit = LINK_ICONS.find(([re]) => re.test(url));
  if (!hit) return "";
  const [, icon, brand] = hit;
  return `<svg class="chip-icon" viewBox="0 0 24 24" aria-hidden="true" fill="${brand ? `#${icon.hex}` : "currentColor"}"><path d="${icon.path}"/></svg>`;
}

/** ヘッダーのボタンに付ける線画（Lucide）。文字の前に置き、何のボタンかを文字より先に伝える */
const btnIcon = (svg: string) =>
  svg.replace(/\s+/g, " ").replace(/ class="[^"]*"/, ' class="btn-i"').replace(/ width="24" height="24"/, "").replace("<svg", '<svg aria-hidden="true"').trim();

/**
 * 基本情報: `- **項目**: 値` の一覧をプロフィール型に配置する。
 * 「氏名」を一番上に大きく、その下に「現職」、子の箇条書きを持つ項目（外部リンク）はチップ、残りは横並びの事実。
 * 外部リンクに GitHub があればアバター（https://github.com/<user>.png）を左に置く。
 */
function renderBasic(sec: Section) {
  const list = sec.body.find((t): t is Tokens.List => t.type === "list");
  if (!list) return group(`<div class="items"><div class="item">${block(sec.body)}</div></div>`);
  let name = "";
  let position = "";
  const facts: string[] = [];
  const chips: string[] = [];
  let avatar = "";
  for (const item of list.items) {
    const p = splitBoldItem(item);
    if (!p) { facts.push(inline((item.tokens[0] as Tokens.Text).text)); continue; }
    const sub = p.children.find((t): t is Tokens.List => t.type === "list");
    if (sub) {
      for (const link of sub.items) {
        // `GitHub: https://…` → 名前をチップに、URL をリンク先に
        const text = (link.tokens[0] as Tokens.Text).text;
        const m = text.match(/^(.+?):\s*(\S+)$/);
        if (!m) { chips.push(`<span class="chip">${inline(text)}</span>`); continue; }
        chips.push(`<a class="chip" href="${esc(m[2])}">${linkIcon(m[2])}${inline(m[1])}</a>`);
        const gh = m[2].match(/^https:\/\/github\.com\/([^/?#]+)\/?$/);
        if (gh) avatar = `https://github.com/${gh[1]}.png?size=160`;
      }
    } else if (p.label === "氏名") {
      name = inline(p.rest);
    } else if (p.label === "現職") {
      position = inline(p.rest);
    } else {
      // エンジニア歴の年数は、ページを開いたときにスクリプトが今日の日付で計算し直す（README の値は最後にコミットした時点のもの）
      const value = inline(p.rest).replace(CAREER_RE, (_, n, from) => `<span data-career-from="${from}">${n}</span> 年目（${from}年〜）`);
      facts.push(`<span><b>${inline(p.label)}</b>${value}</span>`);
    }
  }
  return `<div class="group profile">${avatar ? `<img class="avatar" src="${avatar}" alt="" width="80" height="80">` : ""}<div class="profile-main">${name ? `<div class="name">${name}</div>` : ""}${position ? `<div class="position">${position}</div>` : ""}<div class="facts">${facts.join("")}</div>${chips.length ? `<div class="chips">${chips.join("")}</div>` : ""}</div></div>`;
}

/**
 * 技術スタックの分野の帯に付ける線画（Lucide）。分野を探すときの目印で、Web 版だけ（README・PDF には入れない）。
 * 見出しの先頭の語で引く。対応が無い分野はアイコン無しで描き、ビルドで警告する。
 */
const STACK_ICONS: [string, string][] = [
  ["AI", Sparkles],
  ["フロントエンド", MonitorSmartphone],
  ["バックエンド", Server],
  ["クラウド", Cloud],
  ["品質", ShieldCheck],
  ["OSS", SquareTerminal],
];
const stackIcon = (heading: string) => {
  const svg = STACK_ICONS.find(([key]) => heading.startsWith(key))?.[1];
  return svg ? svg.replace(/\s+/g, " ").replace(/ class="[^"]*"/, ' class="group-icon"').replace(/ width="24" height="24"/, "").replace("<svg", '<svg aria-hidden="true"').trim() : "";
};

/** 強み（h3 なし）は h2 直下を 1 枠、技術スタックは h3 ごとに 1 枠 */
function renderGroups(sec: Section) {
  const tags = sec.name === "技術スタック";
  const lists = (ts: Token[]) => ts.map((t) => (t.type === "list" ? items(t as Tokens.List, tags) : block([t]))).join("");
  const hasBody = sec.body.some((t) => t.type !== "space");
  return (hasBody ? group(lists(sec.body)) : "") + sec.subs.map((s) => group(lists(s.body), s.heading, tags ? stackIcon(stripNo(s.heading.text)) : "", subNumbered(sec, s))).join("");
}

/** 案件詳細の本文と見出しを No. で引けるようにする（本文は h4 の定型節ごとに <section>） */
const caseBodies = new Map<string, string>();
const caseNames = new Map<string, string>();
for (const s of sections.find((sec) => sec.name === "案件詳細")?.subs ?? []) {
  const { no, name } = parseCaseHeading(s.heading.text);
  caseNames.set(no, name);
  const { lead, groups } = groupBy(s.body, 4);
  caseBodies.set(
    no,
    block(lead) +
      groups
        .map((g) => `<section class="sub"><h4>${inline(g.heading.text)}</h4>${children(g.body, g.heading.text === "開発環境")}</section>`)
        .join(""),
  );
}

/** 職務経歴: 所属ごとの一覧行を <details> にし、同じ No. の案件詳細を中に入れる */
function renderCareer(sec: Section) {
  const rows = (list: Tokens.List) =>
    list.items
      .map((item) => {
        const [first, ...children] = item.tokens;
        const text = (first as Tokens.Text).text;
        const { no, name } = parseCaseHeading(text);
        const body = caseBodies.get(no);
        if (!body) throw new Error(`職務経歴の [No.${no}] に対応する案件詳細がありません`);
        // 一覧行と案件詳細の見出しは同じ「案件名（客先）」にする規約。リンク記法だけは見出し側に無い
        const plainName = name.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
        if (plainName !== caseNames.get(no)) {
          throw new Error(`[No.${no}] の案件名が一覧と詳細で違います: "${plainName}" / "${caseNames.get(no)}"`);
        }
        const sub = children.find((t): t is Tokens.List => t.type === "list");
        // 子行 `**役割**（技術）: 概要` を 3 つに分けて表示する（文章は原文のまま）。役割はピル、技術と概要は薄い色
        let meta = "";
        if (sub) {
          const line = (sub.items[0].tokens[0] as Tokens.Text).text;
          const m = line.match(/^\*\*(.+?)\*\*（(.+?)）: (.+)$/);
          if (!m) throw new Error(`[No.${no}] の一覧行の子行が「**役割**（技術）: 概要」の形ではありません: "${line}"`);
          meta = [["r", m[1]], ["t", m[2]], ["s", m[3]]].map(([c, v]) => `<span class="${c}">${inline(v)}</span>`).join("");
        }
        return `<details class="case" id="no-${no}"><summary><span class="row-no">No.${no}</span><span class="row-main"><span class="row-name">${inline(name)}</span><span class="row-meta">${meta}</span></span></summary><div class="case-body">${body}</div></details>`;
      })
      .join("");
  return (
    block(sec.body) +
    sec.subs
      .map(
        (s) =>
          `<h3 id="${idOf(stripNo(s.heading.text))}">${subNumbered(sec, s)}</h3>` +
          s.body.map((t) => (t.type === "list" ? rows(t as Tokens.List) : block([t]))).join(""),
      )
      .join("")
  );
}

const RENDERERS: Record<string, (sec: Section) => string> = {
  基本情報: renderBasic,
  強み: renderGroups,
  技術スタック: renderGroups,
  職務経歴: renderCareer,
};

// 案件詳細は職務経歴の行に合体させるので、節としては出さない
const visibleSections = sections.filter((sec) => sec.name !== "案件詳細");
// README の番号は案件詳細も数えているので、そのままだと Web 版では番号が飛ぶ。表示する節だけで 1 から振り直す
const numbered = (sec: Section) => `${visibleSections.indexOf(sec) + 1}. ${inline(sec.name)}`;
/** 小節の番号（Web 版では「4.1」）。案件の見出し（[No.N]）は独自の番号を持つので振らない */
const isCase = (g: Group) => stripNo(g.heading.text).startsWith("[No.");
const subNo = (sec: Section, s: Group) => (isCase(s) ? "" : `${visibleSections.indexOf(sec) + 1}.${sec.subs.filter((g) => !isCase(g)).indexOf(s) + 1}`);
const subNumbered = (sec: Section, s: Group) => (isCase(s) ? inline(s.heading.text) : `${subNo(sec, s)} ${inline(stripNo(s.heading.text))}`);

/**
 * 日本語の改行位置を文節の切れ目に寄せる（BudouX）。切れ目に <wbr> を入れ、`.bx` の word-break: keep-all で
 * それ以外の位置では折り返さないようにする。ブラウザの対応（word-break: auto-phrase は Chrome だけ）に頼らず、
 * Safari・Firefox でも同じ位置で改行される。<wbr> は文字ではないので、本文をコピーしても混ざらない。
 */
function phraseBreaks(html: string) {
  const { document } = parseHTML(`<!doctype html><html><body><div id="root">${html}</div></body></html>`);
  const root = document.getElementById("root")!;
  new HTMLProcessingParser(jaModel, { separator: document.createElement("wbr"), className: "bx" }).applyToElement(root);
  // BudouX は「Terraform による」「CTO として」のように英字と空白の直後の複合助詞を割りやすいので、つなぎ直す
  // 「か月」「とどまらず」も語の途中で割る（budoux 0.11.0 で確認）ので、同じくつなぎ直す
  // 「3 サービス」「1,000 名」の数字と単位の間では折り返さない（README の半角スペースを改行しないスペースにする）
  return root.innerHTML
    .replace(/([にと])<wbr>(?=よる|より|よっ|して|する|した|おけ|つい|とっ)/g, "$1")
    .replace(/か<wbr>月/g, "か月")
    .replace(/と<wbr>どまらず/g, "<wbr>とどまらず")
    .replace(/(\d) (?=[\u3040-\u30ff\u4e00-\u9fff])/g, "$1\u00a0");
}

const mainHtml = visibleSections
  .map((sec) => {
    const render = RENDERERS[sec.name] ?? ((s: Section) => block(s.body) + s.subs.map((g) => block([g.heading, ...g.body])).join(""));
    // id は番号を含めない（節の並びが変わってもリンクが切れないように）
    return `<section class="sec" id="${idOf(sec.name)}"><h2>${numbered(sec)}</h2>${render(sec)}</section>`;
  })
  .join("");

// 目次: h2 と h3。技術スタックは h2 だけ（分野の見出しまで出すと目次が長くなる）、職務経歴は 会社 → 案件（No. + 案件名。客先の括弧は省く）の 2 段
const TOC_H2_ONLY = new Set(["技術スタック"]);
const casesOf = (g: Group) =>
  g.body
    .filter((t): t is Tokens.List => t.type === "list")
    .flatMap((l) => l.items.map((i) => parseCaseHeading((i.tokens[0] as Tokens.Text).text)))
    // 目次の中はリンクにできない（<a> の入れ子になる）ので、リンク記法と客先の括弧を外す
    .map(({ no, name }) => {
      const label = name.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/（.*）$/, "");
      return `<li><a href="#no-${no}" title="${esc(label)}"><span class="k">No.${no}</span><span>${esc(label)}</span></a></li>`;
    })
    .join("");
const tocHtml = `<ol class="toc">${visibleSections
  .map((sec) => {
    const subs = (TOC_H2_ONLY.has(sec.name) ? [] : sec.subs)
      .map((s) => {
        const cases = sec.name === "職務経歴" ? casesOf(s) : "";
        // 職務経歴の会社名は「名前 + 年だけの期間」で 1 行に収める（全文は title に）
        const name = stripNo(s.heading.text);
        const m = cases ? name.match(PERIOD_RE) : null;
        const label = m ? `${subNo(sec, s)} ${inline(m[1])}<span class="years">${m[2]}年 - ${m[3] ? `${m[3]}年` : m[4]}</span>` : subNumbered(sec, s);
        return `<li><a href="#${idOf(name)}" title="${esc(name)}">${label}</a>${cases ? `<ol>${cases}</ol>` : ""}</li>`;
      })
      .join("");
    return `<li><a href="#${idOf(sec.name)}">${numbered(sec)}</a>${subs ? `<ol>${subs}</ol>` : ""}</li>`;
  })
  .join("")}</ol>`;

const caseCount = caseBodies.size;

// ---- 前提が崩れていないかの確認（止めずに警告。認識できない部分は普通の Markdown として描かれる） ----
const warnings: string[] = [];
for (const s of sections.find((sec) => sec.name === "技術スタック")?.subs ?? []) {
  if (!stackIcon(stripNo(s.heading.text))) warnings.push(`技術スタックの「${s.heading.text}」にアイコンの対応が無い（STACK_ICONS に足す）`);
}
for (const name of ["基本情報", "強み", "技術スタック", "職務経歴", "案件詳細"]) {
  if (!sections.some((sec) => sec.name === name)) warnings.push(`h2「${name}」が無い。この節の専用の見せ方が外れる`);
}
for (const s of sections.find((sec) => sec.name === "案件詳細")?.subs ?? []) {
  const h4 = s.body.filter((t) => isHeading(t, 4)).map((t) => (t as Tokens.Heading).text);
  const expected = ["期間", "チーム体制", "案件概要・担当業務", "経験した技術", "取り組み・貢献", "開発環境"];
  if (h4.join("/") !== expected.join("/")) warnings.push(`${s.heading.text}: h4 が定型 6 節と違う（${h4.join(" / ")}）`);
}
for (const s of sections.find((sec) => sec.name === "職務経歴")?.subs ?? []) {
  if (!PERIOD_RE.test(stripNo(s.heading.text))) warnings.push(`職務経歴「${s.heading.text}」: 期間が （YYYY年M月〜YYYY年M月|現在） の形でないので目次に年が出ない`);
}
// 番号は pre-commit が振るが、GitHub の画面で直接直したときなどは振り直されない。Web 版は自分で振り直すので崩れないが、README と PDF はずれる
if (renumber(md) !== md) warnings.push("README の見出し番号がずれている（手元で bun scripts/number-sections.ts を実行してコミットすると直る）");
if (!/^- \*\*現職\*\*/m.test(md)) warnings.push("基本情報に **現職** が無いので大きい表示にならない");
if (!/^  - GitHub: https:\/\/github\.com\/[^/\s]+\/?$/m.test(md)) warnings.push("外部リンクに GitHub のプロフィール URL が無いのでアバターが出ない");
// GitHub Actions では注釈にも出し、ビルドの画面で気づけるようにする
for (const w of warnings) console.warn(process.env.GITHUB_ACTIONS ? `::warning::${w}` : `警告: ${w}`);
const pdfName = [...new Glob(PDF_GLOB).scanSync(".")][0];
if (!pdfName) throw new Error(`PDF が見つかりません: ${PDF_GLOB}`);

// 配信する Markdown（index.md。コピーボタンもこれを取りに行く）。折りたたみは展開済み（コピー先に <details> の HTML タグを持ち込まないため）。
// h1 直下の「2 つの形式で公開」の案内行と紹介動画の行は GitHub で読む人向けなので外す（チャットに貼る人や AI には要らない）。
// HTML には埋め込まない。埋め込むと AI が HTML の URL を読んだときに本文が 2 回入り、ページも 2 割重くなる
const publishedMd = expanded.replace(/^(# [^\n]*\n\n)[\s\S]*?(?=^## )/m, "$1");

// ---- ページの題名と説明（基本情報から） ---------------------------------------
// README の h1 は「スキルシート」だけなので、<title> と description には氏名と現職を足す。
// リンク記法 [名前](URL) は名前だけにする（description はプレーンテキスト）
const plain = (src: string) => src.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();
const personName = plain(md.match(/^- \*\*氏名\*\*:\s*(.+)$/m)?.[1] ?? "");
const position = plain(md.match(/^- \*\*現職\*\*:\s*(.+)$/m)?.[1] ?? "");
const githubUser = md.match(/^\s*- GitHub:\s*https:\/\/github\.com\/([^/?#\s]+)\/?$/m)?.[1];
if (!personName) warnings.push("基本情報に `- **氏名**:` が無い（<title> と description に氏名を出せない）");
const pageTitle = personName ? `${personName} ${title}` : title;
const sectionNames = sections.map((s) => s.name).join("・");
const description = `${personName}${position ? `（${position}）` : ""}の${title}。${sectionNames}。`;
// 紹介動画（assets/video/）。あれば h1 の下・基本情報の上に置き、共有したときの絵もそのサムネにする（本人が選んだ P3・O1）。
// 長さは README の案内の「N 秒の紹介動画」から取る（README が正本）。開いただけでは読み込まず（preload=none）、音は再生を押したときだけ鳴る
const VIDEO = "assets/video/intro.mp4";
const POSTER = "assets/video/intro-poster.jpg";
const hasVideo = existsSync(VIDEO) && existsSync(POSTER);
const videoSeconds = md.match(/(\d+) 秒の紹介動画/)?.[1];
const videoLabel = videoSeconds ? `${videoSeconds} 秒の紹介動画` : "紹介動画";
const videoHtml = hasVideo
  ? `<figure class="intro-video" id="video"><video controls preload="none" playsinline poster="intro-poster.jpg" src="intro.mp4" aria-label="${esc(videoLabel)}"></video><figcaption>${esc(videoLabel)}</figcaption></figure>`
  : "";
const ogImage = hasVideo ? `${SITE_URL}intro-poster.jpg` : githubUser ? `https://github.com/${githubUser}.png?size=400` : "";

// AI 向けの入口（llmstxt.org の形式）: 題名・1 行の説明・全文へのリンク
const llmsTxt = `# ${pageTitle}

> ${description}

- [Markdown 全文](${SITE_URL}${MD_NAME}): ${sectionNames}の全文。折りたたみを展開した Markdown
- [GitHub 原本](${REPO_URL}): README.md
- [PDF](${SITE_URL}${encodeURI(pdfName)})
`;

const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(pageTitle)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${SITE_URL}">
<link rel="alternate" type="text/markdown" href="${MD_NAME}" title="Markdown">
<meta property="og:type" content="profile">
<meta property="og:title" content="${esc(pageTitle)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${SITE_URL}">
<meta property="og:locale" content="ja_JP">${ogImage ? `
<meta property="og:image" content="${ogImage}">${hasVideo ? `
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="720">` : ""}
<meta name="twitter:card" content="${hasVideo ? "summary_large_image" : "summary"}">` : ""}
<link rel="icon" href="favicon-32.png" sizes="32x32">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<style>
:root {
  color-scheme: light dark;
  /* 文字は本文色 / グレーだけ。アクセント色は線・帯・バッジ・現在位置に使い、文字には使わない */
  --bg: #ffffff; --fg: #1f2328; --muted: #424a53; --line: #d0d7de; --soft: #e8f0fe;
  --accent: #2563eb; --btn: #2563eb; --link: #1d4ed8; --tag: #f6f8fa; --role-fg: #1d4ed8; --role-line: #60a5fa;
  --card: #ffffff; --h: #1f2328;
  --header-h: 52px;
}
/* ダーク: OS の設定（手動で light にしていない場合）か、ヘッダーで dark を選んだとき */
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) { --bg: #0f1318; --card: #161b22; --fg: #c9d1d9; --h: #e2e8f0; --muted: #8b949e; --line: #2a3139; --soft: #1c2733; --accent: #4c8dff; --btn: #1f6feb; --link: #7cb3ff; --tag: #1f252d; --role-fg: #a8c8ff; --role-line: #3b5a8a; }
}
:root[data-theme="dark"] { --bg: #0f1318; --card: #161b22; --fg: #c9d1d9; --h: #e2e8f0; --muted: #8b949e; --line: #2a3139; --soft: #1c2733; --accent: #4c8dff; --btn: #1f6feb; --link: #7cb3ff; --tag: #1f252d; --role-fg: #a8c8ff; --role-line: #3b5a8a; }
* { box-sizing: border-box; }
/* scroll-behavior: smooth は付けない。スムーズスクロールを無効にしている環境では
   smooth 指定のスクロールがまるごと無視され、目次やアンカーのジャンプが動かなくなる */
html { scroll-padding-top: calc(var(--header-h) + 16px); }
body { margin: 0; color: var(--fg); background: var(--bg); font: 15px/1.7 -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif; overflow-wrap: anywhere; }
a { color: var(--link); text-decoration: none; } a:hover { text-decoration: underline; }
code { font-size: .9em; background: var(--tag); border: 1px solid var(--line); padding: 0 .3em; border-radius: 4px; }

/* ヘッダー */
/* 背景と下線は画面いっぱい、中身（タイトルとボタン）は本文の枠（.layout: 幅 1180px・左右 24px）に揃える。狭い画面では 16px */
.header { position: sticky; top: 0; z-index: 20; height: var(--header-h); display: flex; align-items: center; gap: 8px; padding: 0 max(16px, calc((100% - 1180px) / 2 + 24px)); background: var(--bg); border-bottom: 1px solid var(--line); transition: transform .25s ease; }
/* 下にスクロールしている間は隠し、上に戻すと現れる */
body.header-hidden .header { transform: translateY(-100%); }
#toc-toggle { display: none; width: 36px; height: 36px; padding: 0; border: 0; background: transparent; cursor: pointer; align-items: center; justify-content: center; }
#toc-toggle svg { width: 22px; height: 22px; stroke: var(--fg); fill: none; stroke-width: 2; stroke-linecap: round; }
.toc-backdrop { display: none; position: fixed; inset: 0; z-index: 9; background: rgba(0, 0, 0, .35); }
.header .brand { font-weight: 700; margin-right: auto; white-space: nowrap; }
.header nav { display: flex; gap: 6px; }
.btn { font: inherit; font-size: 13px; line-height: 1; color: var(--fg); background: transparent; border: 1px solid var(--line); border-radius: 6px; padding: 7px 10px; cursor: pointer; white-space: nowrap; text-decoration: none; }
.btn:hover { border-color: var(--accent); color: var(--accent); text-decoration: none; }
/* 塗りのボタンは --btn。ダークの --accent（#4c8dff）は線用に明るく白文字が沈む（3.2:1）ので、塗りだけ濃い青（4.6:1）にする */
.btn.primary { background: var(--btn); border-color: var(--btn); color: #fff; }
.btn.primary:hover { filter: brightness(1.08); color: #fff; }
.btn .short { display: none; }
.btn { display: inline-flex; align-items: center; gap: 5px; }
.btn-i { width: 14px; height: 14px; flex: none; }
.btn.icon { width: 32px; height: 30px; padding: 0; display: inline-flex; align-items: center; justify-content: center; }
.btn.icon svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.btn.icon .moon { display: none; }
:root[data-theme="dark"] .btn.icon .sun { display: none; }
:root[data-theme="dark"] .btn.icon .moon { display: block; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .btn.icon .sun { display: none; } :root:not([data-theme="light"]) .btn.icon .moon { display: block; } }

/* 2 カラム */
.layout { display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: 40px; max-width: 1180px; margin: 0 auto; padding: 24px 24px 80px; }
aside { position: sticky; top: calc(var(--header-h) + 16px); align-self: start; max-height: calc(100vh - var(--header-h) - 32px); overflow-y: auto; font-size: 13px; }
/* 目次: ガイド線なし。h2 太字、会社は太字（期間なし）、案件は本文と同じ丸バッジの番号 + 名前 */
.toc, .toc ol { list-style: none; margin: 0; padding: 0; }
.toc a { display: block; color: var(--fg); border-radius: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.toc a:hover { text-decoration: none; background: var(--soft); }
.toc a { -webkit-tap-highlight-color: transparent; }
.toc > li { margin-bottom: 10px; }
.toc > li > a { font-weight: 700; padding: 4px 10px; }
.toc ol > li { margin-top: 6px; }
.toc ol > li > a { font-weight: 600; padding: 2px 10px 2px 16px; }
.toc .years { font-weight: 400; font-size: 12px; color: var(--muted); margin-left: 6px; font-variant-numeric: tabular-nums; }
.toc ol ol { margin-top: 2px; }
.toc ol ol li { margin-top: 0; }
.toc ol ol a { font-weight: 400; color: var(--muted); padding: 2px 10px 2px 16px; display: flex; align-items: center; gap: 8px; }
.toc ol ol a > span:last-child { overflow: hidden; text-overflow: ellipsis; }
/* No. は 2 桁（No.11）の幅に揃え、案件名の開始位置をそろえる */
.toc .k { flex: none; min-width: 4.4em; text-align: center; font-variant-numeric: tabular-nums; font-size: 11px; font-weight: 700; color: var(--fg); background: var(--tag); border: 1px solid var(--line); border-radius: 999px; padding: 0 7px; line-height: 16px; }
/* 現在位置: 今いる項目だけを帯 + 左のアクセント線で示す（親の節・会社には印を付けない。選択が 2 つに見えるため） */
.toc a.active { color: var(--h); background: var(--soft); box-shadow: inset 3px 0 0 var(--accent); border-radius: 0 6px 6px 0; }
.toc ol ol a.active { font-weight: 600; }
/* 選択中のバッジだけ青で塗る。行の背景（--soft）と同じ系統の薄い色だと、選択中の行でバッジが背景に溶ける（ライト 1.1:1） */
.toc ol ol a.active .k { background: var(--btn); border-color: var(--btn); color: #fff; }
main { min-width: 0; }
/* BudouX が文節の切れ目に <wbr> を入れた要素。切れ目以外では折り返さない（長い英数字は body の overflow-wrap で折れる） */
.bx { word-break: keep-all; }

/* 本文 */
h1 { font-size: 26px; margin: 8px 0 12px; }
.intro-video { margin: 16px 0 0; max-width: 640px; }
.intro-video video { display: block; width: 100%; aspect-ratio: 16 / 9; border: 1px solid var(--line); border-radius: 8px; background: #000; }
.intro-video figcaption { margin: 6px 2px 0; font-size: 13px; color: var(--muted); }
h1, h2, h3, h4, .row-name, .row-no, .item-title, .name, .position, .toc > li > a, .toc ol > li > a { color: var(--h); }
/* マウスで押したときの青い枠（フォーカスリング）は出さない。キーボード操作のときだけ出す */
:focus:not(:focus-visible) { outline: none; }
.sec { margin-top: 40px; }
.sec h2 { font-size: 22px; margin: 0 0 16px; padding-bottom: 8px; border-bottom: 2px solid var(--accent); }
.sec h3 { font-size: 17px; margin: 28px 0 12px; }
ul { padding-left: 1.4em; margin: 0; } li { margin: 2px 0; } li > ul { margin-top: 2px; }
/* 節の枠: h3 があればタイトル帯、中は左バー付きの項目見出しと字下げした子 */
.group { background: var(--card); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; margin-top: 16px; }
.group > h3 { margin: 0; padding: 10px 16px; font-size: 15px; background: var(--soft); border-bottom: 1px solid var(--line); display: flex; align-items: center; gap: 8px; }
.group-icon { width: 18px; height: 18px; flex: none; stroke: var(--muted); stroke-width: 1.8; }
/* 基本情報 */
.profile { display: flex; gap: 20px; align-items: flex-start; padding: 16px 20px; }
.avatar { width: 80px; height: 80px; border-radius: 50%; border: 1px solid var(--line); flex: none; }
.profile-main { min-width: 0; }
.name { font-size: 24px; font-weight: 700; line-height: 1.3; margin: 2px 0 0; }
.position { font-size: 18px; font-weight: 600; line-height: 1.3; margin: 4px 0 6px; }
.facts { display: flex; flex-wrap: wrap; gap: 4px 20px; font-size: 15px; }
.facts b { color: var(--muted); font-weight: 600; margin-right: .4em; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.chip { display: inline-block; font-size: 14px; line-height: 1.4; padding: 4px 12px; border: 1px solid var(--line); border-radius: 999px; color: var(--fg); }
.chip:hover { border-color: var(--accent); text-decoration: none; }
a.chip { display: inline-flex; align-items: center; gap: 6px; }
.chip-icon { width: 15px; height: 15px; flex: none; }
.items { padding: 4px 20px 12px; }
.item { padding: 10px 0 2px; }
.item-title { margin: 0 0 6px; font-size: 15px; font-weight: 600; line-height: 1.3; padding-left: 10px; border-left: 3px solid var(--accent); }
.item-rest { font-weight: 400; margin-left: .5em; }
/* リンク付きの一覧（OSS のツール）: 説明は薄い色、注記は箇条書きの外 */
.link-rows .d { color: var(--muted); }
.note { color: var(--muted); font-size: 14px; margin: 10px 0 2px; }
/* タグ: 対象の場所だけ <code> をチップにする */
.tags li { margin: 4px 0; }
.tl { color: var(--muted); margin-right: 6px; }
.tags code { font: inherit; font-size: 13px; line-height: 1.4; display: inline-block; padding: 1px 8px; margin: 2px 1px 2px 0; border: 1px solid var(--line); border-radius: 6px; background: var(--tag); }
/* 職務経歴の行の技術名は文字のまま（チップは技術スタックと開発環境だけ） */
.row-meta code { font: inherit; padding: 0; border: 0; background: transparent; color: var(--fg); }
.tags ul { padding-left: 1.2em; }
.item-title + ul, .item-title + .tags > ul { padding-left: calc(13px + 1.2em); }

/* 職務経歴: 一覧行が案件詳細の見出し（<summary>）を兼ねる */
.case { border: 1px solid var(--line); border-radius: 8px; margin: 8px 0; background: var(--card); }
.case > summary { list-style: none; display: flex; align-items: flex-start; gap: 12px; padding: 10px 14px; cursor: pointer; }
.case:hover { border-color: var(--accent); }
.case > summary::-webkit-details-marker { display: none; }
/* 開閉の印は左端・1 行目に揃える（行頭の No. と一緒に縦に追える）。閉じているときは右向き、開くと下向き */
.case > summary::before { content: ""; flex: none; width: 8px; height: 8px; margin: 9px 0 0 2px; border-right: 2px solid var(--muted); border-bottom: 2px solid var(--muted); transform: rotate(-45deg); transition: transform .15s; }
.case[open] > summary::before { transform: rotate(45deg); }
.case[open] > summary { border-bottom: 1px solid var(--line); background: var(--tag); border-radius: 8px 8px 0 0; }
.row-no { flex: none; min-width: 4.8em; text-align: center; font-variant-numeric: tabular-nums; font-size: 12px; font-weight: 700; color: var(--fg); background: var(--soft); border-radius: 999px; padding: 2px 10px; margin-top: 3px; }
.case[open] .row-no { background: var(--soft); }
.row-main { min-width: 0; flex: 1; display: block; }
/* 一覧行は折り返さず 1 行で省略し、行の高さを揃える（全文は開けば読める） */
.row-name { display: block; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row-meta { display: flex; align-items: center; gap: 0 .9em; font-size: 14px; white-space: nowrap; overflow: hidden; }
.row-meta > span { overflow: hidden; text-overflow: ellipsis; }
.row-meta .r { flex: none; font-size: 12px; font-weight: 600; color: var(--role-fg); background: var(--card); border: 1px solid var(--role-line); border-radius: 999px; padding: 0 9px; }
.row-meta .t { flex: 0 1 auto; min-width: 0; color: var(--muted); }
.row-meta .s { flex: 1 1 0; min-width: 0; color: var(--muted); }
.row-meta .t::before, .row-meta .s::before { content: ""; display: inline-block; width: 1px; height: .95em; background: var(--line); margin-right: .9em; vertical-align: -2px; }
.case-body { padding: 4px 20px 16px; }
.sub h4 { font-size: 15px; margin: 18px 0 6px; padding-left: 10px; border-left: 3px solid var(--accent); }

/* PDF ビューワー（広い画面のみ。狭い画面は新しいタブで開く） */
.pdf-modal { position: fixed; inset: 0; z-index: 30; display: flex; flex-direction: column; background: var(--bg); }
.pdf-modal[hidden] { display: none; }
.pdf-bar { height: var(--header-h); display: flex; align-items: center; gap: 6px; padding: 0 16px; border-bottom: 1px solid var(--line); }
.pdf-bar .brand { margin-right: auto; font-size: 13px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pdf-modal iframe { flex: 1; border: 0; width: 100%; }

/* 狭い画面: 目次をボタンで開く */
@media (max-width: 900px) {
  .layout { grid-template-columns: 1fr; gap: 0; padding: 16px 16px 64px; }
  .profile { gap: 14px; padding: 14px 16px; } .avatar { width: 56px; height: 56px; }
  .header { padding: 0 12px; gap: 6px; }
  .header .brand { font-size: 14px; }
  .header nav { gap: 4px; }
  .btn { padding: 7px 8px; }
  #toc-toggle { display: inline-flex; margin-left: -8px; }
  .btn .long { display: none; }
  .btn .short { display: inline; }

  aside { display: block; position: fixed; top: 0; left: 0; bottom: 0; width: min(300px, 85vw); height: 100vh; max-height: none; z-index: 25; background: var(--bg); padding: 16px; box-shadow: 2px 0 12px rgba(0, 0, 0, .15); transform: translateX(-100%); transition: transform .25s ease; }
  body.toc-open aside { transform: none; }
  body.toc-open .toc-backdrop { display: block; }
  body.toc-open { overflow: hidden; }
  .case-body { padding: 4px 14px 14px; }
  /* 一覧行: 狭い画面では概要を出さず、役割 │ 技術 だけ（技術は「…」で縮む） */
  .row-meta .s { display: none; }
}
/* スマホ幅は 390px に収めるため、Markdown と GitHub はロゴだけにする（名前は title と aria-label に残す） */
@media (max-width: 480px) {
  .md-label, .gh-label { display: none; }
}
/* Android の標準幅 360px（Galaxy S / A・Xperia 10・AQUOS sense）ではまだ 14px 足りないので、左の題名を消す。
   真下の h1 と <title> に同じ文字があるので重複を消すだけで、ボタンの文字は全部残る */
@media (max-width: 400px) {
  .header .brand { display: none; }
  .header nav { margin-left: auto; }
}

/* 印刷: 目次とヘッダーを消し、案件はすべて開く（JS が beforeprint で open にする） */
@media print {
  /* 印刷はテーマによらずライトの色にする。ブラウザは背景を印刷しないので、手動でダークにしたままだと白い紙に明るい文字が載る */
  :root, :root[data-theme="dark"], :root:not([data-theme="light"]) {
    color-scheme: light;
    --bg: #ffffff; --fg: #1f2328; --muted: #424a53; --line: #d0d7de; --soft: #e8f0fe;
    --accent: #2563eb; --btn: #2563eb; --link: #1d4ed8; --tag: #f6f8fa; --role-fg: #1d4ed8; --role-line: #60a5fa;
    --card: #ffffff; --h: #1f2328;
  }
  .header, aside, .pdf-modal { display: none; }
  .layout { display: block; padding: 0; max-width: none; }
  body { font-size: 12px; }
  .case { break-inside: auto; }
  .case > summary { break-after: avoid; }
  .case > summary::before { display: none; }
  .sec h2 { break-after: avoid; }
  a { color: inherit; }
}
</style>
</head>
<body>
<header class="header">
  <button type="button" id="toc-toggle" aria-label="目次を開く" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
  <span class="brand">${esc(title)}</span>
  <nav>
    <button type="button" class="btn primary" id="copy-md" title="このページの内容を Markdown としてコピー">${btnIcon(Copy)}<span><span class="long">Markdown として</span>コピー</span></button>
    <a class="btn" href="${MD_NAME}" target="_blank" rel="noopener" title="Markdown を開く（AI に URL で渡して読ませるときはこれ）" aria-label="Markdown を開く"><svg class="btn-i" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="${siMarkdown.path}"/></svg><span class="md-label">Markdown</span></a>
    <a class="btn" id="open-pdf" href="${encodeURI(pdfName)}" target="_blank" rel="noopener" title="PDF を表示・ダウンロード">${btnIcon(FileText)}PDF</a>
    <a class="btn" href="${REPO_URL}" title="GitHub の Markdown 原本を開く" aria-label="GitHub の Markdown 原本を開く"><svg class="btn-i" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="${siGithub.path}"/></svg><span class="gh-label">GitHub</span></a>
    <button type="button" class="btn icon" id="theme-toggle" aria-label="ライト / ダークを切り替え" title="ライト / ダークを切り替え"><svg class="sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg><svg class="moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg></button>
  </nav>
</header>
<div class="pdf-modal" id="pdf-modal" hidden>
  <div class="pdf-bar">
    <span class="brand">${esc(pdfName)}</span>
    <a class="btn" href="${encodeURI(pdfName)}" target="_blank" rel="noopener">新しいタブで開く</a>
    <a class="btn" href="${encodeURI(pdfName)}" download>ダウンロード</a>
    <button type="button" class="btn" id="close-pdf">閉じる</button>
  </div>
  <iframe title="PDF" data-src="${encodeURI(pdfName)}"></iframe>
</div>
<div class="toc-backdrop" id="toc-backdrop"></div>
<div class="layout">
<aside aria-label="目次">${tocHtml}</aside>
<main>
${phraseBreaks(`<h1>${inline(title)}</h1>${videoHtml}${mainHtml}`)}
</main>
</div>
<script>
(() => {
  // エンジニア歴: 4 月 1 日に年数が上がる（scripts/career.ts と同じ関数）
  const careerYears = ${careerYears.toString()};
  document.querySelectorAll("[data-career-from]").forEach((el) => { el.textContent = String(careerYears(Number(el.dataset.careerFrom), new Date())); });

  const cases = [...document.querySelectorAll("details.case")];

  // 印刷（Cmd+P / PDF に保存）では案件詳細をすべて開き、終わったら元に戻す
  let before = [];
  addEventListener("beforeprint", () => { before = cases.map((d) => d.open); cases.forEach((d) => { d.open = true; }); });
  addEventListener("afterprint", () => { cases.forEach((d, i) => { d.open = before[i]; }); });

  // PDF: 広い画面ではページ内のビューワー（iframe）で開く。狭い画面はブラウザのビューワー（新しいタブ）に任せる
  const modal = document.getElementById("pdf-modal");
  const frame = modal.querySelector("iframe");
  document.getElementById("open-pdf").addEventListener("click", (e) => {
    if (matchMedia("(max-width: 900px)").matches) return;
    e.preventDefault();
    if (!frame.src) frame.src = frame.dataset.src;
    modal.hidden = false;
  });
  const closePdf = () => { modal.hidden = true; };
  document.getElementById("close-pdf").addEventListener("click", closePdf);
  addEventListener("keydown", (e) => { if (e.key === "Escape") closePdf(); });

  // ライト / ダークの切り替え（選択は localStorage に保存。未選択なら OS の設定に従う）
  const root = document.documentElement;
  try { const saved = localStorage.getItem("theme"); if (saved === "light" || saved === "dark") root.dataset.theme = saved; } catch {}
  document.getElementById("theme-toggle").addEventListener("click", () => {
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("theme", root.dataset.theme); } catch {}
  });

  // Markdown をコピー: index.md を取りに行く。ページを開いた時点で先読みしておき、クリック時は手元の文字列を書く。
  // Safari はクリックから fetch を待ったあとの clipboard 書き込みを拒否する（ユーザー操作の有効期間が切れる）ので、
  // 先読みが間に合わないときだけ fetch を待つ
  const copy = document.getElementById("copy-md");
  const copyLabel = copy.innerHTML;
  let sourceMd = "";
  const loadMd = fetch("${MD_NAME}").then((r) => { if (!r.ok) throw new Error(r.statusText); return r.text(); }).then((t) => { sourceMd = t; });
  loadMd.catch(() => {});
  copy.addEventListener("click", async () => {
    try {
      if (!sourceMd) await loadMd;
      await navigator.clipboard.writeText(sourceMd);
      copy.textContent = "コピーしました";
    } catch { copy.textContent = "コピーに失敗しました"; }
    setTimeout(() => { copy.innerHTML = copyLabel; }, 1500);
  });

  // hash から対象を引く。id に日本語を含むため querySelector は使えない
  // （location.hash は "#%E6%8A%80..." とエンコードされていて、CSS セレクタとしては SyntaxError になる）
  const byHash = (hash) => { try { return document.getElementById(decodeURIComponent(hash.slice(1))); } catch { return null; } };

  // #no-N で該当の案件を開く
  const openFromHash = () => { const t = location.hash && byHash(location.hash); if (t?.tagName === "DETAILS") { t.open = true; } };
  addEventListener("hashchange", openFromHash); openFromHash();

  // 目次: 狭い画面での開閉と、現在位置の強調
  const tocToggle = document.getElementById("toc-toggle");
  const setToc = (open) => { document.body.classList.toggle("toc-open", open); tocToggle.setAttribute("aria-expanded", String(open)); };
  tocToggle.addEventListener("click", () => setToc(!document.body.classList.contains("toc-open")));
  document.getElementById("toc-backdrop").addEventListener("click", () => setToc(false));
  const tocLinks = [...document.querySelectorAll(".toc a")];
  // 日本語 id へのブラウザ標準のジャンプが効かないので、自前でスクロールする
  // 押している間もフォーカスを移さない（mousedown でフォーカスが移ると、ブラウザによっては枠が出る）
  tocLinks.forEach((a) => a.addEventListener("mousedown", (e) => e.preventDefault()));
  tocLinks.forEach((a) => a.addEventListener("click", (e) => {
    setToc(false);
    // マウスで押したリンクにフォーカス枠を残さない（現在位置の帯と並んで選択が 2 つに見える）。キーボード操作（detail = 0）はそのまま
    if (e.detail) a.blur();
    const href = a.getAttribute("href");
    const t = byHash(href);
    if (!t) return;
    e.preventDefault();
    if (t.tagName === "DETAILS") t.open = true;
    history.pushState(null, "", href);
    const offset = document.querySelector(".header").offsetHeight + 16;
    scrollTo({ top: t.getBoundingClientRect().top + scrollY - offset });
  }));

  // ヘッダー: 下にスクロールしたら隠し、上に戻したら出す
  let lastY = scrollY;
  addEventListener("scroll", () => {
    const y = scrollY;
    const down = y > lastY && y > 80;
    document.body.classList.toggle("header-hidden", down);
    lastY = y;
  }, { passive: true });
  // 現在位置: 画面上部の基準線を越えた見出しのうち、文書順で最後のもの
  const aside = document.querySelector("aside");
  const spyLinks = tocLinks.map((a) => [a, document.getElementById(a.getAttribute("href").slice(1))]).filter(([, t]) => t);
  let activeLink = null;
  const keepInView = (a) => {
    const top = a.getBoundingClientRect().top - aside.getBoundingClientRect().top;
    if (top < 0 || top + a.offsetHeight > aside.clientHeight) aside.scrollTop += top - aside.clientHeight / 3;
  };
  const spy = () => {
    // 目次で押した見出しはヘッダーの 16px 下に来るので、そのすぐ下を基準線にする（押した項目がそのまま現在位置になる）
    const line = document.querySelector(".header").offsetHeight + 40;
    const atBottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    let current = spyLinks[0][0];
    for (const [a, t] of spyLinks) {
      const top = t.getBoundingClientRect().top;
      if (top <= line || (atBottom && top < innerHeight)) current = a;
    }
    if (current === activeLink) return;
    activeLink = current;
    tocLinks.forEach((a) => a.classList.toggle("active", a === current));
    keepInView(current);
  };
  let ticking = false;
  addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; spy(); }); } }, { passive: true });
  addEventListener("resize", spy);
  document.querySelectorAll("details.case").forEach((d) => d.addEventListener("toggle", spy));
  tocToggle.addEventListener("click", () => activeLink && keepInView(activeLink));
  spy();
})();
</script>
</body>
</html>
`;

await $`rm -rf ${OUT_DIR}`;
await $`mkdir -p ${OUT_DIR}`;
await Bun.write(`${OUT_DIR}/index.html`, html);
await Bun.write(`${OUT_DIR}/${MD_NAME}`, publishedMd);
await Bun.write(`${OUT_DIR}/llms.txt`, llmsTxt);
await $`cp ${pdfName} ${OUT_DIR}/`;
await $`cp assets/favicon.svg assets/favicon-32.png assets/apple-touch-icon.png ${OUT_DIR}/`;
if (hasVideo) await $`cp ${VIDEO} ${POSTER} ${OUT_DIR}/`;

console.log(`生成: ${OUT_DIR}/index.html, ${OUT_DIR}/${MD_NAME}（案件 ${caseCount} 件, PDF: ${pdfName}）`);
