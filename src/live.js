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
// 委員会の発言者一覧には、質疑のあとの討論・附帯決議の説明なども同じ形で並ぶ。会議の経過（参）・案件（衆）と、
// 枠の長さ・並び方から「質疑」と言えるものだけを question にする（slotKinds。会議録と突き合わせて決めた規則）。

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
// 委員長なのに肩書きが「〇〇特別委員会」で終わっている人がいる（参議院の中継サイト。2026年の消費税・支援金法案の特別委員会）
const CHAIR_LABEL = /(委員会|調査会|審査会)$/;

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

// 委員会の発言枠ごとの役割。戻り値は speakers と同じ並び（議員の質疑の枠以外は null）。"skip" は載せない枠
//   ・委員長の枠より前の短い枠：委員長を選ぶまでの進行役なので載せない
//   ・参の経過に「質疑」が無い会議：討論だけなら討論、ほかは発言（意見の交換・派遣の報告など）。質疑と意見の交換が両方ある会議も発言
//   ・質疑のあとに続く短い枠：討論・附帯決議案や起草案の説明・派遣の報告など。参の経過が討論だけなら討論、ほかは発言
//   ・衆で案件に法案があり、どの枠も短い会議：各会派の意見表明や趣旨説明のことがあるので発言
// 会議録と突き合わせて決めた（2026年10〜11月の114会議で、質疑とした460枠はすべて会議録にも質疑の記録がある）
const SHORT_AGAIN = 8;     // 一度質疑に立った議員がもう一度出てくる枠は、これ以下なら質疑のあとの発言とみる（分）
const SHORT_FIRST = 5;     // 初めて出てくる議員の枠は、これ以下のときだけ（少数会派の質疑は6〜8分のことがある）
const BILL_RE = /法律案|法案|起草|承認を求める|決議案|予算案/;
export function slotKinds(m, agenda, keika) {
  const sp = m.speakers || [];
  const isQ = (s) => s.kind === "question" && s.id && !CHAIR_LABEL.test(s.label || "");
  const out = sp.map((s) => (isQ(s) ? "question" : null));
  const qi = out.flatMap((k, i) => (k ? [i] : []));
  if (!qi.length) return out;
  const ks = nfkc(keika), ag = nfkc(agenda.join("／"));
  // 枠の長さ（分）。衆は中継サイトの所要時間、参は次の枠までの映像の長さ。
  // 参の最後の枠と、委員長の枠の前で長く空く枠（休憩を含むことがある）は、長さが分からないので null
  const len = sp.map((s, i) => {
    if (s.minutes != null) return s.minutes;
    const nx = sp[i + 1];
    if (s.offset == null || !nx || nx.offset == null) return null;
    const v = (nx.offset - s.offset) / 60;
    return v > SHORT_AGAIN && !out[i + 1] ? null : v;
  });
  // 委員長の最初の枠より前にある短い枠は、委員長の選任までの進行役（年長の委員）なので載せない
  const ch = sp.findIndex((s) => s.kind === "chair" || CHAIR_LABEL.test(s.label || ""));
  while (qi.length && qi[0] < ch && len[qi[0]] != null && len[qi[0]] <= 3) out[qi.shift()] = "skip";
  if (!qi.length) return out;
  const all = (kind) => out.map((k) => (k && k !== "skip" ? kind : k));
  if (ks && !/質疑/.test(ks)) return all(/討論/.test(ks) && !/附帯決議を行った|意見の交換/.test(ks) ? "debate" : "speak");
  if (/意見の交換/.test(ks)) return all("speak");   // 質疑と意見の交換の両方があった会議は、どの枠がどちらなのか分からない
  // 派遣の報告：質疑より前なら最初の短い枠、あとなら最後の枠（附帯決議案の説明と同じ扱い）
  const rp = ks.indexOf("派遣委員から報告");
  if (rp >= 0 && rp < ks.indexOf("質疑") && len[qi[0]] != null && len[qi[0]] <= SHORT_AGAIN) out[qi.shift()] = "speak";
  const toron = /討論の後/.test(ks), futai = /附帯決議を行った/.test(ks) || rp > ks.lastIndexOf("質疑を行");
  if (ks ? !toron && !futai : !BILL_RE.test(ag) && (m.house === "衆" || qi.length > 2)) return out;
  if (m.house === "衆" && qi.every((i) => len[i] != null && len[i] <= SHORT_AGAIN)) return all("speak");
  if (m.house === "衆" && len[qi[0]] <= SHORT_FIRST) out[qi.shift()] = "speak";   // 最初の短い枠は、提出者の趣旨説明のことが多い
  if (!ks && m.house === "参" && qi.length <= 2) return all("speak");   // 経過がまだ無く、発言が1〜2名だけの会議
  const kind = toron && !futai ? "debate" : "speak";
  const lim = toron ? SHORT_AGAIN : SHORT_FIRST;
  const last = qi[qi.length - 1];
  const seen = new Set();
  let tail = false;        // 質疑のあとの発言が続いているところか
  for (const i of qi) {
    const again = seen.has(sp[i].id);
    // 休憩をはさんで同じ議員が続けた質疑（委員長の枠をはさんで同じ名前）は、もとの質疑の続き
    const cont = again && i > 1 && !out[i - 1] && sp[i - 2].id === sp[i].id;
    seen.add(sp[i].id);
    const end = len[i] == null && i === last;
    // 附帯決議を行った会議の最後の枠は、附帯決議案を読み上げた議員。経過がまだ無い参の会議も、法案があれば同じ扱いにしておく
    const short = (x) => len[i] != null && len[i] <= x;
    const hit = again ? !cont && (end || short(SHORT_AGAIN)) : (tail && (end || short(lim))) || (end && (futai || !ks));
    if (!hit) { tail = false; continue; }
    // 続きの先頭なら、直前に続く初めて出てきた議員の短い枠も同じ扱い（討論だけに立った議員）
    if (!tail) for (let j = i - 1; j >= 0 && out[j] === "question" && len[j] != null && len[j] <= lim; j--) out[j] = kind;
    tail = true;
    out[i] = kind;
  }
  // 名前がくり返し出てこなくても、衆の会議の終わりに続く短い枠は質疑と言い切らない
  if (m.house === "衆") for (let j = qi.length - 1; j >= 0 && len[qi[j]] != null && len[qi[j]] <= SHORT_FIRST; j--) out[qi[j]] = kind;
  return out;
}

