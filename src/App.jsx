import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
// 数値だけの軽量データ（scripts/split_data.mjs がビルド前に site_data.json から生成）。
// 質疑の抜粋は同梱せず、議員詳細を開いたときに /excerpts/ から読み込む。
import data from "./data/gen/core.json";
import archiveIndex from "./data/archive/index.json";
import "./App.css";

// 時点アーカイブ（過去の画面用データ）。選ばれたときだけ読み込む。
const ARCHIVE_LOADERS = import.meta.glob("./data/archive/*/site_data.json");
// 最新データと同じ時点のアーカイブは、切替に出しても同じ画面になるので除く
const ARCHIVES = (archiveIndex.archives || []).filter((a) => a.asOf !== data.meta.rosterAsOf);

// 時点の切替が意味を持つのは「その時点で最も新しい期間」だけ。
// それより前の期間（例：2025年）は、どの時点の名簿で見ても当時の顔ぶれではないため切替を無効にする。
// 期間は終了日が延びてラベルが変わることがあるので、開始日で対応づける。
const fromOfLabel = (l) => (String(l).match(/^(\d{4}-\d{2}-\d{2})_/) || [])[1] || null;
const currentFromOf = (a) =>
  a.currentFrom || (a.periods || []).map(fromOfLabel).filter(Boolean).sort().pop() || null;
const archiveFits = (a, p) => !!a && currentFromOf(a) === p.dateFrom;

const VERSION = "v0.12.1";

// 会派の表示色（党派色を避けた識別用の中立パレット）
const PARTY_RGBA = {
  自民: "136,135,128", 中道: "29,158,117", 維新: "186,117,23",
  国民: "127,119,221", 公明: "55,138,221", 共産: "216,90,48",
  参政: "99,153,34", みらい: "120,113,108", 立憲: "29,158,117",
  民主: "127,119,221", れ新: "216,90,48", 社民: "186,117,23",
  沖縄: "99,153,34", 保守: "136,135,128", みら: "120,113,108",
  無: "160,160,155", 無所属: "160,160,155", い党: "216,90,48", 志士: "160,160,155",
};
const rgba = (g, a) => `rgba(${PARTY_RGBA[g] || "136,135,128"},${a})`;
// 会派の表示名。衆参で略称が違う同一政党はパイプライン側で party に揃えてある。
// 古い時点アーカイブには party が無いので、同じ対応表でここでも揃える。
const PARTY_ALIAS = { 民主: "国民", みら: "みらい", 無: "無所属" };
const partyOf = (m) => m.party || PARTY_ALIAS[m.group] || m.group;
const MEDAL = ["#d4a017", "#9ca3af", "#b07a52"];
const num = (v) => (v == null ? "—" : v.toLocaleString("ja-JP"));
const fmtDate = (s) => (s ? s.replaceAll("-", "/") : "");
// "1974-07-29" / "2000-04" / "2000" → 和文の日付
const fmtJDate = (s) => {
  const [y, m, d] = (s || "").split("-").map(Number);
  return !y ? "" : d ? `${y}年${m}月${d}日` : m ? `${y}年${m}月` : `${y}年`;
};
const ageOf = (s) => {
  const [y, m, d] = (s || "").split("-").map(Number);
  if (!y || !m || !d) return null;
  const t = new Date();
  return t.getFullYear() - y - (t.getMonth() + 1 < m || (t.getMonth() + 1 === m && t.getDate() < d) ? 1 : 0);
};

// need: その列を出すのに必要な期間データ（無い期間では列ごと隠す）
const ALL_COLS = [
  { key: "name", label: "議員", num: false },
  { key: "party", label: "会派", num: false },
  { key: "house", label: "院", num: false },
  { key: "electionCount", label: "当選", num: true },
  { key: "questionCount", label: "質疑の発言", num: true },
  { key: "questionSittings", label: "会議数", num: true, need: "hasSittings" },
  { key: "cohortPercentile", label: "同期の中で", num: true },
  { key: "partyPercentile", label: "会派の中で", num: true, need: "hasPartyRank" },
  { key: "answerCount", label: "答弁", num: true },
  { key: "procedureCount", label: "議事進行", num: true },
];
const colsOf = (period) => ALL_COLS.filter((c) => !c.need || period[c.need]);

// 期間内の月を "YYYY-MM" の配列にする（月別推移の横軸）
function monthsOf(period) {
  const out = [];
  let [y, mo] = period.dateFrom.split("-").map(Number);
  const [ey, em] = period.dateUntil.split("-").map(Number);
  while (y < ey || (y === ey && mo <= em)) {
    out.push(`${y}-${String(mo).padStart(2, "0")}`);
    mo += 1;
    if (mo > 12) { y += 1; mo = 1; }
  }
  return out;
}

// 質疑の記録を会議単位で返す。再収集後のデータ（recentSittings）があればそれを使い、
// 無ければ発言単位の抜粋（最大10件）を日付×会議でまとめて代用する。
// 代用時は会議全体の発言数が分からないので count は null にする。
function sittingsOf(m) {
  if (!m) return [];
  if (m.recentSittings && m.recentSittings.length) return m.recentSittings;
  const map = new Map();
  for (const q of m.recentQuestions || []) {
    const k = `${q.date}|${q.meeting}`;
    if (!map.has(k)) map.set(k, { date: q.date, meeting: q.meeting, count: null, url: q.url, excerpts: [] });
    map.get(k).excerpts.push({ excerpt: q.excerpt, url: q.url });
  }
  return [...map.values()];
}

// URLの体系（静的ページと同じものをSPA側でも実URLとして扱う）
//   /                                 最新の期間の一覧
//   /giin/{id}/                       最新の期間の議員詳細
//   /{期間}/  /{期間}/giin/{id}/       過去の期間（例：/2025/）。期間は暦年なら年、そうでなければ期間ラベル
//   /archive/{YYYY-MM-DD}/            時点アーカイブ（最新の期間の、その時点の状態）
//   /archive/{YYYY-MM-DD}/giin/{id}/
//   /kaigi/  /kaigi/{会議ID}/          会議（委員会等）の一覧・詳細（過去の期間は /{期間}/kaigi/…）。アーカイブには無い
//   /shingi/                           最近の質疑（審議中継の速報）。最新の期間だけ
const PERIOD_RE = "\\d{4}|\\d{4}-\\d{2}-\\d{2}_\\d{4}-\\d{2}-\\d{2}";
const EMPTY_ROUTE = { asOf: null, per: null, id: null, cmt: null, live: false };
function parsePath() {
  if (typeof window === "undefined") return EMPTY_ROUTE;
  const mt = window.location.pathname.match(
    new RegExp(`^(?:/archive/(\\d{4}-\\d{2}-\\d{2}))?(?:/(${PERIOD_RE}))?(?:/giin/([^/]+)|(/kaigi)(?:/([^/]+))?|(/shingi))?/?$`));
  if (!mt) return EMPTY_ROUTE;
  return {
    asOf: mt[1] || null, per: mt[2] || null, id: mt[3] ? decodeURIComponent(mt[3]) : null,
    cmt: mt[4] ? (mt[5] ? decodeURIComponent(mt[5]) : "") : null,   // ""＝会議の一覧
    live: !!mt[6],
  };
}
const baseOf = (r) => `${r.asOf ? `/archive/${r.asOf}` : ""}${r.per ? `/${r.per}` : ""}`;
const urlOf = (r) => `${baseOf(r)}${r.id ? `/giin/${r.id}/` : r.cmt != null ? (r.cmt ? `/kaigi/${r.cmt}/` : "/kaigi/") : r.live ? "/shingi/" : "/"}`;
// 期間のURL上の名前と表示名。暦年（1/1開始）は年だけにする
const periodSlug = (p) => (/-01-01$/.test(p.dateFrom) ? p.dateFrom.slice(0, 4) : p.label);
const periodName = (p) => (/-01-01$/.test(p.dateFrom) && /-12-31$/.test(p.dateUntil)
  ? `${p.dateFrom.slice(0, 4)}年` : `${fmtDate(p.dateFrom)}〜${fmtDate(p.dateUntil)}`);

// 同期内の位置を5段階の帯にする。順位ベースなので突出値に影響されない。
// 数値1つ（±100等）に押し込めると突出組の差が消えるため、一覧は帯で丸め、
// 乖離の大きさそのものは詳細の分布プロットで見せる二段構成にしている。
function bandOf(p, word = "同期") {
  if (p == null) return null;
  if (p >= 80) return { k: 4, label: `${word}の上位`, tone: "#0f766e" };
  if (p >= 60) return { k: 3, label: "やや多い", tone: "#3d9488" };
  if (p >= 40) return { k: 2, label: `${word}なみ`, tone: "#78716c" };
  if (p >= 20) return { k: 1, label: "やや少ない", tone: "#c99552" };
  return { k: 0, label: `${word}の下位`, tone: "#b45309" };
}

