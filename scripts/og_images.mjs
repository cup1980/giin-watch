// scripts/og_images.mjs
//
// ビルド後に実行し、SNSで共有したときのカード画像（OGP画像）を生成する。
//   dist/og/default.png   … トップ・一覧・会議ページなど共通の画像
//   dist/og/{議員ID}.png   … 議員ごとの画像（最新の期間の数値）
// prerender.mjs は og:image にこのパスを書く（画像が無いページは default.png）。
//
// 描画：SVGを組み立て、@resvg/resvg-js でPNGにする。フォントは Noto Sans JP（@expo-google-fonts/noto-sans-jp のTTF）。
// 生成物なのでコミットしない（dist/ 配下）。
//
// 実行: node scripts/og_images.mjs  （package.json の build に組み込み済み）

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { renderAsync } from "@resvg/resvg-js";

const require = createRequire(import.meta.url);
const FONT_DIR = require.resolve("@expo-google-fonts/noto-sans-jp/package.json").replace(/package\.json$/, "");
const FONTS = [`${FONT_DIR}400Regular/NotoSansJP_400Regular.ttf`, `${FONT_DIR}700Bold/NotoSansJP_700Bold.ttf`];

const W = 1200, H = 630;
const TEAL = "#0f766e";
// App.jsx の PARTY_RGBA と同じ色
const PARTY_RGB = {
  自民: "84,90,104", 中道: "38,99,160", 立憲: "15,118,96", 維新: "120,112,18",
  国民: "92,78,190", 民主: "92,78,190", 公明: "170,50,108", 共産: "176,56,40",
  参政: "190,96,12", みらい: "18,118,150", みら: "18,118,150", い党: "126,62,160",
  れ新: "126,62,160", 社民: "150,72,92", 沖縄: "34,110,64", 保守: "112,82,52",
  無: "112,112,112", 無所属: "112,112,112", 志士: "112,112,112",
};
const PARTY_ALIAS = { 民主: "国民", みら: "みらい", 無: "無所属" };
const partyOf = (m) => m.party || PARTY_ALIAS[m.group] || m.group;
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (v) => (v == null ? "—" : Number(v).toLocaleString("ja-JP"));
const slash = (s) => String(s || "").replaceAll("-", "/");
// 全角は1、半角は0.55として幅を見積もる（文字の大きさを決めるため）
const width = (s) => [...String(s)].reduce((a, c) => a + (/[\x20-\x7e]/.test(c) ? 0.55 : 1), 0);

// 描画は libuv のスレッドで並行して行う（renderAsync）。フォントの読み込みは描画ごとに行われるので並行数を絞る
const OPTS = { font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: "Noto Sans JP" }, fitTo: { mode: "width", value: W } };
const render = async (svg) => (await renderAsync(svg, OPTS)).asPng();
const PARALLEL = Number(process.env.OG_PARALLEL || 4);

// 共通の枠（上の帯・下の帯）
const frame = (inner, color = TEAL) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Noto Sans JP">
  <rect width="${W}" height="${H}" fill="#ffffff"/>
  <rect width="${W}" height="14" fill="${color}"/>
  <text x="64" y="86" font-size="34" font-weight="700" fill="${TEAL}">国会ウォッチ</text>
  ${inner}
  <rect y="${H - 70}" width="${W}" height="70" fill="#f1f5f4"/>
  <text x="64" y="${H - 26}" font-size="24" fill="#475569">国会会議録などの公開情報を整理した非公式サイト</text>
  <text x="${W - 64}" y="${H - 26}" font-size="24" font-weight="700" fill="${TEAL}" text-anchor="end">pl.giin-watch.com</text>
