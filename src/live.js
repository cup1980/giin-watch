// src/live.js
//
// 審議中継（速報）の会議を画面用にまとめる共通の処理。
// scripts/split_data.mjs（会議ごと・議員ごとのまとめ）と、App.jsx・prerender.mjs・feeds.mjs（表示）で使う。
//
// 発言者の役割（kind）
//   question … 質疑            委員会の質疑者。本会議は議題・会議の経過で質疑と確認できたものだけ
//   explain  … 趣旨説明        法案の提出者（衆：答弁者一覧にも名前がある議員。参：会議の経過に「〇〇君から趣旨説明」）
//   debate   … 討論            参議院の本会議で、会議の経過から討論と確認できたもの
//   report   … 委員長報告      本会議で発言した委員長
//   speak    … 発言            本会議・審査会の討議など、速報の段階では役割を確かめられないもの
//   answer   … 答弁            委員会での大臣・副大臣・政務官など
//   gov      … 答弁・説明      本会議での大臣など（演説・趣旨説明・答弁を区別できない）
// 速報では確かめられない役割を「質疑」と書かないことを優先する。

export const KIND_ORDER = ["question", "explain", "debate", "report", "speak", "answer", "gov"];
export const KIND_LABEL = {
  question: "質疑", explain: "趣旨説明", debate: "討論", report: "委員長報告",
  speak: "発言", answer: "答弁", gov: "答弁・説明",
};
// 議員として国会で立った発言（委員長報告・大臣としての発言を除く）
export const MEMBER_KINDS = new Set(["question", "explain", "debate", "speak"]);

// 手続きだけの議題（見出しに使わない）
const PROC_RE = /(出席要求|出頭要求|出席を求める|補欠選任|理事の|委員派遣|国政調査|互選|就任挨拶|議席の指定|会期の件|傍聴につき紹介|弔詞|辞任の件|の選任|の選挙$|委員等の選挙|継続審査|閉会中審査|審査報告書|会長の|小委員会|哀悼の件|歓迎に関する件|参考人の出席|設置の件|任命につき同意)/;
// 見出しとしては弱い議題（ほかに議題が無いときだけ使う）
const WEAK_RE = /^大臣、副大臣及び大臣政務官の発言$|あいさつ|挨拶/;

const nfkc = (s) => String(s || "").normalize("NFKC").replace(/\s+/g, "");

// 議題を短い見出しにする
//   「豪雪地帯対策特別措置法の一部を改正する法律案起草の件」→「豪雪地帯対策特別措置法の改正案を起草」
//   「警察官職務執行法の一部を改正する法律案（222国会閣15）」→「警察官職務執行法の改正案」
//   「日本国憲法…に関する件（「9条及び自衛隊の位置づけ」に関する集中的な討議）」→ 括弧の中
export function shortAgenda(a) {
  let t = nfkc(a);
  // 議案番号・提出者・送付などの括弧書き
  for (let i = 0; i < 3; i++) t = t.replace(/[（(][^（）()]*(国会|提出|送付|発議|要求|閣法|衆法|参法|閣条|第[0-9一二三四五六七八九十]+号)[^（）()]*[）)]/g, "");
  if (/代表質問/.test(t)) return "代表質問（国務大臣の演説に対する質疑）";
  const day = t.match(/^国務大臣の演説に関する件[（(]第(.+?)日[）)]$/);
  if (day) return `代表質問（第${day[1]}日）`;
  t = t.replace(/[（(]趣旨説明[）)]$/, "");
  const censure = t.match(/^(.+?大臣)(.+?)君(問責|不信任|信任)決議案$/);
  if (censure) return `${censure[1]}（${censure[2]}）の${censure[3]}決議案`;
  const inner = t.match(/^(.+?)に関する(?:件|調査)[（(](.+)[）)]$/);
  if (inner) t = inner[2];
  else t = t.replace(/に関する(?:件|調査)$/, "について");
  t = t.replace(/の一部を改正する(?:等の)?法律案/g, "の改正案").replace(/法律案/g, "法案");
  t = t.replace(/起草の件$/, "を起草").replace(/について承認を求めるの件$/, "の承認").replace(/の件$/, "");
  return t;
}

