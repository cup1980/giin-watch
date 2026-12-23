// scripts/prerender.mjs
//
// ビルド後に実行し、議員ごとの静的ページを物理ファイルとして生成する。
//   dist/giin/{id}/index.html … 議員別ページ（title/description/OGP/canonical＋本文入り）
//   dist/archive/{YYYY-MM-DD}/index.html           … 時点アーカイブの一覧
//   dist/archive/{YYYY-MM-DD}/giin/{id}/index.html … 時点アーカイブの議員別ページ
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

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { THEME_NOTE } from "../src/themes.js";
import { NEWS } from "../src/news.js";
import { RELATED_SITES } from "../src/related_sites.js";
import { PREFS, PR_BLOCKS, prefLong, prefByName, membersOfPref } from "../src/prefs.js";
import { KIND_LABEL, groupPeople, shortAgenda, askersOf, askHead, dayMeetings, dayName, dayTitle, dayCount, mdJ, ymdJ, ASK_TITLE, COM_ASK_TITLE } from "../src/live.js";
import { KIJI, speechUrl } from "../src/kiji.js";
import { TOPICS, ROLE_ORDER, TOPICS_NOTE } from "../src/topics.js";
import { SONOGO, SONOGO_PARTS, SONOGO_NOTE } from "../src/sonogo.js";
import { SHOBUN, SHOBUN_GROUPS, SHOBUN_PARTS, SHOBUN_NOTE, SHOBUN_NOSAY, SHOBUN_BNOTE, SHOBUN_UPDATED } from "../src/shobun.js";
import { topicMeetings } from "./topic_meetings.mjs";
import { cleanTerms } from "../src/terms_stop.js";
import { kanaRows } from "../src/names.js";
import { pageDates } from "./page_hashes.mjs";

// 公開URL（sitemap・canonical・OGPに使われる）。実際に配信しているURLと一致させること。
// 独自ドメイン取得後は、Vercelの環境変数 SITE_ORIGIN を設定するか、ここを変更する。
const ORIGIN = (process.env.SITE_ORIGIN || "https://pl.giin-watch.com").replace(/\/$/, "");

const data = JSON.parse(readFileSync("src/data/site_data.json", "utf8"));
// 議員の顔写真（pipeline/stage9_photos.py）。静的ページにも写真とクレジットを出す
const PHOTOS = existsSync("src/data/photos.json") ? JSON.parse(readFileSync("src/data/photos.json", "utf8")).members : {};
const photoOf = (id) => (PHOTOS[id] && existsSync(`public/photo/${id}.webp`) ? PHOTOS[id] : null);
const photoUrl = (id) => `${ORIGIN}/photo/${encodeURIComponent(id)}.webp?v=${PHOTOS[id].v}`;
const photoFig = (m) => {
  const c = photoOf(m.id);
  if (!c) return "";
  const lic = c.licenseUrl ? `<a href="${esc(c.licenseUrl)}" rel="license">${esc(c.license)}</a>` : esc(c.license);
  return `<figure><img src="/photo/${esc(m.id)}.webp?v=${esc(c.v)}" alt="${esc(m.name)}の写真" width="${c.w}" height="${c.h}"><figcaption>写真：${esc(c.artist)}（${esc(c.year)}年）／${lic}／<a href="${esc(c.page)}">Wikimedia Commons</a>（<a href="/shashin/">写真について</a>）</figcaption></figure>`;
};
// よく取り上げる言葉から党名の一部・決まり文句を除く（説明文にも使うため、読み込んだ直後に）
for (const p of data.periods) for (const m of p.members) if (m.terms) m.terms = cleanTerms(m.terms);
// 器のHTML。説明文はページごとに差し込むので、器にある既定の説明文は外す（重複させない）
const tpl = readFileSync("dist/index.html", "utf8").replace(/\s*<meta name="description"[^>]*>/, "");
// 経歴・選挙歴（pipeline/stage5_wiki_profile.py の出力。無ければ空）
const profiles = existsSync("src/data/profiles.json")
  ? (JSON.parse(readFileSync("src/data/profiles.json", "utf8")).members || {})
  : {};
let period = data.periods[0]; // 既定表示の期間（最新）で生成する。アーカイブ生成時に差し替える
let base = "";                 // URLの接頭辞。過去の期間では /{期間}、アーカイブでは /archive/{日付}
let asOfNote = "";             // タイトル等に付ける「（2025年）」「（YYYY/MM/DD時点）」
let mode = "latest";           // latest＝最新の期間 / period＝過去の期間 / archive＝時点アーカイブ

// 期間のURL上の名前と表示名（App.jsx と同じ規則）
const periodSlug = (p) => (/-01-01$/.test(p.dateFrom) ? p.dateFrom.slice(0, 4) : p.label);
const shownUntil = (p) => p.lastDate || p.dateUntil;   // 表示用の終わりの日（その年の途中は集計に入った最後の日）
const isRollingYear = (p) => /-01-01$/.test(p.dateFrom) && !/-12-31$/.test(p.dateUntil) && p.dateFrom.slice(0, 4) === p.dateUntil.slice(0, 4);
const periodName = (p) => ((/-01-01$/.test(p.dateFrom) && /-12-31$/.test(p.dateUntil)) || isRollingYear(p)
  ? `${p.dateFrom.slice(0, 4)}年` : `${p.dateFrom.replaceAll("-", "/")}〜${p.dateUntil.replaceAll("-", "/")}`);
const LATEST = data.periods[0];
// 審議中継（速報）。split_data.mjs が core.json と public/live/ に書き出したものを使う
const LIVE = existsSync("src/data/gen/core.json") ? (JSON.parse(readFileSync("src/data/gen/core.json", "utf8")).live || null) : null;
const POPULAR = existsSync("src/data/gen/core.json") ? (JSON.parse(readFileSync("src/data/gen/core.json", "utf8")).popular || null) : null;
const SHIN = existsSync("src/data/gen/core.json") ? (JSON.parse(readFileSync("src/data/gen/core.json", "utf8")).shinchaku || null) : null;
const KIND = KIND_LABEL;
// 質問主意書（pipeline/stage8_shuisho.py の出力）。期間への振り分けは split_data.mjs と同じ（回の開始日による）
const SHUISHO = existsSync("src/data/shuisho.json") ? JSON.parse(readFileSync("src/data/shuisho.json", "utf8")) : null;
const NEWEST_FROM = data.periods.reduce((a, p) => (p.dateFrom > a ? p.dateFrom : a), "");
function shuishoHtml(m) {
  if (!SHUISHO || mode === "archive") return "";
  const ses = SHUISHO.meta.sessions || {};
  const inP = (s) => { const st = (ses[String(s)] || {}).from || ""; return !!st && st >= period.dateFrom && (period.dateFrom === NEWEST_FROM || st <= period.dateUntil); };
  const rows = (SHUISHO.members[m.id] || []).filter((x) => inP(x.s));
  if (!rows.length) return "";
  return `<h2>質問主意書（${fmt(rows.length)}件）</h2><ul>${rows.slice(0, 10).map((x) =>
    `<li><a href="${esc(x.u)}">${esc(x.t)}</a>（第${esc(x.s)}回国会・${esc(x.h)}議院 第${esc(x.n)}号）</li>`).join("")}</ul>`;
}
// 最近の話題（報道から）。src/data/wadai.json（pipeline/wadai.py）。最新のページだけに載せる
const WADAI = existsSync("src/data/wadai.json") ? JSON.parse(readFileSync("src/data/wadai.json", "utf8")) : null;
// 閲覧数が増えた時期と、その時期の出来事（split_data.mjs が public/profiles/ と public/chumoku/ に書き出したもの）
const evHtml = (e) => `<li>${esc(e.date)} ${esc(e.text)}${e.src ? `（${e.src.map((s) => `<a href="${esc(s.url)}" rel="nofollow">${esc(s.name)}</a>`).join("、")}）` : e.url ? `（<a href="${esc(e.url)}">${e.type === "vote" ? "投票結果" : "中継映像"}</a>）` : ""}</li>`;
function spikesHtml(m) {
  if (mode !== "latest") return "";
  const f = `public/profiles/${m.id}.json`;
  const sp = existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")).spikes || []) : [];
  if (!sp.length) return "";
  return `<h2>Wikipediaの閲覧数が増えた時期</h2><ul>${sp.map((s) => `<li>${esc(s.from)}〜${esc(s.until)}（最大 ${esc(s.peak)} ${s.views.toLocaleString("ja-JP")}回、ふだんの${s.ratio}倍）${s.events.length ? `<ul>${s.events.map(evHtml).join("")}</ul>` : ""}</li>`).join("")}</ul>`;
}
function wadaiHtml(m) {
  if (!WADAI || mode !== "latest") return "";
  const cut = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
  const xs = (WADAI.members[m.id] || []).filter((x) => x.date >= cut).slice(0, 5);
  if (!xs.length) return "";
  return `<h2>最近の話題（報道から）</h2><ul>${xs.map((x) => `<li>${esc(x.date)} ${esc(x.text)}（${x.sources.map((s) => `<a href="${esc(s.url)}" rel="nofollow">${esc(s.name)}</a>`).join("、")}）</li>`).join("")}</ul><p>報道をもとに国会ウォッチが自動で要約したものです。内容は各報道でご確認ください。</p>`;
}
// 参議院本会議の賛否（split_data.mjs が public/votes/ に書き出したもの）
const VOTE_LABEL = { y: "賛成", n: "反対", x: "投票なし" };
function votesHtml(m) {
  if (mode === "archive" || m.house !== "参" || !existsSync(`public/votes/${m.id}.json`)) return "";
  const newest = period.dateFrom === LATEST.dateFrom;
  const rows = JSON.parse(readFileSync(`public/votes/${m.id}.json`, "utf8"))
    .filter((r) => r.d >= period.dateFrom && (newest || r.d <= period.dateUntil));
  if (!rows.length) return "";
  const c = { y: 0, n: 0, x: 0 };
  rows.forEach((r) => { c[r.v] = (c[r.v] || 0) + 1; });
  const diffs = rows.filter((r) => r.diff);
  const li = (r) => `<li>${esc(r.d)} <a href="${esc(r.u)}">${esc(r.t)}</a>：${VOTE_LABEL[r.v]}（${esc(r.g)} 賛成${r.gy}・反対${r.gn}）</li>`;
  return `<h2>本会議での賛否（参議院）</h2>
    <p>この期間の本会議の記名投票${fmt(rows.length)}件で、賛成${fmt(c.y)}・反対${fmt(c.n)}・投票なし${fmt(c.x)}。会派の多数と異なる投票${fmt(diffs.length)}件。</p>
    ${diffs.length ? `<h3>会派の多数と異なる投票</h3><ul>${diffs.slice(0, 10).map(li).join("")}</ul>` : ""}
    <h3>最近の投票</h3><ul>${rows.slice(0, 10).map(li).join("")}</ul>
    <p>出典：参議院「本会議投票結果」。</p>`;
}

const memberLive = (id) => (existsSync(`public/live/${id}.json`) ? JSON.parse(readFileSync(`public/live/${id}.json`, "utf8")) : []);
let comCount = 0;              // 会議ページの数（全期間）
let themeCount = 0;            // テーマページの数（全期間）
const PAST = data.periods.slice(1);
const urlIn = (p, rest) => `${p === LATEST ? "" : `/${periodSlug(p)}`}${rest}`;

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const fmt = (v) => (v == null ? "—" : Number(v).toLocaleString("ja-JP"));
const partyOf = (m) => m.party || m.group;

// 抜粋（静的ページ用に3件）。会議単位のデータがあれば各会議の先頭抜粋を使う。
function excerptsOf(m) {
  if (m.recentSittings && m.recentSittings.length) {
    return m.recentSittings.slice(0, 3).filter((s) => (s.excerpts || []).length).map((s) => ({
      date: s.date, meeting: s.meeting, excerpt: s.excerpts[0].excerpt, url: s.excerpts[0].url || s.url,
    }));
  }
  return (m.recentQuestions || []).slice(0, 3);
}