// 衆議院の中継サイトは2026年12月に作り直され、URLの /jp/ が無くなった。以前に取り込んだ会議も新しいURLで開く
const newUrl = (u) => (u ? u.replace("shugiintv.go.jp/jp/index.php", "shugiintv.go.jp/index.php") : null);

// 審議中継の会議1件（stage6 の出力）を画面用にまとめる。
// 参議院は同じ議員が複数回並ぶので役割ごとに1枠にまとめる。
export function compactMeeting(m) {
  const plenary = /本会議/.test(m.name || "");
  const shinsa = /審査会/.test(m.name || "") && !/連合審査会/.test(m.name || "");   // 連合審査会は委員会どうしの合同の質疑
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
  const slots = plenary ? [] : slotKinds(m, agenda, keika);
  const qs = new Map();
  for (const [i, s] of (m.speakers || []).entries()) {
    if (!s.id) continue;
    let kind;
    if (s.kind === "answer") kind = plenary ? "gov" : "answer";
    else if (s.kind === "chair" || CHAIR_LABEL.test(s.label || "")) {
      // 本会議で議長以外の委員長が発言するのは委員長報告
      if (plenary && /(委員長|委員会)$/.test(s.label || "") && !/議長/.test(s.label || "")) kind = "report";
      else continue;
    } else if (s.kind === "question") {
      if (slots[i] === "skip") continue;
      kind = roles.get(s.name) || (ans.has(s.id) ? "explain" : null) || rest || slots[i] || "question";
    } else continue;
    const k = `${s.id}|${kind}`;
    const cur = qs.get(k) || { id: s.id, name: s.name, label: s.label, kind, min: null, start: s.start || null, url: newUrl(s.url) };
    if (s.minutes != null) cur.min = (cur.min || 0) + s.minutes;
    if (qs.has(k)) cur.n = (cur.n || 1) + 1;   // 午前と午後など、枠が2回以上あったとき（時間は合計）
    qs.set(k, cur);
  }
  const answerers = (m.answerers || []).filter((a) => a.id && ![...qs.values()].some((q) => q.id === a.id))
    .map((a) => ({ id: a.id, name: a.name, label: a.label, kind: plenary ? "gov" : "answer" }));
  const out = {
    key: m.key, house: m.house, date: m.date, name: m.name, minutes: m.minutes, url: newUrl(m.url),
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

// ── 国会の質問者一覧（/shingi/・/shingi/{日付}/・/kaigi/{会議ID}/）で使う共通の処理 ──

// 委員会ページは会議録の会議名から作っている。衆議院の特別委員会は中継サイトだけ短い名前なので、会議録の名前に読み替えてつなぐ
const RECORD_NAME = {
  "地域・こども・デジタル特別委員会": "地域活性化・こども政策・デジタル社会形成に関する特別委員会",
  "拉致問題特別委員会": "北朝鮮による拉致問題等に関する特別委員会",
  "政治改革特別委員会": "政治改革に関する特別委員会",
  "沖縄北方特別委員会": "沖縄及び北方問題に関する特別委員会",
  "消費者問題特別委員会": "消費者問題に関する特別委員会",
  "震災復興・原子力特別委員会": "東日本大震災復興及び原子力問題調査特別委員会",
};
export const recordName = (m) => (m.house === "衆" && RECORD_NAME[m.name]) || m.name;

// 議員として立った人（質疑・趣旨説明・討論・発言）。答弁と委員長報告は含めない
export const askersOf = (m) => m.people.filter((p) => MEMBER_KINDS.has(p.kind));
// 種類ごとの見出しと補足。委員会で質疑のあとにあった発言は、速報では中身まで分からない
export function askHead(groups, kind) {
  const order = groups.some(([k, xs]) => k === kind && xs.length > 1) ? "発言順" : "";
  if (kind === "question") return ["質問者", order];
  if (kind === "explain" || kind === "debate") return [KIND_LABEL[kind], order];
  return groups.some(([k]) => k === "question") ? ["そのほかの発言", "討論や附帯決議案の説明など"] : ["発言した議員", order];
}

export const ASK_TITLE = "国会の質問者一覧（日付別・委員会別）";
export const COM_ASK_TITLE = "委員会ごとの質問者一覧（衆議院・参議院）";

const DOW = "日月火水木金土";
export const mdJ = (d) => `${+d.slice(5, 7)}月${+d.slice(8, 10)}日（${DOW[new Date(`${d}T00:00:00Z`).getUTCDay()]}）`;
export const ymdJ = (d) => `${d.slice(0, 4)}年${mdJ(d)}`;

// 1日分の会議を並べる順：衆→参。院の中では予算委員会・党首討論・本会議（追悼演説など1〜2名だけの日を除く）を先に、あとは発言した議員の多い順
const weight = (m) => (/予算委員会|国家基本政策委員会/.test(m.name) ? 2 : /本会議/.test(m.name) && askersOf(m).length > 2 ? 1 : 0);
export function dayMeetings(ms) {
  const n = (m) => askersOf(m).length;
  const h = (m) => (m.house === "衆" ? 0 : 1);
  const ask = ms.filter(n).sort((a, b) => h(a) - h(b) || weight(b) - weight(a) || n(b) - n(a) || a.key.localeCompare(b.key));
  return { ask, rest: ms.filter((m) => !n(m)).sort((a, b) => h(a) - h(b) || a.key.localeCompare(b.key)) };
}
// 1日のまとめ：[日付, 議員の発言があった会議の数, 質問者の数, 発言した議員の数（質問者を含む）, 主な会議]。同じ議員は1名と数える
export function daySummary(date, ms) {
  const { ask } = dayMeetings(ms);
  const q = new Set(), all = new Set();
  for (const m of ask) for (const p of askersOf(m)) { all.add(p.id); if (p.kind === "question") q.add(p.id); }
  const lead = [...ask].sort((a, b) => weight(b) - weight(a) || askersOf(b).length - askersOf(a).length)[0];
  return [date, ask.length, q.size, all.size, lead ? `${lead.house === "衆" ? "衆院" : "参院"} ${lead.name}` : ""];
}
// 日付ページの名前。質疑が無い日（討論だけの本会議など）は「発言した議員の一覧」
export const dayName = ([date, , q]) => `${ymdJ(date)}の国会${q ? "の質問者一覧" : "で発言した議員の一覧"}`;
export const dayTitle = (x) => `${dayName(x)}（${x[4]}${x[1] > 1 ? "ほか" : ""}）`;
export const dayCount = ([, n, q, all]) => `${n}会議・${q ? `質問者${q}名` : `発言した議員${all}名`}`;