</svg>`;

const band = (p) =>
  p == null ? "" :
  p >= 80 ? "上位" : p >= 60 ? "やや多い" : p >= 40 ? "平均なみ" : p >= 20 ? "やや少ない" : "下位";

function memberSvg(m, period) {
  const party = partyOf(m);
  const color = `rgb(${PARTY_RGB[m.group] || PARTY_RGB[party] || "112,112,112"})`;
  const nameSize = Math.min(96, Math.floor(1000 / Math.max(width(m.name), 1)));
  const chipW = Math.round(width(party) * 30 + 36);
  const sub = `${m.house}議院・${m.district}${m.districtType === "比例" && m.district !== "比例" ? "（比例）" : ""}・当選${m.electionCount}回`;
  const stats = m.govSide
    ? [["答弁", m.answerCount, "件"], ["質疑の発言", m.questionCount, "件"], ["質問主意書", m.shitsumonCount, "件"]]
    : [["質疑の発言", m.questionCount, "件"], ["質疑に立った会議", m.questionSittings, "回"], ["質問主意書", m.shitsumonCount, "件"]];
  const boxW = 340, gap = 28, top = 330;
  const boxes = stats.map(([label, v, unit], i) => {
    const x = 64 + i * (boxW + gap);
    const vs = fmt(v);
    return `<rect x="${x}" y="${top}" width="${boxW}" height="128" rx="14" fill="#f8fafc" stroke="#e2e8f0" stroke-width="2"/>
  <text x="${x + 24}" y="${top + 42}" font-size="24" fill="#64748b">${esc(label)}</text>
  <text x="${x + 24}" y="${top + 106}" font-size="54" font-weight="700" fill="#0f172a">${esc(vs)}<tspan font-size="26" font-weight="400" fill="#475569" dx="6">${v == null ? "" : unit}</tspan></text>`;
  }).join("\n  ");
  const note = m.govSide
    ? "政府の役職として答弁に立っているため、質疑数の比較の対象外"
    : m.cohortPercentile != null
      ? `質疑の発言数：同じ当選回数の議員${m.cohortSize}名の中で${band(m.cohortPercentile)}${m.partyRank != null ? `／会派内${m.partyRank}位（${m.partySize}名中）` : ""}`
      : "";
  const inner = `
  <text x="${W - 64}" y="86" font-size="24" fill="#64748b" text-anchor="end">集計 ${esc(slash(period.dateFrom))}〜${esc(slash(period.dateUntil))}</text>
  <text x="64" y="${160 + nameSize * 0.8}" font-size="${nameSize}" font-weight="700" fill="#0f172a">${esc(m.name)}</text>
  <rect x="64" y="270" width="${chipW}" height="44" rx="8" fill="${color}"/>
  <text x="${64 + chipW / 2}" y="302" font-size="26" font-weight="700" fill="#ffffff" text-anchor="middle">${esc(party)}</text>
  <text x="${64 + chipW + 18}" y="302" font-size="28" fill="#334155">${esc(sub)}</text>
  ${boxes}
  ${note ? `<text x="64" y="${top + 172}" font-size="24" fill="#334155">${esc(note)}</text>` : ""}`;
  return frame(inner, color);
}

function defaultSvg(count) {
  return frame(`
  <text x="64" y="270" font-size="72" font-weight="700" fill="#0f172a">国会で、誰が、何を話したか。</text>
  <text x="64" y="350" font-size="32" fill="#334155">国会議員${count}名の質疑・答弁を国会会議録から集計し、</text>
  <text x="64" y="398" font-size="32" fill="#334155">当選回数や会派が近い議員どうしで比べられるデータベース</text>
  <text x="64" y="470" font-size="26" fill="#64748b">審議中継の速報・委員会別の質疑者・質問主意書・時点アーカイブ</text>`);
}

const core = JSON.parse(readFileSync("src/data/gen/core.json", "utf8"));
const period = core.periods[0];
mkdirSync("dist/og", { recursive: true });
const t0 = Date.now();
writeFileSync("dist/og/default.png", await render(defaultSvg(period.members.length)));
const only = process.argv[2]; // 動作確認用：議員IDを1つ指定するとその議員だけ作る
const todo = period.members.filter((m) => !only || m.id === only);
let next = 0, n = 0;
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (next < todo.length) {
    const m = todo[next++];
    writeFileSync(`dist/og/${m.id}.png`, await render(memberSvg(m, period)));
    n++;
  }
}));
console.log(`og_images: 既定1件 + 議員${n}件（${((Date.now() - t0) / 1000).toFixed(1)}秒）`);
if (!existsSync("dist/index.html")) console.warn("og_images: dist/ がありません。vite build の後に実行してください");
