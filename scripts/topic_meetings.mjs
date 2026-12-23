// 話題のまとめ（src/topics.js）の「国会での審議」を、審議中継の速報（src/data/webtv/*.json）から組み立てる。
// split_data.mjs（public/topicmeetings/{slug}.json）と prerender.mjs（静的ページ）が使う。
//
// 話題の match（文字列の配列）のどれかが、会議名・案件（agenda）・参議院の「会議の経過」（keika）に
// 含まれる会議を拾う。法案名は略さずに書く（例：「飲食料品に係る消費税率の臨時的な引下げ及び…に関する法律案」）。
// 発言者は「質疑・討論など」（kind=question）と「答弁」（answerers と kind=answer）に分ける。
// 委員長・議長（kind=chair、または肩書が会議名で始まる・〜委員長・〜議長）と参考人（kind=other）は除く。
// 参議院の委員会で「会議の経過」に質疑などが無い回（委員長の選任だけの日など）は除く。
// 衆議院の委員会で答弁者の一覧が無い回は、質疑者と答弁者（議員立法の提出者など）が混ざるので mixed を付ける。
// 本会議は1日の議題がまとめて1つの会議になるので、別の議題で発言したと確かめた議員は話題の notFor（[{ sid, ids }]）で外す。
import { readFileSync, readdirSync, existsSync } from "node:fs";

const isChair = (s, m) => s.kind === "chair" || (s.label && m.name.startsWith(s.label)) || /(委員長|議長)$/.test(s.label || "");

export function topicMeetings(topic, dir = "src/data/webtv") {
  if (!(topic.match || []).length || !existsSync(dir)) return [];
  const out = [];
  for (const f of readdirSync(dir).filter((x) => /^\d{4}-\d{2}\.json$/.test(x)).sort()) {
    const { meetings = [] } = JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
    for (const m of meetings) {
      if (topic.since && m.date < topic.since) continue;
      const hay = [m.name, ...(m.agenda || []), m.keika || ""].join("\n");
      if (!topic.match.some((s) => hay.includes(s))) continue;
      if (m.house === "参" && m.name !== "本会議" && m.keika && !/質疑|趣旨説明|討論|意見を聴/.test(m.keika)) continue;
      const q = [], a = [], seenQ = new Set(), seenA = new Set();
      const skip = new Set((topic.notFor || []).filter((x) => m.house === "参" && new RegExp(`[?&]sid=${x.sid}(&|$)`).test(m.url)).flatMap((x) => x.ids));
      for (const s of m.speakers || []) {
        if (s.kind !== "question" || !s.id || skip.has(s.id) || isChair(s, m) || seenQ.has(s.id)) continue;
        seenQ.add(s.id); q.push([s.id, s.name]);
      }
      for (const s of [...(m.answerers || []), ...(m.speakers || []).filter((x) => x.kind === "answer")]) {
        if (!s.id || seenA.has(s.id)) continue;
        seenA.add(s.id); a.push([s.id, s.name]);
      }
      if (!q.length && !a.length) continue;
      const mixed = m.house === "衆" && m.name !== "本会議" && !(m.answerers || []).length;
      out.push({ date: m.date, house: m.house, name: m.name, url: m.url, q, a, ...(mixed ? { mixed: true } : {}) });
    }
  }
  return out.sort((x, y) => x.date.localeCompare(y.date) || x.house.localeCompare(y.house) || x.name.localeCompare(y.name));
}
