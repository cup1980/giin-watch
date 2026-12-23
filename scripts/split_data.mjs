// scripts/split_data.mjs
//
// ビルド前に実行し、画面用データ（src/data/site_data.json 約12MB）を2つに分ける。
//   src/data/gen/core.json                  … 一覧・順位に必要な数値だけ（約1MB）。JSに同梱される
//   public/excerpts/{期間ラベル}/{議員ID}.json … 質疑の抜粋。議員詳細を開いたときだけ読み込む
//   public/profiles/{議員ID}.json             … 経歴・選挙歴（src/data/profiles.json がある場合）。同上
//   public/kaigi-data/{期間ラベル}/{会議ID}.json    … 会議（委員会等）ごとの詳細。会議ページを開いたときだけ読み込む
//   public/live/{議員ID}.json                 … 審議中継（速報）での、その議員の質疑・答弁の一覧。議員詳細で読み込む
//   core.json の live                         … 直近31日分の審議中継（速報）。トップと /shingi/ で使う。days は質問者一覧の日付（全期間）
//   public/live-day/{日付}.json               … 1日分の会議（速報）。31日より前の /shingi/{日付}/ で読み込む
//   public/live-kaigi/{会議ID}.json           … 委員会ごとの直近の開催（速報）。/kaigi/{会議ID}/ で読み込む
//   core.json の popular                      … Wikipediaの閲覧数による「よく見られている」「急上昇」（src/data/pageviews.json がある場合）
//                                               急上昇にはXの言及数（src/data/x_counts.json）も添える
//                                              議員ごとの日別閲覧数は public/profiles/{議員ID}.json の pv に入れる
//   public/shuisho/{議員ID}.json              … 質問主意書の一覧（src/data/shuisho.json がある場合）。期間ごとの件数は core.json の shitsumonCount
//   public/votes/{議員ID}.json                … 参議院本会議の賛否（src/data/votes_sangiin.json がある場合）。期間ごとの件数は voteCount / voteDiff
//   public/theme-data/{期間ラベル}/{テーマ}.json … 政策テーマごとの質疑者・開催一覧（src/themes.js の対応表で会議をまとめる）
//   public/topicvotes/{投票ID}.json           … 話題のまとめ（src/topics.js）の採決の、議員ごとの賛否
//   public/topicmeetings/{slug}.json          … 話題のまとめの「国会での審議」（審議中継の速報から。scripts/topic_meetings.mjs）
//
// 目的: 抜粋（1件400字×全議員）がJSの9割を占め、初回表示が約10MBになっていたため。
// どちらも生成物なのでコミットしない（.gitignore 済み）。元データは site_data.json のまま。
//
// 実行: node scripts/split_data.mjs  （package.json の build に組み込み済み）

import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync } from "node:fs";
import { TOPICS } from "../src/topics.js";
import { topicMeetings } from "./topic_meetings.mjs";
import { cleanTerms } from "../src/terms_stop.js";

const EXCERPT_KEYS = ["terms", "recentQuestions", "recentSittings"];
const data = JSON.parse(readFileSync("src/data/site_data.json", "utf8"));

// 議員の顔写真（pipeline/stage9_photos.py）。一覧で使う版（ph）だけを名簿に付け、クレジットはプロフィールに入れる
const PHOTOS = existsSync("src/data/photos.json") ? JSON.parse(readFileSync("src/data/photos.json", "utf8")) : null;
const photoOf = (id) => (PHOTOS && PHOTOS.members[id] && existsSync(`public/photo/${id}.webp`) ? PHOTOS.members[id] : null);
if (PHOTOS) {
  for (const p of data.periods) for (const m of p.members) { const ph = photoOf(m.id); if (ph) m.ph = ph.v; }
  // /shashin/ のクレジット一覧（最新の名簿の順）
  const credits = data.periods[0].members.filter((m) => photoOf(m.id)).map((m) => {
    const c = photoOf(m.id);
    return { id: m.id, name: m.name, artist: c.artist, license: c.license, licenseUrl: c.licenseUrl, page: c.page, year: c.year };
  });
  writeFileSync("public/photo-credits.json", JSON.stringify(credits));
}

