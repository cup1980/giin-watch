// scripts/feeds.mjs
//
// ビルド後に実行し、更新を受け取るためのRSS（RSS 2.0）を書き出す。
//   dist/feed/shingi.xml       … 審議中継の速報（会議ごと・直近31日分）
//   dist/feed/giin/{議員ID}.xml … 議員ごと：審議中継の速報での質疑・答弁、会議録での質疑、質問主意書
// RSSリーダーやSlack・Feedlyなどに登録すると、新しい項目が届く。
// どれも公開情報への案内だけで、本文は転載しない（リンク先は会議録・中継映像・院の質問主意書のページ）。
//
// 実行: node scripts/feeds.mjs  （package.json の build に組み込み済み）

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { KIND_LABEL, MEMBER_KINDS, groupPeople, shortAgenda } from "../src/live.js";

const ORIGIN = (process.env.SITE_ORIGIN || "https://pl.giin-watch.com").replace(/\/$/, "");
const core = JSON.parse(readFileSync("src/data/gen/core.json", "utf8"));
const LATEST = core.periods[0];
const LIVE = core.live || null;
const SHUISHO = existsSync("src/data/shuisho.json") ? JSON.parse(readFileSync("src/data/shuisho.json", "utf8")) : null;
const KIND = KIND_LABEL;
const HOUSE = { 衆: "衆議院", 参: "参議院" };

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// "2026-11-25" → RFC 822 の日付（日本時間の正午とする。時刻は持っていないため）
const rfc = (d) => new Date(`${d}T12:00:00+09:00`).toUTCString();
const md = (d) => { const [, m, dd] = String(d).split("-").map(Number); return `${m}/${dd}`; };

function rss({ title, link, self, desc, items }) {
  const latest = items.find((x) => x.date);
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>${esc(title)}</title>
<link>${esc(link)}</link>
<atom:link href="${esc(self)}" rel="self" type="application/rss+xml"/>
<description>${esc(desc)}</description>
<language>ja</language>
${latest ? `<lastBuildDate>${rfc(latest.date)}</lastBuildDate>\n` : ""}${items.map((x) => `<item>
<title>${esc(x.title)}</title>
<link>${esc(x.link)}</link>
<guid isPermaLink="false">${esc(x.guid)}</guid>
${x.date ? `<pubDate>${rfc(x.date)}</pubDate>\n` : ""}<description>${esc(x.desc)}</description>
</item>`).join("\n")}
</channel>
</rss>
`;
}

mkdirSync("dist/feed/giin", { recursive: true });

// ── 審議中継の速報 ──
const byId = new Map(LATEST.members.map((m) => [m.id, m]));
const nameOf = (q) => (byId.get(q.id) || {}).name || q.name;
if (LIVE && LIVE.meetings.length) {
  const items = LIVE.meetings.map((m) => {
    const groups = groupPeople(m.people);
    const mem = groups.filter(([k]) => MEMBER_KINDS.has(k));
    return {
      date: m.date,
      title: `${md(m.date)} ${HOUSE[m.house] || m.house} ${m.name}${m.headline ? `「${m.headline}」` : ""}：${mem.length ? mem.map(([k, xs]) => `${KIND[k]} ${xs.map(nameOf).join("、")}`).join("／") : "議員の発言なし"}`,
      link: m.url, guid: `live-${m.key}`,
      desc: `${m.date} ${HOUSE[m.house] || m.house} ${m.name}${(m.agenda || []).length ? `（${m.agenda.map(shortAgenda).join("／")}）` : ""}。` +
        groups.map(([k, xs]) => `${KIND[k]}：${xs.map((q) => `${nameOf(q)}${q.min != null ? `（${q.min}分）` : ""}`).join("、")}。`).join("") +
        "審議中継の発言者一覧による速報です。正式な記録は会議録です。",
    };
  });
  writeFileSync("dist/feed/shingi.xml", rss({
    title: "国会ウォッチ｜国会の質疑（審議中継の速報）", link: `${ORIGIN}/shingi/`, self: `${ORIGIN}/feed/shingi.xml`,
    desc: "衆議院・参議院のインターネット審議中継の発言者一覧から、会議ごとに質疑に立った議員をお知らせします。", items,
  }));
}

// ── 議員ごと ──
const readJson = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : []);
let n = 0;
for (const m of LATEST.members) {
  const items = [];
  for (const r of readJson(`public/live/${m.id}.json`).slice(0, 30)) {
    items.push({
      date: r.date, link: r.url || `${ORIGIN}/shingi/`, guid: `live-${r.key}-${m.id}-${r.kind}`,
      title: `${md(r.date)} ${HOUSE[r.house] || r.house} ${r.meeting}で${KIND[r.kind] || r.kind}${r.min != null ? `（${r.min}分）` : ""}`,
      desc: `${m.name}：${r.date} ${HOUSE[r.house] || r.house} ${r.meeting}で${KIND[r.kind] || r.kind}。審議中継の速報です（リンク先は中継映像）。`,
    });
  }
  for (const s of readJson(`public/sittings/${LATEST.label}/${m.id}.json`).filter((x) => x.k === "q").slice(0, 20)) {
    items.push({
      date: s.d, link: s.u || `${ORIGIN}/giin/${m.id}/`, guid: `minutes-${s.cid}-${s.d}-${s.i}-${m.id}`,
      title: `${md(s.d)} ${HOUSE[s.h] || s.h} ${s.n}${s.i ? ` ${s.i}` : ""}で質疑（会議録）`,
      desc: `${m.name}：${s.d} ${HOUSE[s.h] || s.h} ${s.n}${s.i ? ` ${s.i}` : ""}で質疑（発言${s.c}件）。リンク先は国会会議録です。`,
    });
  }
  items.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const shu = SHUISHO ? (SHUISHO.members[m.id] || []).slice().sort((a, b) => b.s - a.s || b.n - a.n).slice(0, 10) : [];
  const sesFrom = (s) => ((SHUISHO && SHUISHO.meta.sessions[String(s)]) || {}).from || null;
  const shuItems = shu.map((x) => ({
    date: sesFrom(x.s), link: x.u, guid: `shuisho-${x.h}-${x.s}-${x.n}`,
    title: `質問主意書：${x.t}`,
    desc: `${m.name}：第${x.s}回国会 ${x.h}議院 第${x.n}号の質問主意書${x.a ? "（答弁書あり）" : ""}。日付は国会の回の開始日です。`,
  }));
  const all = [...items, ...shuItems].sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, 40);
  writeFileSync(`dist/feed/giin/${m.id}.xml`, rss({
    title: `国会ウォッチ｜${m.name}（${m.house}議院）の国会での動き`, link: `${ORIGIN}/giin/${m.id}/`, self: `${ORIGIN}/feed/giin/${m.id}.xml`,
    desc: `${m.name}が国会で質疑・答弁に立った会議（審議中継の速報・会議録）と、提出した質問主意書をお知らせします。`, items: all,
  }));
  n++;
}
console.log(`feeds: 速報 ${LIVE && LIVE.meetings.length ? 1 : 0}件 + 議員 ${n}件`);