// パーセンタイルは「自分より下が何%か」なので、上位◯%に直すときは100から引く。
// 最上位は0%になってしまうため順位で言い換える。
function rankPhrase(m) {
  const n = m.cohortSize;
  const rank = Math.max(1, Math.round(((100 - m.cohortPercentile) / 100) * (n - 1)) + 1);
  if (rank === 1) return `最も多い議員（${n}名中1位）`;
  if (rank === n) return `最も少ない議員（${n}名中${n}位）`;
  return `${n}名中${rank}位（上位${Math.round((rank / n) * 100)}%）`;
}

/* ───────── 表示部品（モジュール階層に置く）─────────
   App の内部で定義すると、App が再描画されるたびに React が別コンポーネントと
   判断して DOM を作り直す。入力欄のイベントが失われ、一覧の横スクロール位置も
   リセットされるため、部品はすべて外に出しておく。 */

function BandCell({ p, word, gov }) {
  const b = bandOf(p, word);
  if (!b) return gov ? <span className="govtag">答弁側</span> : <span className="dim">—</span>;
  return (
    <span className="band">
      <span className="bseg">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className="bcell"
            style={{ background: i <= b.k ? b.tone : "var(--hair)", opacity: i < b.k ? 0.55 : 1 }} />
        ))}
      </span>
      <span className="btext" style={{ color: b.tone }}>{b.label}</span>
    </span>
  );
}

function BarList({ rows, onPick, render, ecTag, hideMeta }) {
  const max = Math.max(...rows.map((r) => Math.abs(r.v)), 1);
  return (
    <div className="blist">
      {rows.map((r, i) => (
        <div key={r.m.id} className="brow" onClick={() => onPick(r.m)}>
          <span className="brank" style={{ color: i < 3 ? MEDAL[i] : "#a8a29e" }}>{i + 1}</span>
          <div className="btrack">
            <div className="bfill"
              style={{ width: `${(Math.abs(r.v) / max) * 100}%`, background: rgba(partyOf(r.m), i < 3 ? 0.5 : 0.34) }} />
            <div className="blabel">
              <span className="bname">{r.m.name}</span>
              {!hideMeta && (
                <span className="bmeta">
                  {ecTag ? `${partyOf(r.m)}・${r.m.house}` : `${partyOf(r.m)}・${r.m.house}・${r.m.electionCount}回`}
                </span>
              )}
            </div>
            <div className="bval">{render(r)}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

function RankCard({ title, subtitle, rows, onPick, render }) {
  return (
    <div className="card">
      <div className="chead">
        <span className="cbar" />
        <span className="ctitle">{title}</span>
      </div>
      {subtitle && <p className="csub">{subtitle}</p>}
      <BarList rows={rows} onPick={onPick} render={render} />
    </div>
  );
}

// 当選回数別の上位カード。全体の上位と顔ぶれが重ならないよう、当選回数で切り替える。
// 政府側（答弁する側）は質疑の機会が無いため対象から外す。
function EcCard({ active, onPick }) {
  const TABS = [["1回", (n) => n === 1], ["2回", (n) => n === 2], ["3〜4回", (n) => n === 3 || n === 4]];
  const [tab, setTab] = useState(0);
  const rows = active
    .filter((m) => !m.govSide && TABS[tab][1](m.electionCount))
    .sort((a, b) => b.questionCount - a.questionCount)
    .slice(0, 5)
    .map((m) => ({ m, v: m.questionCount }));
  return (
    <div className="card">
      <div className="chead">
        <span className="cbar" />
        <span className="ctitle">当選回数別</span>
        <span className="toggle">
          {TABS.map(([label], i) => (
            <button key={label} className={tab === i ? "on" : ""} onClick={() => setTab(i)}>{label}</button>
          ))}
        </span>
      </div>
      <p className="csub">当選{TABS[tab][0]}の議員で、質疑の発言が多い順（衆参あわせて）</p>
      <BarList rows={rows} onPick={onPick} ecTag render={(r) => num(r.m.questionCount)} />
    </div>
  );
}

// 検索欄。入力中の文字は自前で持ち、検索ボタンかEnterで初めて親へ渡す。
// こうすると1文字ごとに一覧が再計算されない。
function SearchBox({ value, onSearch }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  return (
    <span className="searchbox">
      <input className="search" type="search" placeholder="議員名・選挙区で絞り込み"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value === "") onSearch("");   // ×で消したら全件に戻す
        }}
        onKeyDown={(e) => { if (e.key === "Enter") onSearch(text); }} />
      <button className="searchbtn" onClick={() => onSearch(text)}>検索</button>
    </span>
  );
}

// 同期全員の質疑数を点で並べ、本人を強調する分布プロット。
// 質疑数は少数が桁違いに突出する分布のため、横軸は対数目盛（目盛に実数を明記）。
function Dotplot({ me, peers, median, onPick }) {
  const [hov, setHov] = useState(null);
  const vals = peers.map((x) => x.questionCount);
  const max = Math.max(...vals, 1);
  const L = 34, R = 646;
  const x = (v) => L + (Math.log1p(v) / Math.log1p(max)) * (R - L);
  const ticks = [...new Set([0, 10, 50, 100, 500].filter((t) => t < max).concat([max]))];
  const clampX = (v) => Math.max(L + 40, Math.min(v, R - 40));
  return (
    <div className="dotwrap">
      <svg viewBox="0 0 680 108" width="100%" role="img"
        aria-label={`同期${peers.length}名の質疑数の分布。中央値${median}、この議員は${me.questionCount}。`}>
        <line x1={L} y1="66" x2={R} y2="66" stroke="var(--line)" strokeWidth="1" />
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} y1="66" x2={x(t)} y2="70" stroke="var(--line)" />
            <text x={x(t)} y="82" fontSize="10" fill="var(--dim)" textAnchor="middle">{t}</text>
          </g>
        ))}
        <line x1={x(median)} y1="34" x2={x(median)} y2="66" stroke="var(--dim)" strokeWidth="1" strokeDasharray="3 3" />
        <text x={x(median)} y="27" fontSize="10.5" fill="var(--muted)" textAnchor="middle">中央値 {median}</text>
        {peers.map((p2, i) =>
          p2.id !== me.id ? (
            <circle key={p2.id} className="dot"
              cx={x(p2.questionCount)} cy={i % 2 ? 66 : 56} r={hov?.id === p2.id ? 6.5 : 5}
              fill={hov?.id === p2.id ? "var(--muted)" : "var(--dim)"}
              opacity={hov?.id === p2.id ? 0.9 : 0.5}
              onMouseEnter={() => setHov(p2)} onMouseLeave={() => setHov(null)}
              onClick={() => onPick(p2)}>
              <title>{`${p2.name}（質疑の発言${p2.questionCount}件）タップで詳細へ`}</title>
            </circle>
          ) : null
        )}
        <circle cx={x(me.questionCount)} cy="66" r="6.5" fill="var(--accent)" />
        {hov ? (
          <text x={clampX(x(hov.questionCount))} y="15" fontSize="11.5" fill="var(--ink)"
            fontWeight="600" textAnchor="middle" pointerEvents="none">
            {hov.name}（{hov.questionCount}件）
          </text>
        ) : (
          <text x={R} y="15" fontSize="10" fill="var(--dim)" textAnchor="end">
            ※横軸は対数目盛／点にカーソルで議員名・タップで詳細
          </text>
        )}
        <text x={clampX(x(me.questionCount))} y="102"
          fontSize="11.5" fill="var(--accent)" fontWeight="600" textAnchor="middle">
          この議員 {me.questionCount}
        </text>
      </svg>
    </div>
  );
}

// 質疑の抜粋を必要になった時点で読み込む。戻り値: null=読み込み中 / {}=無し / {recentSittings, recentQuestions}
function useExcerpts(m, period, archived) {
  const [ex, setEx] = useState(null);
  useEffect(() => {
    if (archived || !m.hasExcerpts) { setEx({}); return; }
    setEx(null);
    let alive = true;
    fetch(`/excerpts/${period.label}/${encodeURIComponent(m.id)}.json`)
      .then((r) => (r.ok ? r.json() : {}))
      .then((d) => { if (alive) setEx(d || {}); })
      .catch(() => { if (alive) setEx({}); });
    return () => { alive = false; };
  }, [m.id, m.hasExcerpts, period.label, archived]);
  return ex;
}

// 経歴・選挙歴（Wikipedia／Wikidata由来）を必要になった時点で読み込む。戻り値: null=読み込み中 / {}=無し
// 時点アーカイブの議員には有無の印が無いので、取りに行って無ければ {} とする。
function useProfile(m) {
  const [pr, setPr] = useState(null);
  useEffect(() => {
    if (m.hasProfile === false) { setPr({}); return; }
    setPr(null);
    let alive = true;
    fetch(`/profiles/${encodeURIComponent(m.id)}.json`)
      .then((r) => (r.ok ? r.json() : {}))
      .then((d) => { if (alive) setPr(d || {}); })
      .catch(() => { if (alive) setPr({}); });
    return () => { alive = false; };
  }, [m.id, m.hasProfile]);
  return pr;
}