rmSync("public/excerpts", { recursive: true, force: true });
let files = 0;
for (const p of data.periods) {
  const dir = `public/excerpts/${p.label}`;
  mkdirSync(dir, { recursive: true });
  for (const m of p.members) {
    const ex = {};
    if (m.terms) m.terms = cleanTerms(m.terms);   // 党名の一部・決まり文句を除く（src/terms_stop.js）
    for (const k of EXCERPT_KEYS) {
      if (Array.isArray(m[k]) && m[k].length) ex[k] = m[k];
      delete m[k];
    }
    m.hasExcerpts = Object.keys(ex).length > 0;
    if (m.hasExcerpts) {
      writeFileSync(`${dir}/${m.id}.json`, JSON.stringify(ex));
      files++;
    }
  }
}
// 議員ごとの全会議（質疑・答弁に立った会議）。議員詳細の「すべての会議」で読み込む
//   public/sittings/{期間ラベル}/{議員ID}.json … [{d:日付, cid, h:院, n:会議名, i:号, k:"q"|"a", c:発言数, u:会議録URL}]
rmSync("public/sittings", { recursive: true, force: true });
let sitFiles = 0;
for (const p of data.periods) {
  const per = new Map();
  const add = (id, row) => { if (!id) return; if (!per.has(id)) per.set(id, []); per.get(id).push(row); };
  for (const c of p.committees || []) {
    for (const st of c.sittings || []) {
      const base = { d: st.date, cid: c.id, h: c.house, n: c.name, i: st.issue || "", u: st.url || "" };
      for (const q of st.questioners || []) add(q.id, { ...base, k: "q", c: q.count || 0 });
      for (const a of st.answerers || []) add(typeof a === "string" ? a : a && a.id, { ...base, k: "a" });
    }
  }
  if (!per.size) continue;
  const dir = `public/sittings/${p.label}`;
  mkdirSync(dir, { recursive: true });
  for (const m of p.members) {
    const xs = per.get(m.id);
    m.sitCount = xs ? xs.length : 0;
    if (!xs) continue;
    xs.sort((a, b) => b.d.localeCompare(a.d) || a.n.localeCompare(b.n));
    writeFileSync(`${dir}/${m.id}.json`, JSON.stringify(xs));
    sitFiles++;
  }
}
console.log(`split_data: 全会議の一覧 ${sitFiles}ファイル`);

// 区割り（pipeline/stage7_kuwari.py の出力）。地域から探すときだけ読み込む
if (existsSync("src/data/kuwari.json")) {
  mkdirSync("public", { recursive: true });
  writeFileSync("public/kuwari.json", readFileSync("src/data/kuwari.json", "utf8"));
}

// 会議（委員会等）。一覧に要る数値だけ core に残し、詳細（会議ごとの発言者・開催一覧）は別ファイルへ
rmSync("public/kaigi-data", { recursive: true, force: true });
let comFiles = 0;
const committeesOf = new Map();   // 期間ラベル → 会議の詳細（政策テーマの集計で使う）
for (const p of data.periods) {
  const coms = p.committees || [];
  committeesOf.set(p.label, coms);
  delete p.committees;
  p.committeeIndex = coms.map((c) => ({
    // 質疑の発言数は、現在は議員でない人（formerQuestioners）を含めた全体（会議ページの見出しと同じ範囲）
    id: c.id, house: c.house, name: c.name, sittingCount: c.sittingCount,
    questionCount: (c.questioners || []).reduce((a, q) => a + q.count, 0) + (c.formerQuestioners || []).reduce((a, f) => a + f.count, 0),
    questionerCount: (c.questioners || []).length + (c.formerQuestioners || []).length,
  }));
  if (!coms.length) continue;
  const dir = `public/kaigi-data/${p.label}`;
  mkdirSync(dir, { recursive: true });
  for (const c of coms) { writeFileSync(`${dir}/${c.id}.json`, JSON.stringify(c)); comFiles++; }
}