// 会議の見出し（議題の要約）。議題が無い・手続きだけのときは null
export function headlineOf(m) {
  const items = (m.agenda || []).map(nfkc).filter((x) => x && !PROC_RE.test(x));
  const strong = items.filter((x) => !WEAK_RE.test(x));
  const use = strong.length ? strong : items;
  if (!use.length) return null;
  const first = shortAgenda(use[0]);
  return use.length > 1 ? `${first} ほか${use.length - 1}件` : first;
}

// ── 参議院の「会議の経過」（stage6 が整形した文字列）から、議題と発言者の役割を読む ──
// 本会議の例：「日程第一〇〇法律案(内閣提出、衆議院送付)右の議案は、〇〇委員長から…報告があった後、…可決された。」
//            「〇〇法律案(趣旨説明)右は、日程に追加し、〇〇国務大臣から趣旨説明があった後、A君、B君がそれぞれ質疑をした。」
//            「日程第一国務大臣の演説に関する件(第二日)A君、B君は、それぞれ質疑をした。」
// 委員会の例：「〇〇に関する件、△△に関する件等について〇〇大臣…に対し質疑を行った。」
const KAN = "〇一二三四五六七八九十";
const RIGHT_RE = new RegExp(`右(?:の(?:議案|件|選挙|両案|各案|[${KAN}]+案))?(?:は|を|について)`, "g");
const TITLE_END = "(?:法律案|法案|決議案|の件|に関する件|議案|案件|の選挙|の指定)";
const TITLE_TAIL_RE = new RegExp(`([^。君]*?${TITLE_END}(?:\\([^)]*\\))*)$`);
const TITLE_HEAD_RE = new RegExp(`^(.+?${TITLE_END}(?:\\([^)]*\\))*)`);
function plain(keika) {
  return nfkc(keika).replace(/^〇?議事経過.*?次のとおりである。/, "")
    .replace(/(?:開会|散会|休憩|再開)(?:午前|午後)[^分]*?分/g, "");
}
// 「日程第二一般職の…」は「第二」＋「一般職」。数字の終わりの「一」が「一般」「一部」の頭なら数字に含めない
function splitNittei(t) {
  const out = [];
  const re = new RegExp(`日程第([${KAN}]+)`, "g");
  let mk, last = 0, lastHasNo = false;
  const cuts = [];
  while ((mk = re.exec(t))) {
    let len = mk[0].length;
    if (/一$/.test(mk[1]) && mk[1].length > 1 && /^[般部]/.test(t.slice(mk.index + len))) len -= 1;
    cuts.push([mk.index, len]);
    re.lastIndex = mk.index + len;
  }
  for (const [i, len] of cuts) {
    if (i > last) out.push({ nittei: lastHasNo, text: t.slice(last, i) });
    last = i + len; lastHasNo = true;
  }
  out.push({ nittei: lastHasNo, text: t.slice(last) });
  return out.filter((x) => x.text);
}
// 本会議の案件：[{title, text}]（text は「右の議案は…」以降の経過。名前と役割はここから読む）
export function keikaItems(keika) {
  const out = [];
  for (const { nittei, text: ch } of splitNittei(plain(keika))) {
    const marks = [...ch.matchAll(RIGHT_RE)];
    // 先頭の案件（日程第N の直後）。経過が「右の…は」で始まらない案件（代表質問・議席の指定など）は、案件名の後ろが経過
    let pos = 0;
    if (nittei) {
      const h = ch.match(TITLE_HEAD_RE);
      const firstMark = marks.length ? marks[0].index : ch.length;
      if (h && h[1].length <= firstMark && (!marks.length || ch.slice(h[1].length, firstMark).includes("。") || h[1].length === firstMark)) {
        const endText = marks.length && h[1].length < firstMark ? ch.lastIndexOf("。", firstMark) + 1 : firstMark;
        if (h[1].length === firstMark) {
          // 「日程第N 〇〇法律案(…)右の議案は…」：下の処理で拾う
        } else {
          out.push({ title: h[1], text: ch.slice(h[1].length, Math.max(endText, h[1].length)) });
          pos = Math.max(endText, h[1].length);
        }
      }
    }
    let prevItem = null, prevEnd = pos;
    marks.forEach((mk, i) => {
      if (mk.index < pos) return;
      const before = ch.slice(prevEnd, mk.index);
      let title;
      if (nittei && prevEnd === 0) title = before;
      else { const t = before.match(TITLE_TAIL_RE); title = t ? t[1] : ""; }
      if (prevItem) prevItem.text += before.slice(0, before.length - title.length);
      if (title) { prevItem = { title, text: "" }; out.push(prevItem); }
      prevEnd = mk.index;
    });
    if (prevItem) prevItem.text += ch.slice(prevEnd);
  }
  return out.map((x) => ({ title: x.title.replace(/^[、。]/, ""), text: x.text }));
}
// 委員会・調査会・審査会：文ごとに「〇〇について…」の〇〇を議題として拾う（手続きの文は除く）
export function keikaCommitteeAgenda(keika) {
  const t = nfkc(keika).replace(/^.+?[(（]第[^)）]+[)）]/, "");
  const out = [];
  const add = (subj) => {
    subj = subj.replace(/^右[両三四五六七八九十各]?案$/, "").replace(/右[両三四五六七八九十各]?案$/, "").replace(/等$/, "");
    if (!subj) return;
    // 法案が並ぶ形「A法律案(閣法第二号)(衆議院送付)B法律案(…)(…)」と、件が並ぶ形「A件、B件」
    const bills = subj.match(/.+?(?:法律案|法案|案件|承認を求めるの件)(?:\([^)]*\))+/g);
    const parts = bills && bills.join("") === subj ? bills : subj.split(/(?<=件)、/);
    for (const x of parts) if (x && !out.includes(x)) out.push(x);
  };
  const SUBJ = "(.+?(?:件|案|調査|案件)(?:\\([^)]*\\))*)(?:について|を議題とし|を一括して議題とし)";
  for (const s of t.split("。")) {
    if (!s || /^[^、]*(出席を求める|補欠選任|選任した|辞任を許可|調査を行うことを決定|開会することを決定|派遣委員|委員派遣|指名した)/.test(s)) continue;
    const m = s.match(new RegExp(`^${SUBJ}`));
    if (m) {
      add(m[1]);
      // 同じ文の後半の別の議題（「…説明を聴き、〇〇に関する件について…」）
      for (const m2 of s.slice(m[0].length).matchAll(new RegExp(`(?:聴き|行い|あった後|聴いた後|行った後)、${SUBJ}`, "g"))) add(m2[1]);
    } else if (/(質疑|説明|意見|討議|発言)/.test(s)) {
      const f = s.match(/^(.+?)について/);
      if (f) add(f[1]);
    }
  }
  return out;
}
// 経過の文章から、名前が書かれている議員の役割を読む。名前のあとで同じ文の中に最初に出てくる語で決める。
// 「〇〇君外八名発議」のような提出者の書き方は役割に数えない。
const ROLE_WORD = /(趣旨説明|提案理由|趣旨の説明|討論|質疑|報告)/;
const ROLE_OF = { 趣旨説明: "explain", 提案理由: "explain", 趣旨の説明: "explain", 討論: "debate", 質疑: "question" };
export function keikaRoles(text, names) {
  const t = nfkc(text);
  const roles = new Map();
  for (const name of names) {
    const k = nfkc(name);
    if (!k || roles.has(name)) continue;
    let i = t.indexOf(`${k}君`);
    while (i >= 0) {
      const rest = t.slice(i + k.length + 1);
      if (!/^(?:外[^。、]*?名)?(?:発議|提出|提案)/.test(rest)) {
        const w = rest.split("。")[0].match(ROLE_WORD);
        if (w && ROLE_OF[w[1]]) { roles.set(name, ROLE_OF[w[1]]); break; }
      }
      i = t.indexOf(`${k}君`, i + 1);
    }
  }
  return roles;
}

