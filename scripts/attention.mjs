// scripts/attention.mjs
//
// 「注目の理由」：Wikipediaの閲覧数の山（scripts/spikes.mjs）に、その時期の出来事を結びつける。
//   出来事のもと
//     report … 報道の要約（src/data/wadai.json。Claude の定期タスクが書く）
//     vote   … 参議院本会議の記名投票で、議案名にその議員の名前があるもの（問責決議案など）
//     kokkai … 審議中継の速報で、その議員が質疑・趣旨説明・討論・答弁などで発言した会議
//   山の期間（前日から最終日まで）にある出来事を、report → vote → kokkai の順に最大6件。
//
// 週ごとのまとめ（今週の注目議員）
//   ピークの日が月〜日の週に入る山を、ピークの閲覧数の多い順に並べる。
//   閲覧数のデータは直近60日しかないので、終わった週は src/data/chumoku/{週の月曜}.json に保存して残す
//   （`node scripts/attention.mjs --save`。Claude の定期タスクが毎日実行してコミットする）。
//
// split_data.mjs が buildAttention() を呼び、議員の profiles・急上昇の行・/chumoku/ のデータを作る。

import { readFileSync, existsSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { allSpikes, dayOf } from "./spikes.mjs";
import { compactMeeting, KIND_LABEL } from "../src/live.js";

const nospace = (s) => String(s || "").replace(/[\s　]/g, "");
const addDays = (d, n) => dayOf(d, n);
export const weekOf = (d) => {                     // その日を含む週の月曜
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
};
const read = (p, dflt = null) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : dflt);