// 構造化データ（JSON-LD）。</script> を含まないよう < を逃がす
const ld = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, "\\u003c")}</script>`;

// パンくず（BreadcrumbList）。途中の階層はURLの区切りから名前を当て、最後はそのページの名前にする。
// 過去の期間（/2025/…）は期間名の階層を挟む。トップ（/）には付けない
const CRUMB = { giin: "国会議員一覧", kaigi: "委員会・会議", theme: "政策テーマ", ken: "都道府県", kiji: "読みもの", wadai: "話題のまとめ",
  chumoku: "今週の注目議員", shingi: "国会の質問者一覧", news: "お知らせ", shinchaku: "最近の話題" };
const pageName = (title) => String(title).replace(/\s*[|｜]\s*国会ウォッチ.*$/, "").trim();
function crumbLd(path, title, crumb) {
  const segs = path.split("/").filter(Boolean);
  if (!segs.length) return null;
  const items = [["国会ウォッチ", "/"]];
  let acc = "";
  segs.forEach((s, i) => {
    acc += `/${s}`;
    const name = base && acc === base ? periodName(period)
      : i < segs.length - 1 ? (CRUMB[s] || s)
      : crumb || CRUMB[s] || pageName(title);
    items.push([name, `${acc}/`]);
  });
  return { "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: items.map(([name, p], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${ORIGIN}${p}` })) };
}

// OGP画像（scripts/og_images.mjs が dist/og/ に生成）。最新の名簿にいる議員は議員ごとの画像、それ以外は共通の画像
const LATEST_IDS = new Set(data.periods[0].members.map((m) => m.id));
const ogImage = (id) => `${ORIGIN}/og/${id && LATEST_IDS.has(id) ? id : "default"}.png`;