// 審議中継の会議1件（stage6 の出力）を画面用にまとめる。
// 参議院は同じ議員が複数回並ぶので役割ごとに1枠にまとめる。
export function compactMeeting(m) {
  const plenary = /本会議/.test(m.name || "");
  const shinsa = /審査会/.test(m.name || "");
  const keika = m.keika || "";
  let agenda = (m.agenda || []).filter(Boolean);
  let items = [];
  if (keika) {
    items = plenary ? keikaItems(keika) : [];
    if (!agenda.length) agenda = plenary ? items.map((x) => x.title) : keikaCommitteeAgenda(keika);
  }
  const agText = nfkc(agenda.join("／"));
  const kText = nfkc(keika);
  const ans = new Set((m.answerers || []).map((a) => a.id).filter(Boolean));
  const names = (m.speakers || []).map((s) => s.name);
  // 本会議は案件ごとの経過から、名前の書かれた議員の役割を読む
  const actText = plenary && items.length ? items.map((x) => x.text).join("。") : kText;
  const roles = keika ? keikaRoles(actText, names) : new Map();
  // 名前の書かれていない議員の役割（経過に出てくる語が1種類のときだけ決める）
  let rest = null;
  if (plenary) {
    const src = actText.replace(/質疑が終了|残余の質疑|質疑を終局/g, "");
    const hasQ = /質疑|代表質問/.test(agText) || /質疑/.test(src);
    const hasD = /討論/.test(src);
    rest = hasQ && !hasD ? "question" : hasD && !hasQ ? "debate" : "speak";
  } else if (shinsa) {
    const src = agText + kText;
    rest = /討議|意見表明|意見の交換/.test(src) ? "speak"
      : /質疑/.test(kText) || (m.speakers || []).some((s) => /参考人/.test(s.label || "")) ? "question" : "speak";
  }
  const qs = new Map();
  for (const s of m.speakers || []) {
    if (!s.id) continue;
    let kind;
    if (s.kind === "answer") kind = plenary ? "gov" : "answer";
    else if (s.kind === "chair") {
      // 本会議で議長以外の委員長が発言するのは委員長報告
      if (plenary && /委員長$/.test(s.label || "") && !/議長/.test(s.label || "")) kind = "report";
      else continue;
    } else if (s.kind === "question") {
      kind = roles.get(s.name) || (s.kind === "question" && ans.has(s.id) ? "explain" : null) || rest || "question";
    } else continue;
    const k = `${s.id}|${kind}`;
    const cur = qs.get(k) || { id: s.id, name: s.name, label: s.label, kind, min: null, start: s.start || null, url: s.url || null };
    if (s.minutes != null) cur.min = (cur.min || 0) + s.minutes;
    qs.set(k, cur);
  }
  const answerers = (m.answerers || []).filter((a) => a.id && ![...qs.values()].some((q) => q.id === a.id))
    .map((a) => ({ id: a.id, name: a.name, label: a.label, kind: plenary ? "gov" : "answer" }));
  const out = {
    key: m.key, house: m.house, date: m.date, name: m.name, minutes: m.minutes, url: m.url,
    agenda: agenda.filter((x) => !PROC_RE.test(nfkc(x))).slice(0, 3),
    people: [...qs.values(), ...answerers],
  };
  out.headline = headlineOf({ agenda });
  return out;
}

// 役割ごとに並べる：[[kind, people[]], …]
export function groupPeople(people, kinds = KIND_ORDER) {
  return kinds.map((k) => [k, people.filter((p) => p.kind === k)]).filter(([, xs]) => xs.length);
}