// 経歴・選挙歴（pipeline/stage5_wiki_profile.py の出力）。議員ごとに分け、有無を一覧側に印す
rmSync("public/profiles", { recursive: true, force: true });
let profFiles = 0;
// Wikipediaの閲覧数（pipeline/stage7_pageviews.py の出力）
const PV = existsSync("src/data/pageviews.json") ? JSON.parse(readFileSync("src/data/pageviews.json", "utf8")) : null;
if (PV) {
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const ids = new Set(data.periods[0].members.map((m) => m.id));   // 現職のみ
  const series = Object.entries(PV.members).filter(([id]) => ids.has(id));
  // end 日目（1始まり、PV.meta.from からの日数）までの閲覧数で、よく見られている・急上昇の上位10名を求める
  const rankAt = (end) => {
    const rows = series.map(([id, d0]) => {
      const d = d0.slice(0, end);
      const v7 = sum(d.slice(-7));
      const v3 = sum(d.slice(-3));
      const base = d.length > 33 ? sum(d.slice(-33, -3)) / 30 : null;   // 直前30日の1日平均
      return { id, v7, v3, base };
    });
    const top = [...rows].sort((a, b) => b.v7 - a.v7).slice(0, 10).map(({ id, v7 }) => ({ id, v7 }));
    // 急上昇：直近3日の1日平均が、直前30日の平均の何倍か。少ない閲覧数の揺れを拾わないよう下限を設ける
    const rising = rows.filter((r) => r.base != null && r.v3 >= 600)
      .map((r) => ({ id: r.id, v3: r.v3, ratio: Math.round(((r.v3 / 3) / Math.max(r.base, 30)) * 10) / 10 }))
      .filter((r) => r.ratio >= 1.5).sort((a, b) => b.ratio - a.ratio).slice(0, 10);
    return { top, rising };
  };
  const { top, rising } = rankAt(PV.meta.days);
  // 順位の推移：直近14日について、日ごとの上位10名（急上昇の計算に33日分が要るので、さかのぼれる日数に上限あり）
  const HIST = Math.min(14, PV.meta.days - 33);
  const hist = { days: [], top: [], rising: [] };
  for (let end = PV.meta.days - HIST + 1; end <= PV.meta.days; end++) {
    const t = new Date(`${PV.meta.from}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + end - 1);
    const r = rankAt(end);
    hist.days.push(t.toISOString().slice(0, 10));
    hist.top.push(r.top.map((x) => [x.id, x.v7]));
    hist.rising.push(r.rising.map((x) => [x.id, x.ratio]));
  }
  data.popular = { from: PV.meta.from, until: PV.meta.until, top, rising, hist: HIST > 1 ? hist : null };
}
// Xで名前を含む投稿の数（pipeline/stage9_x_counts.py の出力。急上昇・閲覧数の山があった議員だけ取得している）
const XC = existsSync("src/data/x_counts.json") ? JSON.parse(readFileSync("src/data/x_counts.json", "utf8")) : null;
if (XC && data.popular) {
  // 急上昇の集計日以降に取った件数だけを添える（古い件数を今の急上昇に並べない）
  for (const r of data.popular.rising) {
    const x = XC.members[r.id];
    if (x && x.fetchedAt.slice(0, 10) >= data.popular.until) r.x = { n: x.total7, web: x.web, at: x.fetchedAt };
  }
}

// 最近の話題（報道から）。pipeline/wadai.py が取り込んだ、Claude の定期タスクによる報道の要約
const WADAI = existsSync("src/data/wadai.json") ? JSON.parse(readFileSync("src/data/wadai.json", "utf8")) : null;
const wadaiOf = (id) => {
  const xs = (WADAI && WADAI.members[id]) || [];
  const cut = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
  return xs.filter((x) => x.date >= cut).slice(0, 5);
};
if (WADAI && data.popular) {
  // 急上昇の議員には、直近7日の話題を1件添える（トップでマウスを重ねたときの説明）
  const from7 = new Date(new Date(data.popular.until).getTime() - 6 * 864e5).toISOString().slice(0, 10);
  for (const r of data.popular.rising) {
    const w = wadaiOf(r.id).find((x) => x.date >= from7);
    if (w) r.wadai = { date: w.date, text: w.text };
  }
}

// 最近の話題の一覧（/shinchaku/）とトップの「最近の話題」。全議員の話題を新しい順に並べる。
// 同じ日・同じ出典の話題は1つのまとまりにする。賛成と反対のように中身が議員ごとに違うことがあるので、
// 文は混ぜずに議員ごとに残す。年間の番組一覧のように複数の日付で使われている出典URLは、まとまりの目印にしない
if (WADAI) {
  const known = new Set(data.periods[0].members.map((m) => m.id));
  const cut = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
  const rows = Object.entries(WADAI.members).filter(([id]) => known.has(id))
    .flatMap(([id, xs]) => xs.filter((x) => x.date >= cut).map((x) => ({ id, ...x })))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.added || "").localeCompare(a.added || ""));
  const days = new Map();   // 出典URL → 使われている日付
  for (const x of rows) { const u = x.sources[0].url; days.set(u, (days.get(u) || new Set()).add(x.date)); }
  const groups = new Map();
  for (const x of rows) {
    const u = x.sources[0].url;
    const k = days.get(u).size > 1 ? `${x.date} ${x.id} ${u}` : `${x.date} ${u}`;
    if (!groups.has(k)) groups.set(k, { d: x.date, items: [] });
    groups.get(k).items.push({ id: x.id, t: x.text, s: x.sources.map((y) => [y.name, y.url]) });
  }
  const list = [...groups.values()];
  writeFileSync("public/shinchaku.json", JSON.stringify(list));
  // トップには新しいまとまりから4件。同じ議員が続かないように1人1件
  const seen = new Set();
  const top = [];
  for (const g of list) {
    const x = g.items[0];
    if (seen.has(x.id)) continue;
    seen.add(x.id);
    top.push({ d: g.d, ...x });
    if (top.length === 4) break;
  }
  data.shinchaku = { at: rows.reduce((a, x) => ((x.added || "") > a ? x.added : a), ""), n: rows.length, members: new Set(rows.map((x) => x.id)).size, top };
}

// 注目の理由：閲覧数の山とその時期の出来事（scripts/attention.mjs）
const ATT = PV ? (await import("./attention.mjs")).buildAttention() : null;
rmSync("public/chumoku", { recursive: true, force: true });
if (ATT) {
  // 急上昇の議員には、直近3日にかかる山の出来事を1件添える（トップでマウスを重ねたときの説明）
  const cut = new Date(new Date(`${ATT.until}T00:00:00Z`).getTime() - 2 * 864e5).toISOString().slice(0, 10);
  if (data.popular) for (const r of data.popular.rising) {
    const s = (ATT.byMember[r.id] || []).find((x) => x.until >= cut);
    if (s && s.events.length) r.reason = { date: s.events[0].date, text: s.events[0].text };
  }
  // 今週の注目議員（/chumoku/）
  mkdirSync("public/chumoku", { recursive: true });
  for (const w of ATT.weeks) writeFileSync(`public/chumoku/${w.week}.json`, JSON.stringify(w));
  data.chumoku = { until: ATT.until, rule: ATT.rule, weeks: ATT.weeks.map((w) => ({ week: w.week, until: w.until, n: w.items.length, top: w.items.slice(0, 3).map((x) => x.id) })) };
}

if (existsSync("src/data/profiles.json")) {
  const prof = JSON.parse(readFileSync("src/data/profiles.json", "utf8"));
  mkdirSync("public/profiles", { recursive: true });
  for (const [id, pr0] of Object.entries(prof.members || {})) {
    const pv = PV && PV.members[id];
    let pr = pv ? { ...pr0, pv: { from: PV.meta.from, until: PV.meta.until, d: pv } } : pr0;
    const xc = XC && XC.members[id];
    if (xc) pr = { ...pr, x: { at: xc.fetchedAt, n: xc.total7, web: xc.web, days: Object.entries(xc.days || {}).sort() } };
    const wd = wadaiOf(id);
    if (wd.length) pr = { ...pr, wadai: wd };
    if (ATT && ATT.byMember[id]) pr = { ...pr, spikes: ATT.byMember[id] };
    const ph = photoOf(id);
    if (ph) pr = { ...pr, photo: { artist: ph.artist, license: ph.license, licenseUrl: ph.licenseUrl, page: ph.page, year: ph.year, w: ph.w, h: ph.h } };
    writeFileSync(`public/profiles/${id}.json`, JSON.stringify(pr));
    profFiles++;
  }
  for (const p of data.periods) for (const m of p.members) m.hasProfile = !!(prof.members || {})[m.id];
  data.meta.profilesFetchedAt = (prof.meta || {}).fetchedAt || null;
}

// ── 審議中継（速報。pipeline/stage6_webtv.py の出力 src/data/webtv/*.json） ──
// 発言者を会議ごと・議員ごとにまとめる。役割（質疑・趣旨説明・討論・発言など）の決め方は src/live.js を参照。
for (const d of ["live", "live-day", "live-kaigi"]) rmSync(`public/${d}`, { recursive: true, force: true });
let liveFiles = 0;
const WEBTV = "src/data/webtv";
if (existsSync(WEBTV)) {
  const meetings = readdirSync(WEBTV).filter((f) => /^\d{4}-\d{2}\.json$/.test(f))
    .flatMap((f) => JSON.parse(readFileSync(`${WEBTV}/${f}`, "utf8")).meetings || [])
    .filter((m) => m.date)
    .sort((a, b) => (b.date + b.key).localeCompare(a.date + a.key));
  // 会議ごとのまとめ（発言者の役割・議題の見出し）は src/live.js の compactMeeting
  const { compactMeeting, recordName, askersOf, daySummary } = await import("../src/live.js");
  const all = meetings.map(compactMeeting);
  // 委員会ページ（最新の期間）の会議ID。会議録に記録がまだ無い会議（公聴会・歓迎会など）には付かない
  const comOf = new Map((data.periods[0].committeeIndex || []).map((c) => [`${c.house}|${c.name}`, c]));
  const noPage = new Set();
  for (const m of all) {
    const c = comOf.get(`${m.house}|${recordName(m)}`);
    if (c) m.cid = c.id; else if (askersOf(m).length) noPage.add(`${m.house} ${m.name}`);
  }
  if (noPage.size) console.log(`split_data: 委員会ページにつながらない会議（速報） ${[...noPage].join("、")}`);
  const latest = all.length ? all[0].date : null;
  if (latest) {
    const from = new Date(new Date(latest).getTime() - 30 * 864e5).toISOString().slice(0, 10);
    const st = existsSync(`${WEBTV}/state.json`) ? JSON.parse(readFileSync(`${WEBTV}/state.json`, "utf8")) : {};
    data.live = { latest, from, updatedAt: st.updatedAt || null, meetings: all.filter((m) => m.date >= from) };
    // 国会の質問者一覧：議員の発言があった日（新しい順）と、日ごと・委員会ごとの会議
    const byDay = new Map(), byCom = new Map();
    for (const m of all) {
      (byDay.get(m.date) || byDay.set(m.date, []).get(m.date)).push(m);
      if (m.cid && askersOf(m).length) (byCom.get(m.cid) || byCom.set(m.cid, []).get(m.cid)).push(m);
    }
    data.live.days = [...byDay].map(([d, ms]) => daySummary(d, ms)).filter((x) => x[1] > 0);
    mkdirSync("public/live-day", { recursive: true });
    for (const [d] of data.live.days) writeFileSync(`public/live-day/${d}.json`, JSON.stringify(byDay.get(d)));
    mkdirSync("public/live-kaigi", { recursive: true });
    for (const [cid, ms] of byCom) {
      writeFileSync(`public/live-kaigi/${cid}.json`, JSON.stringify(ms.slice(0, 12)));   // 新しい順。それより前は会議録の一覧で見られる
      // 委員会の一覧に出す直近の質疑：[日付, 人数]
      const c = data.periods[0].committeeIndex.find((x) => x.id === cid);
      c.live = [ms[0].date, askersOf(ms[0]).length];
    }
    // 議員ごとの一覧（全期間）
    const by = new Map();
    for (const m of all) for (const q of m.people) {
      if (!by.has(q.id)) by.set(q.id, []);
      by.get(q.id).push({ date: m.date, house: m.house, meeting: m.name, key: m.key, kind: q.kind, min: q.min, start: q.start, url: q.url || m.url });
    }
    mkdirSync("public/live", { recursive: true });
    for (const [id, rows] of by) { writeFileSync(`public/live/${id}.json`, JSON.stringify(rows)); liveFiles++; }
    for (const p of data.periods) for (const m of p.members) if (by.has(m.id)) m.hasLive = true;
  }
}

// 急上昇の議員に、同じ時期（集計の最終日の6日前〜）の国会での質疑・答弁を添える（審議中継の速報から）
if (data.popular && data.live) {
  const from = new Date(new Date(data.popular.until).getTime() - 6 * 864e5).toISOString().slice(0, 10);
  for (const r of data.popular.rising) {
    const ev = [];
    for (const m of data.live.meetings) {
      if (m.date < from) continue;
      for (const q of m.people) if (q.id === r.id && q.kind !== "report") ev.push({ date: m.date, house: m.house, meeting: m.name, kind: q.kind });
    }
    if (ev.length) r.events = ev.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 2);
  }
}

// ── 質問主意書（pipeline/stage8_shuisho.py の出力 src/data/shuisho.json） ──
// 期間ごとの提出数を一覧の行に入れ（shitsumonCount）、議員ごとの一覧は public/shuisho/{議員ID}.json に分ける。
// 期間への振り分けは国会の回の開始日による。最新の期間は、開始日がその期間以降の回をすべて含める（会期中の回も入る）。
rmSync("public/shuisho", { recursive: true, force: true });
let shuFiles = 0;
if (existsSync("src/data/shuisho.json")) {
  const SH = JSON.parse(readFileSync("src/data/shuisho.json", "utf8"));
  const ses = SH.meta.sessions || {};
  const newest = data.periods.reduce((a, p) => (p.dateFrom > a ? p.dateFrom : a), "");
  const inPeriod = (p, s) => {
    const st = (ses[String(s)] || {}).from || "";
    return !!st && st >= p.dateFrom && (p.dateFrom === newest || st <= p.dateUntil);
  };
  for (const p of data.periods) {
    p.hasShuisho = true;
    p.shuishoSessions = Object.keys(ses).filter((s) => inPeriod(p, s)).map(Number);
    for (const m of p.members) m.shitsumonCount = (SH.members[m.id] || []).filter((x) => inPeriod(p, x.s)).length;
  }
  mkdirSync("public/shuisho", { recursive: true });
  for (const [id, list] of Object.entries(SH.members)) {
    writeFileSync(`public/shuisho/${id}.json`, JSON.stringify(list));
    shuFiles++;
  }
  data.meta.shuisho = { collectedAt: SH.meta.collectedAt, sessions: ses };
}

// ── 参議院本会議の賛否（pipeline/stage10_votes_sangiin.py の出力 src/data/votes_sangiin.json） ──
// 議員ごとの一覧を public/votes/{議員ID}.json に分け、期間ごとの件数を一覧の行に入れる（voteCount / voteDiff）。
// 「会派の多数と異なる」：その投票で、同じ会派の賛成・反対の多い方と逆に投じたもの。
// 会派の賛否が同数のとき、会派の投票が1人のとき、「各派に属しない議員」は判定しない。
rmSync("public/votes", { recursive: true, force: true });
rmSync("public/topicvotes", { recursive: true, force: true });
rmSync("public/topicmeetings", { recursive: true, force: true });
let voteFiles = 0;
if (existsSync("src/data/votes_sangiin.json")) {
  const VT = JSON.parse(readFileSync("src/data/votes_sangiin.json", "utf8"));
  const byVote = new Map(VT.votes.map((v) => [v.id, v]));
  const majority = (v, g) => {
    const c = (v.groups || {})[g];
    if (!c || g === "各派に属しない議員" || c.y + c.n < 2 || c.y === c.n) return null;
    return c.y > c.n ? "y" : "n";
  };
  const perMember = new Map();
  for (const [id, rec] of Object.entries(VT.members)) {
    const rows = Object.entries(rec).map(([vid, [mark, g]]) => {
      const v = byVote.get(vid);
      if (!v) return null;
      const maj = majority(v, g);
      const c = (v.groups || {})[g] || { y: 0, n: 0, x: 0 };
      return { id: vid, d: v.d, t: v.t, u: v.u, yes: v.yes, no: v.no, v: mark, g, gy: c.y, gn: c.n,
        diff: !!maj && (mark === "y" || mark === "n") && mark !== maj };
    }).filter(Boolean).sort((a, b) => b.d.localeCompare(a.d) || b.id.localeCompare(a.id));
    perMember.set(id, rows);
  }
  const newest = data.periods.reduce((a, p) => (p.dateFrom > a ? p.dateFrom : a), "");
  const inP = (p, d) => d >= p.dateFrom && (p.dateFrom === newest || d <= p.dateUntil);
  for (const p of data.periods) {
    const n = VT.votes.filter((v) => inP(p, v.d)).length;
    p.hasVotes = n > 0;
    p.voteTotal = n;
    for (const m of p.members) {
      // 衆議院議員でも、参議院議員だった間の賛否があれば数える（参から衆に移った議員）
      if (m.house !== "参" && !perMember.has(m.id)) continue;
      const rows = (perMember.get(m.id) || []).filter((r) => inP(p, r.d));
      m.voteCount = rows.filter((r) => r.v !== "x").length;
      m.voteDiff = rows.filter((r) => r.diff).length;
    }
  }
  mkdirSync("public/votes", { recursive: true });
  for (const [id, rows] of perMember) { writeFileSync(`public/votes/${id}.json`, JSON.stringify(rows)); voteFiles++; }
  // 話題のまとめの採決：投票ごとに [議員ID, 賛否, 会派] の一覧を書き出す（話題のページを開いたときに読み込む）
  mkdirSync("public/topicvotes", { recursive: true });
  for (const vid of new Set(TOPICS.flatMap((t) => (t.votes || []).map((x) => x.id)))) {
    const v = byVote.get(vid);
    if (!v) { console.warn(`split_data: 話題の採決 ${vid} が votes_sangiin.json に無い`); continue; }
    const rows = Object.entries(VT.members).filter(([, rec]) => rec[vid]).map(([mid, rec]) => [mid, rec[vid][0], rec[vid][1]]);
    writeFileSync(`public/topicvotes/${vid}.json`, JSON.stringify({ id: v.id, d: v.d, t: v.t, u: v.u, yes: v.yes, no: v.no, groups: v.groups, members: rows }));
  }
  data.meta.votes = { collectedAt: VT.meta.collectedAt, total: VT.votes.length };
}

// ── 政策テーマ（src/themes.js の対応表で、委員会・会議をテーマにまとめる） ──
//   core.json の periods[].themeIndex … テーマごとの会議・開催回数・質疑の発言数
//   public/theme-data/{期間ラベル}/{テーマ}.json … 質疑した議員（発言の多い順）・開催ごとの質疑者（新しい順）・月別
rmSync("public/theme-data", { recursive: true, force: true });
let themeFiles = 0;
{
  const { THEMES } = await import("../src/themes.js");
  for (const p of data.periods) {
    const coms = committeesOf.get(p.label) || [];
    if (!coms.length) continue;
    p.themeIndex = [];
    const dir = `public/theme-data/${p.label}`;
    mkdirSync(dir, { recursive: true });
    for (const t of THEMES) {
      const cs = coms.filter((c) => t.re.test(c.name));
      if (!cs.length) continue;
      const q = new Map();
      const monthly = {};
      let qTotal = 0;
      for (const c of cs) {
        for (const x of c.questioners || []) {
          const cur = q.get(x.id) || { id: x.id, count: 0, sittings: 0 };
          cur.count += x.count; cur.sittings += x.sittings || 0;
          q.set(x.id, cur);
          qTotal += x.count;
        }
        for (const f of c.formerQuestioners || []) qTotal += f.count;
        for (const [mo, n] of Object.entries(c.monthly || {})) monthly[mo] = (monthly[mo] || 0) + n;
      }
      const sittings = cs.flatMap((c) => (c.sittings || []).map((s) => ({
        date: s.date, cid: c.id, house: c.house, name: c.name, issue: s.issue || "", url: s.url || "",
        questioners: (s.questioners || []).map((x) => (typeof x === "string" ? { id: x } : x)),
      }))).filter((s) => s.questioners.length).sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
      const questioners = [...q.values()].sort((a, b) => b.count - a.count);
      p.themeIndex.push({
        slug: t.slug, name: t.name, desc: t.desc,
        committees: cs.map((c) => ({ id: c.id, house: c.house, name: c.name })),
        sittingCount: cs.reduce((a, c) => a + (c.sittingCount || 0), 0),
        questionCount: qTotal, questionerCount: questioners.length,
        top: questioners.slice(0, 3).map((x) => x.id),
      });
      writeFileSync(`${dir}/${t.slug}.json`, JSON.stringify({ slug: t.slug, questioners, sittings: sittings.slice(0, 60), monthly }));
      themeFiles++;
    }
  }
}

mkdirSync("src/data/gen", { recursive: true });
const core = JSON.stringify(data);
writeFileSync("src/data/gen/core.json", core);
console.log(`split_data: core.json ${(core.length / 1024).toFixed(0)}KB（文字数換算）＋ 抜粋 ${files}ファイル ＋ 経歴 ${profFiles}ファイル ＋ 会議 ${comFiles}ファイル ＋ 審議中継 ${liveFiles}ファイル ＋ 質問主意書 ${shuFiles}ファイル ＋ 賛否 ${voteFiles}ファイル ＋ テーマ ${themeFiles}ファイル`);

// 話題のまとめ：「国会での審議」（法案名などで審議中継の会議を拾う）
{
  let n = 0;
  mkdirSync("public/topicmeetings", { recursive: true });
  for (const t of TOPICS) {
    if (!(t.match || []).length) continue;
    const ms = topicMeetings(t, WEBTV);
    writeFileSync(`public/topicmeetings/${t.slug}.json`, JSON.stringify(ms));
    n += ms.length;
  }
  console.log(`split_data: 話題の審議 ${n}会議`);
}