function metaBlock({ title, desc, path, type = "article", jsonld = null, image = null, feed = null, noindex = false, crumb = null }) {
  const bc = mode !== "archive" ? crumbLd(path, title, crumb) : null;
  return [
    // 更新を受け取るRSS（scripts/feeds.mjs が dist/feed/ に生成）
    ...(feed && mode !== "archive" ? [`<link rel="alternate" type="application/rss+xml" title="${esc(feed.title)}" href="${ORIGIN}${feed.path}">`] : []),
    // アーカイブは最新ページと内容が重なるため検索結果に出さない（リンクはたどらせる）。
    // 過去の期間で発言の記録が無い議員のページも、中身がほぼ空なので同じ扱い（noindex）
    ...(mode === "archive" || noindex ? [`<meta name="robots" content="noindex,follow">`] : []),
    `<meta name="description" content="${esc(desc)}">`,
    `<link rel="canonical" href="${ORIGIN}${path}">`,
    `<meta property="og:type" content="${type}">`,
    `<meta property="og:locale" content="ja_JP">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${ORIGIN}${path}">`,
    `<meta property="og:site_name" content="国会ウォッチ">`,
    `<meta property="og:image" content="${image || ogImage(null)}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    ...(jsonld && mode !== "archive" ? [ld(jsonld)] : []),
    ...(bc ? [ld(bc)] : []),
  ].join("\n");
}

const jdate = (s) => {
  const [y, mo, d] = String(s || "").split("-").map(Number);
  return !y ? "" : d ? `${y}年${mo}月${d}日` : mo ? `${y}年${mo}月` : `${y}年`;
};
const RESULT = { 当: "当選", 比当: "比例で当選", 繰当: "繰上当選", 落: "落選" };

// 経歴（事実の項目だけ）。出典はWikipedia日本語版の記事と版
function careerHtml(m) {
  const pr = profiles[m.id];
  if (!pr || !pr.wiki) return "";
  const rows = [];
  if (pr.birthDate) rows.push(`<li>生年月日：${esc(jdate(pr.birthDate))}</li>`);
  if (pr.birthPlace) rows.push(`<li>出生地：${esc(pr.birthPlace)}</li>`);
  if ((pr.schools || []).length) rows.push(`<li>学歴：${pr.schools.map(esc).join("／")}</li>`);
  if ((pr.prevJobs || []).length) rows.push(`<li>前職：${pr.prevJobs.map(esc).join("／")}</li>`);
  if ((pr.parties || []).length) rows.push(`<li>所属政党の移り変わり：${pr.parties.map((x) => esc(x.party)).join(" → ")}</li>`);
  const els = [...(pr.elections || [])].reverse().map((e) =>
    `<li>${esc(jdate(e.date))} ${esc(e.name)}（${esc([e.district, e.party].filter(Boolean).join("・"))}）${esc(RESULT[e.result] || e.result)}${e.votes != null ? ` ${fmt(e.votes)}票` : ""}</li>`).join("");
  return `
    <h2>経歴</h2>
    <ul>${rows.join("")}</ul>
    ${els ? `<h2>選挙歴</h2><ul>${els}</ul>` : ""}
    <p>経歴・選挙歴の出典：Wikipedia日本語版「<a href="${esc(pr.wiki.url)}">${esc(pr.wiki.title)}</a>」の記載から事実のみを抽出（CC BY-SA 4.0）。</p>`;
}

const stripGrad = (s) => s.replace(/(卒業|修了|中退|満期退学|単位取得退学)$/, "").trim();

// WebPage＋Person（schema.org）。経歴データがあれば生年月日・出身・学歴・関連URLも載せる。
// ProfilePage は使わない。Google の決まりでは「サイトに所属する人・組織」のページ（投稿者の紹介など）だけが対象で、
// 第三者として議員の記録をまとめるページには当てはまらない
function memberLd(m, path) {
  const pr = profiles[m.id] || {};
  const links = pr.links || {};
  const sameAs = [pr.wiki && pr.wiki.url, links.site, links.x, links.instagram, links.youtube, links.facebook,
    m.profileUrl].filter(Boolean);
  const person = {
    "@type": "Person",
    name: m.name,
    ...(m.realName ? { alternateName: m.realName } : {}),
    jobTitle: `${m.house}議院議員`,
    ...(m.groupFull || partyOf(m) ? { affiliation: { "@type": "Organization", name: m.groupFull || partyOf(m) } } : {}),
    ...(pr.birthDate ? { birthDate: pr.birthDate } : {}),
    ...(pr.birthPlace ? { birthPlace: { "@type": "Place", name: pr.birthPlace } } : {}),
    ...((pr.schools || []).length ? { alumniOf: pr.schools.map((x) => ({ "@type": "EducationalOrganization", name: stripGrad(x) })) } : {}),
    ...(sameAs.length ? { sameAs } : {}),
    ...(photoOf(m.id) ? { image: photoUrl(m.id) } : {}),
  };
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebPage", "@id": `${ORIGIN}${path}`, url: `${ORIGIN}${path}`, name: `${m.name}の${recordWord(m)}`,
        inLanguage: "ja", isPartOf: { "@type": "WebSite", name: "国会ウォッチ", url: `${ORIGIN}/` }, mainEntity: person },
    ],   // パンくずは metaBlock が付ける
  };
}

// 関連する議員へのリンク（同じ院・当選回数、同じ会派）。クローラが議員ページ間をたどれるようにする
function relatedHtml(m) {
  const link = (x) => `<a href="${base}/giin/${esc(x.id)}/">${esc(x.name)}</a>`;
  const by = (f) => period.members.filter((x) => x.id !== m.id && f(x))
    .sort((a, b) => b.questionCount - a.questionCount).slice(0, 30);
  const coh = by((x) => x.house === m.house && x.electionCount === m.electionCount);
  const par = by((x) => x.house === m.house && partyOf(x) === partyOf(m));
  return [
    coh.length ? `<h2>同じ当選回数（${esc(m.house)}議院・${esc(m.electionCount)}回）の議員</h2><p>${coh.map(link).join("／")}</p>` : "",
    par.length ? `<h2>同じ会派（${esc(partyOf(m))}・${esc(m.house)}議院）の議員</h2><p>${par.map(link).join("／")}</p>` : "",
  ].join("\n");
}

// ── 国会の質問者一覧（審議中継の速報） ──
const LIVE_DAYS = (LIVE && LIVE.days) || [];
const LIVE_BY = new Map(LATEST.members.map((m) => [m.id, m]));
const liveWho = (q) => { const m = LIVE_BY.get(q.id); return m ? `<a href="/giin/${esc(m.id)}/">${esc(m.name)}</a>` : esc(q.name); };
const liveName = (q) => (LIVE_BY.get(q.id) || q).name.replace(/\s/g, "");
const liveOf = (q) => { const m = LIVE_BY.get(q.id); return esc(m ? partyOf(m) : q.label); };
const meetName = (m) => (m.cid ? `<a href="/kaigi/${esc(m.cid)}/">${esc(m.name)}</a>` : esc(m.name));
const dayLink = (d, t) => `<a href="/shingi/${d}/">${esc(t || mdJ(d))}</a>`;
// 日付ごとの短い一覧（画面の LiveList と同じ中身）
function liveListHtml(days) {
  return days.map((x) => {
    const { ask } = dayMeetings(LIVE.meetings.filter((m) => m.date === x[0]));
    return `<h3>${dayLink(x[0])}（${esc(dayCount(x))}）</h3><ul>${ask.map((m) => {
      const gs = groupPeople(askersOf(m));
      const ppl = gs.map(([k, xs]) => `${askHead(gs, k)[0]} ${xs.map((q) => `${liveWho(q)}（${liveOf(q)}）`).join("、")}`).join("／");
      const ag = (m.agenda || []).length ? `（${esc(m.agenda.map(shortAgenda).join("／"))}）` : "";
      return `<li>${esc(m.house)}議院 ${meetName(m)}${ag}：${ppl}</li>`;
    }).join("")}</ul>`;
  }).join("\n");
}
// 1つの会議の質問者を発言順に（画面の MeetCard と同じ中身）
function meetHtml(m, head) {
  const gs = groupPeople(askersOf(m));
  const lists = gs.map(([k, xs]) => {
    const [h, sub] = askHead(gs, k);
    return `<p>${h} ${xs.length}名${sub ? `（${sub}）` : ""}</p><ol>${xs.map((q) =>
      `<li>${q.start ? `${esc(q.start)} ` : ""}${liveWho(q)}（${liveOf(q)}${q.min != null ? `・${q.min}分` : ""}）</li>`).join("")}</ol>`;
  }).join("");
  const more = groupPeople(m.people, ["report", "answer", "gov"]).map(([k, xs]) => `<p>${KIND_LABEL[k]}：${xs.map(liveWho).join("、")}</p>`).join("");
  return `<h3>${head}</h3>${(m.agenda || []).length ? `<p>${esc(m.agenda.map(shortAgenda).join("／"))}</p>` : ""}${lists}${more}<p><a href="${esc(m.url)}">中継映像</a>${m.minutes != null ? `（${m.minutes}分）` : ""}</p>`;
}
const dayIndexHtml = (cur) => [...new Set(LIVE_DAYS.map(([d]) => d.slice(0, 7)))].map((ym) =>
  `<p>${Number(ym.slice(0, 4))}年${Number(ym.slice(5))}月：${LIVE_DAYS.filter(([d]) => d.startsWith(ym)).map(([d]) => (d === cur ? esc(mdJ(d)) : dayLink(d))).join("／")}</p>`).join("\n");
const LIVE_NOTE = "衆議院・参議院のインターネット審議中継の発言者一覧による速報です。正式な記録は会議録です。";

function memberLiveHtml(m) {
  if (mode !== "latest") return "";
  const rows = memberLive(m.id).slice(0, 10);
  if (!rows.length) return "";
  return `<h2>最近の質疑・答弁（速報）</h2><ul>${rows.map((r) =>
    `<li>${esc(r.date)} ${esc(r.house)}議院 ${esc(r.meeting)}（${esc(KIND[r.kind] || r.kind)}${r.min != null ? `・${r.min}分` : ""}）${r.url ? `<a href="${esc(r.url)}">映像</a>` : ""}</li>`).join("")}</ul><p>${LIVE_NOTE}</p>`;
}

function emitLive() {
  if (!LIVE || !LIVE_DAYS.length) return 0;
  const page = ({ title, desc, path, crumb, body }) => {
    mkdirSync(`dist${path}`, { recursive: true });
    writeFileSync(`dist${path}index.html`, tpl
      .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
      .replace("</head>", `${metaBlock({ title, desc, path, type: "website", crumb, feed: { title: "国会の質疑（審議中継の速報）RSS", path: "/feed/shingi.xml" } })}\n</head>`)
      .replace('<div id="root"></div>', `<div id="root">${body}</div>`));
    urls.push(`${ORIGIN}${path}`);
  };
  const newest = mdJ(LIVE_DAYS[0][0]);
  page({
    title: `${ASK_TITLE} | 国会ウォッチ`, path: "/shingi/",
    desc: `国会の委員会や本会議で質問に立った議員の一覧。会議ごとに発言順・会派・持ち時間と中継映像へのリンクを、開催日別・委員会別にまとめています。最新は${newest}。`,
    body: `
  <article>
    <h1>国会の質問者一覧（速報）</h1>
    <p>国会の委員会や本会議で質問に立った議員を開催日ごとにまとめています。最新は${newest}です。${LIVE_NOTE}</p>
    <p><a href="/kaigi/">委員会から探す</a></p>
    ${liveListHtml(LIVE_DAYS.filter(([d]) => d >= LIVE.from).slice(0, 3))}
    <h2>開催日から探す</h2>
    ${dayIndexHtml()}
    <p><a href="/giin/">議員一覧へ</a></p>
  </article>`,
  });
  LIVE_DAYS.forEach((x, i) => {
    const [d, n, q, all] = x;
    const { ask, rest } = dayMeetings(JSON.parse(readFileSync(`public/live-day/${d}.json`, "utf8")));
    const near = [LIVE_DAYS[i + 1] && `前の開催日 ${dayLink(LIVE_DAYS[i + 1][0])}`, i > 0 && `次の開催日 ${dayLink(LIVE_DAYS[i - 1][0])}`].filter(Boolean).join("／");
    const lead = `${ymdJ(d)}に開かれた国会の会議${n}件で${q ? `質問に立った議員${q}名${all > q ? `と、討論などで発言した議員${all - q}名` : ""}` : `発言した議員${all}名`}の一覧。`;
    const names = ask.map((m) => `${m.house === "衆" ? "衆院" : "参院"}${m.name}：${askersOf(m).map(liveName).join("、")}。`).join("");
    page({
      title: `${dayTitle(x)} | 国会ウォッチ`, path: `/shingi/${d}/`, crumb: ymdJ(d), desc: (lead + names).slice(0, 120),
      body: `
  <article>
    <h1>${esc(dayName(x))}（速報）</h1>
    <p>${esc(lead)}${LIVE_NOTE}</p>
    ${near ? `<p>${near}</p>` : ""}
    ${["衆", "参"].map((h) => { const xs = ask.filter((m) => m.house === h); return xs.length ? `<h2>${HOUSE_NAME[h]}</h2>${xs.map((m) => meetHtml(m, meetName(m))).join("\n")}` : ""; }).join("\n")}
    ${rest.length ? `<p>議員の発言が無い会議（委員長の進行だけ）：${rest.map((m) => `<a href="${esc(m.url)}">${esc(m.house)} ${esc(m.name)}</a>`).join("／")}</p>` : ""}
    <h2>ほかの開催日</h2>
    ${dayIndexHtml(d)}
    <p><a href="/shingi/">国会の質問者一覧へ</a>／<a href="/kaigi/">委員会から探す</a></p>
  </article>`,
    });
  });
  return 1 + LIVE_DAYS.length;
}

// ── 会議（委員会等）のページ ──
const HOUSE_NAME = { 衆: "衆議院", 参: "参議院", 両院: "両院" };
const comTitle = (c) => `${HOUSE_NAME[c.house] || c.house} ${c.name}`;

function meetingsHtml(m) {
  // 政府の役職の議員は質疑の会議が無いので、答弁に立った会議を出す
  if (m.govSide && !(m.meetings || []).length) {
    const as = answeredMeetings(period, m.id).slice(0, 8);
    if (!as.length) return "";
    return `<h2>答弁に立った会議</h2><ul>${as.map(([c, k]) => mode !== "archive"
      ? `<li><a href="${base}/kaigi/${esc(c.id)}/">${esc(comTitle(c))}</a>（${k}回）</li>`
      : `<li>${esc(comTitle(c))}（${k}回）</li>`).join("")}</ul>`;
  }
  const xs = (m.meetings || []).slice(0, 8);
  if (!xs.length) return "";
  const li = xs.map((x) => x.cid && mode !== "archive"
    ? `<li><a href="${base}/kaigi/${esc(x.cid)}/">${esc(x.name)}</a>（質疑の発言${fmt(x.count)}件）</li>`
    : `<li>${esc(x.name)}（質疑の発言${fmt(x.count)}件）</li>`).join("");
  return `<h2>よく質疑に立った会議</h2><ul>${li}</ul>`;
}

// 会議の質疑の発言数・質疑した議員の数。現在は議員でない人（formerQuestioners）も含めた全体で数える
const comQ = (c) => (c.questioners || []).reduce((a, q) => a + q.count, 0) + (c.formerQuestioners || []).reduce((a, f) => a + f.count, 0);
const comN = (c) => (c.questioners || []).length + (c.formerQuestioners || []).length;

// 審議中継の速報での、その委員会の最近の会議（新しい順）。最新の期間のページだけに出す
const comLive = (c) => { const f = `public/live-kaigi/${c.id}.json`; return mode === "latest" && existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : []; };
const comLast = (c) => { const [m] = comLive(c); return m ? `最近の質疑 ${mdJ(m.date)}${askersOf(m).length}名・` : ""; };
const isAsk = (c) => mode === "latest" && (comLive(c).length > 0 || comN(c) > 0);   // 名前を「質問者一覧」にするか（App.jsx の comPageName と同じ）

function committeeIndexHtml(coms) {
  const sec = ["衆", "参", "両院"].map((h) => {
    const xs = coms.filter((c) => c.house === h);
    if (!xs.length) return "";
    return `<h2>${HOUSE_NAME[h]}</h2><ul>${xs.map((c) =>
      `<li><a href="${base}/kaigi/${esc(c.id)}/">${esc(c.name)}</a>（${comLast(c)}開催${fmt(c.sittingCount)}回・質疑の発言${fmt(comQ(c))}件・質疑した議員${fmt(comN(c))}名）</li>`).join("")}</ul>`;
  }).join("\n");
  return `
  <article>
    <h1>${mode === "latest" && LIVE ? "委員会ごとの質問者一覧" : `委員会・会議から探す${esc(asOfNote)}`}</h1>
    ${mode === "latest" && LIVE ? `<p><a href="/shingi/">日付から探す</a></p>` : ""}<p>集計期間 ${esc(period.dateFrom)}〜${esc(shownUntil(period))} に開かれた国会の会議と、質疑した議員の数。</p>
    ${sec}
    <p><a href="${base}/">議員一覧へ</a></p>
  </article>`;
}

function committeeHtml(c) {
  const live = comLive(c);
  const byId = new Map(period.members.map((m) => [m.id, m]));
  const who = (q) => { const m = q.id && byId.get(q.id); return m ? `<a href="${base}/giin/${esc(m.id)}/">${esc(m.name)}</a>` : esc(q.name || q.id); };
  const qs = (c.questioners || []).map((q) => { const m = byId.get(q.id);
    return `<li>${who(q)}${m ? `（${esc(partyOf(m))}・${esc(m.house)}議院）` : ""} 質疑の発言${fmt(q.count)}件・${fmt(q.sittings)}回の会議</li>`; }).join("");
  const sits = (c.sittings || []).slice(0, 30).map((g) =>
    `<li>${esc(g.date)} ${esc(g.issue || "")}：${g.questioners.length ? g.questioners.map(who).join("、") : "議員の質疑なし"}${g.url ? `（<a href="${esc(g.url)}">会議録</a>）` : ""}</li>`).join("");
  return `
  <article>
    <h1>${esc(comTitle(c))}${isAsk(c) ? "の質問者一覧" : `で質疑した議員${esc(asOfNote)}`}</h1>
    ${live.length ? `<h2>最近の質問者（速報）</h2>${live.map((g) => meetHtml(g, dayLink(g.date))).join("\n")}<p>${LIVE_NOTE}</p><h2>会議録の集計</h2>` : ""}<p>集計期間 ${esc(period.dateFrom)}〜${esc(shownUntil(period))}：会議の開催${fmt(c.sittingCount)}回、議員の質疑の発言${fmt(comQ(c))}件、質疑した議員${fmt(comN(c))}名。</p>
    ${qs ? `<h2>質疑した議員（発言の多い順）</h2><ul>${qs}</ul>` : ""}
    ${sits ? `<h2>開催ごとの発言者（新しい順）</h2><ul>${sits}</ul>` : ""}
    <p>出典：国会会議録検索システム（国立国会図書館）。本ページは公開情報を整理した非公式のものです。</p>
    <p><a href="${base}/kaigi/">会議の一覧へ</a>／<a href="${base}/">議員一覧へ</a></p>
  </article>`;
}

// 会議の一覧と各会議のページを書き出す（最新・過去の期間のみ）
function emitCommittees(outDir) {
  const coms = period.committees || [];
  if (!coms.length || mode === "archive") return 0;
  const page = (title, desc, path, body) => tpl
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace("</head>", `${metaBlock({ title, desc, path, type: "website" })}\n</head>`)
    .replace('<div id="root"></div>', `<div id="root">${body}</div>`);
  mkdirSync(`${outDir}/kaigi`, { recursive: true });
  const ipath = `${base}/kaigi/`;
  writeFileSync(`${outDir}/kaigi/index.html`, page(`${mode === "latest" && LIVE ? COM_ASK_TITLE : `委員会・会議から探す${asOfNote}`} | 国会ウォッチ`,
    `国会の委員会・会議ごとに、質疑した議員と開催ごとの発言者をまとめた一覧（${period.dateFrom}〜${shownUntil(period)}）。`, ipath, committeeIndexHtml(coms)));
  urls.push(`${ORIGIN}${ipath}`);
  for (const c of coms) {
    const path = `${base}/kaigi/${c.id}/`;
    const top = (c.questioners || []).slice(0, 3).map((q) => (period.members.find((m) => m.id === q.id) || {}).name).filter(Boolean);
    const [g] = comLive(c);
    const ask = g ? askersOf(g) : [];
    const desc = g
      ? `${comTitle(c)}の質問者を開催日ごとにまとめた一覧。直近の${mdJ(g.date)}は${ask.slice(0, 5).map(liveName).join("、")}${ask.length > 5 ? `ほか${ask.length - 5}名` : ""}。${comN(c) >= 5 ? `${period.dateFrom.slice(0, 4)}年の会議録では${c.sittingCount}回の開催で${comN(c)}名が質疑。` : ""}`
      : `${comTitle(c)}（${period.dateFrom}〜${shownUntil(period)}）：開催${c.sittingCount}回、質疑した議員${comN(c)}名。` +
        (top.length ? `${top.join("・")}ほか。` : "");
    mkdirSync(`${outDir}/kaigi/${c.id}`, { recursive: true });
    writeFileSync(`${outDir}/kaigi/${c.id}/index.html`,
      page(`${comTitle(c)}${isAsk(c) ? "の質問者一覧（開催日別）" : `で質疑した議員${asOfNote}`} | 国会ウォッチ`, desc.slice(0, 120), path, committeeHtml(c)));
    urls.push(`${ORIGIN}${path}`);
  }
  return coms.length;
}

// テーマの一覧は split_data.mjs が core.json の periods[].themeIndex に入れている
const THEME_IDX = existsSync("src/data/gen/core.json")
  ? new Map(JSON.parse(readFileSync("src/data/gen/core.json", "utf8")).periods.map((p) => [p.label, p.themeIndex || []]))
  : new Map();

// ── 政策テーマのページ（split_data.mjs が public/theme-data/ に書き出したもの） ──
function emitThemes(outDir) {
  const ts = THEME_IDX.get(period.label) || [];
  if (!ts.length || mode === "archive") return 0;
  const byId = new Map(period.members.map((m) => [m.id, m]));
  const who = (q) => { const m = q.id && byId.get(q.id); return m ? `<a href="${base}/giin/${esc(m.id)}/">${esc(m.name)}</a>` : esc(q.name || q.id); };
  const page = (title, desc, path, body) => tpl
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace("</head>", `${metaBlock({ title, desc, path, type: "website" })}\n</head>`)
    .replace('<div id="root"></div>', `<div id="root">${body}</div>`);
  const span = `${period.dateFrom}〜${shownUntil(period)}`;
  mkdirSync(`${outDir}/theme`, { recursive: true });
  const ipath = `${base}/theme/`;
  const idx = `
  <article>
    <h1>政策テーマ・キーワードから探す${esc(asOfNote)}</h1>
    <p>国会の委員会・会議を政策テーマにまとめ、テーマごとに質疑した議員と会議を一覧にしています（集計期間 ${esc(span)}）。${esc(THEME_NOTE)}</p>
    <ul>${ts.map((t) => `<li><a href="${base}/theme/${esc(t.slug)}/">${esc(t.name)}</a>：${esc(t.desc)}（会議${t.committees.length}・開催${fmt(t.sittingCount)}回・質疑した議員${fmt(t.questionerCount)}名）</li>`).join("")}</ul>
    <p>会議録のキーワード検索は、ブラウザで表示したこのページから使えます。</p>
    <p><a href="${base}/">議員一覧へ</a></p>
  </article>`;
  writeFileSync(`${outDir}/theme/index.html`, page(`政策テーマ・キーワードから探す${asOfNote} | 国会ウォッチ`,
    `経済・社会保障・外交安全保障など政策テーマごとに、国会で質疑した議員と会議をまとめた一覧（${span}）。`, ipath, idx));
  urls.push(`${ORIGIN}${ipath}`);
  for (const t of ts) {
    const f = `public/theme-data/${period.label}/${t.slug}.json`;
    if (!existsSync(f)) continue;
    const d = JSON.parse(readFileSync(f, "utf8"));
    const qs = d.questioners.slice(0, 30).map((q) => { const m = byId.get(q.id);
      return `<li>${who(q)}${m ? `（${esc(partyOf(m))}・${esc(m.house)}議院）` : ""} 質疑の発言${fmt(q.count)}件</li>`; }).join("");
    const sits = d.sittings.slice(0, 20).map((g) =>
      `<li>${esc(g.date)} <a href="${base}/kaigi/${esc(g.cid)}/">${esc(HOUSE_NAME[g.house] || g.house)} ${esc(g.name)}</a> ${esc(g.issue)}：${g.questioners.map(who).join("、")}${g.url ? `（<a href="${esc(g.url)}">会議録</a>）` : ""}</li>`).join("");
    const top = d.questioners.slice(0, 3).map((q) => (byId.get(q.id) || {}).name).filter(Boolean);
    const body = `
  <article>
    <h1>${esc(t.name)}の国会質疑${esc(asOfNote)}</h1>
    <p>${esc(t.desc)}。集計期間 ${esc(span)}：会議${t.committees.length}・開催${fmt(t.sittingCount)}回・質疑の発言${fmt(t.questionCount)}件・質疑した議員${fmt(t.questionerCount)}名。</p>
    <p>${esc(THEME_NOTE)}</p>
    <h2>このテーマの会議</h2><ul>${t.committees.map((c) => `<li><a href="${base}/kaigi/${esc(c.id)}/">${esc(comTitle(c))}</a></li>`).join("")}</ul>
    ${qs ? `<h2>質疑した議員（発言の多い順）</h2><ul>${qs}</ul>` : ""}
    ${sits ? `<h2>最近の会議と質疑者</h2><ul>${sits}</ul>` : ""}
    <p>出典：国会会議録検索システム（国立国会図書館）。本ページは公開情報を整理した非公式のものです。</p>
    <p><a href="${base}/theme/">テーマの一覧へ</a>／<a href="${base}/">議員一覧へ</a></p>
  </article>`;
    const path = `${base}/theme/${t.slug}/`;
    mkdirSync(`${outDir}/theme/${t.slug}`, { recursive: true });
    writeFileSync(`${outDir}/theme/${t.slug}/index.html`, page(`${t.name}の国会質疑${asOfNote} | 国会ウォッチ`,
      `${t.name}（${t.desc}）の国会の会議で質疑した議員${t.questionerCount}名と最近の会議（${span}）。${top.length ? `${top.join("・")}ほか。` : ""}`.slice(0, 120), path, body));
    urls.push(`${ORIGIN}${path}`);
  }
  return ts.length;
}

// 同じ議員の他の期間のページへのリンク（期間ごとに別URL）
function otherPeriodsHtml(m) {
  if (mode === "archive") return "";
  // 過去の期間は、その期間に発言の記録がある場合だけリンクする（空のページは noindex にしているため）
  const others = data.periods.filter((p) => p !== period && p.members.some((x) => x.id === m.id && (x.active || p === LATEST)));
  if (!others.length) return "";
  return `<p>他の期間：${others.map((p) => `<a href="${urlIn(p, `/giin/${esc(m.id)}/`)}">${esc(periodName(p))}${p === LATEST ? "（最新）" : ""}</a>`).join("／")}</p>`;
}

// ── 最新の期間に発言の記録が無い議員 ──
// ページが「0件」だけにならないよう、所属している委員会と、前の期間の発言（件数・会議・抜粋）を載せる
const ROLE_NAME = { 長: "委員長", 理: "理事", 幹: "幹事" };
const answerId = (a) => (typeof a === "string" ? a : a && a.id);
// その期間に答弁に立った会議（回数の多い順）。政府の役職の議員は質疑の会議が無いため
function answeredMeetings(p, id) {
  const n = new Map();
  for (const c of p.committees || []) for (const st of c.sittings || [])
    if ((st.answerers || []).some((a) => answerId(a) === id)) n.set(c, (n.get(c) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]);
}
function quietHtml(m) {
  if (mode !== "latest" || m.active) return "";
  const out = [];
  if ((m.committees || []).length) {
    out.push(`<h2>所属している委員会</h2><ul>${m.committees.map((c) =>
      `<li>${esc(c.name)}${ROLE_NAME[c.role] ? `（${ROLE_NAME[c.role]}）` : ""}</li>`).join("")}</ul>`);
  }
  for (const p of PAST) {
    const x = p.members.find((y) => y.id === m.id);
    if (!x || !x.active) continue;
    const pb = `/${periodSlug(p)}`;
    const nm = periodName(p);
    const parts = [
      x.questionCount > 0 ? `質疑の発言${fmt(x.questionCount)}件${x.questionSittings ? `（${fmt(x.questionSittings)}回の会議）` : ""}` : "",
      x.answerCount > 0 ? `答弁${fmt(x.answerCount)}件` : "",
      x.procedureCount > 0 ? `議事進行${fmt(x.procedureCount)}件` : "",
    ].filter(Boolean).join("、");
    const meets = x.govSide
      ? answeredMeetings(p, m.id).slice(0, 5).map(([c, k]) => `<li><a href="${pb}/kaigi/${esc(c.id)}/">${esc(comTitle(c))}</a>（${k}回）</li>`)
      : (x.meetings || []).slice(0, 5).map((c) => `<li>${c.cid ? `<a href="${pb}/kaigi/${esc(c.cid)}/">${esc(c.name)}</a>` : esc(c.name)}（質疑の発言${fmt(c.count)}件）</li>`);
    const qs = excerptsOf(x).slice(0, 2).map((q) => `
      <section><h3>${esc(q.date)}　${esc(q.meeting)}</h3><p>${esc(q.excerpt)}</p><p><a href="${esc(q.url)}">会議録で全文を読む</a></p></section>`).join("");
    out.push(`<h2>${esc(nm)}の国会での発言</h2>
      <p>${esc(nm)}は${x.govSide ? "政府の役職（大臣・副大臣・政務官など）として" : ""}${parts}。${(x.chairOf || []).length ? `${x.chairOf.slice(0, 3).map(esc).join("・")}で議事進行役（委員長等）を務めました。` : ""}</p>
      ${meets.length ? `<h3>${x.govSide ? "答弁に立った会議" : "質疑に立った会議"}</h3><ul>${meets.join("")}</ul>` : ""}
      ${qs}
      <p><a href="${pb}/giin/${esc(m.id)}/">${esc(nm)}の記録を詳しく見る</a></p>`);
    break;   // 直前の期間だけ
  }
  return out.join("\n");
}

function memberHtml(m) {
  const band =
    m.cohortPercentile == null ? "" :
    m.cohortPercentile >= 80 ? "当選回数が同じ議員の中で上位" :
    m.cohortPercentile >= 60 ? "当選回数が同じ議員の中でやや多い" :
    m.cohortPercentile >= 40 ? "当選回数が同じ議員なみ" :
    m.cohortPercentile >= 20 ? "当選回数が同じ議員の中でやや少ない" : "当選回数が同じ議員の中で下位";
  const qs = excerptsOf(m).map((q) => `
    <section>
      <h3>${esc(q.date)}　${esc(q.meeting)}</h3>
      <p>${esc(q.excerpt)}</p>
      <p><a href="${esc(q.url)}">会議録で全文を読む</a></p>
    </section>`).join("");
  return `
  <article>
    <h1>${esc(m.name)}（${esc(partyOf(m))}・${esc(m.house)}議院）の国会での発言記録${esc(asOfNote)}</h1>
    ${photoFig(m)}
    ${m.realName ? `<p>本名：${esc(m.realName)}（${esc(m.house)}議院の公表による）</p>` : ""}
    <p>選挙区：${esc(m.district)}（${esc(m.districtType)}）／当選${esc(m.electionCount)}回${m.firstElected ? `・初当選${esc(m.firstElected)}年` : ""}${m.post ? `／${esc(m.house)}議院${esc(m.post)}` : ""}</p>
    ${!m.active ? `<p>集計期間 ${esc(period.dateFrom)}〜${esc(shownUntil(period))} の会議録に${esc(m.name)}議員の質疑・答弁・議事進行の発言の記録はありません${m.formalCount > 0 ? `（委員長報告や趣旨説明など${fmt(m.formalCount)}件のみ）` : ""}。${mode === "latest" ? "会議録は会議の数週間後に公開されるため直近の発言は含まれません。" : ""}</p>` : `
    <p>集計期間 ${esc(period.dateFrom)}〜${esc(shownUntil(period))}：
       質疑の発言${fmt(m.questionCount)}件${m.questionSittings != null ? `（${fmt(m.questionSittings)}回の会議）` : ""}、答弁${fmt(m.answerCount)}件、議事進行${fmt(m.procedureCount)}件${m.formalCount > 0 ? `、委員長報告や趣旨説明など${fmt(m.formalCount)}件` : ""}。
       ${m.govSide ? "この期間は政府の役職として答弁に立っているため、質疑数の比較の対象外。" : ""}
       ${band ? `質疑の発言数は同じ当選回数の議員${esc(m.cohortSize)}名の中で${band}（中央値${esc(m.cohortMedian)}件）。` : ""}
       ${m.partyRank != null ? `同じ会派（${esc(partyOf(m))}・${esc(m.house)}議院${esc(m.partySize)}名）の中では${esc(m.partyRank)}位。` : ""}</p>`}
    ${quietHtml(m)}
    ${wadaiHtml(m)}
    ${sonogoHtml(m)}
    ${memberTopicsHtml(m)}
    ${spikesHtml(m)}
    ${qs ? `<h2>質疑の記録（抜粋）</h2>${qs}` : ""}
    ${memberLiveHtml(m)}
    ${meetingsHtml(m)}
    ${termsHtml(m)}
    ${shuishoHtml(m)}
    ${votesHtml(m)}
    ${mode !== "archive" ? kenLinkHtml(m) : ""}
    ${careerHtml(m)}
    ${shobunHtml(m)}
    ${relatedHtml(m)}
    <p>出典：国会会議録検索システム（国立国会図書館）／衆議院・参議院 議員一覧${SHUISHO ? "・質問主意書" : ""}。本ページは公開情報を整理した非公式のものです。</p>
    ${mode === "archive" ? `<p>これは${esc(asOfNote.slice(1, -1))}のアーカイブです。会派・順位は当時のものです。<a href="/giin/${esc(m.id)}/">最新の情報を見る</a></p>` : ""}
    ${otherPeriodsHtml(m)}
    <p><a href="${base}/">議員一覧へ</a></p>
  </article>`;
}

// ── トップページ：description と canonical を注入 ──
const topDesc =
  `国会議員${period.members.length}名の質疑・答弁を国会会議録から自動集計し、当選回数の近い議員どうし・同じ会派の議員どうしで比較できるデータベース。`;

// 保存済みの時点アーカイブ（無ければ空）
const ARCH_INDEX = "src/data/archive/index.json";
const archives = existsSync(ARCH_INDEX)
  ? (JSON.parse(readFileSync(ARCH_INDEX, "utf8")).archives || [])
      .filter((a) => existsSync(`src/data/archive/${a.asOf}/site_data.json`))
  : [];
const slash = (s) => String(s).replaceAll("-", "/");
function archiveLinks() {
  if (!archives.length) return "";
  return `<p>過去の時点：${archives.map((a) => `<a href="/archive/${esc(a.asOf)}/">${esc(slash(a.asOf))}時点</a>`).join("／")}</p>`;
}

// トップにも本文を入れる（Reactが起動するまでの表示と、クローラ向けの全議員リンク）
// お知らせ（src/news.js）。/news/ は最新のときだけ作る
const newsLi = (x) => `<li>${esc(x.date)} ${x.href ? `<a href="${esc(x.href)}">${esc(x.text)}</a>` : esc(x.text)}</li>`;
// よく取り上げる言葉（pipeline/terms.py → site_data の terms）
function termsHtml(m) {
  if (!m.terms || !m.terms.length) return "";
  return `<h2>よく取り上げる言葉</h2><p>${m.terms.map(([w, n]) => `${esc(w)}（${n}）`).join("、")}</p>
    <p>質疑の発言から、他の議員に比べてよく使う言葉を計算で取り出したものです（括弧内はその言葉を含む発言の数）。</p>`;
}
// 議員ページから都道府県のページへ
function kenLinkHtml(m) {
  const ps = m.house === "衆" && m.districtType === "小選挙区" ? [String(m.district).replace(/\d+$/, "")]
    : m.house === "参" && m.districtType === "選挙区" ? String(m.district).split("・") : [];
  const ls = ps.map(prefByName).filter(Boolean);
  return ls.length ? `<p>${ls.map((p) => `<a href="/ken/${p.slug}/">${esc(prefLong(p.name))}の国会議員</a>`).join("／")}</p>` : "";
}

// 都道府県のページ（/ken/・/ken/{slug}/）。最新のときだけ作る
function emitKen() {
  if (mode !== "latest") return 0;
  const page = (title, desc, path, body) => tpl
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace("</head>", `${metaBlock({ title, desc, path, type: "website" })}\n</head>`)
    .replace('<div id="root"></div>', `<div id="root">${body}</div>`);
  const row = (m, label) => `<li>${esc(label)}：<a href="/giin/${esc(m.id)}/">${esc(m.name)}</a>（${esc(partyOf(m))}・当選${m.electionCount}回）${m.govSide ? "答弁側" : `質疑の発言${fmt(m.questionCount)}件`}</li>`;
  mkdirSync("dist/ken", { recursive: true });
  const idx = `<article><h1>都道府県から探す</h1><p>都道府県ごとに、小選挙区・参議院の選挙区から選ばれた議員と比例代表ブロックの議員をまとめています。</p>
    <ul>${PREFS.map((p) => { const r = membersOfPref(LATEST.members, p.name); return `<li><a href="/ken/${p.slug}/">${esc(prefLong(p.name))}の国会議員</a>（${r.smd.length + r.san.length}名）</li>`; }).join("")}</ul></article>`;
  writeFileSync("dist/ken/index.html", page("都道府県から探す | 国会ウォッチ", "47都道府県ごとの国会議員（衆議院の小選挙区・参議院の選挙区・比例代表ブロック）の一覧。", "/ken/", idx));
  urls.push(`${ORIGIN}/ken/`);
  for (const p of PREFS) {
    const { smd, san, pr, block } = membersOfPref(LATEST.members, p.name);
    const name = prefLong(p.name);
    const top = [...smd, ...san].filter((m) => !m.govSide).sort((a, b) => b.questionCount - a.questionCount).slice(0, 3).map((m) => m.name);
    const body = `<article>
    <h1>${esc(name)}の国会議員</h1>
    <p>${esc(name)}の小選挙区から選ばれた衆議院議員${smd.length}名、選挙区から選ばれた参議院議員${san.length}名と、比例代表${esc(block)}ブロックの衆議院議員${pr.length}名。質疑の発言数は${esc(LATEST.dateFrom)}〜${esc(LATEST.lastDate || LATEST.dateUntil)}の国会会議録から数えたものです。</p>
    <h2>衆議院 小選挙区</h2><ul>${smd.map((m) => row(m, `${m.district.slice(p.name.length)}区`)).join("")}</ul>
    <h2>参議院 選挙区</h2><ul>${san.map((m) => row(m, String(m.district).includes("・") ? `${m.district}（合区）` : "選挙区")).join("")}</ul>
    <h2>衆議院 比例代表 ${esc(block)}ブロック</h2><p>ブロック全体（${(PR_BLOCKS[block] || []).map(prefLong).join("・")}）から選ばれた議員です。</p><ul>${pr.map((m) => row(m, "比例")).join("")}</ul>
    <p>会派・選挙区は議員名簿の時点のものです。出典：衆議院・参議院 議員一覧／国会会議録検索システム（国立国会図書館）。</p>
    <p><a href="/ken/">都道府県の一覧へ</a>／<a href="/">トップへ</a></p>
  </article>`;
    mkdirSync(`dist/ken/${p.slug}`, { recursive: true });
    writeFileSync(`dist/ken/${p.slug}/index.html`, page(`${name}の国会議員（小選挙区・選挙区・比例） | 国会ウォッチ`,
      `${name}選出の国会議員${smd.length + san.length}名（衆議院 小選挙区${smd.length}・参議院 選挙区${san.length}）と比例${block}ブロックの議員の一覧。国会での質疑の発言数つき。${top.length ? `${top.join("・")}ほか。` : ""}`.slice(0, 120),
      `/ken/${p.slug}/`, body));
    urls.push(`${ORIGIN}/ken/${p.slug}/`);
  }
  return PREFS.length;
}

// /shashin/ ＝ 議員の写真のクレジット一覧（最新のときだけ）
function emitShashin() {
  if (mode !== "latest") return;
  const rows = period.members.filter((m) => photoOf(m.id));
  if (!rows.length) return;
  const title = "議員の写真について（クレジット） | 国会ウォッチ";
  const li = (m) => {
    const c = photoOf(m.id);
    const lic = c.licenseUrl ? `<a href="${esc(c.licenseUrl)}" rel="license">${esc(c.license)}</a>` : esc(c.license);
    return `<li><a href="/giin/${esc(m.id)}/">${esc(m.name)}</a>：${esc(c.artist)}（${esc(c.year)}年）／${lic}／<a href="${esc(c.page)}">Wikimedia Commons</a></li>`;
  };
  const html = tpl
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace("</head>", `${metaBlock({ title, desc: "国会ウォッチに載せている議員の顔写真の出典・作者・ライセンスの一覧。Wikimedia Commons の自由ライセンスの写真だけを使っています。", path: "/shashin/", type: "website", noindex: true })}\n</head>`)
    .replace('<div id="root"></div>', `<div id="root"><article><h1>議員の写真について</h1><p>議員の顔写真は、Wikimedia Commons にある自由に使えるライセンス（CC0・パブリックドメイン・CC BY・CC BY-SA）の写真のうち、撮影から10年以内のものだけを載せています。表示のため縮小し、一覧では顔のあたりを丸く切り抜いています。CC BY-SA の写真を加工したものは元と同じ CC BY-SA で提供します。</p><ul>${rows.map(li).join("")}</ul><p><a href="/">トップへ</a></p></article></div>`);
  mkdirSync("dist/shashin", { recursive: true });
  writeFileSync("dist/shashin/index.html", html);
}

function emitNews() {
  if (mode !== "latest" || !NEWS.length) return;
  const title = "お知らせ | 国会ウォッチ";
  const html = tpl
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace("</head>", `${metaBlock({ title, desc: "国会ウォッチの機能の追加・変更のお知らせ。", path: "/news/", type: "website" })}\n</head>`)
    .replace('<div id="root"></div>', `<div id="root"><article><h1>お知らせ</h1><p>機能の追加や大きな変更をお知らせします。データの定期更新はお知らせしていません。</p><ul>${NEWS.map(newsLi).join("")}</ul><p><a href="/">トップへ</a></p></article></div>`);
  mkdirSync("dist/news", { recursive: true });
  writeFileSync("dist/news/index.html", html);
  urls.push(`${ORIGIN}/news/`);
}

// 読みもの（src/kiji.js）。/kiji/ と /kiji/{slug}/ は最新のときだけ作る
const kijiLi = (k) => `<li><a href="/kiji/${esc(k.slug)}/">${esc(k.title)}</a>（${esc(k.date)}）${esc(k.desc)}</li>`;
const inlineHtml = (parts) => parts.map((x) => typeof x === "string" ? esc(x) : `<a href="${esc(x.href)}">${esc(x.t)}</a>`).join("");
function kijiBody(k) {
  const memberName = (id) => { const m = LATEST.members.find((x) => x.id === id); return m ? `${m.name}（${partyOf(m)}・${m.house}議院）` : id; };
  return k.blocks.map((b) => b.h ? `<h2>${esc(b.h)}</h2>`
    : b.p ? `<p>${inlineHtml(b.p)}</p>`
    : b.ol ? `<ol>${b.ol.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>`
    : b.speech ? `<figure><figcaption>${esc(b.speech.role)}：<a href="/giin/${esc(b.speech.id)}/">${esc(memberName(b.speech.id))}</a> ${esc(jdate(b.speech.date))} ${esc(b.speech.house)} ${esc(b.speech.meeting)}</figcaption><ul>${b.speech.sum.map((x) => `<li>${esc(x)}</li>`).join("")}</ul><p><a href="${esc(speechUrl(b.speech))}">国会会議録で原文を読む</a>${b.speech.video ? `／<a href="${esc(b.speech.video)}">中継映像</a>` : ""}</p></figure>`
    : b.links ? `<ul>${b.links.map((x) => `<li>${inlineHtml([x])}</li>`).join("")}</ul>`
    : b.note ? `<p>${esc(b.note)}</p>`
    : b.src ? `<p>出典：${b.src.map((x) => `<a href="${esc(x.href)}" rel="nofollow">${esc(x.t)}</a>`).join("、")}</p>`
    : b.table ? `<table><thead><tr>${b.table.head.map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead><tbody>${b.table.rows.map((r) => `<tr>${r.map((x) => `<td>${esc(x)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
    : b.bars ? `<table><caption>${esc(b.bars.title)}（${esc(b.bars.unit)}）</caption><thead><tr><th></th>${b.bars.series.map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead><tbody>${b.bars.rows.map((r) => `<tr><td>${esc(r.label)}</td>${r.v.map((v) => `<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table>`
    : "").join("\n");
}
// 話題の4つのコーナー（最近の話題・今週の注目議員・話題のまとめ・読みもの）を互いにつなぐ行。
// 画面ではページの上のタブ（App.jsx の TalkTabs）。それぞれの一覧ページだけに置く
const TALK = [["/shinchaku/", "最近の話題"], ["/chumoku/", "今週の注目議員"], ["/wadai/", "話題のまとめ"], ["/kiji/", "読みもの"]];
const talkHtml = (on) => `<p>話題のコーナー：${TALK.map(([href, l]) => (href === on ? l : `<a href="${href}">${l}</a>`)).join("／")}</p>`;

// 最近の話題（/shinchaku/）。全議員の話題を新しい順に並べる。split_data.mjs が public/shinchaku.json に書き出したもの。最新のときだけ作る
const SHIN_NOTE = "報道をもとに国会ウォッチが自動で要約したものです。内容は各報道でご確認ください。";
const shinLi = (x, date) => {
  const m = LATEST.members.find((y) => y.id === x.id);
  return m ? `<li>${date ? `${esc(jdate(date))} ` : ""}<a href="/giin/${esc(m.id)}/">${esc(m.name)}</a>（${esc(partyOf(m))}・${esc(m.house)}議院）${esc(x.t)}（${x.s.map(([n, u]) => `<a href="${esc(u)}" rel="nofollow">${esc(n)}</a>`).join("、")}）</li>` : "";
};
function emitShinchaku() {
  if (mode !== "latest" || !SHIN || !SHIN.top.length || !existsSync("public/shinchaku.json")) return;
  const groups = JSON.parse(readFileSync("public/shinchaku.json", "utf8"));
  const days = [...new Set(groups.map((g) => g.d))];
  const title = "国会議員の最近の話題（報道から） | 国会ウォッチ";
  const desc = "報道された国会議員の動きを新しい順に並べています。新聞社・通信社・放送局・公的機関の報道や発表を1〜2文に要約し、出典へのリンクを付けました。毎日夜に更新します。";
  const body = `<article><h1>最近の話題</h1><p>${esc(desc)}</p>${talkHtml("/shinchaku/")}
    ${days.map((d) => `<h2>${esc(jdate(d))}</h2><ul>${groups.filter((g) => g.d === d).flatMap((g) => g.items).map((x) => shinLi(x)).join("")}</ul>`).join("\n    ")}
    <p>${SHIN_NOTE}</p><p><a href="/">トップへ</a></p></article>`;
  mkdirSync("dist/shinchaku", { recursive: true });
  writeFileSync("dist/shinchaku/index.html", tpl
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace("</head>", `${metaBlock({ title, desc, path: "/shinchaku/", type: "website" })}\n</head>`)
    .replace('<div id="root"></div>', () => `<div id="root">${body}</div>`));
  urls.push(`${ORIGIN}/shinchaku/`);
}
// 今週の注目議員（/chumoku/）。最新のときだけ作る
function emitChumoku() {
  if (mode !== "latest" || !existsSync("public/chumoku")) return;
  const weeks = readdirSync("public/chumoku").filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(`public/chumoku/${f}`, "utf8"))).sort((a, b) => b.week.localeCompare(a.week));
  if (!weeks.length) return;
  const byId = new Map(LATEST.members.map((m) => [m.id, m]));
  const page = (w) => {
    const span = `${jdate(w.week)}〜${jdate(w.until)}`;
    const title = `今週の注目議員（${span}）| 国会ウォッチ`;
    const desc = `${span}にWikipediaの閲覧数が急に増えた国会議員と、その時期の報道・国会での発言・本会議の議案。${w.items.slice(0, 3).map((x) => byId.get(x.id)?.name).filter(Boolean).join("・")}など${w.items.length}名。`;
    const body = `<article><h1>今週の注目議員（${esc(span)}）</h1><p>${esc(desc)}</p><ol>${w.items.map((x) => { const m = byId.get(x.id); return `<li>${m ? `<a href="/giin/${esc(x.id)}/">${esc(m.name)}</a>（${esc(partyOf(m))}・${esc(m.house)}議院）` : esc(x.id)} 最大 ${esc(x.peak)} ${x.views.toLocaleString("ja-JP")}回（ふだんの${x.ratio}倍）${x.events.length ? `<ul>${x.events.map(evHtml).join("")}</ul>` : ""}</li>`; }).join("")}</ol><p>閲覧数が増えた理由を断定するものではありません。出来事は報道の要約・参議院本会議の議案・国会での発言から自動で選んでいます。</p><p><a href="/chumoku/">ほかの週</a></p></article>`;
    return { title, desc, body };
  };
  for (const w of weeks) {
    const path = `/chumoku/${w.week}/`;
    const { title, desc, body } = page(w);
    mkdirSync(`dist${path}`, { recursive: true });
    writeFileSync(`dist${path}index.html`, tpl
      .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
      .replace("</head>", `${metaBlock({ title, desc, path, type: "article" })}\n</head>`)
      .replace('<div id="root"></div>', `<div id="root">${body}</div>`));
    urls.push(`${ORIGIN}${path}`);
  }
  const { title, desc, body } = page(weeks[0]);
  mkdirSync("dist/chumoku", { recursive: true });
  writeFileSync("dist/chumoku/index.html", tpl
    .replace(/<title>[^<]*<\/title>/, `<title>今週の注目議員 | 国会ウォッチ</title>`)
    .replace("</head>", `${metaBlock({ title: "今週の注目議員 | 国会ウォッチ", desc, path: "/chumoku/", type: "website" })}\n</head>`)
    .replace('<div id="root"></div>', `<div id="root">${body}${talkHtml("/chumoku/")}<ul>${weeks.map((w) => `<li><a href="/chumoku/${esc(w.week)}/">${esc(jdate(w.week))}〜${esc(jdate(w.until))}（${w.items.length}名）</a></li>`).join("")}</ul></div>`));
  urls.push(`${ORIGIN}/chumoku/`);
}

// 話題のまとめ（src/topics.js）。/wadai/ と /wadai/{slug}/ は最新のときだけ作る
const VT_ALL = existsSync("src/data/votes_sangiin.json") ? JSON.parse(readFileSync("src/data/votes_sangiin.json", "utf8")) : null;
const topicLi = (t) => `<li><a href="/wadai/${esc(t.slug)}/">${esc(t.title)}</a>（${esc(t.kind)}・${esc(t.date)}〜）${esc(t.desc)}</li>`;
const srcHtml = (src) => (src || []).length ? `（${src.map((x) => `<a href="${esc(x.url)}" rel="nofollow">${esc(x.name)}</a>`).join("、")}）` : "";
const refsHtml = (xs) => `<ul>${xs.map((x) => `<li>${esc(jdate(x.date))} ${esc(x.text)}${srcHtml(x.src)}</li>`).join("")}</ul>`;
function topicVoteHtml(v) {
  const d = VT_ALL && VT_ALL.votes.find((x) => x.id === v.id);
  if (!d) return "";
  const byId = new Map(LATEST.members.map((m) => [m.id, m]));
  const word = { y: "賛成", n: "反対", x: "投票なし" };
  const groups = Object.entries(d.groups || {}).sort((a, b) => (b[1].y + b[1].n + b[1].x) - (a[1].y + a[1].n + a[1].x));
  const rows = Object.entries(VT_ALL.members).filter(([, rec]) => rec[v.id]).map(([id, rec]) => [id, rec[v.id][0], rec[v.id][1]]);
  const lists = ["y", "n", "x"].map((mk) => {
    const xs = rows.filter((r) => r[1] === mk);
    if (!xs.length) return "";
    const gs = groups.map(([g]) => [g, xs.filter((r) => r[2] === g)]).filter(([, ys]) => ys.length);
    return `<h4>${word[mk]}（${xs.length}名）</h4><ul>${gs.map(([g, ys]) => `<li>${esc(g)}：${ys.map(([id]) => { const m = byId.get(id); return m ? `<a href="/giin/${esc(id)}/">${esc(m.name)}</a>` : esc(id); }).join("、")}</li>`).join("")}</ul>`;
  }).join("");
  return `<h3>${esc(v.label)}（${esc(jdate(d.d))} 参議院本会議）</h3>
    <p>${d.yes > d.no ? "可決" : "否決"}：賛成${d.yes}・反対${d.no}（<a href="${esc(d.u)}">参議院の投票結果</a>）</p>
    <table><thead><tr><th>会派</th><th>賛成</th><th>反対</th><th>投票なし</th></tr></thead><tbody>${groups.map(([g, c]) => `<tr><td>${esc(g)}</td><td>${c.y}</td><td>${c.n}</td><td>${c.x}</td></tr>`).join("")}</tbody></table>
    ${lists}`;
}
function topicBody(t) {
  const byId = new Map(LATEST.members.map((m) => [m.id, m]));
  const who = (id) => { const m = byId.get(id); return m ? `<a href="/giin/${esc(id)}/">${esc(m.name)}</a>（${esc(partyOf(m))}・${esc(m.house)}議院）` : esc(id); };
  const roles = ROLE_ORDER.map((r) => [r, t.people.filter((x) => x.role === r)]).filter(([, xs]) => xs.length);
  const ms = topicMeetings(t);
  const link = ([id, n]) => byId.has(id) ? `<a href="/giin/${esc(id)}/">${esc(n)}</a>` : esc(n);
  const meetHtml = ms.length ? `<h2>国会での審議</h2><p>${ms.length}回の会議で、${new Set(ms.flatMap((m) => m.q.map(([id]) => id))).size}人の議員が発言しました（答弁・説明を除く。審議中継の発言者一覧から）。</p><ul>${ms.map((m) =>
    `<li>${esc(jdate(m.date))} ${esc(m.house)}議院 ${esc(m.name)}（<a href="${esc(m.url)}" rel="nofollow">審議中継</a>）${m.q.length ? `<br>${m.mixed ? "発言した議員" : "質疑・討論など"}：${m.q.map(link).join("、")}` : ""}${m.a.length ? `<br>答弁・説明：${m.a.map(link).join("、")}` : ""}</li>`).join("")}</ul>` : "";
  const pvHtml = (t.partyVotes || []).map((v) => `<h3>${esc(v.label)}（${esc(jdate(v.date))}）</h3><p>${esc(v.result)}。賛成：${esc(v.yes)}。反対：${esc(v.no)}。${esc(v.note || "")}${srcHtml(v.src)}</p>`).join("");
  return `${t.status ? `<p>いまの状況：${esc(t.status)}</p>` : ""}${t.lead.map((x) => `<p>${esc(x)}</p>`).join("")}
    <h2>経過</h2>${refsHtml(t.events)}
    ${meetHtml}
    <h2>関係する議員</h2>${roles.map(([r, xs]) => `<h3>${esc(r)}（${xs.length}名）</h3><ul>${xs.map((x) => `<li>${who(x.id)}${refsHtml(x.refs)}</li>`).join("")}</ul>`).join("")}
    ${(t.votes || []).length || (t.partyVotes || []).length ? `<h2>採決</h2>${pvHtml}${(t.votes || []).map(topicVoteHtml).join("")}` : ""}
    ${(t.polls || []).length ? `<h2>世論調査</h2><ul>${t.polls.map((x) => `<li>${esc(x.when)} ${esc(x.org)}：${esc(x.q)} → ${esc(x.r)}${srcHtml(x.src)}</li>`).join("")}</ul><p>質問の文言や調査の方法が社ごとに違うため、数字を単純に比べることはできません。</p>` : ""}
    ${(t.links || []).length ? `<h2>関連</h2><ul>${t.links.map((x) => `<li>${inlineHtml([x])}</li>`).join("")}</ul>` : ""}
    <p>${esc(TOPICS_NOTE)}</p>`;
}
function emitTopics() {
  if (mode !== "latest" || !TOPICS.length) return;
  const title = "話題のまとめ | 国会ウォッチ";
  const desc = "大きく報道された件ごとに、経過と関係する国会議員をまとめています。国会で取り上げた議員や採決での賛否を、会議録・投票結果・報道の出典つきでたどれます。";
  mkdirSync("dist/wadai", { recursive: true });
  writeFileSync("dist/wadai/index.html", tpl
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace("</head>", `${metaBlock({ title, desc, path: "/wadai/", type: "website" })}\n</head>`)
    .replace('<div id="root"></div>', `<div id="root"><article><h1>話題のまとめ</h1><p>${esc(desc)}</p>${talkHtml("/wadai/")}<ul>${TOPICS.map(topicLi).join("")}</ul><p><a href="/">トップへ</a></p></article></div>`));
  urls.push(`${ORIGIN}/wadai/`);
  for (const t of TOPICS) {
    const path = `/wadai/${t.slug}/`;
    const tt = `${t.title}｜経過と関係する議員 | 国会ウォッチ`;
    const jsonld = {
      "@context": "https://schema.org", "@type": "Article", headline: t.title, description: t.desc,
      datePublished: t.date, dateModified: t.updated || t.date, inLanguage: "ja",
      mainEntityOfPage: `${ORIGIN}${path}`,
      author: { "@type": "Organization", name: "国会ウォッチ", url: `${ORIGIN}/` },
      publisher: { "@type": "Organization", name: "国会ウォッチ", url: `${ORIGIN}/` },
      about: t.people.map((x) => { const m = LATEST.members.find((y) => y.id === x.id); return m ? { "@type": "Person", name: m.name.replace(" ", ""), url: `${ORIGIN}/giin/${x.id}/` } : null; }).filter(Boolean),
    };
    mkdirSync(`dist${path}`, { recursive: true });
    writeFileSync(`dist${path}index.html`, tpl
      .replace(/<title>[^<]*<\/title>/, `<title>${esc(tt)}</title>`)
      .replace("</head>", `${metaBlock({ title: tt, desc: t.desc, path, type: "article", jsonld, crumb: t.title })}\n</head>`)
      .replace('<div id="root"></div>', `<div id="root"><article><p><a href="/wadai/">話題のまとめ</a></p><h1>${esc(t.title)}</h1><p>${esc(t.kind)}・${esc(jdate(t.date))}〜（更新 ${esc(jdate(t.updated))}）</p>${topicBody(t)}<p><a href="/wadai/">話題のまとめの一覧へ</a></p></article></div>`));
    urls.push(`${ORIGIN}${path}`);
  }
}
// 議員ページ：過去の発言とその後（src/sonogo.js）。最新のページだけに載せる
function sonogoHtml(m) {
  const d = mode === "latest" ? SONOGO[m.id] : null;
  if (!d) return "";
  return `<h2>過去の発言とその後（会議録・報道から）</h2>${d.items.map((x) => `<h3>${esc(x.title)}</h3>${SONOGO_PARTS.map(([k, label]) => `<h4>${esc(label)}</h4>${refsHtml(x[k])}`).join("")}`).join("")}<p>${esc(SONOGO_NOTE)}（更新 ${esc(jdate(d.updated))}）</p>`;
}
// 議員ページ：過去の処分・辞職など（src/shobun.js）。最新のページだけに載せる
function shobunHtml(m) {
  const d = mode === "latest" ? SHOBUN[m.id] : null;
  if (!d) return "";
  const list = (xs) => xs.length ? `<ul>${xs.map((x) => `<li>${esc(x.when)} ${esc(x.text)}${srcHtml(x.src)}</li>`).join("")}</ul>` : `<p>${esc(SHOBUN_NOSAY)}</p>`;
  return `<h2>過去の処分・辞職など（報道・公式記録から）</h2>${SHOBUN_GROUPS.map(([g, gl]) => {
    const xs = d.filter((x) => x.g === g);
    return xs.length ? `<h3>${esc(gl)}</h3>${g === "b" ? `<p>${esc(SHOBUN_BNOTE)}</p>` : ""}${xs.map((x) => `<h4>${esc(x.t)}</h4>${SHOBUN_PARTS.map(([k, label]) => `<h5>${esc(label)}</h5>${list(x[k])}`).join("")}`).join("")}` : "";
  }).join("")}<p>${esc(SHOBUN_NOTE)}（更新 ${esc(jdate(SHOBUN_UPDATED))}）</p>`;
}
// 議員ページ：この議員が関係する話題（投票しただけの議員には出さない）
function memberTopicsHtml(m) {
  if (mode !== "latest") return "";
  const xs = TOPICS.map((t) => [t, t.people.find((x) => x.id === m.id)]).filter(([, p]) => p);
  return xs.length ? `<h2>関係する話題</h2><ul>${xs.map(([t, p]) => `<li><a href="/wadai/${esc(t.slug)}/">${esc(t.title)}</a>（${esc(p.role)}）</li>`).join("")}</ul>` : "";
}

function emitKiji() {
  if (mode !== "latest" || !KIJI.length) return;
  const title = "読みもの | 国会ウォッチ";
  const desc = "国会の質疑を1つの話題で読み解く記事。議員の質問と大臣の答弁を並べ、原文は国会会議録で確かめられます。";
  mkdirSync("dist/kiji", { recursive: true });
  writeFileSync("dist/kiji/index.html", tpl
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace("</head>", `${metaBlock({ title, desc, path: "/kiji/", type: "website" })}\n</head>`)
    .replace('<div id="root"></div>', `<div id="root"><article><h1>読みもの</h1><p>${esc(desc)}</p>${talkHtml("/kiji/")}<ul>${KIJI.map(kijiLi).join("")}</ul><p><a href="/">トップへ</a></p></article></div>`));
  urls.push(`${ORIGIN}/kiji/`);
  for (const k of KIJI) {
    const path = `/kiji/${k.slug}/`;
    const t = `${k.title} | 国会ウォッチ`;
    const jsonld = {
      "@context": "https://schema.org", "@type": "Article", headline: k.title, description: k.desc,
      datePublished: k.date, dateModified: k.updated || k.date, inLanguage: "ja",
      mainEntityOfPage: `${ORIGIN}${path}`,
      author: { "@type": "Organization", name: "国会ウォッチ", url: `${ORIGIN}/` },
      publisher: { "@type": "Organization", name: "国会ウォッチ", url: `${ORIGIN}/` },
      about: k.members.map((id) => { const m = LATEST.members.find((x) => x.id === id); return m ? { "@type": "Person", name: m.name.replace(" ", ""), url: `${ORIGIN}/giin/${id}/` } : null; }).filter(Boolean),
    };
    mkdirSync(`dist${path}`, { recursive: true });
    writeFileSync(`dist${path}index.html`, tpl
      .replace(/<title>[^<]*<\/title>/, `<title>${esc(t)}</title>`)
      .replace("</head>", `${metaBlock({ title: t, desc: k.desc, path, type: "article", jsonld })}\n</head>`)
      .replace('<div id="root"></div>', `<div id="root"><article><p><a href="/kiji/">読みもの</a></p><h1>${esc(k.title)}</h1><p>${esc(jdate(k.date))}</p>${kijiBody(k)}<p><a href="/kiji/">読みものの一覧へ</a></p></article></div>`));
    urls.push(`${ORIGIN}${path}`);
  }
}

function topHtml() {
  const rows = [...period.members]
    .sort((a, b) => b.questionCount - a.questionCount)
    .map((m) => `<li><a href="${base}/giin/${esc(m.id)}/">${esc(m.name)}</a>（${esc(partyOf(m))}・${esc(m.house)}・当選${esc(m.electionCount)}回）質疑の発言${fmt(m.questionCount)}件</li>`)
    .join("\n");
  return `
  <article>
    <h1>国会ウォッチ${esc(asOfNote)}</h1>
    <p>${esc(mode === "latest" ? topDesc : `国会議員${period.members.length}名の質疑・答弁の記録。`)}</p>
    ${mode === "archive" ? `<p>これは${esc(asOfNote.slice(1, -1))}のアーカイブです。<a href="/">最新の一覧を見る</a></p>` : ""}
    ${mode === "period" ? `<p>これは${esc(periodName(period))}の期間の記録です。<a href="/">最新の期間を見る</a></p>` : ""}
    ${mode === "latest" && SHIN && SHIN.top.length ? `<h2>最近の話題（報道から）</h2><ul>${SHIN.top.map((x) => shinLi(x, x.d)).join("")}</ul><p>${SHIN_NOTE}<a href="/shinchaku/">最近の話題をすべて見る</a></p>` : ""}
    ${mode === "latest" && POPULAR && POPULAR.top.length ? `<h2>いま注目されている議員（Wikipediaの閲覧数、${esc(POPULAR.until)}まで7日間）</h2><ol>${POPULAR.top.map((r) => { const m = LATEST.members.find((x) => x.id === r.id); return m ? `<li><a href="/giin/${esc(m.id)}/">${esc(m.name)}</a>（${esc(partyOf(m))}）${fmt(r.v7)}回</li>` : ""; }).join("")}</ol><p>Wikipedia日本語版の閲覧数による関心の目安で、人気や評価を示すものではありません。</p>` : ""}
    ${mode === "latest" && LIVE && LIVE.meetings.length ? `<h2>最近の国会の質疑（速報）</h2>${liveListHtml(LIVE_DAYS.slice(0, 2))}<p>${LIVE_NOTE}<a href="/shingi/">国会の質問者一覧</a></p>` : ""}
    ${mode === "latest" && TOPICS.length ? `<h2>話題のまとめ</h2><ul>${TOPICS.slice(0, 3).map(topicLi).join("")}</ul><p><a href="/wadai/">話題のまとめの一覧</a></p>` : ""}
    ${mode === "latest" && KIJI.length ? `<h2>読みもの</h2><ul>${KIJI.slice(0, 3).map(kijiLi).join("")}</ul><p><a href="/kiji/">読みものの一覧</a></p>` : ""}
    ${(period.committees || []).length && mode !== "archive" ? `<p>${mode === "latest" ? `<a href="/ken/">都道府県から探す</a>／` : ""}<a href="${base}/theme/">政策テーマ・キーワードから探す</a>／<a href="${base}/kaigi/">委員会・会議から探す</a></p>` : ""}
    ${mode === "latest" && NEWS.length ? `<h2>お知らせ</h2><ul>${NEWS.slice(0, 3).map(newsLi).join("")}</ul><p><a href="/news/">お知らせの一覧</a></p>` : ""}
    ${mode === "latest" ? archiveLinks() : ""}
    ${PAST.length ? `<p>期間：${data.periods.map((p) => `<a href="${urlIn(p, "/")}">${esc(periodName(p))}${p === LATEST ? "（最新）" : ""}</a>`).join("／")}</p>` : ""}
    <p>集計期間 ${esc(period.dateFrom)}〜${esc(shownUntil(period))}の会議／データ取得日 ${esc((period.collectedAt || "").slice(0, 10))}</p>
    <h2>議員一覧（質疑の発言が多い順）</h2>
    <ul>
${rows}
    </ul>
    <p>出典：国会会議録検索システム（国立国会図書館）／衆議院・参議院 議員一覧。本サイトは公開情報を整理した非公式のものです。</p>
    ${mode === "latest" ? `<p>関連サイト：${RELATED_SITES.map((s) => `<a href="${esc(s.url)}">${esc(s.name)}</a>（${esc(s.note)}）`).join("／")}</p>` : ""}
  </article>`;
}

// 議員一覧（/giin/）の静的ページ。以前はトップと同じ中身を入れていて、見出しも本文もトップと重なっていた。
// こちらは名前の五十音順にする（画面の「五十音から探す」と同じ並び。src/names.js）
const YOMI = new Map(LATEST.members.map((m) => [m.id, m.yomi || ""]));
function listHtml() {
  const count = (h) => period.members.filter((m) => m.house === h).length;
  const dist = (m) => (m.house === "衆" && m.districtType !== "小選挙区" ? `比例${m.district}` : `${m.district}${/\d$/.test(m.district) ? "区" : ""}`);
  const li = (m) => `<li><a href="${base}/giin/${esc(m.id)}/">${esc(m.name)}</a>（${esc(partyOf(m))}・${esc(m.house)}議院・${esc(dist(m))}・当選${esc(m.electionCount)}回）${m.govSide ? `答弁${fmt(m.answerCount)}件` : `質疑の発言${fmt(m.questionCount)}件`}</li>`;
  return `
  <article>
    <h1>国会議員一覧${esc(asOfNote)}</h1>
    <p>国会議員${period.members.length}名（衆議院${count("衆")}名・参議院${count("参")}名）を名前の五十音順に並べています。件数は${esc(period.dateFrom)}〜${esc(shownUntil(period))}の国会会議録から数えた質疑の発言数です。政府の役職に就いている議員は答弁の件数を載せています。</p>
    ${mode === "archive" ? `<p>これは${esc(asOfNote.slice(1, -1))}のアーカイブです。<a href="/giin/">最新の一覧を見る</a></p>` : ""}
    ${mode === "period" ? `<p>これは${esc(periodName(period))}の期間の記録です。<a href="/giin/">最新の期間の一覧を見る</a></p>` : ""}
    ${mode === "latest" ? `<p><a href="/ken/">都道府県から探す</a>／<a href="/kaigi/">委員会・会議から探す</a>／<a href="/theme/">政策テーマ・キーワードから探す</a></p>` : ""}
    ${kanaRows(period.members, (m) => m.yomi || YOMI.get(m.id) || "").map(([k, xs]) => `<h2>${k}（${xs.length}名）</h2><ul>${xs.map(li).join("")}</ul>`).join("\n    ")}
    ${mode === "latest" && PAST.length ? `<p>過去の期間の一覧：${PAST.map((p) => `<a href="${urlIn(p, "/giin/")}">${esc(periodName(p))}</a>`).join("／")}</p>` : ""}
    <p>出典：国会会議録検索システム（国立国会図書館）／衆議院・参議院 議員一覧。本サイトは公開情報を整理した非公式のものです。</p>
    <p><a href="${base}/">トップへ</a></p>
  </article>`;
}

// 最新の期間に発言の記録が無い議員の説明文。前の期間の発言があればそれを入れる
function quietDesc(m) {
  const p = PAST.find((q) => q.members.some((x) => x.id === m.id && x.active));
  const x = p && p.members.find((y) => y.id === m.id);
  const prev = !x ? "" : x.govSide ? `${periodName(p)}は政府の役職として答弁${fmt(x.answerCount)}件。`
    : x.questionCount > 0 ? `${periodName(p)}は質疑の発言${fmt(x.questionCount)}件${(x.meetings || [])[0] ? `（${x.meetings[0].name}ほか）` : ""}。`
    : (x.chairOf || []).length ? `${periodName(p)}は${x.chairOf[0]}の委員長等として議事進行${fmt(x.procedureCount)}件。`
    : `${periodName(p)}は議事進行${fmt(x.procedureCount)}件・答弁${fmt(x.answerCount)}件。`;
  return (`${m.name}（${partyOf(m)}・${m.house}議院・${m.district}・当選${m.electionCount}回）の国会活動と経歴：` +
    `${periodName(LATEST)}の会議録に発言の記録なし。${prev}`).slice(0, 120);
}

// 政府の役職（大臣・副大臣・政務官など）の議員は質疑でなく答弁が中心なので、タイトル等の言葉を変える
const recordWord = (m) => (m.govSide ? "国会答弁・発言記録" : "国会質疑・発言記録");
// 期間の短い表記：「2026年（11月25日まで）」「2025年」
function spanJa(p) {
  if (!isRollingYear(p)) return periodName(p);
  const [, mo, d] = shownUntil(p).split("-").map(Number);
  return `${p.dateFrom.slice(0, 4)}年（${mo}月${d}日まで）`;
}
// 議員ページの説明文（検索結果に出る文）。0件の項目は書かず、その議員の活動の中心を先に書く
function memberDesc(m) {
  const head = `${m.name}（${partyOf(m)}・${m.house}議院・${m.district}・当選${m.electionCount}回）`;
  const sp = spanJa(period);
  let body;
  if (!m.active) {
    body = `の国会活動：${sp}の会議録に発言の記録なし。`;
  } else if (m.govSide) {
    const ms = answeredMeetings(period, m.id).slice(0, 2).map(([c]) => comTitle(c));
    body = `の国会答弁の記録。${sp}は政府の役職として答弁${fmt(m.answerCount)}件` +
      `${m.questionCount > 0 ? `・質疑の発言${fmt(m.questionCount)}件` : ""}。` +
      (ms.length ? `主な会議は${ms.join("・")}。` : "");
  } else if (m.questionCount > 0) {
    const ms = [...new Set((m.meetings || []).map((x) => x.name))].slice(0, 2);   // 衆参で同じ名前の会議は1つに
    const ws = (m.terms || []).slice(0, 3).map(([w]) => w);
    body = `の国会質疑の記録。${sp}は質疑の発言${fmt(m.questionCount)}件` +
      `${m.questionSittings ? `（${fmt(m.questionSittings)}回の会議）` : ""}。` +
      (ms.length ? `主な会議は${ms.join("・")}。` : "") +
      (ws.length ? `よく取り上げる言葉は${ws.join("・")}。` : "");
  } else {
    const role = m.post ? `${m.house}議院${m.post}として` : (m.chairOf || []).length ? `${m.chairOf[0]}の委員長等として` : "";
    body = `の国会活動。${sp}は${role}議事進行${fmt(m.procedureCount)}件` +
      `${m.answerCount > 0 ? `・答弁${fmt(m.answerCount)}件` : ""}。`;
  }
  return (head + body).slice(0, 120);
}

// 一覧ページ1枚と議員別ページ一式を書き出す（最新・アーカイブ共通）
const urls = [];
let thinCount = 0;             // noindex にした過去の期間の議員ページの数
function emit(outDir) {
  const desc = mode === "archive"
    ? `${asOfNote.slice(1, -1)}の国会議員${period.members.length}名の質疑・答弁の記録（アーカイブ）。`
    : mode === "period" ? `${periodName(period)}の国会議員${period.members.length}名の質疑・答弁を国会会議録から集計した記録。`
    : topDesc;
  const topTitle = base ? `国会ウォッチ${asOfNote}` : "国会ウォッチ｜国会議員の質疑・発言データベース";
  let top = tpl
    .replace("</head>", `${metaBlock({ title: topTitle, desc, path: `${base}/`, type: "website", feed: mode === "latest" ? { title: "国会の質疑（審議中継の速報）RSS", path: "/feed/shingi.xml" } : null, jsonld: {
      "@context": "https://schema.org", "@type": "WebSite", name: "国会ウォッチ", url: `${ORIGIN}/`, inLanguage: "ja", description: topDesc,
    } })}\n</head>`)
    .replace('<div id="root"></div>', `<div id="root">${topHtml()}</div>`)
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(topTitle)}</title>`);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(`${outDir}/index.html`, top);
  if (mode !== "archive") urls.push(`${ORIGIN}${base}/`);   // アーカイブはサイトマップに載せない
  // 議員一覧（/giin/）。中身は名前の五十音順の一覧（listHtml）
  const listTitle = `国会議員一覧${asOfNote}｜質疑の発言数・当選回数・会派 | 国会ウォッチ`;
  const listDesc = `国会議員${period.members.length}名の一覧${asOfNote}。質疑の発言数を、当選回数が同じ議員どうし・同じ会派の議員どうしで比べられます。`;
  const lst = tpl
    .replace("</head>", `${metaBlock({ title: listTitle, desc: listDesc, path: `${base}/giin/`, type: "website" })}\n</head>`)
    .replace('<div id="root"></div>', `<div id="root">${listHtml()}</div>`)
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(listTitle)}</title>`);
  mkdirSync(`${outDir}/giin`, { recursive: true });
  writeFileSync(`${outDir}/giin/index.html`, lst);
  if (mode !== "archive") urls.push(`${ORIGIN}${base}/giin/`);

  let n = 0;
  for (const m of period.members) {
    const title = `${m.name}（${partyOf(m)}・${m.house}議院）の${recordWord(m)}${asOfNote} | 国会ウォッチ`;
    const d = memberDesc(m);
    const path = `${base}/giin/${m.id}/`;
    // 過去の期間で発言の記録が無い議員：検索結果に出さず、サイトマップにも載せない
    const thin = mode === "period" && !m.active;
    if (thin) thinCount++;
    const html = tpl
      .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
      .replace("</head>", `${metaBlock({ title, desc: mode === "latest" && !m.active ? quietDesc(m) : d, path, jsonld: memberLd(m, path), image: ogImage(m.id), noindex: thin, crumb: m.name,
        feed: LATEST_IDS.has(m.id) ? { title: `${m.name}の国会での動き（RSS）`, path: `/feed/giin/${m.id}.xml` } : null })}\n</head>`)
      .replace('<div id="root"></div>', `<div id="root">${memberHtml(m)}</div>`);
    mkdirSync(`${outDir}/giin/${m.id}`, { recursive: true });
    writeFileSync(`${outDir}/giin/${m.id}/index.html`, html);
    if (mode !== "archive" && !thin) urls.push(`${ORIGIN}${path}`);
    n++;
  }
  comCount += emitCommittees(outDir);
  themeCount += emitThemes(outDir);
  return n;
}

// ── 最新 ──
let count = emit("dist");
const liveCount = emitLive();
emitNews();
emitShashin();
emitKen();
emitKiji();
emitTopics();
emitShinchaku();
emitChumoku();

// ── 過去の期間（/{期間}/ の別URL） ──
let perCount = 0;
for (const p of PAST) {
  period = p;
  mode = "period";
  base = `/${periodSlug(p)}`;
  asOfNote = `（${periodName(p)}）`;
  perCount += emit(`dist${base}`);
}

// ── 時点アーカイブ ──
mode = "archive";
let archCount = 0;
for (const a of archives) {
  const ad = JSON.parse(readFileSync(`src/data/archive/${a.asOf}/site_data.json`, "utf8"));
  period = ad.periods[0];
  base = `/archive/${a.asOf}`;
  asOfNote = `（${slash(a.asOf)}時点）`;
  archCount += emit(`dist${base}`);
}

// ── sitemap / robots ──
// lastmod はページの中身が変わった日（scripts/page_hashes.mjs が前回の公開分と比べて決める。IndexNow の送信にも使う）
const today = String(data.meta.builtAt || new Date().toISOString()).slice(0, 10);
const lastmod = await pageDates([...new Set(urls)], ORIGIN);
writeFileSync(
  "dist/sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>\n` +
  `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  [...new Set(urls)].map((u) => `  <url><loc>${u}</loc><lastmod>${lastmod[u.slice(ORIGIN.length)] || today}</lastmod></url>`).join("\n") +
  `\n</urlset>\n`
);
writeFileSync("dist/robots.txt", `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`);

console.log(`prerender: 議員ページ ${count}件 + 速報 ${liveCount}件 + 会議ページ ${comCount}件 + テーマ ${themeCount}件 + 過去の期間 ${PAST.length}期間（${perCount}件・うち発言なしで noindex ${thinCount}件） + アーカイブ ${archives.length}時点（${archCount}件） + sitemap(${urls.length}URL) + robots.txt を生成`);