const RESULT_LABEL = { 当: "当選", 比当: "比例で当選", 繰当: "繰上当選", 落: "落選", 比復: "比例で当選" };
const SNS = [["site", "公式サイト"], ["x", "X"], ["instagram", "Instagram"], ["youtube", "YouTube"], ["facebook", "Facebook"]];

function CareerSection({ pr }) {
  const links = SNS.filter(([k]) => pr.links && pr.links[k]);
  const parties = pr.parties || [];
  const els = [...(pr.elections || [])].reverse();   // 新しい順
  const w = pr.wiki || {};
  return (
    <section className="sec" id="sec-career">
      <h2>経歴</h2>
      <dl className="prof readblock">
        {pr.birthDate && (<><dt>生年月日</dt>
          <dd>{fmtJDate(pr.birthDate)}{ageOf(pr.birthDate) != null && `（${ageOf(pr.birthDate)}歳）`}</dd></>)}
        {pr.birthPlace && (<><dt>出生地</dt><dd>{pr.birthPlace}</dd></>)}
        {pr.schools && pr.schools.length > 0 && (<><dt>学歴</dt><dd>{pr.schools.map((x, i) => <div key={i}>{x}</div>)}</dd></>)}
        {pr.prevJobs && pr.prevJobs.length > 0 && (<><dt>前職</dt><dd>{pr.prevJobs.map((x, i) => <div key={i}>{x}</div>)}</dd></>)}
        {links.length > 0 && (<><dt>リンク</dt>
          <dd className="plinks">{links.map(([k, l]) => (
            <a key={k} href={pr.links[k]} target="_blank" rel="noreferrer">{l} ↗</a>
          ))}</dd></>)}
      </dl>

      {parties.length > 0 && (
        <>
          <h3>所属政党の移り変わり</h3>
          <ol className="ptl readblock">
            {parties.map((p, i) => (
              <li key={i} className={p.current ? "cur" : ""}>
                <span className="pp">{p.party}</span>
                {p.faction && <span className="dim">（{p.faction}）</span>}
                {p.current && <span className="chip">現在</span>}
              </li>
            ))}
          </ol>
          {parties.length > 1 && (
            <p className="note readblock">古い順です。記事に移った時期の記載が無いため、時期は選挙歴の「政党」でご確認ください。</p>
          )}
        </>
      )}

      {els.length > 0 && (
        <>
          <h3>選挙歴</h3>
          <div className="etablewrap">
            <table className="etable">
              <thead><tr><th>執行日</th><th>選挙</th><th>選挙区</th><th>政党</th><th>結果</th><th className="n">得票数</th><th className="n">得票率</th></tr></thead>
              <tbody>
                {els.map((e, i) => (
                  <tr key={i} className={e.result === "落" ? "lose" : ""}>
                    <td className="mono">{fmtDate(e.date) || "—"}</td>
                    <td>{e.name}</td>
                    <td>{e.district || "—"}</td>
                    <td>{e.party || "—"}</td>
                    <td>{RESULT_LABEL[e.result] || e.result}</td>
                    <td className="n mono">{e.uncontested ? "無投票" : num(e.votes)}</td>
                    <td className="n mono">{e.rate != null ? `${e.rate}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <p className="note readblock">
        出典：Wikipedia日本語版「<a href={w.url} target="_blank" rel="noreferrer">{w.title}</a>」
        {w.revid && <>（<a href={`https://ja.wikipedia.org/w/index.php?oldid=${w.revid}`} target="_blank" rel="noreferrer">取得時の版</a>）</>}
        の記載から、生年月日・出生地・学歴・前職・所属政党・選挙歴の事実だけを取り出したものです（CC BY-SA 4.0）。
        {links.length > 0 && "公式サイト・SNSはWikidata（CC0）などによります。"}
        記事は随時書き換わるため、誤りや古い情報を含むことがあります。来歴・人物についてはWikipediaの記事をご覧ください。
      </p>
    </section>
  );
}

// ───────── 審議中継（速報） ─────────
// 当日〜翌日に載る審議中継の発言者一覧から作る。正式な記録は会議録（公開まで数週間〜数か月かかる）。
const LIVE = data.live || null;
const LIVE_NOTE = "衆議院・参議院のインターネット審議中継の発言者一覧による速報です。正式な記録は会議録です。";
const KIND_LABEL = { question: "質疑", answer: "答弁", explain: "法案の説明" };
const dowOf = (d) => "日月火水木金土"[new Date(`${d}T00:00:00Z`).getUTCDay()];
const fmtMD = (d) => { const [, m, dd] = d.split("-").map(Number); return `${m}月${dd}日（${dowOf(d)}）`; };

// 日付ごと・会議ごとの一覧。days を指定すると新しい日付から その日数分だけ出す
function LiveList({ meetings, days, byId, base, onPick }) {
  const dates = [...new Set(meetings.map((m) => m.date))].slice(0, days || undefined);
  const who = (q) => {
    const m = byId.get(q.id);
    return m
      ? <a href={`${base}/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onPick(m); }}>{m.name}</a>
      : <span>{q.name}</span>;
  };
  return (
    <div className="live">
      {dates.map((d) => (
        <div key={d} className="liveday">
          <h3 className="livedate">{fmtMD(d)}</h3>
          {meetings.filter((m) => m.date === d).map((m) => {
            const qs = m.people.filter((q) => q.kind === "question");
            const others = m.people.filter((q) => q.kind !== "question");
            return (
              <div key={m.key} className="livemeet">
                <div className="livehead">
                  <span className="chip">{m.house}</span>
                  <b>{m.name}</b>
                  {m.minutes != null && <span className="dim mono">{Math.floor(m.minutes / 60) ? `${Math.floor(m.minutes / 60)}時間` : ""}{m.minutes % 60}分</span>}
                  <a className="sitlink" href={m.url} target="_blank" rel="noreferrer">中継映像 ↗</a>
                </div>
                {m.agenda && m.agenda.length > 0 && <div className="liveagenda dim">{m.agenda.join("／")}</div>}
                {qs.length > 0 ? (
                  <div className="sitq">質疑：{qs.map((q) => {
                    const mm = byId.get(q.id);
                    return (
                      <span key={q.id} className="sitwho">{who(q)}
                        <span className="dim">（{mm ? partyOf(mm) : q.label}{q.min != null ? `・${q.min}分` : ""}）</span>
                      </span>
                    );
                  })}</div>
                ) : <div className="sitq dim">議員の質疑はありません</div>}
                {others.length > 0 && (
                  <div className="sita dim">{["explain", "answer"].map((k) => {
                    const xs = others.filter((q) => q.kind === k);
                    return xs.length ? <span key={k} className="livegrp">{KIND_LABEL[k]}：{xs.map((q) => <span key={q.id} className="sitwho">{who(q)}</span>)}</span> : null;
                  })}</div>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// トップに出す直近分（新しい2日分）
function LiveTeaser({ byId, onPick, onAll }) {
  if (!LIVE || !LIVE.meetings.length) return null;
  return (
    <section className="sec livesec">
      <h2>最近の国会の質疑 <span className="dim livebadge">速報</span></h2>
      <LiveList meetings={LIVE.meetings} days={2} byId={byId} base="" onPick={onPick} />
      <p className="note readblock">
        {LIVE_NOTE}持ち時間は衆議院のみ（答弁の時間を含みます）。
        <a href="/shingi/" onClick={(e) => { e.preventDefault(); onAll(); }}>直近1か月分を見る →</a>
      </p>
    </section>
  );
}

// /shingi/：直近1か月分
function LiveView({ byId, onPick }) {
  if (!LIVE) return <div className="detail"><p className="note">審議中継のデータはまだありません。</p></div>;
  return (
    <div className="detail">
      <h1 className="ptitle">最近の国会の質疑 <span className="dim livebadge">速報</span></h1>
      <p className="note readblock">
        {fmtDate(LIVE.from)}〜{fmtDate(LIVE.latest)}に開かれた会議と、質疑・答弁に立った議員です。{LIVE_NOTE}
        持ち時間は衆議院のみで、答弁の時間を含みます。参議院は映像の区切りが休憩をまたぐため時間を出していません。
      </p>
      <LiveList meetings={LIVE.meetings} byId={byId} base="" onPick={onPick} />
    </div>
  );
}

// 議員ごとの一覧を必要になった時点で読み込む
function useLive(m) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    if (!m.hasLive) { setRows([]); return; }
    setRows(null);
    let alive = true;
    fetch(`/live/${encodeURIComponent(m.id)}.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => { if (alive) setRows(Array.isArray(d) ? d : []); })
      .catch(() => { if (alive) setRows([]); });
    return () => { alive = false; };
  }, [m.id, m.hasLive]);
  return rows;
}

function MemberLive({ rows }) {
  const [all, setAll] = useState(false);
  const xs = all ? rows : rows.slice(0, 10);
  return (
    <section className="sec" id="sec-live">
      <h2>最近の質疑・答弁 <span className="dim livebadge">速報</span></h2>
      <div className="meets">
        {xs.map((r, i) => (
          <div key={i} className="meet">
            <span>
              <span className="mono dim">{fmtDate(r.date)}</span>　
              <span className="chip">{r.house}</span> {r.meeting}
              <span className="dim">（{KIND_LABEL[r.kind] || r.kind}{r.min != null ? `・${r.min}分` : ""}）</span>
            </span>
            {r.url && <a className="mono" href={r.url} target="_blank" rel="noreferrer">映像 ↗</a>}
          </div>
        ))}
      </div>
      {rows.length > 10 && !all && <button className="more" onClick={() => setAll(true)}>すべて表示（{rows.length}件）</button>}
      <p className="note readblock">{LIVE_NOTE}会議録が公開されると「質疑の記録」に反映されます。</p>
    </section>
  );
}

// 会議（委員会等）の詳細を必要になった時点で読み込む。戻り値: null=読み込み中 / {}=無し
function useCommittee(period, cid, exists) {
  const [c, setC] = useState(null);
  useEffect(() => {
    if (!exists) { setC({}); return; }
    setC(null);
    let alive = true;
    fetch(`/kaigi-data/${period.label}/${encodeURIComponent(cid)}.json`)
      .then((r) => (r.ok ? r.json() : {}))
      .then((d) => { if (alive) setC(d || {}); })
      .catch(() => { if (alive) setC({}); });
    return () => { alive = false; };
  }, [period.label, cid, exists]);
  return c;
}

const HOUSES = [["衆", "衆議院"], ["参", "参議院"], ["両院", "両院"]];
const houseName = (h) => (HOUSES.find(([k]) => k === h) || [h, h])[1];
const comTitle = (c) => `${houseName(c.house)} ${c.name}`;

// 期間内に開かれた会議の一覧（院ごと、質疑の発言数の多い順）
function CommitteeIndex({ period, base, onOpen }) {
  const [q, setQ] = useState("");
  const all = period.committeeIndex || [];
  const list = all.filter((c) => !q || c.name.includes(q.trim()));
  return (
    <div className="detail">
      <h1 className="ptitle">委員会・会議から探す</h1>
      <p className="note readblock">
        集計期間（{fmtDate(period.dateFrom)}〜{fmtDate(period.dateUntil)}）に開かれた会議です。質疑の発言数が多い順に並べています。
        会議名を選ぶと、その会議で質疑した議員と、開催ごとの発言者を見られます。
      </p>
      {all.length === 0 ? (
        <p className="note readblock">この期間の会議のデータはまだありません。</p>
      ) : (
        <div className="controls">
          <input className="search" placeholder="会議名で絞り込み（例：予算、外務）" value={q}
            onChange={(e) => setQ(e.target.value)} />
        </div>
      )}
      {HOUSES.map(([h, label]) => {
        const xs = list.filter((c) => c.house === h);
        if (!xs.length) return null;
        return (
          <section className="sec" key={h}>
            <h2>{label}（{xs.length}）</h2>
            <div className="ctable">
              <div className="crow chead"><span>会議</span><span className="n">開催</span><span className="n">質疑の発言</span><span className="n">質疑した議員</span></div>
              {xs.map((c) => (
                <div key={c.id} className="crow">
                  <span><a href={`${base}/kaigi/${c.id}/`} onClick={(e) => { e.preventDefault(); onOpen(c.id); }}>{c.name}</a></span>
                  <span className="n mono">{num(c.sittingCount)}回</span>
                  <span className="n mono">{num(c.questionCount)}件</span>
                  <span className="n mono">{num(c.questionerCount)}名</span>
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// 会議（委員会等）の詳細：会派別の割合・質疑した議員・開催ごとの発言者
function CommitteeView({ period, cid, base, onPick, onIndex }) {
  const info = (period.committeeIndex || []).find((x) => x.id === cid);
  const c = useCommittee(period, cid, !!info);
  const byId = useMemo(() => new Map(period.members.map((m) => [m.id, m])), [period]);
  const [allSits, setAllSits] = useState(false);
  const back = <button className="back" onClick={onIndex}>← 会議の一覧へ</button>;
  if (!info) {
    return <div className="detail">{back}<p className="note">選択中の期間には、この会議の記録がありません。</p></div>;
  }
  const head = (
    <div className="dhead">
      <h1>{comTitle(info)}</h1>
      <span className="chip">{fmtDate(period.dateFrom)}〜{fmtDate(period.dateUntil)}</span>
    </div>
  );
  if (!c || !c.id) {
    return <div className="detail">{back}{head}<p className="note">{c ? "データを読み込めませんでした。" : "読み込み中…"}</p></div>;
  }
  const mlink = (id, label) => {
    const m = byId.get(id);
    if (!m) return <span>{label || id}</span>;
    return <a href={`${base}/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onPick(m); }}>{m.name}</a>;
  };
  // 会派別の質疑の発言数（名簿外の元議員は当時の会派名で数える）
  const share = new Map();
  for (const q of c.questioners || []) { const m = byId.get(q.id); const k = m ? partyOf(m) : "不明"; share.set(k, (share.get(k) || 0) + q.count); }
  for (const f of c.formerQuestioners || []) { const k = `${f.group || "不明"}（名簿外）`; share.set(k, (share.get(k) || 0) + f.count); }
  const shareList = [...share.entries()].sort((a, b) => b[1] - a[1]);
  const total = shareList.reduce((a, [, v]) => a + v, 0) || 1;
  const sits = allSits ? c.sittings : c.sittings.slice(0, 15);
  const hasMonthly = c.monthly && Object.keys(c.monthly).length > 0;

  return (
    <div className="detail">
      {back}
      {head}
      <div className="stats">
        {[["会議の開催", `${num(c.sittingCount)}回`], ["質疑の発言", `${num(c.questionCount)}件`],
          ["質疑した議員", `${num((c.questioners || []).length + (c.formerQuestioners || []).length)}名`],
          ["答弁した議員", `${num((c.answerers || []).length)}名`]].map(([l, v]) => (
          <div key={l} className="stat"><div className="sl">{l}</div><div className="sv">{v}</div></div>
        ))}
      </div>
      <p className="note readblock">
        質疑の発言数は、議員（大臣・副大臣などとしての答弁と、委員長などの議事進行を除く）の発言を1つ1件として数えたものです。
        政府参考人や参考人の発言は含みません。
      </p>

      {shareList.length > 0 && (
        <section className="sec">
          <h2>会派ごとの質疑の発言</h2>
          <div className="sharebar">
            {shareList.map(([k, v]) => (
              <span key={k} title={`${k} ${v}件`} style={{ width: `${(v / total) * 100}%`, background: rgba(k, 0.55) }} />
            ))}
          </div>
          <div className="sharelist">
            {shareList.map(([k, v]) => (
              <span key={k}><i style={{ background: rgba(k, 0.55) }} />{k} <b className="mono">{num(v)}</b>件（{Math.round((v / total) * 100)}%）</span>
            ))}
          </div>
          <p className="note readblock">質疑の時間は会派の議席数などに応じて配分されるため、割合は会派の活発さをそのまま表すものではありません。</p>
        </section>
      )}

      {(c.questioners || []).length + (c.formerQuestioners || []).length > 0 && (
        <section className="sec">
          <h2>質疑した議員</h2>
          <div className="ctable">
            <div className="crow chead qrow"><span className="n">#</span><span>議員</span><span>会派</span><span className="n">発言</span><span className="n">会議</span></div>
            {(c.questioners || []).map((q, i) => {
              const m = byId.get(q.id);
              return (
                <div key={q.id} className="crow qrow">
                  <span className="n mono dim">{i + 1}</span>
                  <span>{mlink(q.id)}</span>
                  <span className="dim">{m ? `${partyOf(m)}・${m.house}` : ""}</span>
                  <span className="n mono">{num(q.count)}</span>
                  <span className="n mono">{num(q.sittings)}</span>
                </div>
              );
            })}
            {(c.formerQuestioners || []).map((f) => (
              <div key={`f-${f.name}`} className="crow qrow">
                <span className="n mono dim">—</span><span>{f.name}</span><span className="dim">{f.group}（名簿外）</span>
                <span className="n mono">{num(f.count)}</span><span className="n mono">—</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {hasMonthly && (
        <section className="sec">
          <h2>月別の質疑の発言</h2>
          <Monthly months={monthsOf(period)} series={c.monthly} label="質疑の発言数" />
        </section>
      )}

      {c.sittings && c.sittings.length > 0 && (
        <section className="sec">
          <h2>開催ごとの発言者（新しい順）</h2>
          <div className="sits">
            {sits.map((g) => (
              <div key={g.issueID} className="sit">
                <div className="sithead">
                  <span className="mono">{fmtDate(g.date)}</span>
                  {g.issue && <span className="dim">{g.issue}</span>}
                  {g.url && <a className="sitlink" href={g.url} target="_blank" rel="noreferrer">会議録 ↗</a>}
                </div>
                {g.questioners.length > 0 ? (
                  <div className="sitq">質疑：{g.questioners.map((q, i) => (
                    <span key={i} className="sitwho">{q.id ? mlink(q.id) : q.name}<span className="dim mono">（{q.count}）</span></span>
                  ))}</div>
                ) : <div className="sitq dim">議員の質疑はありません</div>}
                {g.answerers && g.answerers.length > 0 && (
                  <div className="sita dim">答弁：{g.answerers.map((id, i) => <span key={id} className="sitwho">{mlink(id)}</span>)}</div>
                )}
              </div>
            ))}
          </div>
          {c.sittings.length > 15 && !allSits && (
            <button className="more" onClick={() => setAllSits(true)}>すべて表示（{c.sittings.length}回）</button>
          )}
        </section>
      )}

      {(c.answerers || []).length > 0 && (
        <section className="sec">
          <h2>答弁に立った議員（大臣・副大臣など）</h2>
          <div className="chips">{c.answerers.map((a) => <span key={a.id} className="chip">{mlink(a.id)} {num(a.count)}件</span>)}</div>
        </section>
      )}
      {(c.chairs || []).length > 0 && (
        <section className="sec">
          <h2>議事進行（委員長など）</h2>
          <div className="chips">{c.chairs.map((a) => <span key={a.id} className="chip">{mlink(a.id)}</span>)}</div>
        </section>
      )}
    </div>
  );
}

// 月別の発言数。棒の高さは本人の最大月に合わせる（他の議員との比較用ではない）。
function Monthly({ months, series, label }) {
  const max = Math.max(...months.map((k) => series[k] || 0), 1);
  return (
    <div className="monthly" role="img" aria-label={`月別の${label}`}>
      {months.map((k) => {
        const v = series[k] || 0;
        return (
          <div key={k} className="mcol" title={`${k.replace("-", "年")}月：${v}件`}>
            <span className="mval">{v || ""}</span>
            <span className="mbar" style={{ height: `${Math.max((v / max) * 64, v ? 3 : 1)}px`, opacity: v ? 1 : 0.35 }} />
            <span className="mlab">{Number(k.slice(5))}月</span>
          </div>
        );
      })}
    </div>
  );
}

// 質疑の記録（会議単位）。1件目の抜粋を見せ、残りは折りたたむ。
function SittingCard({ s }) {
  const [first, ...rest] = s.excerpts || [];
  return (
    <div className="rq">
      <div className="rqhead">
        <span className="mono">{fmtDate(s.date)}</span>
        <span className="rqmeet">{s.meeting}</span>
        <span className="rqcount">
          {s.count != null ? `発言${s.count}件` : `抜粋${(s.excerpts || []).length}件`}
        </span>
      </div>
      {first && <p className="rqbody">{first.excerpt}</p>}
      {rest.length > 0 && (
        <details className="rqmore">
          <summary>ほか{rest.length}件の抜粋を表示</summary>
          {rest.map((e, i) => (
            <p key={i} className="rqbody">
              {e.excerpt}{" "}
              {e.url && <a className="rqlink" href={e.url} target="_blank" rel="noreferrer">↗</a>}
            </p>
          ))}
        </details>
      )}
      {(first?.url || s.url) && (
        <a className="rqlink" href={first?.url || s.url} target="_blank" rel="noreferrer">会議録で全文を読む ↗</a>
      )}
    </div>
  );
}

// 詳細ページのセクションナビ。スクロールすると上部に貼り付き、
// いま見ているセクションを強調する（縦に長いページで現在地を見失わないため）。
function PageNav({ items }) {
  const [active, setActive] = useState(items[0]?.id);
  useEffect(() => {
    const onScroll = () => {
      let cur = items[0]?.id;
      for (const it of items) {
        const el = document.getElementById(it.id);
        if (el && el.getBoundingClientRect().top <= 96) cur = it.id;
      }
      setActive(cur);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [items]);
  const go = (e, id) => {
    e.preventDefault();
    const el = document.getElementById(id);
    if (!el) return;
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 68, behavior: "smooth" });
  };
  return (
    <nav className="pagenav">
      {items.map((x) => (
        <a key={x.id} href={`#${x.id}`} className={active === x.id ? "on" : ""}
          onClick={(e) => go(e, x.id)}>{x.label}</a>
      ))}
    </nav>
  );
}

// ある程度スクロールしたら現れる「上へ戻る」ボタン。
// 一覧・詳細とも縦に長いため、どこからでも先頭に戻れるようにする。
function ToTop() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const onScroll = () => setShow(window.scrollY > 600);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <button className={`totop ${show ? "on" : ""}`} aria-label="ページ上部へ戻る"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
      ↑<span>上へ</span>
    </button>
  );
}

/* ───────── 一覧 ───────── */

function ListView({ period, meta, base, rows, sort, toggle, groups, filters, setFilters, dq, onSearch, onPick }) {
  const COLS = colsOf(period);
  const active = period.members.filter((m) => m.active);
  const topA = active.filter((m) => m.answerCount > 0)
    .sort((a, b) => b.answerCount - a.answerCount).slice(0, 5)
    .map((m) => ({ m, v: m.answerCount }));
  const topQ = [...active].sort((a, b) => b.questionCount - a.questionCount).slice(0, 5)
    .map((m) => ({ m, v: m.questionCount }));
  const topChair = active.filter((m) => m.procedureCount > 0)
    .sort((a, b) => b.procedureCount - a.procedureCount).slice(0, 5)
    .map((m) => ({ m, v: m.procedureCount }));

  // 横スクロール位置を保持する（並べ替えで左に戻らないように）
  const scRef = useRef(null);
  const posRef = useRef(0);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const el = scRef.current;
    if (el) {
      el.scrollLeft = posRef.current;
      setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    }
  });
  const onScroll = () => {
    const el = scRef.current;
    if (!el) return;
    posRef.current = el.scrollLeft;
    setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  };

  return (
    <>
      <dl className="metabar">
        <div><dt>議員</dt><dd>{num(period.members.length)}名</dd></div>
        <div><dt>この期間に発言</dt><dd>{num(period.activeCount)}名</dd></div>
        <div><dt>収集した発言</dt><dd>{num(period.totalRecords)}件</dd></div>
        <div><dt>データ収集日</dt><dd>{fmtDate((period.collectedAt || "").slice(0, 10))}</dd></div>
        {meta.rosterAsOf && (
          <div><dt>議員名簿</dt><dd>{fmtDate(meta.rosterAsOf)}時点</dd></div>
        )}
      </dl>

      <section className="sec">
        <h2>注目</h2>
        <div className="cards">
          <RankCard title="質疑の発言が多い議員"
            subtitle="質疑での発言数。1回の質疑で質問・再質問を重ねるため、質問に立った回数よりも多くなります"
            rows={topQ} onPick={onPick} render={(r) => num(r.m.questionCount)} />
          <EcCard active={active} onPick={onPick} />
          {topA.length > 0 && (
            <RankCard title="答弁が多い議員（政府側）"
              subtitle="大臣・副大臣・政務官などとしての答弁。質疑の比較には含めていません"
              rows={topA} onPick={onPick} render={(r) => num(r.m.answerCount)} />
          )}
          {topChair.length > 0 && (
            <RankCard title="議事進行が多い議員"
              subtitle="委員長など議事を進める発言。質疑には含めていません"
              rows={topChair} onPick={onPick} render={(r) => num(r.m.procedureCount)} />
          )}
        </div>
      </section>

      <section className="sec">
        <h2>議員一覧</h2>
        <div className="controls">
          <SearchBox value={dq} onSearch={onSearch} />
          <label>会派
            <select value={filters.group} onChange={(e) => setFilters({ ...filters, group: e.target.value })}>
              {groups.map((g) => <option key={g} value={g}>{g === "all" ? "すべて" : g}</option>)}
            </select>
          </label>
          <label>院
            <select value={filters.house} onChange={(e) => setFilters({ ...filters, house: e.target.value })}>
              <option value="all">すべて</option><option value="衆">衆議院</option><option value="参">参議院</option>
            </select>
          </label>
          <label className="chk">
            <input type="checkbox" checked={filters.onlyActive}
              onChange={(e) => setFilters({ ...filters, onlyActive: e.target.checked })} />
            発言のあった議員のみ
          </label>
          {dq && (
            <span className="filtered">
              「{dq}」で絞り込み中
              <button onClick={() => onSearch("")}>解除</button>
            </span>
          )}
          <span className="count">{rows.length}名</span>
        </div>

        <p className="hint">
          議員名は固定／横スクロールで全項目
          <span className="legend">
            <span className="bseg">
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i} className="bcell" style={{ background: i < 2 ? "#c99552" : i === 2 ? "#78716c" : "#3d9488" }} />
              ))}
            </span>
            帯は左から 下位20%・やや少ない・なみ・やや多い・上位20%
          </span>
        </p>
        <div className="tablewrap">
          <div ref={scRef} onScroll={onScroll} className="tscroll">
            <table>
              <thead>
                <tr>
                  {COLS.map((c) => (
                    <th key={c.key} onClick={() => toggle(c.key, c.num)}
                      className={`${c.num ? "n" : ""} ${sort.key === c.key ? "sorted" : ""} ${c.key === "name" ? "fix" : ""}`}>
                      {c.label}<span className="arrow">{sort.key === c.key ? (sort.dir === "asc" ? "▲" : "▼") : ""}</span>
                    </th>
                  ))}
                  <th className="pad" />
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.id} onClick={() => onPick(m)}>
                    <td className="fix nm">
                      {/* 行全体のクリックに加え、実リンクにしておく（キーボード操作・別タブ・クローラ用） */}
                      <a href={`${base}/giin/${m.id}/`}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey) { e.stopPropagation(); return; }
                          e.preventDefault();
                        }}>{m.name}</a>
                    </td>
                    <td className="dim">{partyOf(m)}</td>
                    <td className="dim">{m.house}</td>
                    <td className="n">{m.electionCount}</td>
                    <td className="n strong">{num(m.questionCount)}</td>
                    {period.hasSittings && <td className="n">{num(m.questionSittings)}</td>}
                    <td className="n"><BandCell p={m.cohortPercentile} gov={m.govSide} /></td>
                    {period.hasPartyRank && <td className="n"><BandCell p={m.partyPercentile} word="会派" gov={m.govSide} /></td>}
                    <td className="n">{num(m.answerCount)}</td>
                    <td className="n">{num(m.procedureCount)}</td>
                    <td className="pad">›</td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={COLS.length + 1} className="empty">該当する議員がいません。</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className={`fade ${more ? "on" : ""}`} />
        </div>
        <p className="note readblock">
          「質疑の発言」は、質問・再質問など発言1つを1件と数えた数です。1回の質疑で10件を超えることも多く、
          質問に立った回数とは異なります。
          「同期の中で」は当選回数と院が同じ議員の中で、「会派の中で」は院と会派が同じ議員の中で、
          質疑の発言数の位置を5段階の帯で表したものです（順位ベースのため一部の突出した議員に影響されません）。
          対象が5人に満たない場合は「—」になります。
          質疑の時間は会派ごとに配分され野党に多く割り当てられるため、同期の中での位置は与党の議員ほど低く出ます。
          会派の中での位置とあわせてご覧ください。
          {period.govSideCount != null
            ? "大臣・副大臣・政務官などとして答弁に立っている議員は、質疑に立つ機会が無いため比較の対象から外し「答弁側」と表示しています（答弁が5件以上あり、質疑より多い議員を発言記録から判定）。"
            : "この時点のデータでは、大臣など答弁に立つ側の議員も同期の比較に含まれています。"}
          帯がそのまま評価を意味するものではありません。
        </p>
      </section>
    </>
  );
}

