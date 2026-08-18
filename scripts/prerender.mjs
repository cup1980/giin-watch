// scripts/prerender.mjs
//
// ビルド後に実行し、議員ごとの静的ページを物理ファイルとして生成する。
//   dist/giin/{id}/index.html … 議員別ページ（title/description/OGP/canonical＋本文入り）
//   dist/sitemap.xml          … 全ページのサイトマップ
//   dist/robots.txt
//
// 仕組み: dist/index.html（Viteが出力したSPAの器）をテンプレートに、
// #root の中へ議員のプロフィール・統計・質疑抜粋を素のHTMLで埋め込む。
// クローラはこのHTMLをそのまま読み、ブラウザではReactが起動して
// 同じURL（/giin/{id}/）をルーティングが解釈し、対話的な画面に置き換わる。
// 物理ファイルが存在するため、Vercelはリライト設定なしでそのまま配信する。
//
// 実行: node scripts/prerender.mjs  （package.json の build に組み込み済みの想定）

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

// 公開URL。独自ドメイン取得後はここを変更する（sitemap・canonicalに使われる）
const ORIGIN = "https://giin-watch.vercel.app";

const data = JSON.parse(readFileSync("src/data/site_data.json", "utf8"));
const tpl = readFileSync("dist/index.html", "utf8");
const period = data.periods[0]; // 既定表示の期間（最新）で生成する

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const fmt = (v) => (v == null ? "—" : Number(v).toLocaleString("ja-JP"));

function metaBlock({ title, desc, path }) {
  return [
    `<meta name="description" content="${esc(desc)}">`,
    `<link rel="canonical" href="${ORIGIN}${path}">`,
    `<meta property="og:type" content="article">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${ORIGIN}${path}">`,
    `<meta property="og:site_name" content="国会ウォッチ">`,
  ].join("\n");
}

function memberHtml(m) {
  const band =
    m.cohortPercentile == null ? "" :
    m.cohortPercentile >= 80 ? "同期の上位" :
    m.cohortPercentile >= 60 ? "同期の中でやや多い" :
    m.cohortPercentile >= 40 ? "同期なみ" :
    m.cohortPercentile >= 20 ? "同期の中でやや少ない" : "同期の下位";
  const qs = (m.recentQuestions || []).slice(0, 3).map((q) => `
    <section>
      <h3>${esc(q.date)}　${esc(q.meeting)}</h3>
      <p>${esc(q.excerpt)}</p>
      <p><a href="${esc(q.url)}">会議録で全文を読む</a></p>
    </section>`).join("");
  return `
  <article>
    <h1>${esc(m.name)}（${esc(m.group)}・${esc(m.house)}議院）の国会での発言記録</h1>
    <p>選挙区：${esc(m.district)}（${esc(m.districtType)}）／当選${esc(m.electionCount)}回${m.firstElected ? `・初当選${esc(m.firstElected)}年` : ""}</p>
    <p>集計期間 ${esc(period.dateFrom)}〜${esc(period.dateUntil)}：
       質疑${fmt(m.questionCount)}回、答弁${fmt(m.answerCount)}回、議事進行${fmt(m.procedureCount)}回。
       ${band ? `質疑数は同じ当選回数の議員${esc(m.cohortSize)}名の中で${band}（中央値${esc(m.cohortMedian)}回）。` : ""}</p>
    ${qs ? `<h2>質疑の記録（抜粋）</h2>${qs}` : ""}
    <p>出典：国会会議録検索システム（国立国会図書館）／衆議院・参議院 議員一覧。本ページは公開情報を整理した非公式のものです。</p>
    <p><a href="/">議員一覧へ</a></p>
  </article>`;
}

// ── トップページ：description と canonical を注入 ──
const topDesc =
  "国会議員712名の質疑・答弁を国会会議録から自動集計し、当選回数の近い議員どうしで比較できる非公式データベース。";
let top = tpl.replace(
  "</head>",
  `${metaBlock({ title: "国会ウォッチ", desc: topDesc, path: "/" })}\n</head>`
);
writeFileSync("dist/index.html", top);

// ── 議員別ページ ──
const urls = [`${ORIGIN}/`];
let count = 0;
for (const m of period.members) {
  const title = `${m.name}（${m.group}・${m.house}議院）の国会質疑・発言記録 | 国会ウォッチ`;
  const firstQ = (m.recentQuestions || [])[0];
  const desc = (
    `${m.name}の国会活動：質疑${fmt(m.questionCount)}回・答弁${fmt(m.answerCount)}回` +
    `（${period.dateFrom}〜${period.dateUntil}）。` +
    (firstQ ? `${firstQ.meeting}での質疑ほか。` : "")
  ).slice(0, 120);
  const path = `/giin/${m.id}/`;

  let html = tpl
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace("</head>", `${metaBlock({ title, desc, path })}\n</head>`)
    .replace('<div id="root"></div>', `<div id="root">${memberHtml(m)}</div>`);

  mkdirSync(`dist/giin/${m.id}`, { recursive: true });
  writeFileSync(`dist/giin/${m.id}/index.html`, html);
  urls.push(`${ORIGIN}${path}`);
  count++;
}

// ── sitemap / robots ──
const today = new Date().toISOString().slice(0, 10);
writeFileSync(
  "dist/sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>\n` +
  `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  urls.map((u) => `  <url><loc>${u}</loc><lastmod>${today}</lastmod></url>`).join("\n") +
  `\n</urlset>\n`
);
writeFileSync("dist/robots.txt", `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`);

console.log(`prerender: 議員ページ ${count}件 + sitemap(${urls.length}URL) + robots.txt を生成`);