export function buildAttention() {
  const PV = read("src/data/pageviews.json");
  if (!PV) return null;
  const master = read("src/data/members_master.json", { members: [] });
  const ms = master.members || master;
  const ids = new Set(ms.map((m) => m.id));
  const nameOf = new Map(ms.map((m) => [m.id, nospace(m.name)]));
  const spikes = allSpikes(PV, ids);
  const from = PV.meta.from;

  // 出来事を議員ごとに集める
  const ev = new Map();
  const push = (id, e) => { if (!ev.has(id)) ev.set(id, []); ev.get(id).push(e); };
  const W = read("src/data/wadai.json", { members: {} });
  for (const [id, xs] of Object.entries(W.members || {})) {
    for (const x of xs) push(id, { date: x.date, type: "report", text: x.text, src: x.sources.map((s) => ({ name: s.name, url: s.url })) });
  }
  const V = read("src/data/votes_sangiin.json", { votes: [] });
  const byName = [...nameOf.entries()].filter(([, n]) => n.length >= 3);
  for (const v of V.votes || []) {
    if (v.d < addDays(from, -1)) continue;
    const t = nospace(v.t);
    for (const [id, n] of byName) {
      if (!t.includes(`${n}君`)) continue;
      const title = t.replace(/^日程第\d+/, "").replace(/\([^)]*\)/g, "");
      push(id, { date: v.d, type: "vote", text: `参議院本会議で「${title}」が${v.yes > v.no ? "可決" : "否決"}（賛成${v.yes}・反対${v.no}）`, url: v.u });
    }
  }
  const WEBTV = "src/data/webtv";
  if (existsSync(WEBTV)) {
    const meetings = readdirSync(WEBTV).filter((f) => /^\d{4}-\d{2}\.json$/.test(f))
      .flatMap((f) => JSON.parse(readFileSync(`${WEBTV}/${f}`, "utf8")).meetings || [])
      .filter((m) => m.date && m.date >= addDays(from, -1));
    for (const m0 of meetings) {
      const m = compactMeeting(m0);
      const seen = new Set();
      for (const q of m.people) {
        if (!q.id || q.kind === "report" || seen.has(q.id)) continue;
        seen.add(q.id);
        const what = m.headline ? `（${m.headline}）` : "";
        push(q.id, { date: m.date, type: "kokkai", kind: q.kind, text: `${m.house} ${m.name}で${KIND_LABEL[q.kind] || "発言"}${what}`, url: q.url || m.url });
      }
    }
  }
  const RANK = { report: 0, vote: 1, kokkai: 2 };
  const KRANK = { explain: 0, debate: 1, question: 2, speak: 3, gov: 4, answer: 5 };
  const eventsFor = (id, s) => {
    const xs = (ev.get(id) || []).filter((e) => e.date >= addDays(s.from, -1) && e.date <= s.until);
    // 国会での発言は大臣の答弁が毎日続くことがあるので3件まで
    const kok = xs.filter((e) => e.type === "kokkai").sort((a, b) => (KRANK[a.kind] ?? 9) - (KRANK[b.kind] ?? 9) || b.date.localeCompare(a.date)).slice(0, 3);
    return [...xs.filter((e) => e.type !== "kokkai"), ...kok]
      .sort((a, b) => RANK[a.type] - RANK[b.type] || b.date.localeCompare(a.date)).slice(0, 6)
      .map(({ kind, ...e }) => e);
  };

  const byMember = {};
  for (const [id, xs] of Object.entries(spikes)) {
    byMember[id] = xs.map((s) => ({ ...s, events: eventsFor(id, s) })).reverse();   // 新しい順
  }

  // 週ごとのまとめ（ピークの日で振り分け）
  const weeks = new Map();
  for (const [id, xs] of Object.entries(byMember)) {
    for (const s of xs) {
      const w = weekOf(s.peak);
      if (!weeks.has(w)) weeks.set(w, []);
      weeks.get(w).push({ id, ...s });
    }
  }
  // 保存済みの週
  const SAVED = "src/data/chumoku";
  const saved = existsSync(SAVED) ? readdirSync(SAVED).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => read(`${SAVED}/${f}`)) : [];
  const savedOf = new Map(saved.map((x) => [x.week, x]));
  const firstFull = weekOf(addDays(from, 6 + 30));   // 「ふだん」を30日分とれるようになってからの週
  // 計算し直す週でも、その日の閲覧数が取れなかった議員（pageviews.json に無い議員）は保存済みの項目を残す。
  // 残さないと、取得の失敗だけで保存済みの週から山が消える（2027-01-01 に浜田靖一議員の 12/10 の山で起きた）
  const computed = [...weeks.entries()].filter(([w]) => w >= firstFull)
    .map(([w, items]) => {
      const got = new Set(items.map((x) => x.id));
      const keep = (savedOf.get(w)?.items || []).filter((x) => ids.has(x.id) && !(x.id in PV.members) && !got.has(x.id));
      return { week: w, until: addDays(w, 6), items: [...items, ...keep].sort((a, b) => b.views - a.views).slice(0, 20) };
    });
  const have = new Set(computed.map((x) => x.week));
  const all = [...computed, ...saved.filter((x) => !have.has(x.week))].sort((a, b) => b.week.localeCompare(a.week));
  return { until: PV.meta.until, byMember, weeks: all, rule: "閲覧数がふだん（その日より前の30日の中央値）の4倍以上かつ1,500回以上になった日が続く期間" };
}

// 直近N日にかかる山と出来事を出力する（pipeline/wadai.py が調べる議員を選ぶのに使う）
if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes("--recent")) {
  const A = buildAttention();
  const n = Number(process.argv[process.argv.indexOf("--recent") + 1] || 3);
  const cut = dayOf(A.until, -(n - 1));
  const out = {};
  for (const [id, xs] of Object.entries(A.byMember)) {
    const r = xs.filter((x) => x.until >= cut);
    if (r.length) out[id] = r;
  }
  process.stdout.write(JSON.stringify({ until: A.until, members: out }) + "\n");
}

// 終わった週を保存する（閲覧数のデータの範囲から外れても残るように）
if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes("--save")) {
  const A = buildAttention();
  mkdirSync("src/data/chumoku", { recursive: true });
  let n = 0;
  for (const w of A.weeks) {
    if (w.until >= A.until) continue;                // まだ終わっていない週
    writeFileSync(`src/data/chumoku/${w.week}.json`, JSON.stringify(w, null, 1) + "\n");
    n++;
  }
  console.log(`今週の注目議員：終わった週 ${n}件を src/data/chumoku/ に保存`);
}