/* ───────── 詳細 ───────── */

function DetailView({ m, period, archived, onPick, onBack, onLatest, cbase, onCommittee }) {
  const [allMeets, setAllMeets] = useState(false);
  const exGov = period.govSideCount != null ? "（答弁側を除く）" : "";
  const cohort = period.cohorts.find((c) => c.house === m.house && c.electionCount === m.electionCount);
  const peers = period.members
    .filter((x) => x.active && !x.govSide && x.house === m.house && x.electionCount === m.electionCount)
    .sort((a, b) => b.questionCount - a.questionCount);
  const ex = useExcerpts(m, period, archived);
  const exLoading = ex === null;
  const pr = useProfile(m);
  const hasCareer = !!(pr && pr.wiki);
  const live = useLive(m);
  const hasLive = !!(live && live.length);
  const sittings = sittingsOf(ex);
  const showSpeeches = !archived && !!m.hasExcerpts && (exLoading || sittings.length > 0);
  const series = m.govSide ? m.answerMonthly : m.monthly;
  const hasMonthly = series && Object.keys(series).length > 0;
  const navItems = [
    { id: "sec-live", label: "最近の質疑・答弁", show: hasLive },
    { id: "sec-speeches", label: "質疑の記録", show: showSpeeches },
    { id: "sec-meetings", label: "よく質疑に立った会議", show: m.meetings.length > 0 },
    { id: "sec-cohort", label: "同期との比較", show: true },
    { id: "sec-monthly", label: "月別の推移", show: hasMonthly },
    { id: "sec-committees", label: "所属委員会", show: m.committees.length > 0 },
    { id: "sec-career", label: "経歴・選挙歴", show: hasCareer },
  ].filter((x) => x.show);
  const peerMax = Math.max(...peers.map((x) => x.questionCount), 1);

  return (
    <div className="detail">
      <button className="back" onClick={onBack}>← 一覧へ戻る</button>
      <div className="dhead">
        <h1>{m.name}</h1>
        {m.realName && <span className="dim">（本名：{m.realName}）</span>}
        <span className="dim">{m.groupFull || partyOf(m)}・{m.house}議院</span>
        {m.govSide && <span className="govtag">答弁側</span>}
        <span className="chip">選挙区：{m.district}（{m.districtType}）</span>
        <span className="chip">当選{m.electionCount}回{m.firstElected ? `・初当選${m.firstElected}年` : ""}</span>
        {hasCareer && ageOf(pr.birthDate) != null && <span className="chip">{ageOf(pr.birthDate)}歳</span>}
      </div>

      <div className="stats">
        {[["質疑の発言数", m.questionCount],
          ...(m.questionSittings != null ? [["質疑に立った会議", m.questionSittings]] : []),
          ["答弁", m.answerCount], ["議事進行", m.procedureCount],
          ["質疑の文字数", m.questionChars]].map(([l, v]) => (
          <div key={l} className="stat"><div className="sl">{l}</div><div className="sv">{num(v)}</div></div>
        ))}
      </div>
      <p className="note readblock">
        質疑の発言数は、質問・再質問など発言1つを1件と数えたものです（質問に立った回数ではありません）。
        {m.questionSittings != null && m.questionSittings > 0 &&
          ` この期間は${num(m.questionSittings)}回の会議（${num(m.questionDays)}日）で質疑に立ち、1回あたり平均${(m.questionCount / m.questionSittings).toFixed(1)}件の発言でした。`}
      </p>

      {m.govSide && (
        <p className="note readblock">
          この期間は政府の役職（大臣・副大臣・政務官など）として答弁に立っているため、
          質疑の発言数の比較（同期・会派内）の対象から外しています。
        </p>
      )}

      {m.chairOf.length > 0 && (
        <p className="note readblock">
          この期間、{m.chairOf.slice(0, 3).join("・")}で議事進行役（委員長等）を務めています。
          議事進行の発言は質疑に含めていません。
        </p>
      )}

      {navItems.length > 1 && <PageNav items={navItems} />}

      {hasLive && <MemberLive rows={live} />}

      {showSpeeches && (
        <section className="sec" id="sec-speeches">
          <h2>質疑の記録</h2>
          {exLoading && <p className="note">読み込み中…</p>}
          <div className="rqs">
            {sittings.map((s, i) => <SittingCard key={i} s={s} />)}
          </div>
          <p className="note readblock">
            {ex && ex.recentSittings && ex.recentSittings.length
              ? "選択中の期間内で新しい順に最大8回の会議。1回の会議につき、長い発言から最大2件を抜粋しています。"
              : "選択中の期間内で新しい順に最大10件の発言を、会議ごとにまとめています。"}
            抜粋は発言の冒頭部分（挨拶等を除く約400字まで）で、全文は国会会議録検索システムでご覧いただけます。
          </p>
        </section>
      )}

      {archived && (
        <p className="note readblock">
          時点アーカイブには質疑の抜粋を保存していません。
          <a href={`/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onLatest(); }}>最新版で質疑の記録を見る</a>
        </p>
      )}

      {m.meetings.length > 0 && (
        <section className="sec" id="sec-meetings">
          <h2>よく質疑に立った会議</h2>
          <div className="meets">
            {(allMeets ? m.meetings : m.meetings.slice(0, 8)).map((x) => (
              <div key={x.cid || x.name} className="meet">
                <span>{x.cid ? (
                  <a href={`${cbase}/kaigi/${x.cid}/`} onClick={(e) => { e.preventDefault(); onCommittee(x.cid); }}>
                    {x.house && x.house !== m.house ? `${houseName(x.house)} ` : ""}{x.name}
                  </a>
                ) : x.name}</span>
                <span className="mono">発言{x.count}件</span>
              </div>
            ))}
          </div>
          {m.meetings.length > 8 && !allMeets && (
            <button className="more" onClick={() => setAllMeets(true)}>すべて表示（{m.meetings.length}会議）</button>
          )}
          {m.meetings.some((x) => x.cid) && (
            <p className="note readblock">会議名を選ぶと、同じ会議で質疑した他の議員と、開催ごとの発言者を見られます。</p>
          )}
        </section>
      )}

      <section className="sec" id="sec-cohort">
        <h2>同じ当選回数の議員との比較</h2>
        {m.govSide ? (
          <p className="note readblock">答弁側のため、同期との比較は表示していません。</p>
        ) : m.cohortPercentile == null ? (
          <p className="note readblock">
            {m.house}議院・当選{m.electionCount}回の議員{exGov}は{cohort ? cohort.size : 0}名で、
            5名に満たないため比較を表示していません。
          </p>
        ) : (
          <>
            <p className="lead readblock">
              質疑の発言<b>{num(m.questionCount)}件</b>は、同じ当選回数の議員{m.cohortSize}名{exGov}の中で
              <b> {rankPhrase(m)}</b>です（同期の中央値は{m.cohortMedian}件）。
            </p>
            {m.partyRank != null && (
              <p className="lead readblock">
                同じ会派（{partyOf(m)}・{m.house}議院 {m.partySize}名）の中では
                <b> {m.partyRank}位</b>です（会派の中央値は{m.partyMedian}件）。
                <span className="dim"> 質疑の時間は会派ごとに配分されるため、会派内の順位もあわせてご覧ください。</span>
              </p>
            )}
            <Dotplot me={m} peers={peers} median={m.cohortMedian} onPick={onPick} />
            <div className="peers">
              {peers.map((p) => (
                <div key={p.id} className={`peer ${p.id === m.id ? "self" : ""}`}
                  onClick={() => p.id !== m.id && onPick(p)}>
                  <span className="pname">{p.name}{p.id === m.id ? "（表示中）" : ""}</span>
                  <span className="pgrp">{partyOf(p)}</span>
                  <span className="ptrack">
                    <span className="pfill"
                      style={{ width: `${(p.questionCount / peerMax) * 100}%`, background: rgba(partyOf(p), 0.38) }} />
                  </span>
                  <span className="pval">{num(p.questionCount)}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {hasMonthly && (
        <section className="sec" id="sec-monthly">
          <h2>月別の推移（{m.govSide ? "答弁" : "質疑の発言"}）</h2>
          <Monthly months={monthsOf(period)} series={series} label={m.govSide ? "答弁数" : "質疑の発言数"} />
        </section>
      )}

      {m.committees.length > 0 && (
        <section className="sec" id="sec-committees">
          <h2>所属委員会</h2>
          <div className="chips">
            {m.committees.map((c, i) => (
              <span key={i} className="chip">{c.name}{c.role ? <b>（{c.role}）</b> : null}</span>
            ))}
          </div>
        </section>
      )}

      {hasCareer && <CareerSection pr={pr} />}

      {m.profileUrl && (
        <p className="note">
          <a href={m.profileUrl} target="_blank" rel="noreferrer">
            {m.house === "衆" ? "衆議院" : "参議院"}の公式プロフィール ↗
          </a>
        </p>
      )}
    </div>
  );
}

/* ───────── 本体 ───────── */

export default function App() {
  // 表示中の場所（時点と議員）。URLと1対1で対応する。
  const [route, setRoute] = useState(parsePath);
  const [cache, setCache] = useState({});            // 読み込み済みの時点アーカイブ
  const ds = route.asOf ? cache[route.asOf] : data;  // 表示するデータ一式
  const loading = !ds;
  const shown = ds || data;                          // 読み込み中も hooks の順序を保つための代用

  // スクロール位置は履歴ごとに history.state.y に持ち、戻る/進むで自前で復元する
  // （ブラウザ任せだと、一覧を描き直す前の短いページで復元されて位置がずれる）
  const navRef = useRef("init");   // init＝初回表示 / push＝リンク移動 / pop＝戻る・進む
  const go = (next, push = true) => {
    if (push) {
      window.history.replaceState({ ...(window.history.state || {}), y: window.scrollY }, "");
      navRef.current = "push";
      window.history.pushState({ y: 0 }, "", urlOf(next));
    } else {
      window.history.replaceState(window.history.state, "", urlOf(next));
    }
    setRoute(next);
  };

  // 起動時：ブラウザの自動復元を止め、器（.boot）を外す。離脱時に位置を保存しておく
  useLayoutEffect(() => {
    document.querySelector(".boot")?.remove();
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
    const save = () => window.history.replaceState({ ...(window.history.state || {}), y: window.scrollY }, "");
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, []);

  // アーカイブを必要になった時点で読み込む。存在しない日付なら最新へ戻す。
  useEffect(() => {
    if (!route.asOf || cache[route.asOf]) return;
    const load = ARCHIVE_LOADERS[`./data/archive/${route.asOf}/site_data.json`];
    if (!load) { go({ asOf: null, id: null }, false); return; }
    let alive = true;
    load().then((mod) => { if (alive) setCache((c) => ({ ...c, [route.asOf]: mod.default })); });
    return () => { alive = false; };
  }, [route.asOf]);

  // 期間はURLで決まる。最新の期間はURLに出さず、過去の期間だけ /{期間}/ を付ける。
  // 時点アーカイブは「その時点で最も新しい期間」だけを持つ扱い。
  const archive = route.asOf ? ARCHIVES.find((a) => a.asOf === route.asOf) : null;
  const latest = data.periods[0];
  const pastPeriods = data.periods.slice(1);
  const period = route.asOf
    ? (shown.periods.find((p) => archive && p.dateFrom === currentFromOf(archive)) || shown.periods[0])
    : route.per ? (pastPeriods.find((p) => periodSlug(p) === route.per) || latest) : latest;
  // 存在しない期間・最新の期間を指すURL・アーカイブと期間の併用は正規のURLへ置き換える
  useEffect(() => {
    if (!route.per) return;
    if (route.asOf || !pastPeriods.some((p) => periodSlug(p) === route.per)) go({ ...route, per: null }, false);
  }, [route.per, route.asOf]);
  const asOfList = route.per || route.cmt != null ? [] : ARCHIVES.filter((a) => archiveFits(a, latest));
  // 会議ページはアーカイブには無いので、時点を外して開き直す
  useEffect(() => { if (route.asOf && route.cmt != null) go({ ...route, asOf: null }, false); }, [route.asOf, route.cmt]);
  // 速報のページは最新の期間だけ
  useEffect(() => { if (route.live && (route.asOf || route.per)) go({ ...EMPTY_ROUTE, live: true }, false); }, [route.live, route.asOf, route.per]);
  const latestById = useMemo(() => new Map(data.periods[0].members.map((m) => [m.id, m])), []);
  const cbase = baseOf({ per: route.per });
  const comInfo = route.cmt ? (period.committeeIndex || []).find((x) => x.id === route.cmt) : null;

  const [dq, setDq] = useState("");   // 検索実行後の絞り込み語
  const [filters, setFilters] = useState({ group: "all", house: "all", onlyActive: true });
  const [sort, setSort] = useState({ key: "questionCount", dir: "desc" });

  // 期間・時点を切り替えても議員は開いたままにし、その数値に差し替える。
  // そこに居ない議員（在職外など）の場合は一覧を出す。
  const sel = route.id ? period.members.find((x) => x.id === route.id) || null : null;
  useEffect(() => {
    if (!loading && route.id && !sel) go({ ...route, id: null }, false);
  }, [loading, route.id, sel]);

  useEffect(() => {
    if (navRef.current !== "push") return;   // 戻る/進む・初回表示は下の復元に任せる
    if (route.id || route.cmt != null || route.live) window.scrollTo({ top: 0 });
  }, [route.id, route.cmt, route.live]);

  // 戻る/進む・再読み込み時の位置の復元。描画や追加読み込みでページが伸びるのを待ちながら、
  // 目標位置に届くまで最大2秒くり返す。利用者が自分で動かしたらやめる。
  useLayoutEffect(() => {
    const kind = navRef.current;
    if (kind === "push") return;
    const y = (window.history.state && window.history.state.y) || 0;
    if (kind === "init" && !y) return;
    let raf = 0, stop = false;
    const t0 = performance.now();
    const cancel = () => { stop = true; };
    const opts = { passive: true };
    ["wheel", "touchstart", "keydown", "mousedown"].forEach((ev) => window.addEventListener(ev, cancel, opts));
    const tick = () => {
      if (stop) return;
      window.scrollTo(0, y);
      if (Math.abs(window.scrollY - y) < 2 || performance.now() - t0 > 2000) return;
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      stop = true; cancelAnimationFrame(raf);
      ["wheel", "touchstart", "keydown", "mousedown"].forEach((ev) => window.removeEventListener(ev, cancel, opts));
    };
  }, [route, loading]);

  // タブ名・共有時のタイトルを議員ごとに変える（静的ページ側の title と揃える）
  useEffect(() => {
    const tail = route.asOf ? `（${fmtDate(route.asOf)}時点）` : route.per ? `（${periodName(period)}）` : "";
    document.title = sel
      ? `${sel.name}（${partyOf(sel)}・${sel.house}議院）の国会質疑・発言記録${tail} | 国会ウォッチ`
      : comInfo ? `${comTitle(comInfo)}で質疑した議員${tail} | 国会ウォッチ`
      : route.cmt === "" ? `委員会・会議から探す${tail} | 国会ウォッチ`
      : route.live ? "最近の国会の質疑（審議中継の速報） | 国会ウォッチ"
      : (tail ? `国会ウォッチ${tail}` : "国会ウォッチ｜国会議員の質疑・発言データベース");
  }, [sel, comInfo, route.asOf, route.per, route.cmt, route.live]);

  // 戻る/進むはURLから復元する
  useEffect(() => {
    const onPop = () => { navRef.current = "pop"; setRoute(parsePath()); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const openMember = (m) => go({ ...route, cmt: null, live: false, id: m ? m.id : null });
  const openLatestMember = (m) => go({ ...EMPTY_ROUTE, id: m.id });   // 速報から開く議員は最新の期間で
  const openLive = () => go({ ...EMPTY_ROUTE, live: true });
  const openCommittee = (cid) => go({ asOf: null, per: route.per, id: null, cmt: cid });
  const setAsOf = (asOf) => { setFilters((f) => ({ ...f, group: "all" })); go({ asOf, per: null, id: route.id }); };
  // 期間の切替は別URLへの移動。議員を開いていればその議員のまま移る
  const goPeriod = (p) => {
    setFilters((f) => ({ ...f, group: "all" }));
    go({ asOf: null, per: p === latest ? null : periodSlug(p), id: route.id, cmt: route.cmt });
  };

  const groups = useMemo(
    () => ["all", ...Array.from(new Set(period.members.map(partyOf))).sort()],
    [period]
  );

  const rows = useMemo(() => {
    const r = period.members.filter((m) => {
      if (filters.onlyActive && !m.active) return false;
      if (dq) {
        const k = dq.replace(/\s/g, "");
        if (!m.name.replace(/\s/g, "").includes(k) && !(m.district || "").includes(k)) return false;
      }
      if (filters.group !== "all" && partyOf(m) !== filters.group) return false;
      if (filters.house !== "all" && m.house !== filters.house) return false;
      return true;
    });
    const { key, dir } = sort;
    const col = ALL_COLS.find((c) => c.key === key);
    return r.sort((a, b) => {
      let av = key === "party" ? partyOf(a) : a[key], bv = key === "party" ? partyOf(b) : b[key];
      if (col.num) { av = av ?? -Infinity; bv = bv ?? -Infinity; }
      else { av = av || ""; bv = bv || ""; }
      if (av < bv) return dir === "asc" ? -1 : 1;
      if (av > bv) return dir === "asc" ? 1 : -1;
      return 0;
    });
  }, [period, dq, filters, sort]);

  const toggle = (key, isNum) =>
    setSort((s) => (s.key === key
      ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
      : { key, dir: isNum ? "desc" : "asc" }));

  const sub = !!sel || route.cmt != null || route.live;   // 議員・会議・速報のページ（ヘッダーを畳む）
  const SiteTitle = sub ? "p" : "h1";       // 詳細では議員名・会議名が h1 になる

  return (
    <div className="wrap">
      {/* 議員詳細ではサイト説明・注記を畳み、議員名がすぐ見えるようにする */}
      <header className={`head ${sub ? "compact" : ""}`}>
        {!sub && <p className="eyebrow">国会での発言の記録 ／ 非公式</p>}
        <SiteTitle className="sitename">
          <a href="/" className="sitetitle"
            onClick={(e) => { e.preventDefault(); go(EMPTY_ROUTE); window.scrollTo({ top: 0 }); }}>
            国会ウォッチ
          </a>
        </SiteTitle>
        {!sub && (
          <p className="lede readblock">
            各議員が国会でどれだけ質疑をしているかを、当選回数の近い議員どうし・同じ会派の議員どうしで比べられるようにしたデータベースです。
          </p>
        )}
        {!sub && (period.committeeIndex || []).length > 0 && (
          <p className="lede readblock">
            <a href={`${cbase}/kaigi/`} onClick={(e) => { e.preventDefault(); openCommittee(""); }}>委員会・会議から探す →</a>
          </p>
        )}
        <div className="periodbar">
          <span className="plabel">期間</span>
          {data.periods.map((p) => {
            const on = route.asOf ? p === latest : p === period;
            const href = urlOf({ asOf: null, per: p === latest ? null : periodSlug(p), id: route.id, cmt: route.cmt });
            return (
              <a key={p.label} href={href} className={`pbtn ${on ? "on" : ""}`}
                onClick={(e) => { e.preventDefault(); goPeriod(p); }}>
                {fmtDate(p.dateFrom)}〜{fmtDate(p.dateUntil)}
              </a>
            );
          })}
        </div>
        {/* 時点の切替は、その期間に当てはまるアーカイブがあるときだけ出す（過去期間では行ごと出さない） */}
        {asOfList.length > 0 && !sub && (
          <div className="periodbar asofbar">
            <span className="plabel">時点</span>
            <button className={`pbtn ${!route.asOf ? "on" : ""}`} onClick={() => setAsOf(null)}>
              最新{data.meta.rosterAsOf ? `（${fmtDate(data.meta.rosterAsOf)}）` : ""}
            </button>
            {asOfList.map((a) => (
              <button key={a.asOf} className={`pbtn ${route.asOf === a.asOf ? "on" : ""}`}
                title={a.note || ""} onClick={() => setAsOf(a.asOf)}>
                {fmtDate(a.asOf)}時点
              </button>
            ))}
          </div>
        )}
        {data.periods.length > 1 && !sub && (
          <p className="note readblock">
            2026年2月の衆議院選挙で顔ぶれが変わったため、期間をまたいだ比較はしていません。
            数値・順位はいずれも選択中の期間の中だけで計算しています。
          </p>
        )}
      </header>

      {route.asOf && (
        <p className="archbanner">
          <b>{fmtDate(route.asOf)}時点のアーカイブ</b>を表示しています。議員の顔ぶれ・会派・順位は当時のものです。
          <button onClick={() => setAsOf(null)}>最新を見る</button>
        </p>
      )}

      {route.per && !route.asOf && (
        <p className="archbanner">
          <b>{periodName(period)}</b>の記録を表示しています。会派・選挙区は議員名簿（{fmtDate(data.meta.rosterAsOf)}時点）のものです。
          <button onClick={() => goPeriod(latest)}>最新の期間を見る</button>
        </p>
      )}

      {loading ? (
        <p className="note">読み込み中…</p>
      ) : route.live ? (
        <LiveView byId={latestById} onPick={openLatestMember} />
      ) : route.cmt === "" ? (
        <CommitteeIndex period={period} base={cbase} onOpen={openCommittee} />
      ) : route.cmt ? (
        <CommitteeView period={period} cid={route.cmt} base={cbase} onPick={openMember}
          onIndex={() => openCommittee("")} />
      ) : !sel ? (
        <>
        {!route.per && !route.asOf && <LiveTeaser byId={latestById} onPick={openLatestMember} onAll={openLive} />}
        <ListView period={period} meta={shown.meta} base={baseOf(route)}
          rows={rows} sort={sort} toggle={toggle} groups={groups}
          filters={filters} setFilters={setFilters} dq={dq} onSearch={setDq} onPick={openMember} />
        </>
      ) : (
        <DetailView m={sel} period={period} archived={!!route.asOf} onPick={openMember}
          onBack={() => openMember(null)} onLatest={() => go({ ...EMPTY_ROUTE, id: sel.id })}
          cbase={cbase} onCommittee={openCommittee} />
      )}

      <footer className="foot">
        <p>
          集計期間 <span className="mono">{fmtDate(period.dateFrom)}〜{fmtDate(period.dateUntil)}</span>
          ／ データ収集日 <span className="mono">{fmtDate((period.collectedAt || "").slice(0, 10))}</span>
          {shown.meta.rosterAsOf && <> ／ 議員名簿 <span className="mono">{fmtDate(shown.meta.rosterAsOf)}</span>時点</>}
        </p>
        {shown.meta.rosterAsOf && (
          <p>会派・選挙区は議員名簿の時点のものです。集計期間の当時とは所属が異なる議員がいます。</p>
        )}
        <p>出典：{shown.meta.sources.join("／")}。本サイトは公開情報を整理した非公式のものです。</p>
        <p className="ver">{VERSION}</p>
      </footer>

      <ToTop />
    </div>
  );
}
