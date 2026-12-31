import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
// 数値だけの軽量データ（scripts/split_data.mjs がビルド前に site_data.json から生成）。
// 質疑の抜粋は同梱せず、議員詳細を開いたときに /excerpts/ から読み込む。
import data from "./data/gen/core.json";
import archiveIndex from "./data/archive/index.json";
import "./App.css";
import { THEMES, THEME_NOTE } from "./themes.js";
import { NEWS } from "./news.js";
import { RELATED_SITES } from "./related_sites.js";
import { PREFS, prefLong, prefBySlug, prefByName, membersOfPref } from "./prefs.js";
import { byYomi, kanaRows } from "./names.js";
import { KIND_LABEL, MEMBER_KINDS, groupPeople, shortAgenda } from "./live.js";
import { KIJI, YAKU_ST, yakuSt, speechUrl, barNum, monthNum } from "./kiji.js";
import { TOPICS, ROLE_ORDER, TOPICS_NOTE } from "./topics.js";
import { SONOGO, SONOGO_PARTS, SONOGO_NOTE } from "./sonogo.js";
import { SHOBUN, SHOBUN_GROUPS, SHOBUN_PARTS, SHOBUN_NOTE, SHOBUN_NOSAY, SHOBUN_BNOTE, SHOBUN_UPDATED } from "./shobun.js";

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

const VERSION = "v0.44.8";

// 会派の表示色（党派色を意識しない識別用。白文字が読める濃さで、明るさにも差をつける）
const PARTY_RGBA = {
  自民: "84,90,104", 中道: "38,99,160", 立憲: "15,118,96", 維新: "120,112,18",
  国民: "92,78,190", 民主: "92,78,190", 公明: "170,50,108", 共産: "176,56,40",
  参政: "190,96,12", みらい: "18,118,150", みら: "18,118,150", い党: "126,62,160",
  れ新: "126,62,160", 社民: "150,72,92", 沖縄: "34,110,64", 保守: "112,82,52",
  無: "112,112,112", 無所属: "112,112,112", 志士: "112,112,112",
};
const rgba = (g, a) => `rgba(${PARTY_RGBA[g] || "112,112,112"},${a})`;
function PartyChip({ g }) {
  return <span className="pchip" style={{ background: rgba(g, 1) }}>{g}</span>;
}

/* ───────── 議員の顔写真（Wikimedia Commons。pipeline/stage9_photos.py） ───────── */
// 自由ライセンスで撮影から10年以内の写真だけを public/photo/{id}.webp に縮小して置いている（m.ph はその版）。
// 写真が無い議員は頭文字の丸。クレジットは議員ページの写真の下と /shashin/ に出す
const PHOTO_NOTE = "Wikimedia Commons にある自由に使えるライセンス（CC0・パブリックドメイン・CC BY・CC BY-SA）の写真のうち、撮影から10年以内のものだけを載せています。";
const photoSrc = (m) => (m && m.ph ? `/photo/${encodeURIComponent(m.id)}.webp?v=${m.ph}` : null);
function Face({ m, size = 32, className = "" }) {
  const src = photoSrc(m);
  const st = { width: size, height: size };
  if (src) return <img className={`face ${className}`} src={src} alt="" width={size} height={size} loading="lazy" decoding="async" style={st} />;
  const g = partyOf(m);
  return (
    <span className={`face fini ${className}`} aria-hidden="true"
      style={{ ...st, fontSize: Math.round(size * 0.42), color: rgba(g, 1), background: rgba(g, 0.12) }}>{m.name.trim()[0]}</span>
  );
}
// 議員ページの写真。クレジット（作者・ライセンス・元ファイル）は写真の下に必ず出す
function PhotoFigure({ m, pr, onCredits }) {
  const src = photoSrc(m);
  const c = pr && pr.photo;
  if (src && c) {
    return (
      <figure className="pface">
        <img src={src} alt={`${m.name}の写真`} width={c.w} height={c.h} decoding="async" />
        {/* 写真の下はライセンス名だけを1行で出し、作者・元ファイルなどは ⓘ の吹き出しに入れる（全員分は /shashin/） */}
        <figcaption>
          写真 {c.licenseUrl ? <a href={c.licenseUrl} target="_blank" rel="noreferrer license">{c.license}</a> : c.license}
          <Info label="写真の作者と出典" text={
            <span className="phcredit">
              <span>作者：{c.artist}</span>
              <span>撮影：{c.year}年</span>
              <span>ライセンス：{c.licenseUrl ? <a href={c.licenseUrl} target="_blank" rel="noreferrer license">{c.license}</a> : c.license}</span>
              <span>出典：<a href={c.page} target="_blank" rel="noreferrer">Wikimedia Commons</a>（縮小して表示）</span>
              <a href="/shashin/" onClick={(e) => { e.preventDefault(); onCredits && onCredits(); }}>写真について</a>
            </span>
          } />
        </figcaption>
      </figure>
    );
  }
  if (src && !pr) return <figure className="pface"><span className="pface-ph" /></figure>;   // クレジットを読み込むまで
  const g = partyOf(m);
  return (
    <figure className="pface none">
      <span className="pface-ini" aria-hidden="true" style={{ color: rgba(g, 1), background: rgba(g, 0.1) }}>{m.name.trim()[0]}</span>
      <figcaption>最近の写真はありません<Info label="写真の説明" text={PHOTO_NOTE} /></figcaption>
    </figure>
  );
}
// /shashin/ ＝ 写真のクレジット一覧（加工の内容もここに書く）
function PhotoCredits({ byId, onPick }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    let alive = true;
    fetch("/photo-credits.json").then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive) setRows(d || []); }).catch(() => alive && setRows([]));
    return () => { alive = false; };
  }, []);
  return (
    <div className="detail">
      <h1 className="ptitle">議員の写真について</h1>
      <div className="lead readblock">
        <p>議員の顔写真は、Wikimedia Commons（ウィキペディアの画像の保管庫）にある自由に使えるライセンス（CC0・パブリックドメイン・CC BY・CC BY-SA）の写真のうち、撮影から10年以内のものだけを載せています。ほかの写真（衆議院・参議院・政党・報道機関など）は使っていません。写真が無い議員は頭文字で表しています。</p>
        <p>加工：表示のため幅240pxに縮小し、一覧では顔のあたりを丸く切り抜いて表示しています。CC BY-SA の写真を加工したものは、元と同じ CC BY-SA で提供します。写真の内容は作者・撮影者によるもので、写っている議員や作者がこのサイトを支持していることを示すものではありません。</p>
        <p>写真の差し替えや掲載の停止のご希望は、Wikimedia Commons の各ファイルのページ、またはこのサイトの運営者までお知らせください。</p>
      </div>
      {!rows ? <p className="note">読み込み中…</p> : (
        <div className="tablewrap credwrap">
          <table className="ptable credits">
            <thead><tr><th>議員</th><th>作者・出典</th><th>ライセンス</th><th>撮影年</th><th>元ファイル</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const m = byId.get(r.id);
                return (
                  <tr key={r.id}>
                    <td>{m ? <a href={`/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onPick(m); }}>{m.name}</a> : r.name}</td>
                    <td>{r.artist}</td>
                    <td>{r.licenseUrl ? <a href={r.licenseUrl} target="_blank" rel="noreferrer license">{r.license}</a> : r.license}</td>
                    <td className="mono">{r.year}</td>
                    <td><a href={r.page} target="_blank" rel="noreferrer">Commons ↗</a></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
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
// 日付の範囲（同じ年なら後ろの年を省く）："2026年1月23日〜11月27日"
const fmtJSpan = (a, b) => {
  if (!a) return "";
  if (!b || a === b) return fmtJDate(a);
  return `${fmtJDate(a)}〜${a.slice(0, 4) === b.slice(0, 4) ? fmtJDate(b).replace(/^\d+年/, "") : fmtJDate(b)}`;
};
const ageOf = (s) => {
  const [y, m, d] = (s || "").split("-").map(Number);
  if (!y || !m || !d) return null;
  const t = new Date();
  return t.getFullYear() - y - (t.getMonth() + 1 < m || (t.getMonth() + 1 === m && t.getDate() < d) ? 1 : 0);
};

// need: その列を出すのに必要な期間データ（無い期間では列ごと隠す）
const TIP_Q = "質問・再質問など、質疑の中の発言1つを1件と数えた数です。1回の質疑で10件を超えることも多く、質問に立った回数ではありません。議員の活動全体を評価するものではありません。";
const TIP_C = "同じ院で当選回数が同じ議員（初当選の時期ではありません）の中で、質疑の発言数がどの位置にあるかを5段階で示します。大臣など答弁側の議員は除きます。質疑の時間は会派ごとに配分されるため、与党の議員ほど低く出ます。";
const TIP_P = "同じ院・同じ会派の議員の中で、質疑の発言数がどの位置にあるかを5段階で示します。";
const TIP_S = "質問主意書（議員が内閣に文書で質問する制度）を提出した件数です。期間の中に始まった国会の回の分を数えます。";
const ALL_COLS = [
  { key: "name", label: "議員", num: false },
  { key: "party", label: "会派", num: false, merged: true },
  { key: "house", label: "院", num: false, merged: true },
  { key: "electionCount", label: "当選", num: true, merged: true, tip: "院の公式名簿による当選回数です。" },
  { key: "questionCount", label: "質疑の発言", num: true, tip: TIP_Q },
  { key: "questionSittings", label: "会議数", num: true, need: "hasSittings", extra: true, tip: "質疑に立った会議の数です。" },
  { key: "shitsumonCount", label: "主意書", num: true, need: "hasShuisho", extra: true, tip: TIP_S },
  { key: "cohortPercentile", label: "同当選回数内", num: true, band: true, tip: TIP_C },
  { key: "partyPercentile", label: "会派内", num: true, band: true, need: "hasPartyRank", tip: TIP_P },
  { key: "answerCount", label: "答弁", num: true, extra: true, tip: "大臣・副大臣・政務官などとしての答弁の数です。" },
  { key: "procedureCount", label: "議事進行", num: true, extra: true, tip: "委員長など、議事を進める発言の数です。" },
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
//   /shinchaku/                        最近の話題（全議員を新しい順に）。最新だけ
//   /wadai/  /wadai/{slug}/            話題のまとめ（src/topics.js）。最新だけ
const PERIOD_RE = "\\d{4}|\\d{4}-\\d{2}-\\d{2}_\\d{4}-\\d{2}-\\d{2}";
const EMPTY_ROUTE = { asOf: null, per: null, id: null, cmt: null, live: false, list: false, theme: null, news: false, kiji: null, chumoku: null, ken: null, wadai: null, shashin: false, shin: false };
function parsePath() {
  if (typeof window === "undefined") return EMPTY_ROUTE;
  const mt = window.location.pathname.match(
    new RegExp(`^(?:/archive/(\\d{4}-\\d{2}-\\d{2}))?(?:/(${PERIOD_RE}))?(?:/giin/([^/]+)|(/giin)|(/kaigi)(?:/([^/]+))?|(/shingi)|(/theme)(?:/([^/]+))?|(/news)|(/kiji)(?:/([^/]+))?|(/chumoku)(?:/([^/]+))?|(/ken)(?:/([a-z]+))?|(/wadai)(?:/([^/]+))?|(/shashin)|(/shinchaku))?/?$`));
  if (!mt) return EMPTY_ROUTE;
  return {
    asOf: mt[1] || null, per: mt[2] || null, id: mt[3] ? decodeURIComponent(mt[3]) : null,
    list: !!mt[4],                                                    // /giin/ ＝議員一覧
    cmt: mt[5] ? (mt[6] ? decodeURIComponent(mt[6]) : "") : null,   // ""＝会議の一覧
    live: !!mt[7],
    theme: mt[8] ? (mt[9] ? decodeURIComponent(mt[9]) : "") : null,  // ""＝テーマの一覧
    news: !!mt[10],                                                   // /news/ ＝お知らせ一覧
    kiji: mt[11] ? (mt[12] ? decodeURIComponent(mt[12]) : "") : null,  // /kiji/ ＝読みもの（""＝一覧）
    chumoku: mt[13] ? (mt[14] || "") : null,                         // /chumoku/{週の月曜}/ ＝今週の注目議員
    ken: mt[15] ? (mt[16] || "") : null,                             // /ken/{都道府県}/ ＝都道府県の議員（""＝一覧）
    wadai: mt[17] ? (mt[18] ? decodeURIComponent(mt[18]) : "") : null,  // /wadai/{slug}/ ＝話題のまとめ（""＝一覧）
    shashin: !!mt[19],                                                // /shashin/ ＝議員の写真のクレジット一覧
    shin: !!mt[20],                                                   // /shinchaku/ ＝最近の話題（全議員を新しい順に）
  };
}
const baseOf = (r) => `${r.asOf ? `/archive/${r.asOf}` : ""}${r.per ? `/${r.per}` : ""}`;
const urlOf = (r) => `${baseOf(r)}${r.id ? `/giin/${r.id}/` : r.list ? "/giin/" : r.cmt != null ? (r.cmt ? `/kaigi/${r.cmt}/` : "/kaigi/") : r.live ? "/shingi/" : r.theme != null ? (r.theme ? `/theme/${r.theme}/` : "/theme/") : r.news ? "/news/" : r.kiji != null ? (r.kiji ? `/kiji/${r.kiji}/` : "/kiji/") : r.chumoku != null ? (r.chumoku ? `/chumoku/${r.chumoku}/` : "/chumoku/") : r.ken != null ? (r.ken ? `/ken/${r.ken}/` : "/ken/") : r.wadai != null ? (r.wadai ? `/wadai/${r.wadai}/` : "/wadai/") : r.shashin ? "/shashin/" : r.shin ? "/shinchaku/" : "/"}`;
// 期間のURL上の名前と表示名。暦年（1/1開始）は年だけにする
const periodSlug = (p) => (/-01-01$/.test(p.dateFrom) ? p.dateFrom.slice(0, 4) : p.label);
// ヘッダー・要約文用の短い期間名（例：2026年1〜7月 / 2025年）
// その年の1月1日から毎月伸ばしている集計（collect-speech の毎月実行）。終わりは集計に入った最後の日
const isRollingYear = (p) => /-01-01$/.test(p.dateFrom) && !/-12-31$/.test(p.dateUntil) && p.dateFrom.slice(0, 4) === p.dateUntil.slice(0, 4);
// 表示用の終わりの日＝集計に入った最後の会議の日。dateUntil は会議録を問い合わせた最後の日で、
// 会議録の公開待ちの分だけ先に進んでいるため、画面にはこちらを出す（ページごとに日付がずれないように）
const untilOf = (p) => p.lastDate || p.dateUntil;
const untilJ = (p) => { const [, mm, dd] = (p.lastDate || p.dateUntil).split("-").map(Number); return `${mm}月${dd}日`; };
const periodShort = (p) => {
  if (isRollingYear(p)) return `${p.dateFrom.slice(0, 4)}年（${untilJ(p)}まで）`;
  const [y1, m1] = p.dateFrom.split("-").map(Number);
  const [y2, m2] = p.dateUntil.split("-").map(Number);
  if (y1 === y2) return m1 === 1 && m2 === 12 ? `${y1}年` : `${y1}年${m1}〜${m2}月`;
  return `${y1}年${m1}月〜${y2}年${m2}月`;
};
const fmtMin = (n) => `${Math.floor(n / 60) ? `${Math.floor(n / 60)}時間` : ""}${n % 60}分`;
const periodName = (p) => ((/-01-01$/.test(p.dateFrom) && /-12-31$/.test(p.dateUntil)) || isRollingYear(p)
  ? `${p.dateFrom.slice(0, 4)}年` : `${fmtDate(p.dateFrom)}〜${fmtDate(p.dateUntil)}`);

// 同期内の位置を5段階の帯にする。順位ベースなので突出値に影響されない。
// 数値1つ（±100等）に押し込めると突出組の差が消えるため、一覧は帯で丸め、
// 乖離の大きさそのものは詳細の分布プロットで見せる二段構成にしている。
function bandOf(p, word = "同期") {
  if (p == null) return null;
  if (p >= 80) return { k: 4, label: "上位", tone: "#0f766e" };
  if (p >= 60) return { k: 3, label: "やや多い", tone: "#3d9488" };
  if (p >= 40) return { k: 2, label: "なみ", tone: "#78716c" };
  if (p >= 20) return { k: 1, label: "やや少ない", tone: "#c99552" };
  return { k: 0, label: "下位", tone: "#b45309" };
}

// パーセンタイルは「自分より下が何%か」なので、上位◯%に直すときは100から引く。
// 最上位は0%になってしまうため順位で言い換える。
// 同じ件数は同じ順位（自分より多い人数＋1）。cohortRank が無い古いデータはパーセンタイルから戻す
function cohortRankOf(m) {
  if (m.cohortRank != null) return m.cohortRank;
  return Math.max(1, Math.round(((100 - m.cohortPercentile) / 100) * (m.cohortSize - 1)) + 1);
}
function rankPhrase(m) {
  const n = m.cohortSize;
  const rank = cohortRankOf(m);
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

// 行は議員ページへのリンク（キーボード・新しいタブ・検索エンジンでもたどれるように）
function BarList({ rows, onPick, render, ecTag, hideMeta, base = "" }) {
  const max = Math.max(...rows.map((r) => Math.abs(r.v)), 1);
  return (
    <div className="blist">
      {rows.map((r, i) => (
        <a key={r.m.id} className="brow" href={`${base}/giin/${r.m.id}/`}
          onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); onPick(r.m); }}>
          <span className="brank" style={{ color: i < 3 ? MEDAL[i] : "#a8a29e" }}>{i + 1}</span>
          <Face m={r.m} size={30} className="bface" />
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
        </a>
      ))}
    </div>
  );
}

function RankCard({ title, subtitle, rows, onPick, render, base }) {
  return (
    <div className="card">
      <div className="chead">
        <span className="cbar" />
        <span className="ctitle">{title}</span>
      </div>
      {subtitle && <p className="csub">{subtitle}</p>}
      <BarList rows={rows} onPick={onPick} render={render} base={base} />
    </div>
  );
}

// 当選回数別の上位カード。全体の上位と顔ぶれが重ならないよう、当選回数で切り替える。
// 政府側（答弁する側）は質疑の機会が無いため対象から外す。
function EcCard({ active, onPick, base }) {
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
      <BarList rows={rows} onPick={onPick} base={base} ecTag render={(r) => num(r.m.questionCount)} />
    </div>
  );
}

// 検索欄。入力中の文字は自前で持ち、検索ボタンかEnterで初めて親へ渡す。
// こうすると1文字ごとに一覧が再計算されない。
function SearchBox({ value, onSearch, big }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  return (
    <span className={`searchbox ${big ? "big" : ""}`}>
      <input className="search" type="search" aria-label="議員名・選挙区で探す"
        placeholder={big ? "議員名・選挙区・市区町村名を入力" : "議員名・選挙区・市区町村名で絞り込み"}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value === "") onSearch("");   // ×で消したら全件に戻す
        }}
        onKeyDown={(e) => { if (e.key === "Enter") onSearch(text); }} />
      <button className="searchbtn" onClick={() => onSearch(text)}>{big ? "探す" : "検索"}</button>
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
        aria-label={`当選回数が同じ議員${peers.length}名の質疑数の分布。中央値${median}、この議員は${me.questionCount}。`}>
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
    setEx((prev) => (prev && prev.__id === m.id ? prev : null));
    let alive = true;
    fetch(`/excerpts/${period.label}/${encodeURIComponent(m.id)}.json`)
      .then((r) => (r.ok ? r.json() : {}))
      .then((d) => { if (alive) setEx({ ...(d || {}), __id: m.id }); })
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

function CareerSection({ pr, dinfo, houseFull }) {
  const links = SNS.filter(([k]) => pr.links && pr.links[k]);
  const parties = pr.parties || [];
  const els = [...(pr.elections || [])].reverse();   // 新しい順
  const w = pr.wiki || {};
  return (
    <section className="sec" id="sec-career">
      <h2>経歴</h2>
      <dl className="prof readblock">
        {dinfo && (<><dt>選挙区</dt>
          <dd>{houseFull}・{dinfo.label}{dinfo.area && dinfo.area !== "全国" && <div className="dim">{dinfo.area}</div>}</dd></>)}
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
            const groups = groupPeople(m.people);
            return (
              <div key={m.key} className="livemeet">
                <div className="livehead">
                  <span className="chip">{m.house}</span>
                  <b>{m.name}</b>
                  {m.minutes != null && <span className="dim mono">{fmtMin(m.minutes)}</span>}
                  <a className="sitlink" href={m.url} target="_blank" rel="noreferrer">中継映像 ↗</a>
                </div>
                {m.agenda && m.agenda.length > 0 && <div className="liveagenda">{m.agenda.map(shortAgenda).join("／")}</div>}
                {groups.length ? groups.map(([k, xs]) => (
                  <div key={k} className={MEMBER_KINDS.has(k) ? "sitq" : "sita dim"}>
                    <span className="livegrp">{KIND_LABEL[k]}：{xs.map((q) => {
                      const mm = byId.get(q.id);
                      return (
                        <span key={q.id} className="sitwho">{who(q)}
                          {MEMBER_KINDS.has(k) && <span className="dim">（{mm ? partyOf(mm) : q.label}{q.min != null ? `・${q.min}分` : ""}）</span>}
                        </span>
                      );
                    })}</span>
                  </div>
                )) : <div className="sitq dim">議員の発言はありません（委員長・議長の進行のみ）</div>}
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
  const [q, setQ] = useState("");
  const [house, setHouse] = useState("all");
  const [date, setDate] = useState("all");
  if (!LIVE) return <div className="detail"><p className="note">審議中継のデータはまだありません。</p></div>;
  const dates = [...new Set(LIVE.meetings.map((m) => m.date))];
  const k = q.replace(/\s/g, "");
  const ms = LIVE.meetings.filter((m) =>
    (house === "all" || m.house === house) && (date === "all" || m.date === date) &&
    (!k || [m.name, ...(m.agenda || []), ...m.people.map((p) => (byId.get(p.id) || {}).name || p.name || "")]
      .some((t) => String(t).replace(/\s/g, "").includes(k))));
  const H = [["all", "すべて"], ["衆", "衆議院"], ["参", "参議院"]];
  return (
    <div className="detail">
      <h1 className="ptitle">最近の国会の質疑 <span className="dim livebadge">速報</span></h1>
      <p className="note readblock">
        {fmtDate(LIVE.from)}〜{fmtDate(LIVE.latest)}に開かれた会議と、質疑・討論などで発言した議員です。{LIVE_NOTE}
        「質疑」「趣旨説明」「討論」は、議題と参議院の会議の経過から確かめられたものだけに付け、本会議や審査会の討議など確かめられないものは「発言」としています。
        持ち時間は衆議院のみで、答弁の時間を含みます。参議院は映像の区切りが休憩をまたぐため時間を出していません。
        <a href="/feed/shingi.xml" target="_blank" rel="noreferrer">RSSで受け取る</a>（新しい会議が届きます）。
      </p>
      <div className="livefilter">
        <input className="search" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          aria-label="議員名・委員会・議題で絞り込み" placeholder="議員名・委員会・議題で絞り込み" />
        <div className="qfilters">
          {H.map(([v, l]) => (
            <button key={v} type="button" className={`qbtn ${house === v ? "on" : ""}`} aria-pressed={house === v}
              onClick={() => setHouse(v)}>{l}</button>
          ))}
          <label className="qsel">日付
            <select value={date} onChange={(e) => setDate(e.target.value)}>
              <option value="all">すべて</option>
              {dates.map((d) => <option key={d} value={d}>{fmtMD(d)}</option>)}
            </select>
          </label>
          <span className="count">{ms.length}件</span>
        </div>
      </div>
      {ms.length ? <LiveList meetings={ms} byId={byId} base="" onPick={onPick} /> : (
        <div className="emptyhelp">
          <p className="ehead">条件に当てはまる会議はありません。</p>
          <div className="ehbtns">
            <button type="button" className="more" onClick={() => { setQ(""); setHouse("all"); setDate("all"); }}>絞り込みを解除</button>
          </div>
        </div>
      )}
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
        集計期間（{fmtDate(period.dateFrom)}〜{fmtDate(untilOf(period))}の会議）に開かれた会議です。質疑の発言数が多い順に並べています。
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
      <span className="chip">{fmtDate(period.dateFrom)}〜{fmtDate(untilOf(period))}</span>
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
  // 会派別の質疑の発言数。現在は議員でない人（落選・引退など）も、発言当時の会派で同じ会派に数える
  const fparty = (f) => f.party || f.group || "不明";
  const share = new Map();
  for (const q of c.questioners || []) { const m = byId.get(q.id); const k = m ? partyOf(m) : "不明"; share.set(k, (share.get(k) || 0) + q.count); }
  for (const f of c.formerQuestioners || []) { const k = fparty(f); share.set(k, (share.get(k) || 0) + f.count); }
  const formers = c.formerQuestioners || [];
  // 質疑の発言の総数：見出し・会派別・質疑した議員の数をすべて同じ範囲（現在は議員でない人を含む）でそろえる
  const qTotal = (c.questioners || []).reduce((a, q) => a + q.count, 0) + formers.reduce((a, f) => a + f.count, 0);
  const shareList = [...share.entries()].sort((a, b) => b[1] - a[1]);
  const total = shareList.reduce((a, [, v]) => a + v, 0) || 1;
  const sits = allSits ? c.sittings : c.sittings.slice(0, 15);
  const hasMonthly = c.monthly && Object.keys(c.monthly).length > 0;

  return (
    <div className="detail">
      {back}
      {head}
      <div className="stats">
        {[["会議の開催", `${num(c.sittingCount)}回`], ["質疑の発言", `${num(qTotal)}件`],
          ["質疑した議員", `${num((c.questioners || []).length + (c.formerQuestioners || []).length)}名`],
          ["答弁した議員", `${num((c.answerers || []).length)}名`]].map(([l, v]) => (
          <div key={l} className="stat"><div className="sl">{l}</div><div className="sv">{v}</div></div>
        ))}
      </div>
      <p className="note readblock">
        質疑の発言数は、議員（大臣・副大臣などとしての答弁と、委員長などの議事進行を除く）の発言を1つ1件として数えたものです。
        政府参考人や参考人の発言は含みません。委員長報告・趣旨説明・動議も質疑には数えていません。
        {formers.length > 0 && ` 集計には、この期間に発言し、現在は議員でない人（落選・引退など）${formers.length}名の${num(formers.reduce((a, f) => a + f.count, 0))}件を含みます。`}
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
                <span className="n mono dim">—</span><span>{f.name}</span><span className="dim" title={f.group}>{fparty(f)}・現在は議員でない</span>
                <span className="n mono">{num(f.count)}</span><span className="n mono">{f.sittings != null ? num(f.sittings) : "—"}</span>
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
// 最新の期間に発言の記録が無い議員の「前の期間の発言」。件数・会議・抜粋（最大2回の会議）
// 政府の役職の議員は質疑の会議が無いので、答弁に立った会議を全会議の一覧（public/sittings/）から数える
function PrevPeriodSection({ m, period, onPeriod }) {
  const ex = useExcerpts(m, period, false);
  const sits = sittingsOf(ex).slice(0, 2);
  const [ans, setAns] = useState(null);
  useEffect(() => {
    if (!m.govSide || !m.sitCount) { setAns([]); return; }
    let alive = true;
    fetch(`/sittings/${period.label}/${encodeURIComponent(m.id)}.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then((xs) => {
        const n = new Map();
        for (const x of xs || []) if (x.k === "a") {
          const k = `${x.h}|${x.n}|${x.cid}`;
          n.set(k, (n.get(k) || 0) + 1);
        }
        if (alive) setAns([...n].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, c]) => { const [h, nm, cid] = k.split("|"); return { h, nm, cid, c }; }));
      })
      .catch(() => { if (alive) setAns([]); });
    return () => { alive = false; };
  }, [m.id, m.govSide, m.sitCount, period.label]);
  const ps = periodShort(period);
  const pb = `/${periodSlug(period)}`;
  const parts = [
    m.questionCount > 0 ? `質疑の発言${num(m.questionCount)}件${m.questionSittings ? `（${num(m.questionSittings)}回の会議）` : ""}` : "",
    m.answerCount > 0 ? `答弁${num(m.answerCount)}件` : "",
    m.procedureCount > 0 ? `議事進行${num(m.procedureCount)}件` : "",
  ].filter(Boolean).join("、");
  const meets = m.govSide
    ? (ans || []).map((x) => ({ key: x.cid || x.nm, href: x.cid ? `${pb}/kaigi/${x.cid}/` : null, label: `${houseName(x.h)} ${x.nm}`, n: `${x.c}回` }))
    : m.meetings.slice(0, 5).map((x) => ({ key: x.cid || x.name, href: x.cid ? `${pb}/kaigi/${x.cid}/` : null, label: x.name, n: `${num(x.count)}件` }));
  return (
    <section className="sec" id="sec-prev">
      <h2>{ps}の国会での発言</h2>
      <p className="note top0 readblock">
        {ps}は{m.govSide ? "政府の役職（大臣・副大臣・政務官など）として" : ""}<b>{parts}</b>。
        {m.chairOf.length > 0 && `${m.chairOf.slice(0, 3).join("・")}で議事進行役（委員長等）を務めました。`}
        最新の期間には発言の記録が無いため、直前の期間の記録をまとめています。
      </p>
      {meets.length > 0 && (
        <>
          <p className="note">{m.govSide ? "答弁に立った会議（回数の多い順）" : "質疑に立った会議（発言の多い順）"}</p>
          <div className="chips">
            {meets.map((x) => (
              <span key={x.key} className="chip">{x.href ? <a href={x.href}>{x.label}</a> : x.label}<b>（{x.n}）</b></span>
            ))}
          </div>
        </>
      )}
      {sits.length > 0 && <div className="rqs">{sits.map((s, i) => <SittingCard key={i} s={s} />)}</div>}
      <p>
        <a href={`${pb}/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onPeriod(period); }}>{ps}の記録を詳しく見る</a>
      </p>
    </section>
  );
}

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
// 固定ヘッダーの高さ（スマホでは固定しないので0）
const headOffset = () => {
  const h = document.querySelector(".gh");
  return h && getComputedStyle(h).position === "sticky" ? h.offsetHeight : 0;
};
function PageNav({ items }) {
  const [active, setActive] = useState(items[0]?.id);
  useEffect(() => {
    const onScroll = () => {
      let cur = items[0]?.id;
      for (const it of items) {
        const el = document.getElementById(it.id);
        if (el && el.getBoundingClientRect().top <= headOffset() + 96) cur = it.id;
      }
      setActive(cur);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [items]);
  // スマホでは1行の横スクロールなので、いま見ている項目が枠の外なら横に送って見せる
  const navRef = useRef(null);
  // 貼り付く位置は固定ヘッダーのすぐ下。ヘッダーの高さは幅で変わる（タブレット幅は2段）ので実測する
  useEffect(() => {
    const fit = () => { if (navRef.current) navRef.current.style.top = `${headOffset()}px`; };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav || nav.scrollWidth <= nav.clientWidth) return;
    const a = nav.querySelector("a.on");
    if (!a) return;
    const l = a.offsetLeft - nav.offsetLeft, r = l + a.offsetWidth;
    if (l < nav.scrollLeft || r > nav.scrollLeft + nav.clientWidth - 32) nav.scrollTo({ left: Math.max(0, l - 16), behavior: "smooth" });
  }, [active]);
  const go = (e, id) => {
    e.preventDefault();
    const el = document.getElementById(id);
    if (!el) return;
    const nav = navRef.current;
    const navH = nav && getComputedStyle(nav).position === "sticky" ? nav.offsetHeight : 0;
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - headOffset() - Math.max(navH + 12, 68), behavior: "smooth" });
  };
  return (
    <nav className="pagenav" ref={navRef} aria-label="このページの目次">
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

/* ───────── 説明・案内 ───────── */

// ⓘ ボタン。押すとアイコンのすぐ下（下に余裕がなければ上）に吹き出しで説明を出す。
// 表の横スクロール枠に切られないよう、画面基準（position: fixed）で置く。スクロールしたら閉じる
function Info({ text, label = "説明を表示" }) {
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  const pop = useRef(null);
  const open = !!pos;
  const place = () => {
    const r = btn.current.getBoundingClientRect();
    const w = Math.min(320, window.innerWidth - 16);
    const cx = r.left + r.width / 2;
    const left = Math.max(8, Math.min(cx - w / 2, window.innerWidth - w - 8));
    const up = r.bottom + 180 > window.innerHeight && r.top > 200;
    setPos({ top: up ? r.top - 10 : r.bottom + 10, left, w, ax: cx - left, up });
  };
  useEffect(() => {
    if (!open) return;
    const close = () => setPos(null);
    const onDoc = (e) => {
      if (btn.current && btn.current.contains(e.target)) return;
      if (pop.current && pop.current.contains(e.target)) return;
      close();
    };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("click", onDoc);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("click", onDoc);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  return (
    <>
      <button ref={btn} type="button" className="infobtn" aria-label={label} aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); if (open) setPos(null); else place(); }}>i</button>
      {/* 吹き出しは body の直下に描く（表の見出し・固定ヘッダーなどの重なりの影響を受けないように） */}
      {open && createPortal(
        <span ref={pop} className={`infopop ${pos.up ? "up" : ""}`} role="tooltip"
          style={{ top: pos.top, left: pos.left, width: pos.w, "--ax": `${pos.ax}px` }}>{text}</span>,
        document.body
      )}
    </>
  );
}

// 検索・絞り込みで0件のときの案内
function EmptyHelp({ dq, onSearch, onReset, kuwari }) {
  return (
    <div className="emptyhelp">
      <p className="ehhead">{dq ? `「${dq}」に当てはまる議員はいません。` : "条件に当てはまる議員はいません。"}</p>
      <ul>
        <li>議員名は、姓だけや名前の一部、ひらがなの読み、院が公表している本名でも探せます（例：上野、まきやま）。</li>
        <li>{kuwari ? "選挙区は都道府県名・区の番号・市区町村名で探せます（例：神奈川、神奈川3区、横浜、鎌倉）。郡部の町村は郡の名前で探してください（例：三浦郡）。" : "選挙区は都道府県名で探せます（例：神奈川）。市区町村名には、まだ対応していません。"}</li>
        <li>衆議院の比例代表の議員は、ブロック名で探せます（例：南関東）。</li>
        <li>「発言のあった議員のみ」を外すと、この期間に発言のない議員も表示します。</li>
      </ul>
      <div className="ehbtns">
        {dq && <button type="button" className="more" onClick={() => onSearch("")}>検索語を消す</button>}
        <button type="button" className="more" onClick={onReset}>絞り込みをすべて解除</button>
      </div>
    </div>
  );
}

/* ───────── 地域から探す ───────── */

const PREF_LIST = ["北海道", "青森", "岩手", "宮城", "秋田", "山形", "福島", "茨城", "栃木", "群馬", "埼玉", "千葉",
  "東京", "神奈川", "新潟", "富山", "石川", "福井", "山梨", "長野", "岐阜", "静岡", "愛知", "三重", "滋賀", "京都",
  "大阪", "兵庫", "奈良", "和歌山", "鳥取", "島根", "岡山", "広島", "山口", "徳島", "香川", "愛媛", "高知", "福岡",
  "佐賀", "長崎", "熊本", "大分", "宮崎", "鹿児島", "沖縄"];
// ── 検索語の正規化 ──
// 全角英数→半角（NFKC）、空白除去、よく使う旧字体→新字体（検索語と議員名の両方に同じ処理をかける）
const KYUJI = { 惠: "恵", 髙: "高", 﨑: "崎", 嵜: "崎", 邊: "辺", 邉: "辺", 澤: "沢", 濱: "浜", 齊: "斉", 齋: "斎", 櫻: "桜",
  廣: "広", 國: "国", 眞: "真", 德: "徳", 冨: "富", 藏: "蔵", 龍: "竜", 瀨: "瀬", 曾: "曽", 槇: "槙", 圓: "円", 實: "実" };
const normQ = (s) => String(s || "").normalize("NFKC").replace(/\s/g, "").replace(/./gu, (c) => KYUJI[c] || c);
// 読みとの照合用：カタカナ→ひらがな
const toHira = (s) => s.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const prefSuffix = (p) => (p === "北海道" ? "" : p === "東京" ? "都" : p === "大阪" || p === "京都" ? "府" : "県");
const KANSUJI = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const kanToNum = (t) => {
  if (/^\d+$/.test(t)) return Number(t);
  const m = t.match(/^([二三四五六七八九]?)(十?)([一二三四五六七八九]?)$/);
  if (!m || !t) return null;
  return (m[2] ? (m[1] ? KANSUJI[m[1]] : 1) * 10 : m[1] ? KANSUJI[m[1]] : 0) + (m[3] ? KANSUJI[m[3]] : 0) || null;
};
// 「神奈川3」「神奈川3区」「神奈川県第3区」「神奈川県第三区」→ {pref:"神奈川", no:3}
// 「神奈川」「神奈川県」「神奈川県選挙区」→ {pref:"神奈川", no:null}。それ以外は null
function parseDistrictQ(k) {
  const p = PREF_LIST.find((x) => k.startsWith(x));
  if (!p) return null;
  let r = k.slice(p.length);
  const suf = prefSuffix(p);
  if (suf && r.startsWith(suf)) r = r.slice(1);
  if (r === "" || r === "選挙区") return { pref: p, no: null };
  const mm = r.match(/^第?([0-9]+|[一二三四五六七八九十]+)(区|選挙区)?$/);
  if (mm) { const no = kanToNum(mm[1]); return no ? { pref: p, no } : null; }
  return null;
}
// 議員が検索語に当てはまるか。k＝正規化した検索語、dk＝選挙区としての読み取り、area＝地名から割り出した選挙区（areaOf）
// 地名（area）は、議員名に当てはまる人がいないときだけ使う（「上野」で上野原市の選挙区の議員が混ざらないように）
const nameMatches = (m, k) => normQ(m.name).includes(k) || (m.realName && normQ(m.realName).includes(k))
  || (m.yomi && k.length >= 2 && m.yomi.includes(toHira(k)));
function memberMatches(m, k, dk, area) {
  if (!k) return true;
  if (nameMatches(m, k)) return true;
  if (dk) {
    if (dk.no != null) return m.house === "衆" && m.districtType === "小選挙区" && m.district === `${dk.pref}${dk.no}`;
    if (m.house === "衆" && m.districtType === "小選挙区") return new RegExp(`^${dk.pref}\\d+$`).test(m.district);
    if (m.house === "参" && m.districtType === "選挙区") return String(m.district).split("・").includes(dk.pref);
    // 比例代表の「東京」「北海道」ブロックは都道府県名と同じ名前
    return m.house === "衆" && m.district === dk.pref;
  }
  if (normQ(m.district).includes(k)) return true;
  if (area && !area.byPref) {
    if (m.house === "衆" && m.districtType === "小選挙区") return area.dists.some((d) => m.district === `${d.pref}${d.no}`);
    if (m.house === "参" && m.districtType === "選挙区" && area.pref) return String(m.district).split("・").includes(area.pref);
  }
  return false;
}

// 衆議院の比例代表ブロック
const BLOCKS = {
  北海道: ["北海道"], 東北: ["青森", "岩手", "宮城", "秋田", "山形", "福島"], 北関東: ["茨城", "栃木", "群馬", "埼玉"],
  南関東: ["千葉", "神奈川", "山梨"], 東京: ["東京"], 北陸信越: ["新潟", "富山", "石川", "福井", "長野"],
  東海: ["岐阜", "静岡", "愛知", "三重"], 近畿: ["滋賀", "京都", "大阪", "兵庫", "奈良", "和歌山"],
  中国: ["鳥取", "島根", "岡山", "広島", "山口"], 四国: ["徳島", "香川", "愛媛", "高知"],
  九州: ["福岡", "佐賀", "長崎", "熊本", "大分", "宮崎", "鹿児島", "沖縄"],
};
const blockOf = (p) => Object.keys(BLOCKS).find((b) => BLOCKS[b].includes(p));
const prefOfQuery = (k) => PREF_LIST.find((p) => k === p || (p !== "北海道" && k === `${p}${p === "東京" ? "都" : p === "大阪" || p === "京都" ? "府" : "県"}`));

// 区割り（pipeline/stage7_kuwari.py → public/kuwari.json）。無ければ都道府県の単位だけで動く
// 読み込みは1回だけ。複数の部品が同時に使っても、全員に結果が届くよう Promise を共有する
let KUWARI_CACHE;
let KUWARI_PROMISE;
function useKuwari(on) {
  const [k, setK] = useState(KUWARI_CACHE || null);
  useEffect(() => {
    if (!on) return;
    if (KUWARI_CACHE !== undefined) { setK(KUWARI_CACHE); return; }
    if (!KUWARI_PROMISE) {
      KUWARI_PROMISE = fetch("/kuwari.json").then((r) => (r.ok ? r.json() : null)).catch(() => null)
        .then((d) => { KUWARI_CACHE = d && d.districts ? d : null; return KUWARI_CACHE; });
    }
    let live = true;
    KUWARI_PROMISE.then((d) => { if (live) setK(d); });
    return () => { live = false; };
  }, [on]);
  return k;
}

// 検索語から、当てはまる小選挙区を探す。戻り値: { title, pref, dists:[{pref,no,places,partial}] } / null
function areaOf(k, kuwari) {
  if (!k) return null;
  const pref = prefOfQuery(k);
  if (pref) {
    const ds = kuwari ? kuwari.districts.filter((d) => d.pref === pref) : [];
    return { title: `${pref}${pref === "北海道" ? "" : pref === "東京" ? "都" : pref === "大阪" || pref === "京都" ? "府" : "県"}の選挙区`, pref, byPref: true,
      dists: ds.map((d) => ({ pref, no: d.no, places: d.places.map((x) => x.name), partial: false })) };
  }
  if (!kuwari || k.length < 2) return null;
  const hit = [];
  for (const d of kuwari.districts) {
    const ps = d.places.filter((x) => x.name.includes(k) || (x.county || "").includes(k) || `${d.pref}${x.name}`.includes(k));
    if (ps.length) hit.push({ pref: d.pref, no: d.no, places: ps.map((x) => x.name), partial: ps.some((x) => x.partial) });
  }
  if (!hit.length) return null;
  const prefs = [...new Set(hit.map((h) => h.pref))];
  return { title: `「${k}」を含む地域の選挙区`, pref: prefs.length === 1 ? prefs[0] : null, dists: hit };
}

// 議員の選挙区の表示名と区域（小選挙区は区割り、比例は対象の都道府県、参院選挙区は都道府県の全域）
const prefFull = (p) => (p === "北海道" ? p : p === "東京" ? "東京都" : p === "大阪" || p === "京都" ? `${p}府` : `${p}県`);
function districtInfo(m, kuwari) {
  if (m.house === "衆" && m.districtType === "小選挙区") {
    const mm = String(m.district).match(/^(\D+)(\d+)$/);
    const d = mm && kuwari ? kuwari.districts.find((x) => x.pref === mm[1] && x.no === Number(mm[2])) : null;
    return {
      label: `${mm ? `${prefFull(mm[1])}第${mm[2]}区` : m.district}（小選挙区）`,
      area: d ? d.places.map((x) => `${x.name}${x.partial ? "（一部）" : ""}`).join("・") : null,
      search: mm ? m.district : null,
    };
  }
  if (m.house === "衆") return { label: `比例代表 ${m.district}ブロック`, area: (BLOCKS[m.district] || []).map(prefFull).join("・"), search: m.district };
  if (m.districtType === "比例") return { label: "比例代表（全国）", area: "全国", search: null };
  return { label: `${m.district}選挙区`, area: `${String(m.district).split("・").map(prefFull).join("・")}の全域`, search: m.district };
}

function AreaPanel({ area, members, onPick, onSearch, setFilters, filters, base }) {
  const shu = (pref, no) => members.filter((m) => m.house === "衆" && m.districtType === "小選挙区" && m.district === `${pref}${no}`);
  // 区割りが無いときの都道府県表示は、議員名簿の選挙区から組み立てる
  let dists = area.dists;
  if (area.byPref && !dists.length) {
    const nos = [...new Set(members.filter((m) => m.house === "衆" && m.districtType === "小選挙区" && m.district.startsWith(area.pref))
      .map((m) => Number(m.district.slice(area.pref.length))).filter((n) => n > 0))].sort((a, b) => a - b);
    dists = nos.map((no) => ({ pref: area.pref, no, places: [], partial: false }));
  }
  const shown = dists.slice(0, 24);
  const prefs = area.pref ? [area.pref] : [...new Set(dists.map((d) => d.pref))].slice(0, 3);
  const pick = (m) => (e) => { e.preventDefault(); onPick(m); };
  return (
    <section className="areapanel" aria-label="地域の選挙区">
      <h3 className="aptitle">{area.title}
        {prefs.map(prefByName).filter(Boolean).map((p) => (
          <a key={p.slug} className="kenlink" href={`/ken/${p.slug}/`}>{prefLong(p.name)}の議員をまとめて見る</a>
        ))}
      </h3>
      {filters.house !== "参" && <div className="apgrid">
        {shown.map((d) => {
          const ms = shu(d.pref, d.no);
          return (
            <div key={`${d.pref}${d.no}`} className="apd">
              <div className="apdh">
                <span className="aptag">小選挙区</span>
                <b>{d.pref}{d.no}区</b>
                {d.partial && <span className="appart">区域の一部</span>}
              </div>
              {d.places.length > 0 && (
                <p className="applaces">{d.places.slice(0, 8).join("・")}{d.places.length > 8 ? ` ほか${d.places.length - 8}` : ""}</p>
              )}
              <div className="apmem">
                {ms.length ? ms.map((m) => (
                  <a key={m.id} href={`${base}/giin/${m.id}/`} onClick={pick(m)}>
                    <PartyChip g={partyOf(m)} /> {m.name}
                  </a>
                )) : <span className="dim">議員名簿に該当なし（欠員など）</span>}
              </div>
            </div>
          );
        })}
      </div>}
      {filters.house !== "参" && dists.length > shown.length && <p className="note">ほか{dists.length - shown.length}の選挙区があります。地名をもう少し詳しく入れてください。</p>}
      {prefs.map((p) => {
        const blk = blockOf(p);
        const nBlk = members.filter((m) => m.house === "衆" && m.districtType === "比例" && m.district === blk).length;
        const san = members.find((m) => m.house === "参" && m.districtType === "選挙区" && m.district.split("・").includes(p));
        const nSan = san ? members.filter((m) => m.house === "参" && m.district === san.district).length : 0;
        return (
          <div key={p} className="apother">
            {blk && (
              <button type="button" className="apbtn" onClick={() => { setFilters({ ...filters, house: "all" }); onSearch(blk); }}>
                衆議院 比例代表 {blk}ブロックの議員（{nBlk}名）
              </button>
            )}
            {san && (
              <button type="button" className="apbtn" onClick={() => { setFilters({ ...filters, house: "参" }); onSearch(san.district); }}>
                参議院 {san.district}選挙区の議員（{nSan}名）
              </button>
            )}
          </div>
        );
      })}
      <p className="note">
        区割りは公職選挙法 別表第一によります。「区域の一部」は、その市区町村の一部だけがこの選挙区に属するものです。
        お住まいの住所がどの選挙区かは、市区町村の選挙管理委員会でご確認ください。参議院の比例代表は全国が1つの区域です。
      </p>
    </section>
  );
}

/* ───────── ロゴ・イラスト ───────── */

function Logo() {
  return (
    <svg className="logomark" viewBox="0 0 48 44" width="46" height="42" aria-hidden="true">
      <path d="M24 3l4 5h-8z" fill="#0f766e" />
      <rect x="15" y="8" width="18" height="6" rx="1" fill="#0f766e" />
      <path d="M6 18h36l-3-4H9z" fill="#0f766e" />
      {[10, 17, 24, 31, 38].map((x) => <rect key={x} x={x - 1.6} y="20" width="3.2" height="15" rx="1" fill="#0f766e" />)}
      <rect x="4" y="36" width="40" height="3.2" rx="1" fill="#0f766e" />
      <rect x="2" y="40.5" width="44" height="3" rx="1" fill="#0f766e" />
    </svg>
  );
}

// 画面幅がスマホかどうか
function useNarrow(q = "(max-width: 560px)") {
  const [v, setV] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setV(mq.matches);
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, [q]);
  return v;
}

// スマホの議員一覧（表の代わりのカード）
function MemberCards({ rows, base, onPick }) {
  const [n, setN] = useState(30);
  useEffect(() => { setN(30); }, [rows]);
  return (
    <>
      <ul className="mcards">
        {rows.slice(0, n).map((m) => {
          const g = partyOf(m);
          const b = bandOf(m.cohortPercentile);
          return (
            <li key={m.id}>
              <a className="mcard" href={`${base}/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onPick(m); }}>
                <Face m={m} size={40} className="mav" />
                <span className="mmain">
                  <b className="mname">{m.name}</b>
                  <span className="msub"><PartyChip g={g} /> {m.house}・{m.district}・当選{m.electionCount}回</span>
                </span>
                <span className="mnum">
                  <span className="mq"><b>{num(m.questionCount)}</b> 件</span>
                  <span className="mcband">{m.govSide ? "答弁側" : b ? `同当選回数内 ${b.label}` : ""}</span>
                </span>
                <span className="mchev" aria-hidden="true">›</span>
              </a>
            </li>
          );
        })}
      </ul>
      {rows.length > n && (
        <button className="more wide" onClick={() => setN(n + 50)}>さらに表示（残り{rows.length - n}名）</button>
      )}
    </>
  );
}

/* ───────── 全コーナーの一覧（フッターと、スマホのメニュー） ───────── */
// 話題の4つのコーナー。ページの上のタブ（TalkTabs）とフッターの一覧で使う
const TALK = [["shin", "/shinchaku/", "最近の話題"], ["chumoku", "/chumoku/", "今週の注目議員"], ["wadai", "/wadai/", "話題のまとめ"], ["kiji", "/kiji/", "読みもの"]];
const SITEMAP = [
  ["話題", TALK.map(([, href, l]) => [l, href])],
  ["国会の審議", [["審議速報", "/shingi/"], ["委員会・会議", "/kaigi/"], ["テーマ・発言検索", "/theme/"]]],
  // 過去の期間（2025年など）は、期間が増えたら自動で並ぶ
  ["議員", [["議員一覧", "/giin/"], ["都道府県から探す", "/ken/"], ...data.periods.slice(1).map((p) => [`${periodName(p)}の記録`, `/${periodSlug(p)}/`])]],
  ["このサイト", [["お知らせ", "/news/"], ["データの見方", "?data"], ["このサイトについて", "?about"]]],
];
function SiteMap({ onLink, onHelp }) {
  return (
    <nav className="smap" aria-label="すべてのコーナー">
      {SITEMAP.map(([h, xs]) => (
        <div key={h}>
          <p className="smh">{h}</p>
          <ul>
            {xs.map(([l, href]) => (
              <li key={l}>{href[0] === "?"
                ? <button type="button" onClick={() => onHelp(href.slice(1))}>{l}</button>
                : <a href={href} onClick={(e) => { e.preventDefault(); onLink(href); }}>{l}</a>}</li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/* ───────── 全ページ共通のヘッダー ───────── */

// 期間・時点の切替は、ヘッダー右の1つのメニューにまとめる
function GlobalHeader({ route, period, latest, periods, asOfList, rosterAsOf, listHref, cbase, hasCommittees,
  onHome, onList, onCommittees, onLive, onPeriod, onAsOf, onHelp, onFind, onThemes, onShin, onLink, isTop }) {
  const ref = useRef(null);
  const close = () => { if (ref.current) ref.current.open = false; };
  useEffect(() => {
    const onDoc = (e) => { if (ref.current && ref.current.open && !ref.current.contains(e.target)) close(); };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, []);
  const [mopen, setMopen] = useState(false);
  // いま開いているページに当たるナビ。都道府県は「議員一覧」、今週の注目議員・話題のまとめ・読みものは「最近の話題」
  // （同じ話題の仲間で、ページの上のタブで行き来する）。お知らせはナビに無いので、どれも選択中にしない
  const on = route.live ? "live" : route.cmt != null ? "cmt" : route.theme != null ? "theme"
    : route.id || route.list || route.ken != null ? "find"
    : route.shin || route.wadai != null || route.kiji != null || route.chumoku != null ? "wadai"
    : route.news || route.shashin ? "" : "home";
  const cur = route.asOf ? `${periodShort(period)}・${fmtDate(route.asOf)}時点` : periodShort(period);
  const nav = (fn) => (e) => { e.preventDefault(); setMopen(false); fn(); };
  const pmenu = !route.live && (
    <details className="pmenu" ref={ref}>
      <summary><span className="pmlabel">集計期間</span>{cur}<span aria-hidden="true" className="pmarrow">▾</span></summary>
      <div className="pmbody">
        <p className="pmhead">期間</p>
        {periods.map((p) => {
          const onp = route.asOf ? p === latest : p === period;
          const href = urlOf({ asOf: null, per: p === latest ? null : periodSlug(p), id: route.id, cmt: route.cmt, theme: route.theme });
          return (
            <a key={p.label} href={href} className={`pmitem ${onp ? "on" : ""}`}
              onClick={(e) => { e.preventDefault(); close(); setMopen(false); onPeriod(p); }}>
              {periodName(p)}{p === latest ? "（最新）" : ""}
            </a>
          );
        })}
        {asOfList.length > 0 && (
          <>
            <p className="pmhead">議員名簿の時点</p>
            <button type="button" className={`pmitem ${!route.asOf ? "on" : ""}`} onClick={() => { close(); setMopen(false); onAsOf(null); }}>
              最新{rosterAsOf ? `（${fmtDate(rosterAsOf)}）` : ""}
            </button>
            {asOfList.map((a) => (
              <button type="button" key={a.asOf} className={`pmitem ${route.asOf === a.asOf ? "on" : ""}`}
                title={a.note || ""} onClick={() => { close(); setMopen(false); onAsOf(a.asOf); }}>
                {fmtDate(a.asOf)}時点
              </button>
            ))}
          </>
        )}
        {periods.length > 1 && (
          <p className="pmnote">2026年2月の衆議院選挙で顔ぶれが変わったため、期間をまたいだ比較はしていません。数値・順位は選択中の期間の中だけで計算しています。</p>
        )}
      </div>
    </details>
  );
  return (
    <>
    {/* スマホの上の帯：主なコーナーを1行で（PCの帯は下の .ubar） */}
    <nav className="mband" aria-label="主なコーナー">
      {onShin && <a href="/shinchaku/" className={on === "wadai" ? "on" : ""} onClick={nav(onShin)}>最近の話題</a>}
      <a href={listHref} className={on === "find" ? "on" : ""} onClick={nav(onFind)}>議員一覧</a>
      {hasCommittees && <a href={`${cbase}/theme/`} className={on === "theme" ? "on" : ""} onClick={nav(onThemes)}>テーマ</a>}
      {hasCommittees && <a href={`${cbase}/kaigi/`} className={on === "cmt" ? "on" : ""} onClick={nav(onCommittees)}>委員会</a>}
      {LIVE && <a href="/shingi/" className={on === "live" ? "on" : ""} onClick={nav(onLive)}>審議速報</a>}
    </nav>
    <div className="ubar">
      <div className="ubin">
        <span className="ubl">国会での発言の記録</span>
        <div className="ubr">
          <button type="button" className="ubbtn" aria-label="データの見方" onClick={() => onHelp("data")}>
            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M10 9v5M10 6.2v.1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
            <span>データの見方</span>
          </button>
          <button type="button" className="ubbtn" aria-label="このサイトについて" onClick={() => onHelp("about")}>
            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M3 4.5c2.5-.8 4.8-.5 7 1 2.2-1.5 4.5-1.8 7-1v11c-2.5-.8-4.8-.5-7 1-2.2-1.5-4.5-1.8-7-1z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /><path d="M10 5.5v11" stroke="currentColor" strokeWidth="1.5" /></svg>
            <span>このサイトについて</span>
          </button>
        </div>
      </div>
    </div>
    <header className="gh">
      <div className="ghin">
        <a href="/" className="logo" onClick={nav(onHome)}>
          <Logo />
          <span className="logotx">
            <span className="logoname">国会ウォッチ</span>
            <span className="logosub">国会議員の質疑・発言データベース</span>
          </span>
        </a>
        <button type="button" className="menubtn" aria-label={mopen ? "メニューを閉じる" : "メニューを開く"}
          aria-expanded={mopen} aria-controls="gmenu" onClick={() => setMopen(!mopen)}>
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            {mopen ? <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              : <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
          </svg>
        </button>
        <div id="gmenu" className={`gmenu ${mopen ? "open" : ""}`}>
        <nav className="gnav" aria-label="サイト内">
          <a href="/" className={on === "home" ? "on" : ""} onClick={nav(onHome)}>ホーム</a>
          {onShin && <a href="/shinchaku/" className={on === "wadai" ? "on" : ""} onClick={nav(onShin)}>最近の話題</a>}
          <a href={listHref} className={on === "find" ? "on" : ""} onClick={nav(onFind)}>議員一覧</a>
          {hasCommittees && <a href={`${cbase}/theme/`} className={on === "theme" ? "on" : ""} onClick={nav(onThemes)}>テーマ・発言検索</a>}
          {hasCommittees && <a href={`${cbase}/kaigi/`} className={on === "cmt" ? "on" : ""} onClick={nav(onCommittees)}>委員会・会議</a>}
          {LIVE && <a href="/shingi/" className={on === "live" ? "on" : ""} onClick={nav(onLive)}>審議速報</a>}
        </nav>
        <div className="gall"><SiteMap onLink={(p) => { setMopen(false); onLink(p); }} onHelp={(t) => { setMopen(false); onHelp(t); }} /></div>
        </div>
      </div>
    </header>
    </>
  );
}

const fmtDot = (s) => (s ? s.replaceAll("-", ".") : "");
// 集計期間を短く（2026.1–7 / 2025.1–12）
const fmtSpan = (p) => {
  const [y1, m1] = p.dateFrom.split("-").map(Number);
  const [y2, m2] = p.dateUntil.split("-").map(Number);
  return y1 === y2 ? `${y1}.${m1}–${m2}` : `${y1}.${m1}–${y2}.${m2}`;
};

const ICON = {
  person: <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M4.5 20c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>,
  people: <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><circle cx="9" cy="8.5" r="3.4" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M2.8 19.5c.9-3 3.2-4.6 6.2-4.6s5.3 1.6 6.2 4.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /><path d="M15.5 5.5a3.2 3.2 0 0 1 0 6.2M17.5 14.9c1.9.6 3.2 2.1 3.8 4.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>,
  layers: <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M12 3.5l8.5 4.5L12 12.5 3.5 8z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="M3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>,
  signal: <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><circle cx="12" cy="12" r="2" fill="currentColor" /><path d="M8.2 8.2a5.4 5.4 0 0 0 0 7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6M5.3 5.3a9.5 9.5 0 0 0 0 13.4M18.7 5.3a9.5 9.5 0 0 1 0 13.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>,
  doc: <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M6 3.5h8l4 4v13H6z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="M9 11h6M9 14.5h6M9 18h4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>,
  cal: <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M3.5 9.5h17M8 3v4M16 3v4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /><path d="M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>,
  pin: <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><circle cx="12" cy="10" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>,
  play: <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><rect x="2" y="4" width="16" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M8.5 7.5v5l4-2.5z" fill="currentColor" /></svg>,
};

// トップの冒頭（議事堂の画像の上に、キャッチ・検索・データの範囲）
function HomeHero({ count, dq, onSearch, filters, setFilters, groups, period, showLive, onFind }) {
  const H = [["all", "すべて"], ["衆", "衆議院"], ["参", "参議院"]];
  return (
    <section className="hero2">
      <div className="h2in">
        <h1 className="h2t">国会で、誰が、<br />何を語ったのか。</h1>
        <p className="h2d">国会議員{num(count)}名の質疑・答弁を、会議録から整理・比較。</p>
        <div className="h2search">
          <SearchBox value={dq} onSearch={onSearch} big />
        </div>
        <div className="qfilters">
          {H.map(([k, l]) => (
            <button key={k} type="button" className={`qbtn ${filters.house === k ? "on" : ""}`} aria-pressed={filters.house === k}
              onClick={() => setFilters({ ...filters, house: k })}>{l}</button>
          ))}
          <label className="qsel">会派
            <select value={filters.group} onChange={(e) => setFilters({ ...filters, group: e.target.value })}>
              {groups.map((g) => <option key={g} value={g}>{g === "all" ? "すべて" : g}</option>)}
            </select>
          </label>
          <label className="qsel">地域
            <select value={PREF_LIST.includes(dq) ? dq : ""} onChange={(e) => onSearch(e.target.value)}>
              <option value="">都道府県を選ぶ</option>
              {PREF_LIST.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
        </div>
        <dl className="h2stats">
          <div><span className="h2si">{ICON.people}</span><span><dt>対象議員</dt><dd>{num(count)}<small>名</small></dd></span></div>
          <div><span className="h2si">{ICON.doc}</span><span><dt>会議録の集計</dt><dd>
            <button type="button" className="h2link" onClick={onFind} title="議員一覧で期間を切り替えられます">{isRollingYear(period) ? `〜${fmtDot(untilOf(period))}` : fmtSpan(period)}</button>
          </dd></span></div>
          {showLive && LIVE && LIVE.latest && (
            <div><span className="h2si">{ICON.cal}</span><span><dt>審議速報</dt><dd>〜{fmtDot(LIVE.latest)}</dd></span></div>
          )}
          <Info label="データの範囲の説明" text={
            `会議録の集計：国会会議録（国立国会図書館）から発言を集計した範囲です（${fmtJDate(period.dateFrom)}〜${fmtJDate(untilOf(period))}の会議、データ取得日 ${fmtJDate((period.collectedAt || "").slice(0, 10))}）。会議録は公開まで時間がかかるため、速報より前までになります。` +
            (showLive && LIVE ? `　審議速報：衆議院・参議院のインターネット審議中継の発言者一覧から取り込んだもので、正式な記録ではありません（${fmtJDate(LIVE.from)}〜${fmtJDate(LIVE.latest)}）。` : "") +
            (data.meta.rosterAsOf ? `　会派・選挙区：${fmtJDate(data.meta.rosterAsOf)}時点の議員名簿によります。` : "")
          } />
        </dl>
      </div>
    </section>
  );
}

// 探し方の入口
function HomeEntries({ onFind, onCommittees, onKen, onThemes, hasCommittees, cbase, listHref }) {
  const items = [
    { t: "議員を探す", d: "会派・当選回数・質疑の発言数で比べる", href: listHref, on: onFind, icon: ICON.person },
    { t: "都道府県から探す", d: "地元の小選挙区・選挙区・比例の議員", href: "/ken/", on: onKen, icon: ICON.pin },
    hasCommittees && { t: "テーマ・発言から探す", d: "政策分野ごとの質疑者と、会議録の発言検索", href: `${cbase}/theme/`, on: onThemes, icon: ICON.doc },
    hasCommittees && { t: "委員会から探す", d: "衆議院・参議院の会議ごとの質疑者", href: `${cbase}/kaigi/`, on: onCommittees, icon: ICON.layers },
  ].filter(Boolean);
  return (
    <nav className="hentries" aria-label="探し方">
      {items.map((x) => (
        <a key={x.t} href={x.href} className="hentry" onClick={(e) => { e.preventDefault(); x.on(); }}>
          <span className="hei">{x.icon}</span>
          <span className="het"><b>{x.t}</b><span>{x.d}</span></span>
          <span className="hechev" aria-hidden="true">›</span>
        </a>
      ))}
    </nav>
  );
}

// 最近の国会（速報）：新しい会議から4件。1行目は議題の要約、2行目は日付・院・会議名・時間
function LiveBox({ byId, onPick, onAll }) {
  const ms = LIVE.meetings.slice(0, 4);
  return (
    <section className="hbox">
      <div className="hbh">
        <h2 className="hbt">最近の国会</h2>
        <span className="hbadge">速報 / {fmtDot(LIVE.latest)}</span>
      </div>
      <ul className="lvl">
        {ms.map((x) => {
          const groups = groupPeople(x.people).filter(([k]) => MEMBER_KINDS.has(k) || k === "report");
          const [k0, xs] = groups[0] || [];
          return (
            <li key={x.key} className="lvi">
              <div className="lvt"><b className="lvh">{x.headline || x.name}</b></div>
              <div className="lvm">
                {fmtMD(x.date)}・{x.house}{x.headline ? ` ${x.name}` : ""}{x.minutes != null ? `・${fmtMin(x.minutes)}` : ""}
              </div>
              <div className="lvb">
                <span className="lvq">
                  {xs ? (
                    <>{KIND_LABEL[k0]}：{xs.slice(0, 3).map((q, i) => {
                      const mm = byId.get(q.id);
                      return (
                        <span key={q.id}>{i ? "・" : ""}{mm
                          ? <a href={`/giin/${mm.id}/`} onClick={(e) => { e.preventDefault(); onPick(mm); }}>{mm.name}</a>
                          : q.name}</span>
                      );
                    })}{xs.length > 3 ? <span className="dim"> ほか{xs.length - 3}名</span> : null}
                    {groups.length > 1 && <span className="dim">　{groups.slice(1).map(([k, ys]) => `${KIND_LABEL[k]}${ys.length}名`).join("・")}</span>}</>
                  ) : <span className="dim">{x.headline ? "委員長の発言のみ" : "議員の発言はありません"}</span>}
                </span>
                {x.url && <a className="lvv" href={x.url} target="_blank" rel="noreferrer">{ICON.play}中継映像を見る ↗</a>}
              </div>
            </li>
          );
        })}
      </ul>
      <a href="/shingi/" className="hbtn" onClick={(e) => { e.preventDefault(); onAll(); }}>直近1か月の速報へ <span aria-hidden="true">›</span></a>
    </section>
  );
}

// 当選回数が同じ議員どうしで、質疑の発言が多い議員（上位5名）
function EcBox({ active, period, base, onPick, onFind }) {
  const TABS = [["当選1回", (n) => n === 1], ["2回", (n) => n === 2], ["3〜4回", (n) => n === 3 || n === 4], ["5回以上", (n) => n >= 5]];
  const [tab, setTab] = useState(0);
  const rows = active.filter((m) => !m.govSide && TABS[tab][1](m.electionCount))
    .sort((a, b) => b.questionCount - a.questionCount).slice(0, 5);
  const max = Math.max(1, ...rows.map((m) => m.questionCount));
  return (
    <section className="hbox">
      <div className="hbh"><h2 className="hbt">質疑の発言が多い議員</h2></div>
      <p className="hbsub">当選回数が同じ議員どうしで比べた上位5名（{fmtSpan(period)}の集計、衆参あわせて・答弁側を除く）</p>
      <div className="ectabs" role="tablist" aria-label="当選回数">
        {TABS.map(([l], i) => (
          <button key={l} type="button" role="tab" aria-selected={tab === i} className={tab === i ? "on" : ""} onClick={() => setTab(i)}>{l}</button>
        ))}
      </div>
      <ol className="ecl">
        {rows.map((m, i) => (
          <li key={m.id}>
            <a href={`${base}/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onPick(m); }}>
              <span className="ecn">{String(i + 1).padStart(2, "0")}</span>
              <span className="ecm">
                <span className="ect"><b>{m.name}</b><PartyChip g={partyOf(m)} /><span className="ecv"><b>{num(m.questionCount)}</b> 件</span></span>
                <span className="ecbar"><span style={{ width: `${(m.questionCount / max) * 100}%` }} /></span>
              </span>
            </a>
          </li>
        ))}
      </ol>
      <a href="#list" className="hbtn" onClick={(e) => { e.preventDefault(); onFind(); }}>議員一覧を見る <span aria-hidden="true">›</span></a>
      <p className="hnote">※ 発言件数は、議員の活動全体を評価するものではありません。</p>
    </section>
  );
}

// ───────── Wikipediaの閲覧数 ─────────
// 世の中の関心の大きさの目安（人気や評価ではない）。Wikimedia Pageviews API（ボットを除く閲覧）
const POPULAR = data.popular || null;
const CHUMOKU = data.chumoku || null;   // 今週の注目議員（scripts/attention.mjs）
const ATT_NOTE = "閲覧数がふだん（その日より前の30日の中央値）の4倍以上かつ1,500回以上になった日が続く期間を「閲覧数が増えた時期」としています。出来事は、その期間（前日から）にあった報道の要約・参議院本会議の議案・国会での発言から自動で選んだもので、閲覧数が増えた理由を断定するものではありません。";
const dayOf = (from, i) => { const t = new Date(`${from}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + i); return t.toISOString().slice(0, 10); };
// 出来事の一覧（議員ページ・今週の注目議員で共用）
const EV_LABEL = { report: "報道", vote: "本会議", kokkai: "国会" };
function EventList({ events }) {
  if (!events || !events.length) return <p className="note top0">この時期の出来事は、まだ見つかっていません。</p>;
  return (
    <ul className="evlist">
      {events.map((e, i) => (
        <li key={i}>
          <span className={`evtag ev-${e.type}`}>{EV_LABEL[e.type]}</span>
          <time className="mono">{shortMD(e.date)}</time>
          <span className="evtext">{e.text}
            {e.src ? e.src.map((s, j) => <a key={j} className="evsrc" href={s.url} target="_blank" rel="noreferrer nofollow">{s.name} ↗</a>)
              : e.url ? <a className="evsrc" href={e.url} target="_blank" rel="noreferrer">{e.type === "vote" ? "投票結果" : "中継映像"} ↗</a> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}
const PV_NOTE = "Wikipedia日本語版の記事の閲覧数（Wikimediaの公開統計、ボットを除く）による、関心の大きさの目安です。人気や評価を示すものではありません。";

// Googleニュースの検索（議員名＋期間）。当サイトはニュースを取得・転載せず、検索結果を新しいタブで開くだけ
const newsUrl = (name, from, until) => {
  const next = new Date(`${until}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);   // before: は終わりを含まない
  const q = `"${name.replace(/\s/g, "")}" after:${from} before:${next.toISOString().slice(0, 10)}`;
  return `https://news.google.com/search?${new URLSearchParams({ q, hl: "ja", gl: "JP", ceid: "JP:ja" })}`;
};
const shortMD = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

// Xの検索（議員名、期間つきも可）。当サイトは投稿を取得・転載せず、X の検索画面を新しいタブで開くだけ。閲覧にはXへのログインが必要
// 条件の既定はフルネーム（続けた形と空白入り）。同姓同名などで上書きした条件があればそれを使う（pipeline/x_queries.json → x.web）
const xQuery = (name) => {
  const p = name.split(/\s+/).filter(Boolean);
  return p.length > 1 ? `"${p.join("")}" OR "${p.join(" ")}"` : `"${p.join("")}"`;
};
const xUrl = (q, from, until) => {
  let qq = q;
  if (from && until) {
    const next = new Date(`${until}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);   // until: は終わりを含まない
    qq = `(${q}) since:${from} until:${next.toISOString().slice(0, 10)}`;
  }
  return `https://x.com/search?${new URLSearchParams({ q: qq, f: "live", src: "typed_query" })}`;
};
const X_NOTE = "X（旧Twitter）で、議員のフルネームを含む投稿の数です（リポストを除く。姓だけ・愛称・肩書きでの言及は数えません）。投稿の中身や賛否は見ておらず、同じ名前の別人を含むことがあります。費用の都合で、Wikipediaの閲覧数の急上昇に入った議員と、閲覧数が急に増えた時期（山）があった議員だけ、その時点の直近7日を取得しています。";

const RISE_NOTE = `${PV_NOTE} 名前の横の新聞のアイコンで同じ期間のニュース（Googleニュース）を、Xのアイコンで同じ期間のXの投稿（Xの検索。閲覧にはログインが必要）を探せます。${X_NOTE}`;

function PopularBox({ byId, onPick, onChumoku }) {
  // 急上昇を先に出す（該当者がいない日は「よく見られている」から）。tab: 1=急上昇、0=よく見られている
  const [ti, setTi] = useState(() => (POPULAR && POPULAR.rising.length ? 0 : 1));
  const H = POPULAR && POPULAR.hist;
  const last = H ? H.days.length - 1 : 0;
  const [di, setDi] = useState(last);          // 表示する日（推移の何日目か。既定は最新）
  const [view, setView] = useState("list");     // list=順位表 / trend=順位の推移
  if (!POPULAR) return null;
  const TABS = [["急上昇", POPULAR.rising], ["よく見られている", POPULAR.top]];
  const tab = ti === 0 ? 1 : 0;
  const key = tab ? "rising" : "top";
  const isLatest = !H || di === last;
  const until = H ? H.days[di] : POPULAR.until;
  // 最新の日は国会の動き・Xの件数つき。過去の日は推移データ（ID・値）から作る
  const src = isLatest ? TABS[ti][1] : H[key][di].map(([id, v]) => (tab ? { id, ratio: v } : { id, v7: v }));
  const rows = src.map((r) => ({ ...r, m: byId.get(r.id) })).filter((r) => r.m);
  const max = Math.max(1, ...rows.map((r) => (tab ? r.ratio : r.v7)));
  // 前日の順位（前日比の表示用）
  const prev = H && di > 0 ? new Map(H[key][di - 1].map(([id], i) => [id, i + 1])) : null;
  const move = (id, rank) => {
    if (!prev) return null;
    const p0 = prev.get(id);
    if (!p0) return { c: "new", t: "NEW", l: "前日は圏外" };
    if (p0 === rank) return { c: "same", t: "→", l: "前日と同じ順位" };
    return p0 > rank ? { c: "up", t: `↑${p0 - rank}`, l: `前日${p0}位から上昇` } : { c: "down", t: `↓${rank - p0}`, l: `前日${p0}位から下降` };
  };
  // 集計期間（よく見られている＝7日間、急上昇＝直近3日）
  const back = (n) => { const t = new Date(`${until}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10); };
  const md = (d) => d.slice(5).replace("-", ".");
  const span = `${fmtDot(back(tab ? 2 : 6))}〜${md(until)}`;
  const span0 = (n) => back(n);   // ニュース検索の開始日（急上昇＝直近3日）
  const dayLabel = (d) => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;
  const sd = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  // 急上昇の行に、マウスを重ねると出す補足（国会での動き・Xの件数）
  const extra = (r) => [
    r.events && `国会：${r.events.map((e) => `${shortMD(e.date)} ${e.meeting}で${KIND_LABEL[e.kind] || "発言"}`).join("、")}`,
    r.x && `X：直近7日で名前を含む投稿 ${num(r.x.n)}件`,
    r.wadai && `話題（${shortMD(r.wadai.date)}）：${r.wadai.text}`,
    !r.wadai && r.reason && `この時期の出来事（${shortMD(r.reason.date)}）：${r.reason.text}`,
  ].filter(Boolean).join("\n");
  return (
    <section className="hbox pvbox">
      <div className="hbh">
        <h2 className="hbt">いま注目されている議員</h2>
        {H && (
          <span className="pvview" role="group" aria-label="表示">
            <button type="button" aria-pressed={view === "list"} className={view === "list" ? "on" : ""} onClick={() => setView("list")}
              aria-label="順位" title="順位">
              <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M4 5h12M4 10h12M4 15h12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
            </button>
            <button type="button" aria-pressed={view === "trend"} className={view === "trend" ? "on" : ""} onClick={() => setView("trend")}
              aria-label="推移（直近14日の順位）" title="推移（直近14日の順位）">
              <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M3 15l4-5 3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          </span>
        )}
      </div>
      <div className="pvctl">
        <div className="ectabs" role="tablist" aria-label="並べ方">
          {TABS.map(([l], i) => (
            <button key={l} type="button" role="tab" aria-selected={ti === i} className={ti === i ? "on" : ""} onClick={() => setTi(i)}>{l}</button>
          ))}
        </div>
        {H && (
          <span className="pvday">
            <button type="button" disabled={di === 0} onClick={() => setDi(di - 1)} aria-label="前の日" title="前の日">◀</button>
            <span aria-live="polite" title={`${dayLabel(until)}時点${isLatest ? "（最新）" : ""}`}>{sd(until)}</span>
            <button type="button" disabled={isLatest} onClick={() => setDi(di + 1)} aria-label="次の日" title="次の日">▶</button>
          </span>
        )}
      </div>
      <p className="hbsub pvcap">
        {tab ? `${span}の閲覧数 ÷ 前30日の平均` : `${span}（7日間）の閲覧数`}
        <Info text={tab ? RISE_NOTE : PV_NOTE} />
      </p>
      {view === "trend" && H ? (
        <PvTrend H={H} k={key} di={di} setDi={setDi} byId={byId} onPick={onPick} />
      ) : rows.length === 0 ? (
        <p className="hnote">{isLatest ? "今は目立って閲覧数が増えている議員はいません。" : "この日は目立って閲覧数が増えた議員はいません。"}</p>
      ) : (
        // 5位までの高さで、6位以降は枠の中でスクロール。タブ・日を替えたら先頭に戻る（key）
        <ol key={`${tab}-${di}`} className="ecl compact pscroll pvlist" tabIndex={0} aria-label={`${TABS[ti][0]}の上位${rows.length}名`}>
          {rows.map((r, i) => {
            const mv = move(r.id, i + 1);
            const tip = tab === 1 ? extra(r) : "";
            return (
            <li key={r.id} title={tip || undefined} onClick={(e) => { if (!e.target.closest("a")) onPick(r.m); }}>
              <span className="ecn">{String(i + 1).padStart(2, "0")}</span>
              <Face m={r.m} size={32} className="pvface" />
              <span className="ecm">
                <span className="ect">
                  <span className="pvhead">
                    <a className="pvname" href={`/giin/${r.m.id}/`} onClick={(e) => { e.preventDefault(); onPick(r.m); }}><b>{r.m.name}</b></a>
                    <PartyChip g={partyOf(r.m)} />
                    {mv && <span className={`pvmv ${mv.c}`} title={mv.l} aria-label={mv.l}>{mv.t}</span>}
                  </span>
                  {tab === 1 && (
                    <span className="pvicons">
                      <a className="pvic" href={newsUrl(r.m.name, span0(2), until)} target="_blank" rel="noreferrer"
                        title="ニュースを検索" aria-label={`${r.m.name}の、この期間のニュースを探す（Googleニュース・新しいタブ）`}>
                        <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="2.5" y="3.5" width="12" height="13" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M14.5 7h2.2a.8.8 0 0 1 .8.8v7.2a1.5 1.5 0 0 1-3 0" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M5.5 7h6M5.5 10h6M5.5 13h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
                      </a>
                      <a className="pvic" href={xUrl((r.x && r.x.web) || xQuery(r.m.name), span0(2), until)} target="_blank" rel="noreferrer"
                        title="Xの投稿を検索" aria-label={`${r.m.name}の、この期間のXの投稿を探す（Xの検索・新しいタブ）`}>
                        <svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><path d="M3 3h3.6l3.6 5 4.1-5H16l-5 6.1L16.8 17h-3.6l-3.9-5.4L4.8 17H3l5.5-6.6z" fill="currentColor" /></svg>
                      </a>
                    </span>
                  )}
                  <span className="ecv">{tab ? <><b>{r.ratio}</b> 倍</> : <><b>{num(r.v7)}</b> 回</>}</span>
                </span>
                <span className="ecbar"><span style={{ width: `${((tab ? r.ratio : r.v7) / max) * 100}%` }} /></span>
              </span>
            </li>
            );
          })}
        </ol>
      )}
      <p className="hnote">
        {view === "trend"
          ? <>※ 数字は各日の順位（上位10位まで）。日付を押すとその日の順位表に切り替わります。</>
          : "※ 閲覧数による目安で、評価ではありません。"}
      </p>
      {CHUMOKU && CHUMOKU.weeks.length > 0 && (
        <a href={`/chumoku/${CHUMOKU.weeks[0].week}/`} className="hbtn" onClick={(e) => { e.preventDefault(); onChumoku(CHUMOKU.weeks[0].week); }}>
          今週の注目議員と、その時期の出来事 <span aria-hidden="true">›</span>
        </a>
      )}
    </section>
  );
}

// 注目の議員：順位の推移（行＝選んだ日の上位10名、列＝日付、セル＝その日の順位）
// 色は順位の高さを表す単色の濃淡（1位が最も濃い）。数字も入れるので色だけには頼らない
function PvTrend({ H, k, di, setDi, byId, onPick }) {
  const n = H.days.length;
  const ranks = H[k].map((list) => new Map(list.map(([id], i) => [id, i + 1])));
  const ids = H[k][di].map(([id]) => id).filter((id) => byId.get(id));
  const shade = (r) => `color-mix(in srgb, var(--accent) ${Math.round(100 - (r - 1) * 8)}%, #fff)`;   // 1位100%〜10位28%
  const head = (d) => String(Number(d.slice(8, 10)));   // 日だけ（月は上の「○月○日時点」とセルの説明で分かる）
  if (!ids.length) return <p className="hnote">この日は目立って閲覧数が増えた議員はいません。</p>;
  return (
    <div className="pvtrend pscroll" tabIndex={0} role="table" aria-label="順位の推移" style={{ "--n": n }}>
      <div className="pvtr pvth" role="row">
        <span role="columnheader" className="pvtn">議員</span>
        {H.days.map((d, i) => (
          <button key={d} type="button" role="columnheader" className={`pvtd${i === di ? " sel" : ""}`} onClick={() => setDi(i)}
            title={`${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日の順位表を見る`}>{head(d)}</button>
        ))}
      </div>
      {ids.map((id) => {
        const m = byId.get(id);
        return (
          <div key={id} className="pvtr" role="row">
            <a role="rowheader" className="pvtn" href={`/giin/${id}/`} onClick={(e) => { e.preventDefault(); onPick(m); }}>{m.name}</a>
            {H.days.map((d, i) => {
              const r = ranks[i].get(id);
              return (
                <span key={d} role="cell" className={`pvtc${i === di ? " sel" : ""}${r ? "" : " out"}`}
                  style={r ? { background: shade(r), color: r <= 5 ? "#fff" : "var(--ink)" } : undefined}
                  title={`${m.name}　${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}：${r ? `${r}位` : "圏外"}`}>{r || ""}</span>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

// 議員ページ：日別の閲覧数（棒グラフ）
function PvSection({ pv, name, spikes, onLink }) {
  const d = pv.d || [];
  const sp = spikes || [];
  const inSpike = (i) => { const k = dayOf(pv.from, i); return sp.some((s) => k >= s.from && k <= s.until); };
  const max = Math.max(1, ...d);
  const W = 600, H = 120, bw = W / Math.max(d.length, 1);
  const v7 = d.slice(-7).reduce((a, b) => a + b, 0);
  const date = (i) => {
    const t = new Date(`${pv.from}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + i);
    return `${t.getUTCMonth() + 1}/${t.getUTCDate()}`;
  };
  const peak = d.indexOf(max);
  return (
    <section className="sec" id="sec-pv">
      <h2>Wikipediaの閲覧数</h2>
      <p className="lead readblock">直近7日で<b>{num(v7)}回</b>閲覧されています（{fmtDate(pv.from)}〜{fmtDate(pv.until)}の日別）。</p>
      <div className="pvchart">
        <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label="日別の閲覧数">
          {d.map((v, i) => (
            <rect key={i} x={i * bw + 1} y={H - (v / max) * H} width={Math.max(bw - 2, 1)} height={(v / max) * H}
              fill={inSpike(i) ? "#c8743a" : i >= d.length - 7 ? "var(--accent)" : "#b9d6d3"}><title>{date(i)}：{num(v)}回{inSpike(i) ? "（閲覧数が増えた時期）" : ""}</title></rect>
          ))}
          <text x="0" y={H + 14} fontSize="11" fill="var(--muted)">{date(0)}</text>
          <text x={W} y={H + 14} fontSize="11" fill="var(--muted)" textAnchor="end">{date(d.length - 1)}</text>
          {max > 0 && <text x={Math.min(Math.max(peak * bw + bw / 2, 30), W - 30)} y="11" fontSize="11" fill="var(--muted)" textAnchor="middle">最大 {num(max)}</text>}
        </svg>
      </div>
      {sp.length > 0 && (
        <div className="spikes">
          <h3>閲覧数が増えた時期<Info text={ATT_NOTE} /></h3>
          {sp.map((s) => (
            <div key={s.from} className="spike">
              <p className="spikehead">
                <b>{s.from === s.until ? fmtJDate(s.from) : fmtJSpan(s.from, s.until)}</b>
                <span className="dim">　最大 {shortMD(s.peak)} {num(s.views)}回（ふだんの{s.ratio}倍）</span>
              </p>
              <EventList events={s.events} />
            </div>
          ))}
        </div>
      )}
      <p className="note readblock">
        {PV_NOTE}
        閲覧数が増えた時期の出来事は、
        <a href={newsUrl(name, (() => { const t = new Date(`${pv.until}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - 6); return t.toISOString().slice(0, 10); })(), pv.until)}
          target="_blank" rel="noreferrer">直近7日のニュース（Googleニュース）↗</a>
        で探せます。
      </p>
    </section>
  );
}

// 議員ページ：Xで名前を含む投稿の数（日別、急上昇・閲覧数の山があった時期だけ）
function XSection({ x, name }) {
  const d = x.days || [];
  const max = Math.max(1, ...d.map(([, v]) => v));
  const W = 600, H = 100, bw = W / Math.max(d.length, 1);
  const md = (k) => `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))}`;
  return (
    <section className="sec" id="sec-x">
      <h2>Xでの言及</h2>
      <p className="lead readblock">
        {fmtDate(x.at.slice(0, 10))}に取得した直近7日で、名前を含む投稿は<b>{num(x.n)}件</b>でした。
        <Info text={X_NOTE} />
      </p>
      {d.length > 0 && (
        <div className="pvchart">
          <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label="日別の投稿数">
            {d.map(([k, v], i) => (
              <rect key={k} x={i * bw + 1} y={H - (v / max) * H} width={Math.max(bw - 2, 1)} height={(v / max) * H}
                fill="#8f8fa0"><title>{md(k)}：{num(v)}件</title></rect>
            ))}
            <text x="0" y={H + 14} fontSize="11" fill="var(--muted)">{md(d[0][0])}</text>
            <text x={W} y={H + 14} fontSize="11" fill="var(--muted)" textAnchor="end">{md(d[d.length - 1][0])}</text>
          </svg>
        </div>
      )}
      <p className="note readblock">
        {d.length > 0 && "日別は日本時間で、取得した期間に丸ごと入った日だけを示しています。間の空いた日は未取得です。"}
        投稿そのものは
        <a href={xUrl(x.web || xQuery(name))} target="_blank" rel="noreferrer">Xの検索（最新順）↗</a>
        で見られます（Xへのログインが必要です）。
      </p>
    </section>
  );
}

// 「データの見方」「このサイトについて」
function HelpDialog({ tab, setTab, rosterAsOf }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!tab) return;
    const onKey = (e) => { if (e.key === "Escape") setTab(null); };
    document.addEventListener("keydown", onKey);
    if (ref.current) ref.current.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [tab]);
  if (!tab) return null;
  return (
    <div className="hdback" onClick={() => setTab(null)}>
      <div className="hdlg" role="dialog" aria-modal="true" aria-label={tab === "data" ? "データの見方" : "このサイトについて"}
        tabIndex={-1} ref={ref} onClick={(e) => e.stopPropagation()}>
        <div className="hdtabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "data"} className={tab === "data" ? "on" : ""} onClick={() => setTab("data")}>データの見方</button>
          <button type="button" role="tab" aria-selected={tab === "about"} className={tab === "about" ? "on" : ""} onClick={() => setTab("about")}>このサイトについて</button>
          <button type="button" className="hdclose" aria-label="閉じる" onClick={() => setTab(null)}>×</button>
        </div>
        {tab === "data" ? (
          <dl className="hddl">
            <dt>質疑の発言</dt><dd>{TIP_Q}</dd>
            <dt>同当選回数内（当選回数が同じ議員の中で）</dt><dd>{TIP_C}</dd>
            <dt>会派内</dt><dd>{TIP_P} 質疑の時間は会派ごとに配分されるため、あわせてご覧ください。</dd>
            <dt>質問主意書</dt><dd>{TIP_S} 委員会で質疑に立つ機会が少ない議員の活動も表れます。</dd>
            <dt>答弁・議事進行</dt><dd>大臣・副大臣・政務官などとしての答弁と、委員長など議事を進める発言は、質疑の発言には含めていません。</dd>
            <dt>会議録の集計と審議速報</dt><dd>集計は国会会議録（国立国会図書館）の公開分によります。会議録は公開まで時間がかかるため、直近の会議は衆議院・参議院のインターネット審議中継の発言者一覧による速報で示しています。速報は正式な記録ではありません。速報での発言の種類（質疑・趣旨説明・討論など）は、議題と参議院の「会議の経過」から確かめられたものだけに付け、確かめられないものは「発言」としています。</dd>
          <dt>閲覧数が増えた時期と今週の注目議員</dt>
          <dd>Wikipediaの閲覧数がふだん（その日より前の30日の中央値）の4倍以上かつ1,500回以上になった日が続く期間を「閲覧数が増えた時期」とし、その期間にあった報道の要約・参議院本会議の議案・国会での発言を自動で並べています。閲覧数が増えた理由を断定するものではありません。週ごとのまとめは「今週の注目議員」で見られます。</dd>
          <dt>最近の話題（報道から）</dt>
          <dd>新聞社・通信社・放送局・公的機関の報道や発表をもとに、議員ごとの話題を国会ウォッチが自動で1〜2文に要約し、出典へのリンクを付けています。記事の見出しや本文は載せていません。Wikipediaの閲覧数が急に増えた議員を中心に、毎日調べています。</dd>
            <dt>会派・選挙区</dt><dd>最新の期間は{rosterAsOf ? `${fmtJDate(rosterAsOf)}時点の` : ""}議員名簿によります。過去の期間の会派は、会議録に記録された当時の会派（期間内の最後の発言時）です。選挙区は議員名簿によります。小選挙区の区域は公職選挙法 別表第一によります。</dd>
          </dl>
        ) : (
          <div className="hdabout">
            <p>国会ウォッチは、国会議員が国会でどれだけ質疑をしているかを、当選回数の近い議員どうし・同じ会派の議員どうしで比べられるようにしたデータベースです。公開されている記録を整理したもので、特定の議員・政党を評価するものではありません。</p>
            <p className="hdh">出典</p>
            <ul>
              <li>国会会議録検索システム（国立国会図書館）</li>
              <li>衆議院・参議院の議員一覧、インターネット審議中継</li>
              <li>公職選挙法 別表第一（e-Gov法令検索）</li>
              <li>Wikipedia日本語版・Wikidata（経歴の事実項目のみ）</li>
              <li>X API（急上昇や閲覧数の山があった議員について、名前を含む投稿の件数のみ。投稿の本文は取得・掲載していません）</li>
            </ul>
            <p className="hdh">ご注意</p>
            <p>集計の方法によって数値は変わります。誤りや古い情報を含むことがあります。正式な内容は各出典でご確認ください。</p>
          </div>
        )}
      </div>
    </div>
  );
}

// 期間の切替（横並びのボタン）。isAvail が false の期間は押せない
const PERIOD_NOTE = "2026年2月の衆議院選挙で顔ぶれが変わったため、期間をまたいだ比較はしていません。数値・順位は選んだ期間の中だけで計算しています。";
function PeriodTabs({ periods, latest, period, asOf, onPeriod, isAvail }) {
  return (
    <div className="ptabs" role="tablist" aria-label="集計期間">
      {periods.map((p) => {
        const on = asOf ? p === latest : p === period;
        const ok = !isAvail || isAvail(p);
        return (
          <button key={p.label} type="button" role="tab" aria-selected={on} disabled={!ok} aria-disabled={!ok}
            className={`ptab ${on ? "on" : ""}`} onClick={() => { if (ok && !on) onPeriod(p); }}>
            {periodShort(p)}
          </button>
        );
      })}
    </div>
  );
}

/* ───────── 一覧 ───────── *//* ───────── 一覧 ───────── */

// 五十音から探す（議員一覧の下）。全員の名前をリンクで置く。
// スマホの一覧は先頭の30名だけを描くため、残りの議員へのリンクがページに無かった（検索エンジンは「さらに表示」を押さない）。
// 選んでいない行も hidden にするだけで、リンクはページの中に残しておく
function NameIndex({ members, base, onPick }) {
  const rows = useMemo(() => kanaRows(members, yomiOf), [members]);
  // あ行だけで169名いて縦に長いので、スマホは閉じた状態から始める。選んでいる行をもう一度押すと閉じる
  const narrow = useNarrow();
  const [k, setK] = useState(null);
  const cur = k == null ? (narrow ? -1 : 0) : k;
  return (
    <section className="sec nmidx" id="names">
      <h2>五十音から探す</h2>
      <div className="ectabs" role="tablist" aria-label="名前の行">
        {rows.map(([l], i) => (
          <button key={l} type="button" role="tab" id={`nmt-${i}`} aria-controls={`nmp-${i}`} aria-selected={cur === i}
            className={cur === i ? "on" : ""} onClick={() => setK(cur === i ? -1 : i)}>{l}</button>
        ))}
      </div>
      {cur < 0 && <p className="note nmn">行を選ぶと、その行の議員の名前を読みの順に表示します。</p>}
      {rows.map(([l, xs], i) => (
        <div key={l} role="tabpanel" id={`nmp-${i}`} aria-labelledby={`nmt-${i}`} hidden={cur !== i}>
          <p className="note nmn">{l}の議員 {num(xs.length)}名（読みの順）</p>
          <ul className="nmlist">
            {xs.map((m) => <li key={m.id}><a href={`${base}/giin/${m.id}/`} onClick={linkTo(() => onPick(m))}>{m.name}</a></li>)}
          </ul>
        </div>
      ))}
    </section>
  );
}

function ListView({ period, meta, base, rows, sort, toggle, setSort, groups, filters, setFilters, dq, onSearch, onReset, onPick,
  periods, latest, asOf, onPeriod, asOfList, onAsOf, asPage, searchBox }) {
  const narrow = useNarrow();
  const [wide, setWide] = useState(false);       // 詳細な列も出す
  // 詳細な列でも、その列で並べ替えている間は出す（並び順の根拠が見えるように）
  const COLS = colsOf(period).filter((c) => !c.merged && (wide || !c.extra || c.key === sort.key));
  const qmax = Math.max(1, ...rows.map((r) => r.questionCount || 0));   // 発言数の棒の基準（表示中の議員の最大）
  const kuwari = useKuwari(!!dq);
  const area = useMemo(() => {
    const k = normQ(dq);
    const d = parseDistrictQ(k);
    // 「神奈川3区」のように選挙区を直接指定したときは地域パネルを出さない（一覧にその議員が出る）
    return d && d.no != null ? null : areaOf(d ? d.pref : k, kuwari);
  }, [dq, kuwari]);
  // 一覧が地名から割り出した選挙区の議員になっているか（議員名に当てはまる人がいないとき）
  const byArea = !!area && !area.byPref && !period.members.some((m) => nameMatches(m, normQ(dq)));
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
      <section className="sec listsec">
        <div className="listhead">
          {(() => {
            const t = byArea ? `${dq.trim()}の選挙区の議員` : asPage ? "国会議員一覧" : "議員一覧";
            const c = <>{t} <span className="cpill">{num(rows.length)}名</span></>;
            return asPage ? <h1 className="lph1">{c}</h1> : <h2>{c}</h2>;
          })()}
          <div className="listctl">
            {periods.length > 1 && (
              <div className="lcgrp">
                <span className="lclabel">期間</span>
                <PeriodTabs periods={periods} latest={latest} period={period} asOf={asOf} onPeriod={onPeriod} />
                <Info label="期間の説明" text={PERIOD_NOTE} />
              </div>
            )}
            {(asOfList.length > 0 || asOf) && (
              <div className="lcgrp">
                <label className="lclabel" htmlFor="rosterSel">議員名簿</label>
                <select id="rosterSel" className="lcsel" value={asOf || ""} onChange={(e) => onAsOf(e.target.value || null)}>
                  <option value="">最新{data.meta.rosterAsOf ? `（${fmtDate(data.meta.rosterAsOf)}）` : ""}</option>
                  {asOfList.map((a) => <option key={a.asOf} value={a.asOf}>{fmtDate(a.asOf)}時点</option>)}
                  {asOf && !asOfList.some((a) => a.asOf === asOf) && <option value={asOf}>{fmtDate(asOf)}時点</option>}
                </select>
                <Info label="議員名簿の説明" text="どの時点の議員名簿で一覧を表示するかを選びます。過去の時点を選ぶと、その時点で在職していた議員と、当時の会派・順位で表示します。" />
              </div>
            )}
          </div>
          {false && (
            <label className="qsel">並び順
              <select value={`${sort.key}:${sort.dir}`}
                onChange={(e) => { const [key, dir] = e.target.value.split(":"); setSort({ key, dir }); }}>
                <option value="questionCount:desc">発言の多い順</option>
                <option value="cohortPercentile:desc">当選回数が同じ議員の中で上位の順</option>
                <option value="electionCount:desc">当選回数の多い順</option>
                <option value="name:asc">名前順</option>
              </select>
            </label>
          )}
        </div>
        {searchBox && <div className="lpsearch">{searchBox}</div>}
        <div className="lfilters" role="group" aria-label="一覧の絞り込み">
          <div className="lfseg" role="group" aria-label="院">
            {[["all", "すべて"], ["衆", "衆議院"], ["参", "参議院"]].map(([k, l]) => (
              <button key={k} type="button" className={filters.house === k ? "on" : ""} aria-pressed={filters.house === k}
                onClick={() => setFilters({ ...filters, house: k })}>{l}</button>
            ))}
          </div>
          <label className="lfsel"><span>会派</span>
            <select value={filters.group} onChange={(e) => setFilters({ ...filters, group: e.target.value })}>
              {groups.map((g) => <option key={g} value={g}>{g === "all" ? "すべて" : g}</option>)}
            </select>
          </label>
          <label className="lfsel"><span>当選回数</span>
            <select value={filters.ec || "all"} onChange={(e) => setFilters({ ...filters, ec: e.target.value })}>
              <option value="all">すべて</option>
              <option value="1">1回</option>
              <option value="2">2回</option>
              <option value="3-4">3〜4回</option>
              <option value="5+">5回以上</option>
            </select>
          </label>
          <label className="chk">
            <input type="checkbox" checked={filters.onlyActive}
              onChange={(e) => setFilters({ ...filters, onlyActive: e.target.checked })} />
            発言のあった議員のみ
          </label>
          <label className="lfsel lfsort"><span>並び順</span>
            <select value={`${sort.key}:${sort.dir}`}
              onChange={(e) => { const [key, dir] = e.target.value.split(":"); setSort({ key, dir }); }}>
              <option value="questionCount:desc">質疑の発言が多い順</option>
              <option value="cohortPercentile:desc">同当選回数内で上位の順</option>
              <option value="partyPercentile:desc">会派内で上位の順</option>
              <option value="electionCount:desc">当選回数の多い順</option>
              {period.hasShuisho && <option value="shitsumonCount:desc">質問主意書の多い順</option>}
              <option value="party:asc">会派順</option>
              <option value="name:asc">名前順</option>
              {!["questionCount:desc", "cohortPercentile:desc", "partyPercentile:desc", "electionCount:desc", "shitsumonCount:desc", "party:asc", "name:asc"].includes(`${sort.key}:${sort.dir}`) &&
                <option value={`${sort.key}:${sort.dir}`}>（見出しで並べ替え中）</option>}
            </select>
          </label>
          {dq && (
            <span className="filtered">
              「{dq}」で絞り込み中
              <button onClick={() => onSearch("")}>解除</button>
            </span>
          )}
          {(dq || filters.house !== "all" || filters.group !== "all" || (filters.ec && filters.ec !== "all") || filters.onlyActive) && (
            <button type="button" className="lfreset" onClick={onReset}>条件をすべて解除</button>
          )}
        </div>

        {area && <AreaPanel area={area} members={period.members} onPick={onPick} onSearch={onSearch}
          setFilters={setFilters} filters={filters} base={base} />}
        {rows.length === 0 && area ? <p className="note">条件に当てはまる議員はいません。上の選挙区から議員を選べます。</p>
        : rows.length === 0 ? <EmptyHelp dq={dq} onSearch={onSearch} onReset={onReset} kuwari={kuwari} />
        : narrow ? <MemberCards rows={rows} base={base} onPick={onPick} /> : <>
        <div className="tabletools">
          <span className="hint">見出しを押すと並べ替え／ⓘで項目の説明</span>
          <label className="chk">
            <input type="checkbox" checked={wide} onChange={(e) => setWide(e.target.checked)} />
            詳細な列も表示（会議数・答弁・議事進行）
          </label>
        </div>
        <p className="hint">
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
                    <th key={c.key}
                      aria-sort={sort.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                      className={`${c.band ? "b" : c.num ? "n" : ""} ${sort.key === c.key ? "sorted" : ""} ${c.key === "name" ? "fix" : ""}`}>
                      <span className="thin">
                        <button type="button" className="sortbtn" onClick={() => toggle(c.key, c.num)}>
                          {c.label}<span className="arrow" aria-hidden="true">{sort.key === c.key ? (sort.dir === "asc" ? "▲" : "▼") : ""}</span>
                        </button>
                        {c.tip && <Info text={c.tip} label={`${c.label}の説明`} />}
                      </span>
                    </th>
                  ))}
                  <th className="pad" />
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.id} onClick={() => onPick(m)}>
                    {COLS.map((c) => {
                      switch (c.key) {
                        case "name": return (
                          <td key="name" className="fix nm">
                            <Face m={m} size={34} className="nmface" />
                            {/* 行全体のクリックに加え、実リンクにしておく（キーボード操作・別タブ・クローラ用） */}
                            <a href={`${base}/giin/${m.id}/`}
                              onClick={(e) => {
                                if (e.metaKey || e.ctrlKey || e.shiftKey) { e.stopPropagation(); return; }
                                e.preventDefault();
                              }}>{m.name}</a>
                            <div className="nmsub">
                              <PartyChip g={partyOf(m)} />
                              <span>{m.house}・{m.district}{/\d$/.test(m.district) ? "区" : ""}・当選{m.electionCount}回</span>
                            </div>
                          </td>
                        );
                        case "questionCount": return (
                          <td key={c.key} className="n strong qcell">
                            <span className="qbarw" aria-hidden="true"><span className="qbar" style={{ width: `${(m.questionCount / qmax) * 100}%` }} /></span>
                            {num(m.questionCount)}
                          </td>
                        );
                        case "cohortPercentile": return <td key={c.key} className="b"><BandCell p={m.cohortPercentile} gov={m.govSide} /></td>;
                        case "partyPercentile": return <td key={c.key} className="b"><BandCell p={m.partyPercentile} word="会派" gov={m.govSide} /></td>;
                        default: return <td key={c.key} className="n">{num(m[c.key])}</td>;
                      }
                    })}
                    <td className="pad">›</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className={`fade ${more ? "on" : ""}`} />
        </div>
        </>}
        <details className="explain">
          <summary>表の見方</summary>
          <p className="note">
            「質疑の発言」は、質問・再質問など発言1つを1件と数えた数です。1回の質疑で10件を超えることも多く、
            質問に立った回数とは異なります。
            「同当選回数内」は院と当選回数が同じ議員（初当選の時期ではありません）の中で、「会派内」は院と会派が同じ議員の中で、
            質疑の発言数の位置を5段階の帯で表したものです（順位ベースのため一部の突出した議員に影響されません）。
            対象が5人に満たない場合は「—」になります。
            質疑の時間は会派ごとに配分され野党に多く割り当てられるため、同当選回数内の位置は与党の議員ほど低く出ます。
            会派の中での位置とあわせてご覧ください。
            {period.govSideCount != null
              ? "大臣・副大臣・政務官などとして答弁に立っている議員は、質疑に立つ機会が無いため比較の対象から外し「答弁側」と表示しています（答弁が5件以上あり、質疑より多い議員を発言記録から判定）。"
              : "この時点のデータでは、大臣など答弁に立つ側の議員も当選回数別の比較に含まれています。"}
            帯がそのまま評価を意味するものではありません。
          </p>
        </details>
      </section>
      {asPage && <NameIndex members={period.members} base={base} onPick={onPick} />}
    </>
  );
}

// トップの「発言数で見る議員」（質疑・当選回数別・答弁・議事進行の上位）
function ChumokuSection({ period, onPick, listHref, onList }) {
  const active = period.members.filter((m) => m.active);
  const base = (listHref || "").replace(/\/giin\/$/, "");
  const topA = active.filter((m) => m.answerCount > 0)
    .sort((a, b) => b.answerCount - a.answerCount).slice(0, 5)
    .map((m) => ({ m, v: m.answerCount }));
  const topQ = [...active].sort((a, b) => b.questionCount - a.questionCount).slice(0, 5)
    .map((m) => ({ m, v: m.questionCount }));
  const topChair = active.filter((m) => m.procedureCount > 0)
    .sort((a, b) => b.procedureCount - a.procedureCount).slice(0, 5)
    .map((m) => ({ m, v: m.procedureCount }));
  // PCは4枚を2×2で並べる。スマホは縦に長くなるので、1枚ずつタブで切り替える
  const narrow = useNarrow();
  const [k, setK] = useState(0);
  const cards = [
    ["質疑", <RankCard key="q" title="質疑の発言が多い議員"
      subtitle="質疑での発言数。1回の質疑で質問・再質問を重ねるため、質問に立った回数よりも多くなります"
      rows={topQ} onPick={onPick} base={base} render={(r) => num(r.m.questionCount)} />],
    ["当選回数別", <EcCard key="ec" active={active} onPick={onPick} base={base} />],
    topA.length > 0 && ["答弁", <RankCard key="a" title="答弁が多い議員（政府側）"
      subtitle="大臣・副大臣・政務官などとしての答弁。質疑の比較には含めていません"
      rows={topA} onPick={onPick} base={base} render={(r) => num(r.m.answerCount)} />],
    topChair.length > 0 && ["議事進行", <RankCard key="c" title="議事進行が多い議員"
      subtitle="委員長など議事を進める発言。質疑には含めていません"
      rows={topChair} onPick={onPick} base={base} render={(r) => num(r.m.procedureCount)} />],
  ].filter(Boolean);
  return (
    <>
      <section className="sec listsec chumoku homechumoku">
        <div className="listhead"><h2 className="hbt">発言数で見る議員</h2><span className="hcsub">{fmtSpan(period)}の会議録から集計</span></div>
        {narrow && (
          <div className="ectabs" role="tablist" aria-label="発言の種類">
            {cards.map(([l], i) => (
              <button key={l} type="button" role="tab" aria-selected={k === i} className={k === i ? "on" : ""} onClick={() => setK(i)}>{l}</button>
            ))}
          </div>
        )}
        <div className="cards">{narrow ? (cards[k] || cards[0])[1] : cards.map(([, c]) => c)}</div>
      </section>
      <div className="homecta">
        <a href={listHref} className="hbtn" onClick={(e) => { e.preventDefault(); onList(); }}>議員一覧を見る（{num(period.members.length)}名） <span aria-hidden="true">›</span></a>
      </div>
    </>
  );
}

/* ───────── 詳細 ───────── */

// 質疑・答弁に立った全会議の一覧（split_data.mjs → public/sittings/{期間}/{議員ID}.json）
function AllSittings({ m, period, cbase, onCommittee }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(null);
  const [ym, setYm] = useState("all");
  const [cm, setCm] = useState("all");
  const [n, setN] = useState(30);
  useEffect(() => {
    if (!open || rows) return;
    let alive = true;
    fetch(`/sittings/${period.label}/${encodeURIComponent(m.id)}.json`)
      .then((r) => (r.ok ? r.json() : [])).catch(() => [])
      .then((d) => { if (alive) setRows(Array.isArray(d) ? d : []); });
    return () => { alive = false; };
  }, [open, m.id, period.label]);
  useEffect(() => { setOpen(false); setRows(null); setYm("all"); setCm("all"); setN(30); }, [m.id, period.label]);
  if (!open) {
    return (
      <button type="button" className="more" onClick={() => setOpen(true)}>
        この期間のすべての会議を見る（{m.sitCount}回）
      </button>
    );
  }
  if (!rows) return <p className="note">読み込み中…</p>;
  const months = [...new Set(rows.map((r) => r.d.slice(0, 7)))];
  const coms = [];
  rows.forEach((r) => { if (!coms.some((c) => c.cid === r.cid)) coms.push({ cid: r.cid, label: `${r.h === m.house ? "" : `${houseName(r.h)} `}${r.n}` }); });
  const xs = rows.filter((r) => (ym === "all" || r.d.startsWith(ym)) && (cm === "all" || r.cid === cm));
  return (
    <div className="allsits">
      <div className="asfilter">
        <label className="qsel">年月
          <select value={ym} onChange={(e) => { setYm(e.target.value); setN(30); }}>
            <option value="all">すべて</option>
            {months.map((x) => <option key={x} value={x}>{x.replace("-", "年")}月</option>)}
          </select>
        </label>
        <label className="qsel">委員会・会議
          <select value={cm} onChange={(e) => { setCm(e.target.value); setN(30); }}>
            <option value="all">すべて</option>
            {coms.map((c) => <option key={c.cid} value={c.cid}>{c.label}</option>)}
          </select>
        </label>
        <span className="count">{xs.length}件</span>
      </div>
      <ul className="aslist">
        {xs.slice(0, n).map((r, i) => (
          <li key={i} className="asrow">
            <span className="asdate mono">{fmtDate(r.d)}</span>
            <span className="asmeet">
              {r.h !== m.house && <span className="htag">{r.h}</span>}{" "}
              <a href={`${cbase}/kaigi/${r.cid}/`} onClick={(e) => { e.preventDefault(); onCommittee(r.cid); }}>{r.n}</a>
              {r.i && <span className="dim"> {r.i}</span>}
            </span>
            <span className="askind">{r.k === "q" ? `質疑の発言 ${r.c}件` : "答弁"}</span>
            {r.u && <a className="aslink" href={r.u} target="_blank" rel="noreferrer">会議録 ↗</a>}
          </li>
        ))}
      </ul>
      {xs.length > n && <button type="button" className="more" onClick={() => setN(n + 50)}>さらに表示（残り{xs.length - n}件）</button>}
      <p className="note">国会会議録に記録された会議のうち、この議員が質疑または答弁に立ったものです。発言の全文は「会議録」から読めます。</p>
    </div>
  );
}


// 質問主意書の一覧（public/shuisho/{議員ID}.json）。戻り値: null=読み込み中 / []=無し
function useShuisho(m, on) {
  const [list, setList] = useState(on ? null : []);
  useEffect(() => {
    if (!on) { setList([]); return; }
    setList(null);
    let alive = true;
    fetch(`/shuisho/${encodeURIComponent(m.id)}.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => { if (alive) setList(Array.isArray(d) ? d : []); })
      .catch(() => { if (alive) setList([]); });
    return () => { alive = false; };
  }, [m.id, on]);
  return list;
}

const SHUISHO_MAX = 10;
function ShuishoSection({ m, period, list }) {
  const [all, setAll] = useState(false);
  const ses = ((data.meta.shuisho || {}).sessions) || {};
  const inP = new Set(period.shuishoSessions || []);
  const rows = (list || []).filter((x) => inP.has(x.s));
  const answered = rows.filter((x) => x.a).length;
  const shown = all ? rows : rows.slice(0, SHUISHO_MAX);
  const groups = [];
  for (const x of shown) {
    if (!groups.length || groups[groups.length - 1].s !== x.s) groups.push({ s: x.s, items: [] });
    groups[groups.length - 1].items.push(x);
  }
  const span = (s) => {
    const v = ses[String(s)] || {};
    return v.from ? `${fmtDate(v.from)}〜${v.until ? fmtDate(v.until).slice(5) : "会期中"}` : "";
  };
  // 数えている国会の回と期間（「この期間」がどこまでかを件数に添える）
  const sesList = [...(period.shuishoSessions || [])].sort((a, b) => a - b);
  const s0 = sesList[0], s1 = sesList[sesList.length - 1];
  const v0 = ses[String(s0)] || {}, v1 = ses[String(s1)] || {};
  const scope = !sesList.length ? "この期間"
    : `第${s0}${s1 !== s0 ? `〜${s1}` : ""}回国会（${v1.until ? fmtJSpan(v0.from, v1.until) : `${fmtJDate(v0.from)}〜会期中`}）`;
  return (
    <section className="sec" id="sec-shuisho">
      <h2>質問主意書</h2>
      {list === null ? <p className="note">読み込み中…</p> : !m.shitsumonCount ? (
        <p className="lead readblock">{scope}に提出した質問主意書はありません。</p>
      ) : (
        <>
          <p className="lead readblock">{scope}に<b>{num(m.shitsumonCount)}件</b>の質問主意書を提出しています（うち答弁書が出ているもの {num(answered)}件）。</p>
          {groups.map((g) => (
            <div key={g.s} className="shg">
              <h3 className="shgh">第{g.s}回国会<span className="dim">{span(g.s)}</span></h3>
              <ul className="shl">
                {g.items.map((x) => (
                  <li key={`${x.h}${x.s}-${x.n}`}>
                    <a href={x.u} target="_blank" rel="noreferrer">{x.t}</a>
                    <span className="shm">{x.h}議院 第{x.n}号・{x.a ? "答弁書あり" : "答弁書なし"}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {rows.length > SHUISHO_MAX && (
            <button type="button" className="more" onClick={() => setAll(!all)}>
              {all ? "最初の10件だけ表示" : `すべて表示（${num(rows.length)}件）`}
            </button>
          )}
        </>
      )}
      <p className="note">
        質問主意書は、議員が内閣に文書で質問する制度で、内閣は答弁書で答えます。件名と答弁書の有無は衆議院・参議院の一覧によります
        （{fmtDate(((data.meta.shuisho || {}).collectedAt || "").slice(0, 10))}時点）。件名から各院の公式ページを開けます。
      </p>
    </section>
  );
}

// 修飾キーつきのクリック（別タブ・別ウィンドウで開く）はブラウザに任せ、ふつうのクリックは画面の中で移る
const linkTo = (f) => (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  f();
};

// 当選回数が同じ議員の比較の1行。本人の行はリンクにしない
function PeerRow({ self, href, onPick, children }) {
  return self
    ? <div className="peer self">{children}</div>
    : <a className="peer" href={href} onClick={linkTo(onPick)}>{children}</a>;
}

/* ───────── 関連する議員（議員ページのいちばん下） ─────────
   同じ地域・会派・当選回数の議員へのリンク。発言の多い順に選ぶと上位の議員ばかりになるので、
   名前の五十音順に並べて本人の次の人から順に出す（どの議員もほぼ同じ回数ずつ紹介される）。
   検索エンジンは描画後のページを読むので、議員どうしのつながりを画面にも出しておく */
const REL_N = 12;
const YOMI = new Map(data.periods[0].members.map((m) => [m.id, m.yomi || ""]));
const yomiOf = (m) => m.yomi || YOMI.get(m.id) || "";   // 古い時点アーカイブの名簿には読みが無い
function relatedGroups(m, members) {
  const seen = new Set([m.id]);
  const pick = (list) => {
    const xs = [...list.filter((x) => x.id !== m.id), m].sort(byYomi(yomiOf));
    const i = xs.findIndex((x) => x.id === m.id);
    const ys = [...xs.slice(i + 1), ...xs.slice(0, i)].filter((x) => !seen.has(x.id)).slice(0, REL_N);
    ys.forEach((x) => seen.add(x.id));
    return ys;
  };
  const out = [];
  const g = partyOf(m);
  const house = `${m.house}議院`;
  // 地域：小選挙区と参院の選挙区は同じ都道府県、比例は同じブロック（参院の比例は全国）
  const prefs = (m.house === "衆" && m.districtType === "小選挙区" ? [String(m.district).replace(/\d+$/, "")]
    : m.house === "参" && m.districtType === "選挙区" ? String(m.district).split("・") : []).map(prefByName).filter(Boolean);
  if (prefs.length) {
    const xs = new Map(prefs.flatMap((p) => { const r = membersOfPref(members, p.name); return [...r.smd, ...r.san]; }).map((x) => [x.id, x]));
    out.push({ key: "area", title: `${prefs.map((p) => prefLong(p.name)).join("・")}の議員`, list: pick([...xs.values()]), kens: prefs });
  } else if (m.house === "衆") {
    out.push({ key: "area", title: `比例代表 ${m.district}ブロックの議員`, list: pick(members.filter((x) => x.house === "衆" && x.districtType !== "小選挙区" && x.district === m.district)) });
  } else {
    out.push({ key: "area", title: "参議院 比例代表の議員", list: pick(members.filter((x) => x.house === "参" && x.districtType === "比例")) });
  }
  // 会派：同じ院の議員。人数の少ない会派は衆参をあわせる。無所属は会派ではないので出さない
  if (g !== "無所属") {
    const same = members.filter((x) => partyOf(x) === g);
    const inHouse = same.filter((x) => x.house === m.house);
    const few = inHouse.length <= 6 && same.length > inHouse.length;
    out.push({ key: "party", title: `同じ会派（${g}${few ? "" : `・${house}`}）の議員`, list: pick(few ? same : inHouse), noChip: true });
  }
  if (m.electionCount != null) {
    out.push({ key: "cohort", title: `当選回数が同じ議員（${house}・${m.electionCount}回）`, list: pick(members.filter((x) => x.house === m.house && x.electionCount === m.electionCount)) });
  }
  return out.filter((x) => x.list.length > 0);
}
function RelatedMembers({ m, period, past, archived, base, onPick }) {
  // 過去の期間で発言の記録が無い議員のページは検索に出していないので、過去の期間では外す
  const groups = useMemo(() => relatedGroups(m, period.members.filter((x) => !past || x.active)), [m, period, past]);
  if (!groups.length) return null;
  return (
    <section className="sec" id="sec-rel">
      <h2>関連する議員</h2>
      {groups.map((x) => (
        <div key={x.key} className="relg">
          <h3 className="relh">{x.title}
            {!archived && (x.kens || []).map((p) => <a key={p.slug} className="kenlink" href={`/ken/${p.slug}/`}>{prefLong(p.name)}の国会議員をまとめて見る</a>)}
          </h3>
          <div className="rellist">
            {x.list.map((y) => (
              <a key={y.id} href={`${base}/giin/${y.id}/`} onClick={linkTo(() => onPick(y))}>{!x.noChip && <PartyChip g={partyOf(y)} />}{y.name}</a>
            ))}
          </div>
        </div>
      ))}
      <p className="note">名前の五十音順で{m.name}議員の次に来る人から、それぞれ{REL_N}名まで載せています。</p>
    </section>
  );
}

function DetailView({ m, period, archived, onPick, onLatest, cbase, onCommittee, listHref, onList, periods, latest, asOf, onPeriod, onKiji, onTopic, onCredits, onLink }) {
  const [allMeets, setAllMeets] = useState(false);
  const [allPeers, setAllPeers] = useState(false);
  const mbase = listHref.replace(/\/giin\/$/, "");   // 議員ページどうしのリンクの接頭辞（時点アーカイブの中ではその時点のページへ）
  const exGov = period.govSideCount != null ? "（答弁側を除く）" : "";
  const cohort = period.cohorts.find((c) => c.house === m.house && c.electionCount === m.electionCount);
  const peers = period.members
    .filter((x) => x.active && !x.govSide && x.house === m.house && x.electionCount === m.electionCount)
    .sort((a, b) => b.questionCount - a.questionCount || a.name.localeCompare(b.name, "ja"));
  // 同じ件数は同じ順位
  const peerRank = (p) => 1 + peers.filter((x) => x.questionCount > p.questionCount).length;
  const peerTied = (p) => peers.filter((x) => x.questionCount === p.questionCount).length > 1;
  const ex = useExcerpts(m, period, archived);
  const exLoading = ex === null;
  const terms = (ex && ex.terms) || [];
  const [kwReq, setKwReq] = useState(null);   // 「よく取り上げる言葉」から発言検索を動かす
  const pr = useProfile(m);
  const hasCareer = !!(pr && pr.wiki);
  const kuwari = useKuwari(m.house === "衆" && m.districtType === "小選挙区");
  const dinfo = districtInfo(m, kuwari);
  const live = useLive(m);
  const hasLive = !!(live && live.length);
  const shuisho = useShuisho(m, !!period.hasShuisho && m.shitsumonCount > 0);
  // 衆議院議員は、参議院議員だった間の賛否がこの期間にあるときだけ出す
  const showVotes = !!period.hasVotes && (m.house === "参" || m.voteCount > 0);
  const votes = useVotes(m, showVotes);
  const inLatest = data.periods[0].members.some((x) => x.id === m.id);
  const speakerKeys = [m.name, m.realName].filter(Boolean).map(nameKeyOf).join(" ");
  const sittings = sittingsOf(ex);
  const showSpeeches = !archived && ((!!m.hasExcerpts && (exLoading || sittings.length > 0)) || m.sitCount > 0);
  const series = m.govSide ? m.answerMonthly : m.monthly;
  const hasMonthly = series && Object.keys(series).length > 0;
  const hasMeets = m.meetings.length > 0 || m.committees.length > 0;
  const hasWadai = !archived && !!(pr && pr.wadai && pr.wadai.length);
  const sonogo = !archived && period === latest ? SONOGO[m.id] : null;
  const shobun = !archived && period === latest ? SHOBUN[m.id] : null;
  // 最新の期間に発言の記録が無い議員は、直前の期間の発言をまとめて出す
  const prevP = !archived && period === latest && !m.active
    ? periods.find((p) => p !== period && p.members.some((x) => x.id === m.id && x.active)) : null;
  const prevM = prevP ? prevP.members.find((x) => x.id === m.id) : null;
  const navItems = [
    { id: "sec-prev", label: prevP ? `${periodShort(prevP)}の発言` : "", show: !!prevM },
    { id: "sec-wadai", label: "最近の話題", show: hasWadai },
    { id: "sec-sonogo", label: "過去の発言とその後", show: !!sonogo },
    { id: "sec-cohort", label: "当選回数別の比較", show: true },
    { id: "sec-monthly", label: "月別の推移", show: hasMonthly },
    { id: "sec-meetings", label: "委員会・会議", show: hasMeets },
    { id: "sec-terms", label: "よく取り上げる言葉", show: terms.length > 0 },
    { id: "sec-live", label: "最近の質疑・答弁", show: hasLive },
    { id: "sec-speeches", label: "質疑の記録", show: showSpeeches },
    { id: "sec-search", label: "発言を検索", show: !archived },
    { id: "sec-shuisho", label: "質問主意書", show: !!period.hasShuisho },
    { id: "sec-votes", label: "本会議の賛否", show: showVotes },
    { id: "sec-career", label: "経歴・選挙歴", show: hasCareer },
    { id: "sec-shobun", label: "過去の処分・辞職など", show: !!shobun },
    { id: "sec-pv", label: "閲覧数", show: !!(pr && pr.pv) },
    { id: "sec-x", label: "Xでの言及", show: !!(pr && pr.x) },
  ].filter((x) => x.show);
  const peerMax = Math.max(...peers.map((x) => x.questionCount), 1);
  const houseFull = `${m.house}議院`;
  const cr = !m.govSide && m.cohortPercentile != null ? (peers.some((x) => x.id === m.id) ? peerRank(m) : cohortRankOf(m)) : null;
  const crTie = cr != null && peerTied(m);
  const crTxt = cr == null ? "" : `${crTie ? "同率" : ""}${cr}`;
  // 会派内の順位も、同じ件数の議員がいれば「同率」と書く
  const prTie = m.partyRank != null && period.members.filter((x) => x.active && !x.govSide && x.house === m.house
    && partyOf(x) === partyOf(m) && x.questionCount === m.questionCount).length > 1;
  const prTxt = m.partyRank == null ? "" : `${prTie ? "同率" : ""}${m.partyRank}`;
  const top = cr ? Math.max(1, Math.round((cr / m.cohortSize) * 100)) : null;

  // 同期の一覧は、上位3名と本人の前後2名だけ。間は「⋮」で省く
  const myIdx = peers.findIndex((x) => x.id === m.id);
  const keep = new Set([0, 1, 2]);
  for (let k = myIdx - 2; k <= myIdx + 2; k++) if (k >= 0 && k < peers.length) keep.add(k);
  const idxs = allPeers ? peers.map((_, i) => i) : [...keep].filter((i) => i < peers.length).sort((a, b) => a - b);

  const kpis = m.govSide ? [
    ["答弁", m.answerCount, "件", "政府の役職として"],
    ["質疑の発言", m.questionCount, "件", null],
    ["議事進行", m.procedureCount, "件", null],
  ] : [
    ["質疑の発言", m.questionCount, "件", m.cohortMedian != null ? `同じ当選回数の中央値 ${num(m.cohortMedian)}件` : null],
    cr ? [`当選回数が同じ議員（${m.house}・${m.electionCount}回）での順位`, crTxt, `位 / ${m.cohortSize}名`, cr === 1 ? (crTie ? "同率で最多" : "最多") : `上位${top}%`] : null,
    m.partyRank != null ? [`会派（${partyOf(m)}・${m.house}）での順位`, prTxt, `位 / ${m.partySize}名`, `会派の中央値 ${num(m.partyMedian)}件`] : null,
    m.questionDays != null
      ? ["質疑に立った日", m.questionDays, "日", m.questionSittings != null ? `会議${num(m.questionSittings)}回・${num(m.questionChars)}字` : null]
      : ["質疑の文字数", m.questionChars, "字", null],
  ].filter(Boolean);

  return (
    <div className="detail">
      <nav className="crumb" aria-label="現在地">
        <a href={listHref} onClick={(e) => { e.preventDefault(); onList(); }}>議員一覧</a> › {m.name}
      </nav>

      <section className="pcard">
        <div className="pctop">
          <PhotoFigure m={m} pr={pr} onCredits={onCredits} />
          <div className="pcmain">
            <h1 className="pname1">{m.name}</h1>
            {m.realName && <span className="dim">（本名：{m.realName}）</span>}
            <div className="pmeta">
              <PartyChip g={partyOf(m)} />
              <span>{m.groupFull || partyOf(m)}</span>
              {m.groupSource === "speech" && (
                <span className="dim" title="会議録に記録された、この期間の最後の発言時の会派です">
                  （当時{m.partyNow ? `・現在は${m.partyNow}` : ""}）</span>
              )}
              <span className="sep">｜</span>
              <span>{houseFull}・{dinfo.label}</span>
              <span className="sep">｜</span>
              <span>当選{m.electionCount}回{m.firstElected ? `（初当選${m.firstElected}年）` : ""}</span>
              {hasCareer && ageOf(pr.birthDate) != null && <><span className="sep">｜</span><span>{ageOf(pr.birthDate)}歳</span></>}
              {m.govSide && <span className="govtag">答弁側</span>}
              {m.post && <span className="govtag">{houseFull}{m.post}</span>}
            </div>
            {m.groupHistory && (
              <p className="parea"><span className="pareal">この期間の会派</span>
                {m.groupHistory.map((g, i) => `${g.groupFull}（${shortMD(g.from)}〜${shortMD(g.until)}）`).join(" → ")}
                <Info label="会派の移り変わりの説明" text="会議録に記録された、発言時の会派です。日付はその会派で発言した最初と最後の日で、会派に入った日・離れた日ではありません。" />
              </p>
            )}
            {dinfo.area && dinfo.area !== "全国" && (
              <p className="parea"><span className="pareal">選挙区の区域</span>{dinfo.area}
                {!archived && (() => {
                  const ps = m.house === "衆" && m.districtType === "小選挙区" ? [String(m.district).replace(/\d+$/, "")]
                    : m.house === "参" && m.districtType === "選挙区" ? String(m.district).split("・") : [];
                  return ps.map(prefByName).filter(Boolean).map((p) => (
                    <a key={p.slug} className="kenlink" href={`/ken/${p.slug}/`}>{prefLong(p.name)}の国会議員</a>
                  ));
                })()}
              </p>
            )}
          </div>
          <div className="plinkcol">
            {m.profileUrl && (
              <a className="plink" href={m.profileUrl} target="_blank" rel="noreferrer">{houseFull}の公式プロフィール ↗</a>
            )}
            <a className="plink" href={xUrl((pr && pr.x && pr.x.web) || xQuery(m.name))} target="_blank" rel="noreferrer"
              title="名前を含むXの投稿を、Xの検索で最新順に表示します（Xへのログインが必要）">Xで名前を検索 ↗</a>
            {!archived && inLatest && (
              <a className="plink" href={`/feed/giin/${m.id}.xml`} target="_blank" rel="noreferrer"
                title="質疑・答弁に立った会議（審議中継の速報・会議録）と質問主意書を、RSSリーダーで受け取れます">更新をRSSで受け取る</a>
            )}
          </div>
        </div>

        {periods.length > 1 && (() => {
          const avail = (p) => p.members.some((x) => x.id === m.id);
          const missing = periods.filter((p) => !avail(p));
          return (
            <div className="pperiod">
              <span className="lclabel">集計期間</span>
              <PeriodTabs periods={periods} latest={latest} period={period} asOf={asOf} onPeriod={onPeriod} isAvail={avail} />
              {missing.length > 0
                ? <span className="ppmiss">{missing.map(periodShort).join("・")}は在職していないため選べません</span>
                : period !== latest && !asOf
                  ? <span className="ppnote ppold">{periodName(period)}の記録を表示中（{period.groupFromSpeech ? "会派は当時、選挙区は最新の名簿" : "会派・選挙区は最新の名簿"}）
                      <button type="button" onClick={() => onPeriod(latest)}>最新の期間に戻る</button></span>
                  : <span className="ppnote">数値・順位は選んだ期間の中で計算しています</span>}
            </div>
          );
        })()}
        {m.govSide ? (
          <p className="psum">
            {periodShort(period)}は政府の役職（大臣・副大臣・政務官など）として<b>答弁{num(m.answerCount)}件</b>。
            質疑に立つ機会が無いため、当選回数別・会派内の比較の対象から外しています。
          </p>
        ) : cr ? (
          <p className="psum">
            {periodShort(period)}の質疑の発言は<b>{num(m.questionCount)}件</b>。
            同じ{houseFull}・当選{m.electionCount}回の議員{m.cohortSize}名{exGov}の中では
            {m.partyRank != null ? <>
              <b>{cr === 1 ? (crTie ? "最も多く（同率）" : "最も多く") : `${crTxt}番目（上位${top}%）`}</b>
              、{m.groupFull || partyOf(m)}（{houseFull}{m.partySize}名）の中では<b>{prTxt}番目</b>です。
            </> : <b>{cr === 1 ? (crTie ? "最も多い（同率）" : "最も多い") : `${crTxt}番目（上位${top}%）`}</b>}{m.partyRank == null && "です。"}
          </p>
        ) : !m.active ? (
          <p className="psum">
            {periodShort(period)}の会議録に{m.name}議員の質疑・答弁・議事進行の発言の記録はありません
            {m.formalCount > 0 ? `（委員長報告や趣旨説明など${num(m.formalCount)}件のみ）` : ""}。
            {period === latest && !archived && "会議録は会議の数週間後に公開されるため直近の発言は含まれません。"}
          </p>
        ) : (
          <p className="psum">{periodShort(period)}の質疑の発言は<b>{num(m.questionCount)}件</b>です。</p>
        )}

        <div className="kpis">
          {kpis.map(([l, v, u, sub]) => (
            <div key={l} className="kpi">
              <div className="kl">{l}</div>
              <div className="kv">{typeof v === "string" ? v : num(v)}<span className="ku"> {u}</span></div>
              {sub && <div className="ks">{sub}</div>}
            </div>
          ))}
        </div>
        <p className="note">
          質疑の発言数は{fmtJSpan(period.dateFrom, untilOf(period))}の会議録から、質問・再質問など発言1つを1件と数えたものです（質問に立った回数ではありません）。
          {!m.govSide && (m.answerCount > 0 || m.procedureCount > 0 || m.formalCount > 0) && ` ほかに答弁${num(m.answerCount)}件・議事進行${num(m.procedureCount)}件${m.formalCount > 0 ? `・委員長報告や趣旨説明など${num(m.formalCount)}件` : ""}があります（質疑には数えていません）。`}
          {m.chairOf.length > 0 && ` この期間、${m.chairOf.slice(0, 3).join("・")}で議事進行役（委員長等）を務めています。`}
        </p>
      </section>

      {!archived && KIJI.some((k) => k.members.includes(m.id)) && (
        <p className="kijistrip">
          <span className="chip">読みもの</span>
          {KIJI.filter((k) => k.members.includes(m.id)).slice(0, 3).map((k) => (
            <a key={k.slug} href={`/kiji/${k.slug}/`} onClick={(e) => { e.preventDefault(); onKiji(k.slug); }}>{k.title}</a>
          ))}
        </p>
      )}

      {!archived && <TopicStrip id={m.id} onOpen={onTopic} />}

      {navItems.length > 1 && <PageNav items={navItems} />}
      <div key={period.label} className="pfade">

      {prevM && <PrevPeriodSection m={prevM} period={prevP} onPeriod={onPeriod} />}
      {hasWadai && <WadaiSection items={pr.wadai} name={m.name} onAll={onLink} />}
      {sonogo && <SonogoSection d={sonogo} />}

      <section className="sec" id="sec-cohort">
        <h2>当選回数が同じ議員との比較</h2>
        {m.govSide ? (
          <p className="note">答弁側のため、当選回数別の比較は表示していません。</p>
        ) : m.cohortPercentile == null ? (
          <p className="note">
            {!m.active
              ? `${periodShort(period)}の会議録に${m.name}議員の発言の記録が見つからないため、比較の対象に含めていません（同じ${houseFull}・当選${m.electionCount}回の議員${exGov}は${cohort ? cohort.size : 0}名）。`
              : m.electionCount == null
                ? "当選回数が名簿に無いため、比較を表示していません。"
                : `${houseFull}・当選${m.electionCount}回の議員${exGov}は${cohort ? cohort.size : 0}名で、5名に満たないため比較を表示していません。`}
          </p>
        ) : (
          <>
            <p className="note top0">
              同じ{houseFull}・当選{m.electionCount}回の議員{peers.length}名{exGov}の質疑の発言数。点1つが議員1名です。
              質疑の時間は会派ごとに配分されるため、会派の中での順位もあわせてご覧ください。
            </p>
            <Dotplot me={m} peers={peers} median={m.cohortMedian} onPick={onPick} />
            <div className="peers">
              {idxs.map((i, j) => {
                const p = peers[i];
                const gap = j > 0 && i - idxs[j - 1] > 1;
                return (
                  <div key={p.id}>
                    {gap && <div className="pgap" aria-hidden="true">⋮</div>}
                    {/* 本人以外の行は実リンク（キーボード操作・別タブ・クローラ用） */}
                    <PeerRow self={p.id === m.id} href={`${mbase}/giin/${p.id}/`} onPick={() => onPick(p)}>
                      <span className="prank" title={peerTied(p) ? `同率${peerRank(p)}位` : undefined}>{peerTied(p) ? "同" : ""}{peerRank(p)}位</span>
                      <span className="pname">{p.name}</span>
                      <PartyChip g={partyOf(p)} />
                      <span className="ptrack">
                        <span className="pfill"
                          style={{ width: `${(p.questionCount / peerMax) * 100}%`, background: p.id === m.id ? "var(--accent)" : rgba(partyOf(p), 0.45) }} />
                      </span>
                      <span className="pval">{num(p.questionCount)}</span>
                    </PeerRow>
                  </div>
                );
              })}
            </div>
            {peers.length > idxs.length && (
              <button className="more" onClick={() => setAllPeers(true)}>{peers.length}名すべてを見る</button>
            )}
          </>
        )}
      </section>

      {(hasMonthly || hasMeets) && (
        <div className="duo">
          {hasMonthly && (
            <section className="sec" id="sec-monthly">
              <h2>月別の推移</h2>
              <Monthly months={monthsOf(period)} series={series} label={m.govSide ? "答弁数" : "質疑の発言数"} />
              <p className="note">{m.govSide ? "答弁" : "質疑の発言"}の数（件）。</p>
            </section>
          )}
          {hasMeets && (
            <section className="sec" id="sec-meetings">
              <h2>委員会・会議</h2>
              {m.meetings.length > 0 && (
                <>
                  <p className="note top0">質疑に立った会議（発言の多い順）</p>
                  <div className="meets">
                    {(allMeets ? m.meetings : m.meetings.slice(0, 6)).map((x) => (
                      <div key={x.cid || x.name} className="meetbar">
                        <div className="mbtop">
                          <span>{x.cid ? (
                            <a href={`${cbase}/kaigi/${x.cid}/`} onClick={(e) => { e.preventDefault(); onCommittee(x.cid); }}>
                              {x.house && x.house !== m.house ? `${houseName(x.house)} ` : ""}{x.name}
                            </a>
                          ) : x.name}</span>
                          <b className="mono">{x.count}件</b>
                        </div>
                        <span className="ptrack"><span className="pfill" style={{ width: `${(x.count / m.meetings[0].count) * 100}%`, background: "var(--accent)" }} /></span>
                      </div>
                    ))}
                  </div>
                  {m.meetings.length > 6 && !allMeets && (
                    <button className="more" onClick={() => setAllMeets(true)}>すべて表示（{m.meetings.length}会議）</button>
                  )}
                </>
              )}
              {m.committees.length > 0 && (
                <>
                  <p className="note">所属</p>
                  <div className="chips">
                    {m.committees.map((c, i) => (
                      <span key={i} className="chip">{c.name}{c.role ? <b>（{c.role}）</b> : null}</span>
                    ))}
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      )}

      {terms.length > 0 && (
        <section className="sec" id="sec-terms">
          <h2>よく取り上げる言葉</h2>
          <p className="note top0 readblock">
            {periodShort(period)}の質疑の発言から、この議員が他の議員に比べてよく使う言葉を計算で取り出しました。数字はその言葉を含む発言の数です。押すとその言葉で発言を検索します。
            <Info text="発言の中の漢字2文字以上・カタカナ3文字以上などの語を数え、多くの議員が使う語（「大臣」「必要」など）は軽く、この議員に特有の語は重く扱う方法（TF-IDF）で並べています。肩書き・数字・議員の名前・会派名は除いています。AIによる要約ではありません。" />
          </p>
          <div className="terms">
            {terms.map(([w, n]) => (
              <button key={w} type="button" className="term" onClick={() => {
                setKwReq({ kw: w, t: Date.now() });
                const el = document.getElementById("sec-search");
                if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 120, behavior: "smooth" });
              }}>{w}<span className="mono">{n}</span></button>
            ))}
          </div>
        </section>
      )}

      {hasLive && <MemberLive rows={live} />}

      {showSpeeches && (
        <section className="sec" id="sec-speeches">
          <h2>質疑の記録</h2>
          {exLoading && <p className="note">読み込み中…</p>}
          <div className="rqs">
            {sittings.map((s, i) => <SittingCard key={i} s={s} />)}
          </div>
          {m.sitCount > 0 && <AllSittings m={m} period={period} cbase={cbase} onCommittee={onCommittee} />}
          <p className="note">
            {ex && ex.recentSittings && ex.recentSittings.length
              ? "選択中の期間内で新しい順に最大8回の会議。1回の会議につき、長い発言から最大2件を抜粋しています。"
              : "選択中の期間内で新しい順に最大10件の発言を、会議ごとにまとめています。"}
            抜粋は発言の冒頭部分（挨拶等を除く約400字まで）で、全文は国会会議録検索システムでご覧いただけます。
          </p>
        </section>
      )}

      {archived && (
        <p className="note">
          時点アーカイブには質疑の抜粋を保存していません。
          <a href={`/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onLatest(); }}>最新版で質疑の記録を見る</a>
        </p>
      )}

      {!archived && (
        <section className="sec" id="sec-search">
          <h2>発言をキーワードで探す</h2>
          <SpeechSearch speakers={speakerKeys} from={period.dateFrom} request={kwReq}
            until={period.dateFrom === data.periods[0].dateFrom ? null : period.dateUntil}
            placeholder="例：物価、子育て、防衛（空白で区切ると両方を含む発言）"
            intro={`${m.name}議員の、選んだ期間（${fmtDate(period.dateFrom)}〜）の国会での発言から、語を含むものを探します。`} />
        </section>
      )}

      {period.hasShuisho && <ShuishoSection m={m} period={period} list={shuisho} />}
      {showVotes && <VotesSection m={m} period={period} rows={votes} />}

      {hasCareer && <CareerSection pr={pr} dinfo={dinfo} houseFull={houseFull} />}
      {shobun && <ShobunSection items={shobun} />}
      {pr && pr.pv && <PvSection pv={pr.pv} name={m.name} spikes={pr.spikes} />}
      {pr && pr.x && <XSection x={pr.x} name={m.name} />}
      <RelatedMembers m={m} period={period} past={!archived && period !== latest} archived={archived} base={mbase} onPick={onPick} />
      </div>
    </div>
  );
}

/* ───────── 会議録のキーワード検索 ─────────
   国会会議録検索システムの検索用API（発言単位）を、利用者のブラウザから検索ボタン1回につき1回だけ呼ぶ。
   当サイトは発言を保存・転載せず、該当箇所の前後だけを表示して会議録の原文へリンクする。
   ブラウザから接続できない場合は、会議録検索システムへの案内を出す。 */
const KOKKAI_API = "https://kokkai.ndl.go.jp/api/speech";
const KOKKAI_MAX = 30;
const nameKeyOf = (s) => String(s || "").normalize("NFKC").replace(/\s+/g, "");
function snippetOf(text, words, len = 120) {
  const t = String(text || "").replace(/\s+/g, " ").replace(/^○\S+\s*/, "");
  const hit = words.map((w) => t.indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const st = Math.max(0, hit - Math.floor(len / 3));
  const body = t.slice(st, st + len);
  return { pre: st > 0 ? "…" : "", body, post: st + len < t.length ? "…" : "" };
}
function Mark({ text, words }) {
  const ws = words.filter(Boolean);
  if (!ws.length) return text;
  const re = new RegExp(`(${ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
  return String(text).split(re).map((x, i) => (ws.includes(x) ? <mark key={i}>{x}</mark> : x));
}
// speakers：発言者名（空白区切りでOR）。from/until：開会日の範囲。memberByKey：氏名（空白なし）→議員
// 検索語はURLの ?kw= に入れ、共有・ブックマークしたURLを開くとその語で検索する（検索は1回だけ）。
// 「次の30件」は startRecord で続きを1回ずつ取得する。
const kwOfUrl = () => (typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("kw") || "").trim().replace(/\s+/g, " "));
function SpeechSearch({ speakers, from, until, memberByKey, base, onPick, placeholder, intro, request }) {
  const [kw, setKw] = useState(kwOfUrl);
  const [st, setSt] = useState(null);   // null / {loading} / {error, kw} / {kw, n, rows, next}
  const fetchPage = (k, start) => {
    const q = new URLSearchParams({ any: k, maximumRecords: String(KOKKAI_MAX), recordPacking: "json" });
    if (start > 1) q.set("startRecord", String(start));
    if (speakers) q.set("speaker", speakers);
    if (from) q.set("from", from);
    if (until) q.set("until", until);
    return fetch(`${KOKKAI_API}?${q}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => ({
        n: Number(d.numberOfRecords) || 0,
        next: Number(d.nextRecordPosition) || null,
        rows: (d.speechRecord || []).map((x) => ({
          id: x.speechID, date: x.date, house: x.nameOfHouse, meeting: x.nameOfMeeting, issue: x.issue,
          speaker: x.speaker, group: x.speakerGroup, pos: x.speakerPosition, speech: x.speech, url: x.speechURL,
        })).sort((a, b) => b.date.localeCompare(a.date)),
      }));
  };
  const search = (k) => {
    setSt({ loading: true, kw: k });
    // 検索語をURLに残す（他の条件やページ内の位置はそのまま）
    try {
      const u = new URL(window.location.href);
      u.searchParams.set("kw", k);
      window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
    } catch { /* 古いブラウザでは保存しない */ }
    fetchPage(k, 1).then((r) => setSt({ kw: k, ...r })).catch(() => setSt({ error: true, kw: k }));
  };
  const run = (e) => {
    e.preventDefault();
    const k = kw.trim().replace(/\s+/g, " ");
    if (!k || (st && (st.loading || st.more))) return;
    search(k);
  };
  const more = () => {
    if (!st || !st.next || st.more) return;
    const cur = st;
    setSt({ ...cur, more: true });
    fetchPage(cur.kw, cur.next)
      .then((r) => setSt({ ...cur, n: r.n, next: r.next, rows: [...cur.rows, ...r.rows.filter((x) => !cur.rows.some((y) => y.id === x.id))] }))
      .catch(() => setSt({ ...cur, moreError: true }));
  };
  // URLに検索語があれば、開いたときに1回だけ検索する
  useEffect(() => { const k = kwOfUrl(); if (k) search(k); }, []);
  // ほかの部品（よく取り上げる言葉）から検索語を受け取ったとき
  useEffect(() => { if (request && request.kw) { setKw(request.kw); search(request.kw); } }, [request]);
  const words = st && st.kw ? st.kw.split(" ") : [];
  return (
    <div className="ssearch">
      {intro && <p className="lead readblock">{intro}</p>}
      <form className="ssform" onSubmit={run}>
        <input className="search" type="search" value={kw} onChange={(e) => setKw(e.target.value)}
          aria-label="発言に含まれる語" placeholder={placeholder || "例：物価 賃上げ（空白で区切ると両方を含む発言）"} />
        <button className="searchbtn" type="submit" disabled={!!(st && st.loading)}>{st && st.loading ? "検索中…" : "会議録を検索"}</button>
      </form>
      {st && st.error && (
        <p className="note readblock">
          会議録検索システムに接続できませんでした。時間をおいて試すか、
          <a href="https://kokkai.ndl.go.jp/" target="_blank" rel="noreferrer">国会会議録検索システム ↗</a>で直接お探しください。
        </p>
      )}
      {st && st.rows && (
        <>
          <p className="note readblock">
            「{st.kw}」を含む発言 {num(st.n)}件{st.n > st.rows.length ? `（新しいものから${num(st.rows.length)}件を表示）` : ""}。
          </p>
          <ul className="sslist">
            {st.rows.map((r) => {
              const sn = snippetOf(r.speech, words);
              const m = memberByKey && memberByKey.get(nameKeyOf(r.speaker));
              return (
                <li key={r.id}>
                  <div className="sshead">
                    <span className="mono">{fmtDate(r.date)}</span>
                    <span>{r.house} {r.meeting}{r.issue ? ` ${r.issue}` : ""}</span>
                    {!speakers && (m
                      ? <a href={`${base}/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onPick(m); }}>{m.name}</a>
                      : <span className="dim">{r.speaker}{r.pos ? `（${r.pos}）` : ""}</span>)}
                  </div>
                  <p className="sstext">{sn.pre}<Mark text={sn.body} words={words} />{sn.post}</p>
                  <a className="sitlink" href={r.url} target="_blank" rel="noreferrer">会議録で全文を読む ↗</a>
                </li>
              );
            })}
          </ul>
          {st.next && st.rows.length < st.n && (
            <button type="button" className="more" onClick={more} disabled={!!st.more}>
              {st.more ? "読み込み中…" : `次の${Math.min(KOKKAI_MAX, st.n - st.rows.length)}件（${num(st.rows.length)} / ${num(st.n)}件を表示中）`}
            </button>
          )}
          {st.moreError && <p className="note">続きを読み込めませんでした。時間をおいてお試しください。</p>}
        </>
      )}
      <p className="note">
        国会会議録検索システム（国立国会図書館）の検索用APIで、検索ボタンを押したとき（「次の30件」は押すたび）に1回だけ検索します。
        検索した語はページのURLに入るので、そのまま共有できます。
        会議録は会議の数週間後に公開されるため、直近の会議は含まれません。表示は発言の一部で、全文は会議録でご覧ください。
      </p>
    </div>
  );
}

/* ───────── 政策テーマ ───────── */
function useThemeData(period, slug, exists) {
  const [d, setD] = useState(null);
  useEffect(() => {
    if (!exists) { setD({}); return; }
    setD(null);
    let alive = true;
    fetch(`/theme-data/${period.label}/${encodeURIComponent(slug)}.json`)
      .then((r) => (r.ok ? r.json() : {}))
      .then((x) => { if (alive) setD(x || {}); })
      .catch(() => { if (alive) setD({}); });
    return () => { alive = false; };
  }, [period.label, slug, exists]);
  return d;
}

function ThemeIndex({ period, base, onOpen, onPick }) {
  const ts = period.themeIndex || [];
  const byId = useMemo(() => new Map(period.members.map((m) => [m.id, m])), [period]);
  const byKey = useMemo(() => {
    const mp = new Map();
    for (const m of data.periods[0].members) { mp.set(nameKeyOf(m.name), m); if (m.realName) mp.set(nameKeyOf(m.realName), m); }
    return mp;
  }, []);
  return (
    <div className="detail">
      <h1 className="ptitle">政策テーマ・キーワードから探す</h1>
      <section className="sec" id="sec-kw">
        <h2>発言をキーワードで探す</h2>
        <SpeechSearch from={period.dateFrom} until={period === data.periods[0] ? null : period.dateUntil}
          memberByKey={byKey} base="" onPick={onPick}
          intro={`集計期間（${fmtDate(period.dateFrom)}〜${period === data.periods[0] ? "" : fmtDate(period.dateUntil)}）の国会会議録から、語を含む発言を探します。`} />
      </section>
      <section className="sec">
        <h2>政策テーマから探す</h2>
        <p className="note readblock top0">{THEME_NOTE}</p>
        {ts.length === 0 ? <p className="note">この期間の会議のデータはまだありません。</p> : (
          <div className="tcards">
            {ts.map((t) => (
              <a key={t.slug} className="tcard" href={`${base}/theme/${t.slug}/`} onClick={(e) => { e.preventDefault(); onOpen(t.slug); }}>
                <b>{t.name}</b>
                <span className="tdesc">{t.desc}</span>
                <span className="tnum mono">会議{num(t.committees.length)}・開催{num(t.sittingCount)}回・質疑した議員{num(t.questionerCount)}名</span>
                {t.top.length > 0 && <span className="ttop">質疑の多い議員：{t.top.map((id) => (byId.get(id) || {}).name).filter(Boolean).join("、")}</span>}
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ThemeView({ period, slug, base, onPick, onIndex, onCommittee }) {
  const info = (period.themeIndex || []).find((x) => x.slug === slug);
  const t = useThemeData(period, slug, !!info);
  const byId = useMemo(() => new Map(period.members.map((m) => [m.id, m])), [period]);
  const [allQ, setAllQ] = useState(false);
  const [allS, setAllS] = useState(false);
  const back = <button className="back" onClick={onIndex}>← テーマの一覧へ</button>;
  if (!info) return <div className="detail">{back}<p className="note">選択中の期間には、このテーマの会議の記録がありません。</p></div>;
  const head = (
    <div className="dhead">
      <h1>{info.name}</h1>
      <span className="chip">{fmtDate(period.dateFrom)}〜{fmtDate(untilOf(period))}</span>
    </div>
  );
  if (!t || !t.slug) return <div className="detail">{back}{head}<p className="note">{t ? "データを読み込めませんでした。" : "読み込み中…"}</p></div>;
  const mlink = (id, name) => {
    const m = byId.get(id);
    return m ? <a href={`${base}/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onPick(m); }}>{m.name}</a> : <span>{name || id}</span>;
  };
  const share = new Map();
  for (const q of t.questioners) { const m = byId.get(q.id); const k = m ? partyOf(m) : "不明"; share.set(k, (share.get(k) || 0) + q.count); }
  const shareList = [...share.entries()].sort((a, b) => b[1] - a[1]);
  const total = shareList.reduce((a, [, v]) => a + v, 0) || 1;
  const qs = allQ ? t.questioners : t.questioners.slice(0, 20);
  const sits = allS ? t.sittings : t.sittings.slice(0, 15);
  return (
    <div className="detail">
      {back}
      {head}
      <p className="lead readblock">{info.desc}</p>
      <div className="stats">
        {[["会議", `${num(info.committees.length)}`], ["開催", `${num(info.sittingCount)}回`],
          ["質疑の発言", `${num(info.questionCount)}件`], ["質疑した議員", `${num(info.questionerCount)}名`]].map(([l, v]) => (
          <div key={l} className="stat"><div className="sl">{l}</div><div className="sv">{v}</div></div>
        ))}
      </div>
      <p className="note readblock">{THEME_NOTE}</p>

      <section className="sec">
        <h2>このテーマの会議</h2>
        <div className="chips">
          {info.committees.map((c) => (
            <a key={c.id} className="chip" href={`${base}/kaigi/${c.id}/`} onClick={(e) => { e.preventDefault(); onCommittee(c.id); }}>{comTitle(c)}</a>
          ))}
        </div>
      </section>

      {shareList.length > 0 && (
        <section className="sec">
          <h2>会派ごとの質疑の発言</h2>
          <div className="sharebar">
            {shareList.map(([k, v]) => <span key={k} title={`${k} ${v}件`} style={{ width: `${(v / total) * 100}%`, background: rgba(k, 0.55) }} />)}
          </div>
          <div className="sharelist">
            {shareList.map(([k, v]) => <span key={k}><i style={{ background: rgba(k, 0.55) }} />{k} <b className="mono">{num(v)}</b>件（{Math.round((v / total) * 100)}%）</span>)}
          </div>
          <p className="note readblock">質疑の時間は会派の議席数などに応じて配分されるため、割合は会派の活発さをそのまま表すものではありません。</p>
        </section>
      )}

      <section className="sec">
        <h2>このテーマで質疑した議員</h2>
        <div className="ctable">
          <div className="crow chead qrow"><span className="n">#</span><span>議員</span><span>会派</span><span className="n">発言</span><span className="n">会議</span></div>
          {qs.map((q, i) => {
            const m = byId.get(q.id);
            return (
              <div key={q.id} className="crow qrow">
                <span className="n mono dim">{i + 1}</span><span>{mlink(q.id)}</span>
                <span className="dim">{m ? `${partyOf(m)}・${m.house}` : ""}</span>
                <span className="n mono">{num(q.count)}</span><span className="n mono">{num(q.sittings)}</span>
              </div>
            );
          })}
        </div>
        {t.questioners.length > 20 && !allQ && <button className="more" onClick={() => setAllQ(true)}>すべて表示（{t.questioners.length}名）</button>}
      </section>

      {t.monthly && Object.keys(t.monthly).length > 0 && (
        <section className="sec">
          <h2>月別の質疑の発言</h2>
          <Monthly months={monthsOf(period)} series={t.monthly} label="質疑の発言数" />
        </section>
      )}

      {t.sittings.length > 0 && (
        <section className="sec">
          <h2>最近の会議と質疑者</h2>
          <div className="sits">
            {sits.map((g, i) => (
              <div key={`${g.cid}-${g.date}-${g.issue}-${i}`} className="sit">
                <div className="sithead">
                  <span className="mono">{fmtDate(g.date)}</span>
                  <a href={`${base}/kaigi/${g.cid}/`} onClick={(e) => { e.preventDefault(); onCommittee(g.cid); }}>{comTitle(g)}</a>
                  {g.issue && <span className="dim">{g.issue}</span>}
                  {g.url && <a className="sitlink" href={g.url} target="_blank" rel="noreferrer">会議録 ↗</a>}
                </div>
                <div className="sitq">質疑：{g.questioners.map((q, k) => (
                  <span key={k} className="sitwho">{q.id ? mlink(q.id, q.name) : q.name}{q.count != null && <span className="dim mono">（{q.count}）</span>}</span>
                ))}</div>
              </div>
            ))}
          </div>
          {t.sittings.length > 15 && !allS && <button className="more" onClick={() => setAllS(true)}>もっと表示（{t.sittings.length}回）</button>}
        </section>
      )}
    </div>
  );
}

/* ───────── 参議院本会議の賛否 ───────── */
function useVotes(m, on) {
  const [rows, setRows] = useState(on ? null : []);
  useEffect(() => {
    if (!on) { setRows([]); return; }
    setRows(null);
    let alive = true;
    fetch(`/votes/${encodeURIComponent(m.id)}.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => { if (alive) setRows(Array.isArray(d) ? d : []); })
      .catch(() => { if (alive) setRows([]); });
    return () => { alive = false; };
  }, [m.id, on]);
  return rows;
}
const VOTE_LABEL = { y: "賛成", n: "反対", x: "投票なし" };
const VOTE_MAX = 12;
function VotesSection({ m, period, rows }) {
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [all, setAll] = useState(false);
  const isNewest = period.dateFrom === data.periods[0].dateFrom;
  const inP = (d) => d >= period.dateFrom && (isNewest || d <= period.dateUntil);
  const list = (rows || []).filter((r) => inP(r.d));
  const cnt = { y: 0, n: 0, x: 0 };
  for (const r of list) cnt[r.v] = (cnt[r.v] || 0) + 1;
  const diffs = list.filter((r) => r.diff);
  // 件数の範囲を明記する。最新の期間は会議録の集計（dateUntil まで）より新しい投票も含む
  const vNew = list.length ? list[0].d : null, vOld = list.length ? list[list.length - 1].d : null;
  const vScope = vOld ? fmtJSpan(vOld, vNew) : `${periodShort(period)}${isNewest ? "以降" : ""}`;
  const beyond = isNewest && vNew && vNew > period.dateUntil;
  const view = onlyDiff ? diffs : list;
  const shown = all ? view : view.slice(0, VOTE_MAX);
  return (
    <section className="sec" id="sec-votes">
      <h2>本会議での賛否（参議院）</h2>
      {m.house === "衆" && <p className="note readblock top0">参議院議員だったときの記録です。</p>}
      {rows === null ? <p className="note">読み込み中…</p> : !list.length ? (
        <p className="lead readblock">{vScope}の本会議の記名投票に、この議員の記録はありません。</p>
      ) : (
        <>
          <p className="lead readblock">
            {vScope}の本会議の記名投票 {num(list.length)}件で、賛成 <b>{num(cnt.y)}</b>・反対 <b>{num(cnt.n)}</b>・投票なし {num(cnt.x)}。
            {diffs.length > 0 ? <>会派の多数と異なる投票が <b>{num(diffs.length)}件</b>あります。</> : "会派の多数と異なる投票はありません。"}
          </p>
          {beyond && (
            <p className="note readblock top0">
              質疑の発言数（会議録の集計）は{fmtJDate(untilOf(period))}の会議までですが、賛否は{fmtJDate(vNew)}の投票まで載せています。
            </p>
          )}
          {diffs.length > 0 && (
            <div className="qfilters">
              <button type="button" className={`qbtn ${!onlyDiff ? "on" : ""}`} aria-pressed={!onlyDiff} onClick={() => setOnlyDiff(false)}>すべて</button>
              <button type="button" className={`qbtn ${onlyDiff ? "on" : ""}`} aria-pressed={onlyDiff} onClick={() => setOnlyDiff(true)}>会派と異なる投票（{diffs.length}）</button>
            </div>
          )}
          <ul className="vlist">
            {shown.map((r) => (
              <li key={r.id} className={r.diff ? "vdiff" : ""}>
                <span className={`vmark v-${r.v}`}>{VOTE_LABEL[r.v]}</span>
                <span className="vbody">
                  <a href={r.u} target="_blank" rel="noreferrer">{r.t || r.id}</a>
                  <span className="vmeta">
                    <span className="mono">{fmtDate(r.d)}</span>
                    ・全体 賛成{r.yes}／反対{r.no}
                    ・{r.g} 賛成{r.gy}／反対{r.gn}
                    {r.diff && <b className="vtag">会派の多数と異なる</b>}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {view.length > VOTE_MAX && (
            <button type="button" className="more" onClick={() => setAll(!all)}>{all ? `最初の${VOTE_MAX}件だけ表示` : `すべて表示（${num(view.length)}件）`}</button>
          )}
        </>
      )}
      <p className="note">
        参議院の本会議の押しボタン式投票の結果（参議院「本会議投票結果」）によります（{fmtDate(((data.meta.votes || {}).collectedAt || "").slice(0, 10))}時点）。
        「投票なし」は議長・欠席などで投票の記録がないものです。「会派の多数と異なる」は、同じ会派の賛成・反対の多い方と逆に投じたもので、
        会派の賛否が同数のとき・会派で1人だけのとき・無所属（各派に属しない議員）は判定していません。会派名は投票時のものです。
        衆議院は起立・異議なしによる採決が多く、議員ごとの賛否が公表されないため掲載していません。
      </p>
    </section>
  );
}

/* ───────── お知らせ（src/news.js） ───────── */
const NEWS_TOP = 3;
function NewsList({ items, onLink }) {
  return (
    <ul className="newslist">
      {items.map((x, i) => (
        <li key={`${x.date}-${i}`}>
          <time className="mono" dateTime={x.date}>{fmtDate(x.date)}</time>
          {x.href
            ? <a href={x.href} onClick={(e) => { e.preventDefault(); onLink(x.href); }}>{x.text}</a>
            : <span>{x.text}</span>}
        </li>
      ))}
    </ul>
  );
}
function HomeNews({ onLink, onAll }) {
  if (!NEWS.length) return null;
  return (
    <section className="homenews" aria-label="お知らせ">
      <div className="hnhead">
        <h2>お知らせ</h2>
        {NEWS.length > NEWS_TOP && <a href="/news/" onClick={(e) => { e.preventDefault(); onAll(); }}>一覧へ</a>}
      </div>
      <NewsList items={NEWS.slice(0, NEWS_TOP)} onLink={onLink} />
    </section>
  );
}
function NewsPage({ onLink }) {
  return (
    <div className="detail">
      <h1 className="ptitle">お知らせ</h1>
      <p className="lead readblock">機能の追加や大きな変更をお知らせします。データは毎日・毎週自動で更新しているため、更新ごとのお知らせはしていません。</p>
      <NewsList items={NEWS} onLink={onLink} />
    </div>
  );
}

/* ───────── 最近の話題（報道から） ───────── */
// pipeline/wadai.py が取り込んだ、Claude の定期タスクによる報道の要約。見出し・本文は載せず、要約と出典へのリンクだけ
const WADAI_NOTE = "新聞社・通信社・放送局などの報道をもとに国会ウォッチが自動で要約しています。内容は各報道でご確認ください。Wikipediaの閲覧数が急に増えた議員を中心に、毎日調べています。";
const newsSearchUrl = (name) => `https://news.google.com/search?${new URLSearchParams({ q: `"${name.replace(/\s/g, "")}"`, hl: "ja", gl: "JP", ceid: "JP:ja" })}`;
function WadaiSection({ items, name, onAll }) {
  return (
    <section className="sec" id="sec-wadai">
      <h2>最近の話題<span className="h2note">（報道から）</span><Info text={WADAI_NOTE} /></h2>
      <ul className="wadai">
        {items.map((x, i) => (
          <li key={i}>
            <time className="mono" dateTime={x.date}>{fmtDate(x.date)}</time>
            <span className="wtext">{x.text}
              <span className="wsrc">{x.sources.map((s, j) => (
                <a key={j} href={s.url} target="_blank" rel="noreferrer nofollow">{s.name} ↗</a>
              ))}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="note">{WADAI_NOTE} <a href={newsSearchUrl(name)} target="_blank" rel="noreferrer">ほかのニュースを探す（Googleニュース）↗</a></p>
      {onAll && <a href="/shinchaku/" className="wdall" onClick={(e) => { e.preventDefault(); onAll("/shinchaku/"); }}>ほかの議員の最近の話題を見る <span aria-hidden="true">›</span></a>}
    </section>
  );
}

// 全議員の最近の話題（split_data.mjs → core.json の shinchaku と public/shinchaku.json）
const SHIN = data.shinchaku && data.shinchaku.top.length ? data.shinchaku : null;
function ShinItem({ x, m, onPick, date, size = 44 }) {
  return (
    <div className="rti">
      <Face m={m} size={size} />
      <div className="rtm">
        <p className="rth">
          <a href={`/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onPick(m); }}><b>{m.name}</b></a>
          <PartyChip g={partyOf(m)} />
          {date && <time className="mono" dateTime={date}>{shortMD(date)}</time>}
        </p>
        {/* 要約は途中で切らない。疑惑への説明や反論が落ちて意味が変わるのを防ぐ */}
        <p className="rtt">{x.t}</p>
        <p className="rts">{x.s.map(([n, u], i) => <a key={i} href={u} target="_blank" rel="noreferrer nofollow">{n} ↗</a>)}</p>
      </div>
    </div>
  );
}
// トップ：新しい順に4件（スマホは3件）。同じ出典の話題は1件だけ
function RecentBox({ byId, onPick, onAll }) {
  if (!SHIN) return null;
  return (
    <section className="hbox rtbox">
      <div className="hbh">
        <h2 className="hbt">最近の話題</h2>
        <span className="hbadge">報道から / {fmtDot(SHIN.at)}</span>
      </div>
      <ul className="rtl">
        {SHIN.top.filter((x) => byId.get(x.id)).map((x) => <li key={x.id}><ShinItem x={x} m={byId.get(x.id)} onPick={onPick} date={x.d} /></li>)}
      </ul>
      <a href="/shinchaku/" className="hbtn" onClick={(e) => { e.preventDefault(); onAll(); }}>最近の話題をすべて見る <span aria-hidden="true">›</span></a>
    </section>
  );
}
// 話題の4つのコーナーを行き来するタブ
function TalkTabs({ on, onLink }) {
  return (
    <nav className="tktabs" aria-label="話題のコーナー">
      {TALK.map(([k, href, l]) => (
        <a key={k} href={href} className={k === on ? "on" : ""} aria-current={k === on ? "page" : undefined}
          onClick={(e) => { e.preventDefault(); onLink(href); }}>{l}</a>
      ))}
    </nav>
  );
}
// /shinchaku/：全議員の話題を新しい順に。同じ出典の話題は、最初の1人の下に畳んで並べる
// 読み込んだデータと表示件数は、ページを離れても覚えておく（議員ページから戻ったときに同じ位置へ戻すため）
const shinKeep = { gs: null, n: 20 };
function ShinchakuView({ byId, onPick, onLink }) {
  const [gs, setGs] = useState(shinKeep.gs);
  const [n, setN] = useState(shinKeep.n);
  const [err, setErr] = useState(false);
  useEffect(() => {
    if (shinKeep.gs) return;
    let alive = true;
    fetch("/shinchaku.json").then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d) => { shinKeep.gs = d; if (alive) setGs(d); }).catch(() => { if (alive) setErr(true); });
    return () => { alive = false; };
  }, []);
  const list = (gs || []).map((g) => ({ ...g, items: g.items.filter((x) => byId.get(x.id)) })).filter((g) => g.items.length);
  const shown = list.slice(0, n);
  const dates = [...new Set(shown.map((g) => g.d))];
  return (
    <div className="detail kiji">
      <TalkTabs on="shin" onLink={onLink} />
      <h1 className="ptitle">最近の話題</h1>
      <p className="lead">報道された議員の動きを新しい順に並べています。毎日夜に更新します。<Info text={WADAI_NOTE} /></p>
      {!gs ? <p className="note">{err ? "話題を読み込めませんでした。時間をおいてお試しください。" : "読み込み中…"}</p> : !list.length ? <p className="note">話題はまだありません。</p> : (
        <>
        {dates.map((d) => (
          <section key={d} className="shday">
            <h2>{fmtMD(d)}</h2>
            <ul className="rtl">
              {shown.filter((g) => g.d === d).map((g) => (
                <li key={g.items[0].id + g.items[0].t}>
                  <ShinItem x={g.items[0]} m={byId.get(g.items[0].id)} onPick={onPick} />
                  {g.items.length > 1 && (
                    <details className="shsame">
                      <summary>同じ出典の話題：{g.items.slice(1).map((x) => byId.get(x.id).name).join("・")}</summary>
                      {g.items.slice(1).map((x) => <ShinItem key={x.id} x={x} m={byId.get(x.id)} onPick={onPick} size={32} />)}
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {list.length > n && <button type="button" className="more" onClick={() => { shinKeep.n = n + 20; setN(n + 20); }}>さらに表示</button>}
        </>
      )}
    </div>
  );
}

/* ───────── 過去の発言とその後 ───────── */
// src/sonogo.js に書いた議員だけ。発言・その後・本人の説明を出典つきで並べる（評価はしない）
function SonogoSection({ d }) {
  return (
    <section className="sec" id="sec-sonogo">
      <h2>過去の発言とその後<span className="h2note">（会議録・報道から）</span><Info text={SONOGO_NOTE} /></h2>
      {d.items.map((x) => (
        <section key={x.title} className="sonogo">
          <h3>{x.title}</h3>
          {SONOGO_PARTS.map(([k, label]) => (
            <div key={k} className={`sgpart sg-${k}`}>
              <h4>{label}</h4>
              <RefList items={x[k]} />
            </div>
          ))}
        </section>
      ))}
      <p className="note">{SONOGO_NOTE}（更新 <time dateTime={d.updated}>{fmtJDate(d.updated)}</time>）</p>
    </section>
  );
}

/* ───────── 過去の処分・辞職など ───────── */
// src/shobun.js に書いた議員だけ。内容・結果・本人や党の説明を出典つきで並べる（評価はしない）
function ShobunSection({ items }) {
  return (
    <section className="sec" id="sec-shobun">
      <h2>過去の処分・辞職など<span className="h2note">（報道・公式記録から）</span><Info text={SHOBUN_NOTE} /></h2>
      {SHOBUN_GROUPS.map(([g, glabel]) => {
        const xs = items.filter((x) => x.g === g);
        return !xs.length ? null : (
          <div key={g} className="sbgroup">
            <h3 className="sbh">{glabel}</h3>
            {g === "b" && <p className="note">{SHOBUN_BNOTE}</p>}
            {xs.map((x) => (
              <section key={x.t} className="sonogo">
                <h4 className="sbt">{x.t}</h4>
                {SHOBUN_PARTS.map(([k, label]) => (
                  <div key={k} className="sgpart">
                    <h5>{label}</h5>
                    {x[k].length ? (
                      <ul className="wadai">
                        {x[k].map((r, i) => (
                          <li key={i}><span className="sbwhen">{r.when}</span><span className="wtext">{r.text}<SrcLinks src={r.src} /></span></li>
                        ))}
                      </ul>
                    ) : <p className="note sbno">{SHOBUN_NOSAY}</p>}
                  </div>
                ))}
              </section>
            ))}
          </div>
        );
      })}
      <p className="note">{SHOBUN_NOTE}（更新 <time dateTime={SHOBUN_UPDATED}>{fmtJDate(SHOBUN_UPDATED)}</time>）</p>
    </section>
  );
}

/* ───────── 今週の注目議員（/chumoku/） ───────── */
// 閲覧数の山（scripts/spikes.mjs）と、その時期の出来事（scripts/attention.mjs）。週ごとの JSON を読み込む
function ChumokuView({ week, byId, onPick, onWeek, onLink }) {
  const [w, setW] = useState(null);
  useEffect(() => {
    if (!week) { setW({}); return; }
    setW(null);
    let alive = true;
    fetch(`/chumoku/${encodeURIComponent(week)}.json`).then((r) => (r.ok ? r.json() : {})).then((d) => { if (alive) setW(d || {}); }).catch(() => { if (alive) setW({}); });
    return () => { alive = false; };
  }, [week]);
  const weeks = (CHUMOKU && CHUMOKU.weeks) || [];
  const i = weeks.findIndex((x) => x.week === week);
  const newer = i > 0 ? weeks[i - 1] : null, older = i >= 0 && i < weeks.length - 1 ? weeks[i + 1] : null;
  const span = week ? fmtJSpan(week, dayOf(week, 6)) : "";
  const isCurrent = CHUMOKU && week && dayOf(week, 6) > CHUMOKU.until;
  return (
    <div className="detail kiji chumoku">
      <TalkTabs on="chumoku" onLink={onLink} />
      <h1 className="ptitle">今週の注目議員</h1>
      <div className="wknav">
        {older ? <a href={`/chumoku/${older.week}/`} onClick={(e) => { e.preventDefault(); onWeek(older.week); }}>◀ 前の週</a> : <span />}
        <b>{span}{isCurrent ? `（${shortMD(CHUMOKU.until)}まで）` : ""}</b>
        {newer ? <a href={`/chumoku/${newer.week}/`} onClick={(e) => { e.preventDefault(); onWeek(newer.week); }}>次の週 ▶</a> : <span />}
      </div>
      <p className="lead">Wikipediaの閲覧数が急に増えた議員と、その時期にあった出来事です。<Info text={`${ATT_NOTE} ${PV_NOTE}`} /></p>
      {!w ? <p className="note">読み込み中…</p>
        : !w.items || !w.items.length ? <p className="note">この週に閲覧数が大きく増えた議員はいません。</p>
        : (
          <ol className="chlist">
            {w.items.map((x, k) => {
              const m = byId.get(x.id);
              return (
                <li key={x.id + x.peak}>
                  <div className="chhead">
                    <span className="chrank mono">{String(k + 1).padStart(2, "0")}</span>
                    {m && <Face m={m} size={36} />}
                    {m ? <a href={`/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onPick(m); }}><b>{m.name}</b></a> : <b>{x.id}</b>}
                    {m && <PartyChip g={partyOf(m)} />}
                    <span className="dim chstat">最大 {shortMD(x.peak)} {num(x.views)}回（ふだんの{x.ratio}倍）</span>
                  </div>
                  <EventList events={x.events} />
                </li>
              );
            })}
          </ol>
        )}
    </div>
  );
}

/* ───────── 話題のまとめ（/wadai/） ───────── */
// src/topics.js の話題ごとに、経過・関係する議員・採決をまとめる。
// 採決の議員ごとの賛否は split_data.mjs が書き出した public/topicvotes/{投票ID}.json を開いたときに読む
const VOTE_WORD = { y: "賛成", n: "反対", x: "投票なし" };
function SrcLinks({ src }) {
  if (!src || !src.length) return null;
  return (
    <span className="wsrc">{src.map((s, j) => (
      <a key={j} href={s.url} target="_blank" rel="noreferrer nofollow">{s.name} ↗</a>
    ))}</span>
  );
}
function RefList({ items }) {
  return (
    <ul className="wadai">
      {items.map((x, i) => (
        <li key={i}>
          <time className="mono" dateTime={x.date}>{fmtDate(x.date)}</time>
          <span className="wtext">{x.text}<SrcLinks src={x.src} /></span>
        </li>
      ))}
    </ul>
  );
}
function TopicVote({ v, byId, onLink }) {
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`/topicvotes/${encodeURIComponent(v.id)}.json`).then((r) => (r.ok ? r.json() : {}))
      .then((x) => { if (alive) setD(x || {}); }).catch(() => { if (alive) setD({}); });
    return () => { alive = false; };
  }, [v.id]);
  if (!d) return <p className="note">投票結果を読み込み中…</p>;
  if (!d.id) return <p className="note">投票結果を読み込めませんでした。</p>;
  const size = (c) => c.y + c.n + c.x;
  const groups = Object.entries(d.groups || {}).sort((a, b) => size(b[1]) - size(a[1]));
  const order = new Map(groups.map(([g], i) => [g, i]));
  // 賛否ごとに、会派の大きい順・名簿の読み順で並べる
  const lists = ["y", "n", "x"].map((mk) => {
    const by = new Map();
    for (const [id, k, g] of d.members) {
      if (k !== mk) continue;
      if (!by.has(g)) by.set(g, []);
      by.get(g).push(byId.get(id) || { id, name: id });
    }
    return [mk, [...by.entries()].sort((a, b) => (order.get(a[0]) ?? 99) - (order.get(b[0]) ?? 99))];
  }).filter(([, gs]) => gs.length);
  return (
    <div className="tvote">
      <p className="tvhead"><b>{v.label}</b><span className="dim">{fmtJDate(d.d)}・参議院本会議</span></p>
      <p className="tvres">
        <span className="chip">{d.yes > d.no ? "可決" : "否決"}</span>
        賛成 <b className="mono">{d.yes}</b>・反対 <b className="mono">{d.no}</b>
        <a href={d.u} target="_blank" rel="noreferrer">参議院の投票結果 ↗</a>
      </p>
      <div className="tablewrap">
        <table className="tvtable">
          <thead><tr><th>会派</th><th>賛成</th><th>反対</th><th>投票なし</th></tr></thead>
          <tbody>
            {groups.map(([g, c]) => (
              <tr key={g}><td>{g}</td><td className="mono">{c.y || "—"}</td><td className="mono">{c.n || "—"}</td><td className="mono">{c.x || "—"}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className="more" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "議員ごとの賛否を閉じる" : "議員ごとの賛否を見る"}
      </button>
      {open && lists.map(([mk, gs]) => (
        <div key={mk} className="tvlist">
          <h4>{VOTE_WORD[mk]}（{gs.reduce((a, [, xs]) => a + xs.length, 0)}名）</h4>
          <dl>
            {gs.map(([g, xs]) => (
              <div key={g}>
                <dt>{g}</dt>
                <dd>{xs.map((m, i) => (
                  <span key={m.id}>{i ? "、" : ""}{m.house
                    ? <a href={`/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onLink(`/giin/${m.id}/`); }}>{m.name}</a>
                    : m.name}</span>
                ))}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
      <p className="note">「投票なし」には議長と、投票しなかった議員が入ります。</p>
    </div>
  );
}
// 国会での審議：審議中継の速報から、法案名などで拾った会議の発言者（public/topicmeetings/{slug}.json）
function TopicMeetings({ slug, onLink }) {
  const [ms, setMs] = useState(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`/topicmeetings/${encodeURIComponent(slug)}.json`).then((r) => (r.ok ? r.json() : []))
      .then((x) => { if (alive) setMs(Array.isArray(x) ? x : []); }).catch(() => { if (alive) setMs([]); });
    return () => { alive = false; };
  }, [slug]);
  if (!ms) return <p className="note">審議の記録を読み込み中…</p>;
  if (!ms.length) return <p className="note">審議中継の記録に、この話題の会議はまだありません。</p>;
  const people = new Set(ms.flatMap((m) => m.q.map(([id]) => id)));
  const rows = all ? ms : ms.slice(-8);
  const names = (xs) => xs.map(([id, n], i) => (
    <span key={id}>{i ? "、" : ""}<a href={`/giin/${id}/`} onClick={(e) => { e.preventDefault(); onLink(`/giin/${id}/`); }}>{n}</a></span>
  ));
  return (
    <>
      <p className="tmsum">{fmtJDate(ms[0].date)}から{fmtJDate(ms[ms.length - 1].date)}までの{ms.length}回の会議で、<b className="mono">{people.size}</b>人の議員が発言しました（答弁・説明を除く）。</p>
      {!all && ms.length > rows.length && (
        <button type="button" className="more" onClick={() => setAll(true)}>前の{ms.length - rows.length}回も見る</button>
      )}
      <ul className="tmeet">
        {rows.map((m, i) => (
          <li key={i}>
            <p className="tmhead">
              <time className="mono" dateTime={m.date}>{fmtDate(m.date)}</time>
              <b>{m.house}議院 {m.name}</b>
              <a href={m.url} target="_blank" rel="noreferrer">審議中継 ↗</a>
            </p>
            {m.q.length > 0 && <p className="tmrow"><span className="dim">{m.mixed ? "発言した議員" : "質疑・討論など"}</span>{names(m.q)}</p>}
            {m.a.length > 0 && <p className="tmrow"><span className="dim">答弁・説明</span>{names(m.a)}</p>}
          </li>
        ))}
      </ul>
      <p className="note">衆参の審議中継の発言者一覧から作っています。質疑と討論、答弁と趣旨説明は区別していません。参議院の委員会は答弁者の一覧がありません。衆議院で答弁者の一覧が無い回は「発言した議員」にまとめて出しています（法案の提出者が含まれることがあります）。本会議では、同じ日のほかの議題で発言した議員が含まれることがあります。</p>
    </>
  );
}
// 世論調査（報道各社）。社ごとに質問や方法が違うので並べるだけにする
function TopicPolls({ items }) {
  return (
    <>
      <ul className="tpolls">
        {items.map((x, i) => (
          <li key={i}>
            <p className="tphead2"><span className="dim">{x.when}</span><b>{x.org}</b></p>
            <p className="tpq">{x.q}</p>
            <p className="tpr">{x.r}<SrcLinks src={x.src} /></p>
          </li>
        ))}
      </ul>
      <p className="note">質問の文言や調査の方法が社ごとに違うため、数字を単純に比べることはできません。</p>
    </>
  );
}
function PartyVotes({ items }) {
  return items.map((v, i) => (
    <div key={i} className="tvote">
      <p className="tvhead"><b>{v.label}</b><span className="dim">{fmtJDate(v.date)}</span></p>
      <p className="tvres"><span className="chip">{v.result}</span></p>
      <dl className="pvote">
        <div><dt>賛成</dt><dd>{v.yes}</dd></div>
        <div><dt>反対</dt><dd>{v.no}</dd></div>
      </dl>
      {v.note && <p className="note">{v.note}</p>}
      <p className="note">会派ごとの賛否は報道によります<SrcLinks src={v.src} /></p>
    </div>
  ));
}
function TopicView({ slug, byId, onLink, onIndex }) {
  const t = TOPICS.find((x) => x.slug === slug);
  if (!t) {
    return (
      <div className="detail kiji">
        <p className="note">話題が見つかりません。</p>
        <p><a href="/wadai/" onClick={(e) => { e.preventDefault(); onIndex(); }}>話題のまとめの一覧へ</a></p>
      </div>
    );
  }
  const roles = ROLE_ORDER.map((r) => [r, t.people.filter((x) => x.role === r)]).filter(([, xs]) => xs.length);
  return (
    <article className="detail kiji topic">
      <p className="kcrumb"><a href="/wadai/" onClick={(e) => { e.preventDefault(); onIndex(); }}>話題のまとめ</a></p>
      <h1 className="ptitle">{t.title}</h1>
      <p className="kdate"><span className="chip">{t.kind}</span> <time dateTime={t.date}>{fmtJDate(t.date)}</time>〜（更新 <time dateTime={t.updated}>{fmtJDate(t.updated)}</time>）</p>
      <div className="kbody">
        {t.status && <p className="tstatus"><span className="chip">いまの状況</span>{t.status}</p>}
        {t.lead.map((x, i) => <p key={i}>{x}</p>)}
        <h2>経過</h2>
        <RefList items={t.events} />
        {(t.match || []).length > 0 && <h2>国会での審議</h2>}
        {(t.match || []).length > 0 && <TopicMeetings slug={t.slug} onLink={onLink} />}
        <h2>関係する議員</h2>
        {roles.map(([r, xs]) => (
          <section key={r} className="trole">
            <h3>{r}<span className="dim">（{xs.length}名）</span></h3>
            <ul className="tpeople">
              {xs.map((x) => {
                const m = byId.get(x.id);
                return (
                  <li key={x.id}>
                    <div className="tphead">
                      {m ? <a href={`/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onLink(`/giin/${m.id}/`); }}><b>{m.name}</b></a> : <b>{x.id}</b>}
                      {m && <PartyChip g={partyOf(m)} />}
                      {m && <span className="dim">{m.house}議院</span>}
                    </div>
                    <RefList items={x.refs} />
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {((t.votes || []).length > 0 || (t.partyVotes || []).length > 0) && <h2>採決</h2>}
        {(t.partyVotes || []).length > 0 && <PartyVotes items={t.partyVotes} />}
        {(t.votes || []).map((v) => <TopicVote key={v.id} v={v} byId={byId} onLink={onLink} />)}
        {(t.polls || []).length > 0 && <h2>世論調査</h2>}
        {(t.polls || []).length > 0 && <TopicPolls items={t.polls} />}
        {(t.links || []).length > 0 && <h2>関連</h2>}
        {(t.links || []).length > 0 && <ul className="klinks">{t.links.map((x, j) => <li key={j}><Inline parts={[x]} onLink={onLink} /></li>)}</ul>}
        <p className="note">{TOPICS_NOTE}{t.votes && t.votes.length ? " 議員ごとの賛否は参議院の記名投票のものです。" : ""}</p>
      </div>
      <p className="kfoot"><a href="/wadai/" onClick={(e) => { e.preventDefault(); onIndex(); }}>話題のまとめの一覧へ</a></p>
    </article>
  );
}
function TopicList({ items, onOpen }) {
  return (
    <ul className="kijilist">
      {items.map((t) => (
        <li key={t.slug}>
          <a href={`/wadai/${t.slug}/`} onClick={(e) => { e.preventDefault(); onOpen(t.slug); }}><b>{t.title}</b></a>
          <span className="kdesc">{t.desc}</span>
          <span className="tlmeta"><span className="chip">{t.kind}</span><time className="mono" dateTime={t.date}>{fmtDate(t.date)}〜</time><span className="dim">更新 {fmtDate(t.updated)}</span></span>
        </li>
      ))}
    </ul>
  );
}
function TopicIndex({ onOpen, onLink }) {
  return (
    <div className="detail kiji">
      <TalkTabs on="wadai" onLink={onLink} />
      <h1 className="ptitle">話題のまとめ</h1>
      <p className="lead">大きく報道された件ごとに、経過と関係する議員をまとめています。国会で取り上げた議員や採決での賛否を、会議録・投票結果・報道の出典つきでたどれます。</p>
      <TopicList items={TOPICS} onOpen={onOpen} />
      <p className="note">{TOPICS_NOTE}</p>
    </div>
  );
}
function HomeTopics({ onOpen }) {
  if (!TOPICS.length) return null;
  return (
    <section className="homenews homekiji" aria-label="話題のまとめ">
      <div className="hnhead">
        <h2>話題のまとめ</h2>
        <a href="/wadai/" onClick={(e) => { e.preventDefault(); onOpen(""); }}>一覧へ</a>
      </div>
      <TopicList items={TOPICS.slice(0, 3)} onOpen={onOpen} />
    </section>
  );
}
// 議員ページの帯：この議員が関係する話題（投票しただけの議員には出さない）
function TopicStrip({ id, onOpen }) {
  const xs = TOPICS.map((t) => [t, t.people.find((x) => x.id === id)]).filter(([, p]) => p);
  if (!xs.length) return null;
  return (
    <p className="kijistrip">
      <span className="chip">話題</span>
      {xs.slice(0, 3).map(([t, p]) => (
        <span key={t.slug}><a href={`/wadai/${t.slug}/`} onClick={(e) => { e.preventDefault(); onOpen(t.slug); }}>{t.title}</a><span className="dim">（{p.role}）</span></span>
      ))}
    </p>
  );
}

/* ───────── 読みもの（/kiji/） ───────── */

// 段落の中身：文字列とリンク（{t, href}）。サイト内のパスはページ内で移る
function Inline({ parts, onLink }) {
  return parts.map((x, i) => typeof x === "string" ? <span key={i}>{x}</span>
    : /^https?:/.test(x.href)
      ? <a key={i} href={x.href} target="_blank" rel="noreferrer">{x.t} ↗</a>
      : <a key={i} href={x.href} onClick={(e) => { e.preventDefault(); onLink(x.href); }}>{x.t}</a>);
}
// 会議録の発言1つ。要点はサイトの要約。原文はボタンを押したときに国会会議録検索システムのAPIから1回だけ読み込む
function KijiSpeech({ s, byId, onLink }) {
  const [st, setSt] = useState(null);   // null / {loading} / {error} / {text}
  const mm = byId.get(s.id);
  const load = () => {
    if (st && !st.error) { setSt(null); return; }
    setSt({ loading: true });
    const q = new URLSearchParams({ issueID: s.issue, speechNumber: String(s.no), recordPacking: "json" });
    fetch(`${KOKKAI_API}?${q}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        const x = (d.speechRecord || [])[0];
        setSt(x ? { text: x.speech.replace(/^○\S+\s+/, "") } : { error: true });
      })
      .catch(() => setSt({ error: true }));
  };
  return (
    <figure className="kspeech">
      <figcaption className="kshead">
        <span className="chip">{s.role}</span>
        {mm ? <a href={`/giin/${mm.id}/`} onClick={(e) => { e.preventDefault(); onLink(`/giin/${mm.id}/`); }}><b>{mm.name}</b></a> : <b>{s.id}</b>}
        {mm && <span className="dim">（{partyOf(mm)}・{mm.house}議院）</span>}
        <span className="ksmeta">{fmtJDate(s.date)}・{s.house} {s.meeting}</span>
      </figcaption>
      <ul className="kssum">{s.sum.map((x, i) => <li key={i}>{x}</li>)}</ul>
      <div className="ksbtns">
        <button type="button" className="more" onClick={load} aria-expanded={!!(st && st.text)}>
          {st && st.loading ? "読み込み中…" : st && st.text ? "原文を閉じる" : "原文を読む"}
        </button>
        <a href={speechUrl(s)} target="_blank" rel="noreferrer">国会会議録で開く ↗</a>
        {s.video && <a href={s.video} target="_blank" rel="noreferrer">{ICON.play}中継映像 ↗</a>}
      </div>
      {st && st.error && <p className="note">原文を読み込めませんでした。「国会会議録で開く」からご覧ください。</p>}
      {st && st.text && <blockquote className="kstext">{st.text}<cite>国会会議録（{fmtJDate(s.date)} {s.house} {s.meeting}）</cite></blockquote>}
    </figure>
  );
}
// 読みものの横棒グラフ：1つか2つの値（いま／法案など）を項目ごとに並べる。数値は棒の先に出し、「表で見る」で表にもなる
function KijiBars({ b }) {
  const [tip, setTip] = useState(null);
  const max = Math.max(...b.rows.flatMap((r) => r.v), 1);
  const diff = b.series.length === 2 && b.diff !== false;      // 表の「増減」は、同じものの前と後を比べるときだけ
  const legend = b.mark ? [b.mark.rest, b.mark.name] : b.series;
  const color = (r, i) => (b.mark ? (b.mark.labels.includes(r.label) ? 2 : 1) : i + 1);
  const tipOf = (r) => `${r.label}：${b.series.map((s, j) => `${s} ${barNum(b, r.v[j])}${b.unit}`).join("・")}`;
  return (
    <figure className="kbars">
      <figcaption>{b.title}</figcaption>
      <p className="kbleg">{legend.map((s, i) => <span key={s}><i className={`kbsw kbs${i + 1}`} />{s}</span>)}</p>
      <div className="kbrows" onMouseLeave={() => setTip(null)}>
        {b.rows.map((r) => (
          <div key={r.label} className="kbrow">
            <span className="kblab">{r.label}</span>
            <span className="kbpair">
              {r.v.map((v, i) => (
                <span key={i} className="kbline">
                  <span className={`kbbar kbs${color(r, i)}`} style={{ width: `calc((100% - 2.5em) * ${(v / max).toFixed(4)})` }}
                    tabIndex={0} aria-label={`${r.label} ${b.series[i]} ${barNum(b, v)}${b.unit}`}
                    onMouseEnter={() => setTip(tipOf(r))}
                    onFocus={() => setTip(tipOf(r))} />
                  <span className="kbval mono">{barNum(b, v)}</span>
                </span>
              ))}
            </span>
          </div>
        ))}
      </div>
      <p className="kbtip" aria-live="polite">{tip || " "}</p>
      <details className="kbtable">
        <summary>表で見る</summary>
        <table className="ktable"><thead><tr><th></th>{b.series.map((s) => <th key={s}>{s}</th>)}{diff && <th>増減</th>}</tr></thead>
          <tbody>{b.rows.map((r) => <tr key={r.label}><td>{r.label}</td>{r.v.map((v, i) => <td key={i} className="mono">{barNum(b, v)}</td>)}{diff && <td className="mono">{r.v[1] - r.v[0] === 0 ? "0" : r.v[1] - r.v[0] > 0 ? `+${r.v[1] - r.v[0]}` : `−${r.v[0] - r.v[1]}`}</td>}</tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
// 題と見出しは半角スペースのところ（「問い？ 副題」の境目）を優先して折り返す
function Parts({ t }) {
  return t.split(" ").map((x, i) => <Fragment key={i}>{i ? " " : ""}<span className="kpart">{x}</span></Fragment>);
}
// 「イメージ」と「数えると」を1組ずつ並べる
function KijiGaps({ rows }) {
  return (
    <dl className="kgaps">
      {rows.map(([img, num]) => (
        <div key={img}>
          <dt><span className="kgtag">イメージ</span><span>{img}</span></dt>
          <dd><span className="kgtag">数えると</span><span>{num}</span></dd>
        </div>
      ))}
    </dl>
  );
}
// 口ぐせのカード：1人に1枚。本人の答弁に出てくる割合（own）と、ほかの人の答弁に出てくる割合（rest）を同じ目盛りの棒で並べる
function KijiKuse({ items, onLink }) {
  const max = Math.max(...items.map((x) => x.own));
  return (
    <ul className="kkuse">
      {items.map((x) => (
        <li key={x.name}>
          <span className="kkwho">{x.id
            ? <a href={`/giin/${x.id}/`} onClick={(e) => { e.preventDefault(); onLink(`/giin/${x.id}/`); }}>{x.name}</a>
            : x.name}</span>
          <b className="kksay">「{x.say}」</b>
          {[["本人", x.own, 1], ["ほか", x.rest, 0]].map(([l, v, own]) => (
            <span key={l} className="kkn">{l}<span className="kktrack"><i className={own ? "kbs1" : "kkrest"} style={{ width: `${((v / max) * 100).toFixed(2)}%` }} /></span><span className="mono">{v < 0.1 ? v : v.toFixed(1)}%</span></span>
          ))}
        </li>
      ))}
    </ul>
  );
}
// 月ごとの縦棒。目盛りの違う数を上下に並べる（値が null の月は空ける）
const monthAt = (from, i) => { const [y, m] = from.split("-").map(Number); const n = m - 1 + i; return { y: y + Math.floor(n / 12), m: (n % 12) + 1 }; };
function KijiMonths({ b }) {
  const [tip, setTip] = useState(null);
  const n = b.series[0].v.length;
  const label = (i) => { const t = monthAt(b.from, i); return `${t.y}年${t.m}月`; };
  const text = (i) => `${label(i)}：${b.series.map((s) => s.v[i] == null ? b.na : `${monthNum(s, s.v[i])}${s.unit}`).join("・")}`;
  const years = [...new Set(Array.from({ length: n }, (_, i) => monthAt(b.from, i).y))];
  return (
    <figure className="kbars kmonths">
      <figcaption>{b.title}</figcaption>
      {b.series.map((s, k) => {
        const max = Math.max(...s.v.map((v) => v ?? 0));
        const top = s.v.indexOf(max);
        return (
          <div key={s.name} className="kmser">
            <p className="kmname">{s.name}<span>（最も多い月は{label(top)}の{monthNum(s, max)}{s.unit}）</span></p>
            <div className="kmcols" onMouseLeave={() => setTip(null)}>
              {s.v.map((v, i) => (
                <span key={i} className={v == null ? "kmna" : undefined} onMouseEnter={() => setTip(text(i))} onClick={() => setTip(text(i))}>
                  {v != null && <i className={`kbs${k + 1}`} style={{ height: `${((v / max) * 100).toFixed(2)}%` }} />}
                </span>
              ))}
            </div>
          </div>
        );
      })}
      <div className="kmaxis">{years.map((y) => <span key={y}>{y}年</span>)}</div>
      <p className="kbtip" aria-live="polite">{tip || `空いているのは${b.na}`}</p>
      <details className="kbtable">
        <summary>表で見る</summary>
        <div className="tablewrap"><table className="ktable"><thead><tr><th></th>{b.series.map((s) => <th key={s.name} className="long">{s.name}</th>)}</tr></thead>
          <tbody>{Array.from({ length: n }, (_, i) => <tr key={i}><td>{label(i)}</td>{b.series.map((s) => <td key={s.name} className="mono">{s.v[i] == null ? "–" : monthNum(s, s.v[i])}</td>)}</tr>)}</tbody>
        </table></div>
      </details>
    </figure>
  );
}
// 人ごと・期間ごとの数を色の濃さで見る表
function KijiHeat({ b, onLink }) {
  const max = Math.max(...b.rows.flatMap((r) => r.v));
  return (
    <figure className="kbars kheat">
      <figcaption>{b.title}</figcaption>
      <div className="tablewrap"><table>
        <thead><tr><th></th>{b.cols.map((c) => <th key={c} scope="col">{c}</th>)}<th scope="col">合計</th></tr></thead>
        <tbody>{b.rows.map((r) => (
          <tr key={r.label}>
            <th scope="row">{r.id ? <a href={`/giin/${r.id}/`} onClick={(e) => { e.preventDefault(); onLink(`/giin/${r.id}/`); }}>{r.label}</a> : r.label}<small>{r.sub}</small></th>
            {r.v.map((v, i) => <td key={i} style={v ? { background: `rgba(37, 125, 224, ${(0.1 + 0.6 * (v / max)).toFixed(3)})` } : undefined}>{v || "–"}</td>)}
            <td className="khsum">{r.v.reduce((a, x) => a + x, 0)}{b.unit}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </figure>
  );
}
// 期限つきの約束の線。国会で述べた日から終わった日まで線を引く。終わっていないものは期限の先まで伸ばして矢印にする。
// 途中までのものは進んだ日で半分だけ塗り、そこから期限までは点線にする。確認できないものは期限まで灰色の点線を引いて「?」で止める
const kgDay = (d) => Date.parse(`${d}T00:00:00Z`) / 864e5;
function KijiKigen({ b }) {
  const [tip, setTip] = useState(null);
  const [y, m] = b.from.split("-").map(Number);
  const a0 = Date.UTC(y, m - 1, 1) / 864e5;
  const a1 = Date.UTC(y, m - 1 + b.months, 1) / 864e5;
  const pos = (v) => `${(((v - a0) / (a1 - a0)) * 100).toFixed(2)}%`;
  const at = (d) => pos(kgDay(d));
  const from = (d) => `calc(100% - ${at(d)})`;
  const md = (d) => { const [, mm, dd] = d.split("-").map(Number); return `${mm}月${dd}日`; };
  const ticks = Array.from({ length: b.months }, (_, i) => monthAt(b.from, i)).map((t, i) => ({ t: `${t.m}月`, i })).filter((t) => t.i % 2 === 0);
  const tipOf = (r) => `${r.label}：${md(r.said)}に国会で述べる → ${r.res}`;
  const used = Object.keys(YAKU_ST).filter((k) => b.rows.some((r) => yakuSt(r) === k));
  const names = b.names ? { ok: b.names[0], over: b.names[1] } : YAKU_ST;
  const wide = used.some((k) => k === "part" || k === "none");
  const line = (r) => {
    const st = yakuSt(r);
    if (st === "ok") return <><i className="kgline kbs1" style={{ left: at(r.said), right: from(r.done) }} /><i className="kgask" style={{ left: at(r.said) }} /><i className="kgend kbs1" style={{ left: at(r.done) }} /></>;
    if (st === "part") return <><i className="kgline kbs1" style={{ left: at(r.said), right: from(r.done) }} /><i className="kgline dots" style={{ left: at(r.done), right: from(b.due) }} /><i className="kgask" style={{ left: at(r.said) }} /><i className="kgend kgpart" style={{ left: at(r.done) }} /></>;
    if (st === "none") return <><i className="kgline dots none" style={{ left: at(r.said), right: from(b.due) }} /><i className="kgask none" style={{ left: at(r.said) }} /><i className="kgend kgnone" style={{ left: at(b.due) }}>?</i></>;
    return <><i className="kgline kbs2" style={{ left: at(r.said), right: "8px" }} /><i className="kgask over" style={{ left: at(r.said) }} /><i className="kgarrow" /></>;
  };
  const key = { ok: <i className="kgkey kbs1" />, part: <i className="kgkey kgpart" />, over: <i className="kgkey kgarrow" />, none: <i className="kgkey kgnone">?</i> };
  return (
    <figure className={wide ? "kbars kigen wide" : "kbars kigen"} style={{ "--due": at(b.due) }}>
      <figcaption>{b.title}</figcaption>
      <p className="kbleg">
        <span><i className="kgkey kgask" />国会で述べた日</span>
        {used.map((k) => <span key={k}>{key[k]}{names[k]}</span>)}
      </p>
      {b.subName && <p className="kgsubn">小さな字は{b.subName}</p>}
      <div className="kgrow kgtop" aria-hidden="true"><span className="kglab" /><span className="kgtrack"><small>{b.dueName}</small></span><span className="kgres" /></div>
      <ul className="kgrows" onMouseLeave={() => setTip(null)}>
        {b.rows.map((r) => (
          <li key={r.label} className="kgrow" tabIndex={0} aria-label={tipOf(r)} onMouseEnter={() => setTip(tipOf(r))} onFocus={() => setTip(tipOf(r))} onClick={() => setTip(tipOf(r))}>
            <span className="kglab">{r.label}{r.sub && <small>{r.sub}</small>}</span>
            <span className="kgtrack">{line(r)}</span>
            <span className={yakuSt(r) === "ok" ? "kgres mono" : "kgres"}>{r.show}</span>
          </li>
        ))}
      </ul>
      <div className="kgrow kgaxis" aria-hidden="true"><span className="kglab" /><span className="kgtrack">{ticks.map((t) => <small key={t.i} style={{ left: pos(Date.UTC(y, m - 1 + t.i, 1) / 864e5) }}>{t.t}</small>)}</span><span className="kgres" /></div>
      <p className="kbtip" aria-live="polite">{tip || "\u00a0"}</p>
      <details className="kbtable">
        <summary>表で見る</summary>
        <div className="tablewrap"><table className="ktable ktext"><thead><tr><th>約束</th>{b.subName && <th>{b.subName}</th>}<th>述べた日</th><th>結果</th></tr></thead>
          <tbody>{b.rows.map((r) => <tr key={r.label}><td>{r.label}</td>{b.subName && <td>{r.sub}</td>}<td>{md(r.said)}</td><td>{r.res}</td></tr>)}</tbody>
        </table></div>
      </details>
    </figure>
  );
}
// 約束の結果の内訳。1マスが約束1つ
function KijiMasu({ b }) {
  const keys = Object.keys(YAKU_ST).filter((k) => b.rows.some((r) => r.n[k]));
  return (
    <figure className="kbars kmasu">
      <figcaption>{b.title}</figcaption>
      <dl>
        {b.rows.map((r) => {
          const on = keys.filter((k) => r.n[k]);
          return (
            <div key={r.label}>
              <dt>{r.label}<b className="mono">{on.reduce((a, k) => a + r.n[k], 0)}</b></dt>
              <dd>
                <span className="kmsq" aria-hidden="true">{on.flatMap((k) => Array.from({ length: r.n[k] }, (_, i) => <i key={k + i} className={`kmq ${k}`}>{k === "none" ? "?" : ""}</i>))}</span>
                <span className="kmtx">{on.map((k) => <span key={k}><i className={`kmq ${k}`} aria-hidden="true">{k === "none" ? "?" : ""}</i>{YAKU_ST[k]} <b className="mono">{r.n[k]}</b></span>)}</span>
              </dd>
            </div>
          );
        })}
      </dl>
    </figure>
  );
}
// 約束と結果を1件ずつ並べる。約束には会議録へのリンク、結果には確かめた資料へのリンクを付ける
const kyLinks = (xs) => xs.map((x, i) => <span key={x.href + i}>{i ? "、" : ""}<a href={x.href} target="_blank" rel="noreferrer nofollow">{x.t}{"\u00a0↗"}</a></span>);
function KijiWho({ w, onLink }) {
  return <><a href={`/giin/${w.id}/`} onClick={(e) => { e.preventDefault(); onLink(`/giin/${w.id}/`); }}>{w.t}</a>{w.post}</>;
}
function KijiYaku({ items, onLink }) {
  return (
    <ul className="kyaku">
      {items.map((x) => (
        <li key={x.t}>
          <p className="kyhead"><span className={`kyst ${yakuSt(x)}`}>{YAKU_ST[yakuSt(x)]}</span><b>{x.t}</b></p>
          <dl>
            {x.who && <div><dt>答弁</dt><dd><KijiWho w={x.who} onLink={onLink} /><small className="in">{kyLinks(x.said)}</small></dd></div>}
            <div><dt>約束</dt><dd>{x.say}{!x.who && <small>{kyLinks(x.said)}</small>}</dd></div>
            <div><dt>結果</dt><dd>{x.res}<small>{kyLinks(x.src)}</small></dd></div>
          </dl>
        </li>
      ))}
    </ul>
  );
}
// 約束・答えた人・結果の表。分野ごとに見出しの行を入れる。スマホでは1件ずつ縦に並べる
function KijiYakuhyo({ groups, onLink }) {
  return (
    <table className="kyhyo">
      <thead><tr><th scope="col">約束</th><th scope="col">答えた人</th><th scope="col">結果</th></tr></thead>
      {groups.map((g) => (
        <tbody key={g.name}>
          <tr className="kygrp"><th colSpan={3} scope="rowgroup">{g.name}</th></tr>
          {g.rows.map((r) => (
            <tr key={r.t}>
              <th scope="row">{r.t}</th>
              <td className="kywho"><KijiWho w={r.who} onLink={onLink} /><small>{kyLinks([r.said])}</small></td>
              <td>{r.res}<small>{kyLinks(r.src)}</small></td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}
function KijiView({ slug, byId, onLink, onIndex }) {
  const k = KIJI.find((x) => x.slug === slug);
  if (!k) {
    return (
      <div className="detail kiji">
        <p className="note">記事が見つかりません。</p>
        <p><a href="/kiji/" onClick={(e) => { e.preventDefault(); onIndex(); }}>読みものの一覧へ</a></p>
      </div>
    );
  }
  return (
    <article className="detail kiji">
      <p className="kcrumb"><a href="/kiji/" onClick={(e) => { e.preventDefault(); onIndex(); }}>読みもの</a></p>
      <h1 className="ptitle"><Parts t={k.title} /></h1>
      <p className="kdate"><time dateTime={k.date}>{fmtJDate(k.date)}</time>{k.updated && <>（更新 <time dateTime={k.updated}>{fmtJDate(k.updated)}</time>）</>}</p>
      <div className="kbody">
        {k.blocks.map((b, i) => b.h ? <h2 key={i}><Parts t={b.h} /></h2>
          : b.p ? <p key={i}><Inline parts={b.p} onLink={onLink} /></p>
          : b.ol ? <ol key={i}>{b.ol.map((x, j) => <li key={j}>{x}</li>)}</ol>
          : b.speech ? <KijiSpeech key={i} s={b.speech} byId={byId} onLink={onLink} />
          : b.links ? <ul key={i} className="klinks">{b.links.map((x, j) => <li key={j}><Inline parts={[x]} onLink={onLink} /></li>)}</ul>
          : b.note ? <p key={i} className="note">{b.note}</p>
          : b.src ? <p key={i} className="ksrc">出典：{b.src.map((x, j) => <span key={j}>{j ? "、" : ""}<a href={x.href} target="_blank" rel="noreferrer nofollow">{x.t} ↗</a></span>)}</p>
          : b.table ? <div key={i} className="tablewrap"><table className={b.table.text ? "ktable ktext" : "ktable"}><thead><tr>{b.table.head.map((x, j) => <th key={j}>{x}</th>)}</tr></thead><tbody>{b.table.rows.map((r, j) => <tr key={j}>{r.map((x, k) => <td key={k} className={String(x).length > 16 ? "long" : undefined}>{x}</td>)}</tr>)}</tbody></table></div>
          : b.bars ? <KijiBars key={i} b={b.bars} />
          : b.gaps ? <KijiGaps key={i} rows={b.gaps} />
          : b.kuse ? <KijiKuse key={i} items={b.kuse} onLink={onLink} />
          : b.months ? <KijiMonths key={i} b={b.months} />
          : b.heat ? <KijiHeat key={i} b={b.heat} onLink={onLink} />
          : b.kigen ? <KijiKigen key={i} b={b.kigen} />
          : b.yaku ? <KijiYaku key={i} items={b.yaku} onLink={onLink} />
          : b.yakuhyo ? <KijiYakuhyo key={i} groups={b.yakuhyo} onLink={onLink} />
          : b.masu ? <KijiMasu key={i} b={b.masu} />
          : null)}
      </div>
      <p className="kfoot"><a href="/kiji/" onClick={(e) => { e.preventDefault(); onIndex(); }}>読みものの一覧へ</a></p>
    </article>
  );
}
function KijiList({ items, onOpen }) {
  return (
    <ul className="kijilist">
      {items.map((k) => (
        <li key={k.slug}>
          <a className={k.cover ? "kcard has-cover" : "kcard"} href={`/kiji/${k.slug}/`} onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            onOpen(k.slug);
          }}>
            {k.cover && <span className="kcover">
              <img src={`${k.cover}-640.jpg`} alt="" width="640" height="360" loading="lazy" decoding="async" />
              {k.coverNote && <small>{k.coverNote}</small>}
            </span>}
            <span className="kcopy">
              <b>{k.title}</b>
              <span className="kdesc">{k.desc}</span>
              <time className="mono" dateTime={k.date}>{fmtDate(k.date)}</time>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
function KijiIndex({ onOpen, onLink }) {
  return (
    <div className="detail kiji">
      <TalkTabs on="kiji" onLink={onLink} />
      <h1 className="ptitle">読みもの</h1>
      <p className="lead">国会の質疑を1つの話題で読み解きます。議員の質問と大臣の答弁を並べ、原文は国会会議録で確かめられます。</p>
      <KijiList items={KIJI} onOpen={onOpen} />
    </div>
  );
}
function HomeKiji({ onOpen }) {
  if (!KIJI.length) return null;
  return (
    <section className="homenews homekiji" aria-label="読みもの">
      <div className="hnhead">
        <h2>読みもの</h2>
        <a href="/kiji/" onClick={(e) => { e.preventDefault(); onOpen(""); }}>一覧へ</a>
      </div>
      <KijiList items={KIJI.slice(0, 3)} onOpen={onOpen} />
    </section>
  );
}

/* ───────── 都道府県のページ（/ken/ と /ken/{slug}/）。最新の名簿だけ ───────── */
function KenIndex({ onOpen }) {
  const ms = data.periods[0].members;
  const blocks = [["北海道・東北", 0, 7], ["関東", 7, 14], ["北陸・中部", 14, 23], ["近畿", 23, 30], ["中国・四国", 30, 39], ["九州・沖縄", 39, 47]];
  return (
    <div className="detail">
      <h1 className="ptitle">都道府県から探す</h1>
      <p className="lead readblock">都道府県を選ぶと、その都道府県の小選挙区・参議院の選挙区から選ばれた議員と、比例代表ブロックの議員をまとめて見られます。</p>
      {blocks.map(([label, a, b]) => (
        <section key={label} className="sec">
          <h2>{label}</h2>
          <div className="kengrid">
            {PREFS.slice(a, b).map((p) => {
              const r = membersOfPref(ms, p.name);
              return (
                <a key={p.slug} className="kencell" href={`/ken/${p.slug}/`} onClick={(e) => { e.preventDefault(); onOpen(p.slug); }}>
                  <b>{prefLong(p.name)}</b>
                  <span className="dim mono">{r.smd.length + r.san.length}名</span>
                </a>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

function KenRows({ list, onPick, labelOf }) {
  return (
    <div className="ctable">
      <div className="crow chead kenrow"><span>選挙区</span><span>議員</span><span>会派</span><span className="n">当選</span><span className="n">質疑の発言</span></div>
      {list.map((m) => {
        const b = m.govSide ? null : bandOf(m.cohortPercentile);
        return (
          <div key={m.id} className="crow kenrow">
            <span className="dim">{labelOf(m)}</span>
            <span className="kenname"><Face m={m} size={28} /><a href={`/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onPick(m); }}>{m.name}</a></span>
            <span><PartyChip g={partyOf(m)} /></span>
            <span className="n mono">{m.electionCount}回</span>
            <span className="n">
              {m.govSide ? <span className="dim">答弁側</span> : <><span className="mono">{num(m.questionCount)}</span>件{b && <span className="kenband" style={{ color: b.tone }}>{b.label}</span>}</>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function KenView({ slug, onPick, onIndex, onLive }) {
  const p = prefBySlug(slug);
  const period = data.periods[0];
  const back = <button className="back" onClick={onIndex}>← 都道府県の一覧へ</button>;
  if (!p) return <div className="detail">{back}<p className="note">都道府県が見つかりません。</p></div>;
  const { smd, san, pr, block } = membersOfPref(period.members, p.name);
  const local = [...smd, ...san];
  const parties = new Map();
  for (const m of local) parties.set(partyOf(m), (parties.get(partyOf(m)) || 0) + 1);
  const ids = new Set([...local, ...pr].map((m) => m.id));
  const recent = LIVE ? LIVE.meetings.filter((g) => g.people.some((q) => ids.has(q.id) && MEMBER_KINDS.has(q.kind))).slice(0, 12) : [];
  const byId = new Map(period.members.map((m) => [m.id, m]));
  const name = prefLong(p.name);
  const sanLabel = (m) => (String(m.district).includes("・") ? `${m.district}（合区）` : "選挙区");
  return (
    <div className="detail">
      {back}
      <h1 className="ptitle">{name}の国会議員</h1>
      <p className="lead readblock">
        {name}の小選挙区から選ばれた衆議院議員{smd.length}名と、選挙区から選ばれた参議院議員{san.length}名です。
        あわせて、{name}を含む比例代表{block}ブロックの衆議院議員{pr.length}名も載せています。
        質疑の発言数は{periodShort(period)}の会議録から数えたもので、「上位」などは当選回数が同じ議員の中での位置です。
      </p>
      {parties.size > 0 && (
        <div className="chips">
          {[...parties.entries()].sort((a, b) => b[1] - a[1]).map(([g, n]) => <span key={g} className="chip"><PartyChip g={g} /> {n}名</span>)}
        </div>
      )}
      <section className="sec">
        <h2>衆議院 小選挙区（{smd.length}区）</h2>
        <KenRows list={smd} onPick={onPick} labelOf={(m) => `${m.district.slice(p.name.length)}区`} />
      </section>
      <section className="sec">
        <h2>参議院 選挙区（{san.length}名）</h2>
        <KenRows list={san} onPick={onPick} labelOf={sanLabel} />
        <p className="note">参議院の比例代表は全国が1つの単位のため、都道府県ごとには分けていません。</p>
      </section>
      {recent.length > 0 && (
        <section className="sec">
          <h2>最近の国会での発言（審議中継の速報）</h2>
          <ul className="kenlive">
            {recent.map((g) => (
              <li key={g.key}>
                <span className="mono dim">{shortMD(g.date)}</span>
                <span>{g.house}議院 {g.name}</span>
                <span>{g.people.filter((q) => ids.has(q.id) && MEMBER_KINDS.has(q.kind)).map((q) => {
                  const m = byId.get(q.id);
                  return <span key={q.id + q.kind} className="kenwho">{m ? <a href={`/giin/${m.id}/`} onClick={(e) => { e.preventDefault(); onPick(m); }}>{m.name}</a> : q.name}<span className="dim">（{KIND_LABEL[q.kind] || q.kind}）</span></span>;
                })}</span>
              </li>
            ))}
          </ul>
          <button className="more" onClick={onLive}>直近1か月の速報へ</button>
        </section>
      )}
      <section className="sec">
        <h2>衆議院 比例代表 {block}ブロック（{pr.length}名）</h2>
        <p className="note readblock top0">比例代表はブロック全体（{(BLOCKS[block] || []).map(prefLong).join("・")}）から選ばれるため、{name}以外を地盤とする議員も含みます。</p>
        <KenRows list={pr} onPick={onPick} labelOf={() => "比例"} />
      </section>
      <p className="note">会派・選挙区は{fmtJDate(data.meta.rosterAsOf || "")}時点の議員名簿によります。</p>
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
  const go = (next, push = true, extra = {}) => {
    if (push) {
      window.history.replaceState({ ...(window.history.state || {}), y: window.scrollY }, "");
      navRef.current = "push";
      window.history.pushState({ y: 0, ...extra }, "", urlOf(next));
    } else {
      window.history.replaceState(window.history.state, "", urlOf(next));
    }
    setRoute(next);
  };
  // サイト内のパス（お知らせのリンクなど）へ移動する
  const goPath = (path) => {
    window.history.replaceState({ ...(window.history.state || {}), y: window.scrollY }, "");
    navRef.current = "push";
    window.history.pushState({ y: 0 }, "", path);
    setRoute(parsePath());
  };

  // コーナーの一覧・話題のタブから。トップや過去の期間（/2025/）へ移るときも、いつもページの上から見せる
  const goCorner = (path) => {
    if (path !== window.location.pathname) goPath(path);
    window.scrollTo({ top: 0 });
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
  const asOfList = route.per || route.cmt != null || route.theme != null ? [] : ARCHIVES.filter((a) => archiveFits(a, latest));
  // 会議ページはアーカイブには無いので、時点を外して開き直す
  useEffect(() => { if (route.asOf && (route.cmt != null || route.theme != null)) go({ ...route, asOf: null }, false); }, [route.asOf, route.cmt, route.theme]);
  // 速報のページは最新の期間だけ
  useEffect(() => { if (route.live && (route.asOf || route.per)) go({ ...EMPTY_ROUTE, live: true }, false); }, [route.live, route.asOf, route.per]);
  // 都道府県のページも最新の名簿だけ
  useEffect(() => { if (route.ken != null && (route.asOf || route.per)) go({ ...EMPTY_ROUTE, ken: route.ken }, false); }, [route.ken, route.asOf, route.per]);
  const latestById = useMemo(() => new Map(data.periods[0].members.map((m) => [m.id, m])), []);
  const cbase = baseOf({ per: route.per });
  const comInfo = route.cmt ? (period.committeeIndex || []).find((x) => x.id === route.cmt) : null;
  const themeInfo = route.theme ? (period.themeIndex || []).find((x) => x.slug === route.theme) : null;
  const kijiInfo = route.kiji ? KIJI.find((x) => x.slug === route.kiji) : null;
  const topicInfo = route.wadai ? TOPICS.find((x) => x.slug === route.wadai) : null;
  // 話題のまとめも最新だけ
  useEffect(() => { if (route.wadai != null && (route.asOf || route.per)) go({ ...EMPTY_ROUTE, wadai: route.wadai }, false); }, [route.wadai, route.asOf, route.per]);

  // 検索条件はURLのクエリと対応させ、共有・ブックマークできるようにする
  const Q0 = useMemo(() => new URLSearchParams(window.location.search), []);
  const [dq, setDq] = useState(Q0.get("q") || "");   // 検索実行後の絞り込み語
  const [filters, setFilters] = useState({
    group: Q0.get("party") || "all",
    house: ["衆", "参"].includes(Q0.get("house")) ? Q0.get("house") : "all",
    onlyActive: Q0.get("active") === "1",
    ec: ["1", "2", "3-4", "5+"].includes(Q0.get("ec")) ? Q0.get("ec") : "all",
  });
  const [sort, setSort] = useState(() => {
    const [key, dir] = (Q0.get("sort") || "").split(":");
    return ALL_COLS.some((c) => c.key === key) && ["asc", "desc"].includes(dir) ? { key, dir } : { key: "questionCount", dir: "desc" };
  });
  const resetFilters = () => { setDq(""); setFilters({ group: "all", house: "all", onlyActive: false, ec: "all" }); };
  useEffect(() => {
    if (!route.list) return;
    const q = new URLSearchParams();
    if (dq) q.set("q", dq);
    if (filters.house !== "all") q.set("house", filters.house);
    if (filters.group !== "all") q.set("party", filters.group);
    if (filters.onlyActive) q.set("active", "1");
    if (filters.ec && filters.ec !== "all") q.set("ec", filters.ec);
    if (sort.key !== "questionCount" || sort.dir !== "desc") q.set("sort", `${sort.key}:${sort.dir}`);
    const qs = q.toString();
    const url = urlOf(route) + (qs ? `?${qs}` : "");
    if (url !== window.location.pathname + window.location.search) window.history.replaceState(window.history.state, "", url);
  }, [dq, filters, sort, route]);

  // 期間・時点を切り替えても議員は開いたままにし、その数値に差し替える。
  // そこに居ない議員（在職外など）の場合は一覧を出す。
  const sel = route.id ? period.members.find((x) => x.id === route.id) || null : null;
  useEffect(() => {
    if (!loading && route.id && !sel) go({ ...route, id: null, list: true }, false);
  }, [loading, route.id, sel]);

  useEffect(() => {
    if (navRef.current !== "push") return;   // 戻る/進む・初回表示は下の復元に任せる
    if (route.id || route.cmt != null || route.live || route.list || route.theme != null || route.news || route.kiji != null || route.chumoku != null || route.ken != null || route.wadai != null || route.shin) window.scrollTo({ top: 0 });
  }, [route.id, route.cmt, route.live, route.list, route.theme, route.news, route.kiji, route.chumoku, route.ken, route.wadai, route.shin]);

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
      ? `${sel.name}（${partyOf(sel)}・${sel.house}議院）の${sel.govSide ? "国会答弁・発言記録" : "国会質疑・発言記録"}${tail} | 国会ウォッチ`
      : comInfo ? `${comTitle(comInfo)}で質疑した議員${tail} | 国会ウォッチ`
      : route.cmt === "" ? `委員会・会議から探す${tail} | 国会ウォッチ`
      : themeInfo ? `${themeInfo.name}の国会質疑${tail} | 国会ウォッチ`
      : route.theme === "" ? `政策テーマ・キーワードから探す${tail} | 国会ウォッチ`
      : route.live ? "最近の国会の質疑（審議中継の速報） | 国会ウォッチ"
      : route.news ? "お知らせ | 国会ウォッチ"
      : route.shashin ? "議員の写真について（クレジット） | 国会ウォッチ"
      : kijiInfo ? `${kijiInfo.title} | 国会ウォッチ`
      : route.kiji === "" ? "読みもの | 国会ウォッチ"
      : topicInfo ? `${topicInfo.title}｜経過と関係する議員 | 国会ウォッチ`
      : route.wadai === "" ? "話題のまとめ | 国会ウォッチ"
      : route.shin ? "国会議員の最近の話題（報道から） | 国会ウォッチ"
      : route.ken ? `${prefBySlug(route.ken) ? prefLong(prefBySlug(route.ken).name) : ""}の国会議員（小選挙区・選挙区・比例） | 国会ウォッチ`
      : route.ken === "" ? "都道府県から探す | 国会ウォッチ"
      : route.list ? `国会議員一覧${tail}｜質疑の発言数・当選回数・会派 | 国会ウォッチ`
      : route.chumoku != null ? `今週の注目議員${route.chumoku ? `（${fmtJSpan(route.chumoku, dayOf(route.chumoku, 6))}）` : ""} | 国会ウォッチ`
      : (tail ? `国会ウォッチ${tail}` : "国会ウォッチ｜国会議員の質疑・発言データベース");
  }, [sel, comInfo, themeInfo, kijiInfo, topicInfo, route.asOf, route.per, route.cmt, route.live, route.theme, route.news, route.kiji, route.chumoku, route.ken, route.wadai, route.shin, route.list]);

  // 戻る/進むはURLから復元する
  useEffect(() => {
    const onPop = () => { navRef.current = "pop"; setRoute(parsePath()); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const openMember = (m) => go({ ...route, cmt: null, live: false, list: false, theme: null, id: m ? m.id : null }, true, route.list ? { back: "list" } : {});
  const openLatestMember = (m) => go({ ...EMPTY_ROUTE, id: m.id });   // 速報から開く議員は最新の期間で
  const openLive = () => go({ ...EMPTY_ROUTE, live: true });
  const openNews = () => go({ ...EMPTY_ROUTE, news: true });
  const openKiji = (slug) => go({ ...EMPTY_ROUTE, kiji: slug || "" });
  const openTopic = (slug) => go({ ...EMPTY_ROUTE, wadai: slug || "" });
  const openShin = () => go({ ...EMPTY_ROUTE, shin: true });
  const openChumoku = (week) => go({ ...EMPTY_ROUTE, chumoku: week || "" });
  const openKen = (slug) => go({ ...EMPTY_ROUTE, ken: slug || "" });
  const openCommittee = (cid) => go({ asOf: null, per: route.per, id: null, cmt: cid });
  const openTheme = (slug) => go({ asOf: null, per: route.per, id: null, cmt: null, theme: slug });
  // 期間・名簿の時点を切り替えても、画面上の位置を保つ。
  // 切り替え前に「議員一覧（議員ページではプロフィールの枠）」の画面上の位置を覚え、
  // 描き直し（時点の読み込み待ちを含む）の後に同じ位置へ戻す。上の部分の高さが変わってもずれない
  const keepRef = useRef(null);
  const keepAnchor = () => {
    const sel = document.getElementById("list") ? "#list" : document.querySelector(".pcard") ? ".pcard" : null;
    if (!sel) return;
    const el = document.querySelector(sel);
    const top = el.getBoundingClientRect().top;
    if (top < window.innerHeight && el.getBoundingClientRect().bottom > 0) keepRef.current = { sel, top };
  };
  const setAsOf = (asOf) => { keepAnchor(); setFilters((f) => ({ ...f, group: "all" })); go({ asOf, per: null, id: route.id, list: route.list }); };
  // 期間の切替は別URLへの移動。議員を開いていればその議員のまま移る
  const goPeriod = (p) => {
    keepAnchor();
    setFilters((f) => ({ ...f, group: "all" }));
    go({ asOf: null, per: p === latest ? null : periodSlug(p), id: route.id, cmt: route.cmt, list: route.list, theme: route.theme });
  };
  useLayoutEffect(() => {
    const k = keepRef.current;
    if (!k || loading) return;
    keepRef.current = null;
    const el = document.querySelector(k.sel);
    if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - k.top);
  }, [route, loading]);

  const groups = useMemo(
    // 会派は人数の多い順。無所属は最後に回す
    () => {
      const cnt = new Map();
      period.members.forEach((m) => { const g = partyOf(m); cnt.set(g, (cnt.get(g) || 0) + 1); });
      const last = (g) => (g === "無所属" ? 1 : 0);
      return ["all", ...[...cnt.keys()].sort((a, b) => last(a) - last(b) || cnt.get(b) - cnt.get(a) || a.localeCompare(b, "ja"))];
    },
    [period]
  );

  // 検索語：正規化した語・選挙区としての読み取り・地名から割り出した選挙区
  const qKuwari = useKuwari(!!dq);
  const qk = useMemo(() => normQ(dq), [dq]);
  const qd = useMemo(() => parseDistrictQ(qk), [qk]);
  const qArea = useMemo(() => (qd || period.members.some((m) => nameMatches(m, qk)) ? null : areaOf(qk, qKuwari)), [qk, qd, qKuwari, period]);
  const rows = useMemo(() => {
    const r = period.members.filter((m) => {
      if (filters.onlyActive && !m.active) return false;
      if (dq && !memberMatches(m, qk, qd, qArea)) return false;
      if (filters.group !== "all" && partyOf(m) !== filters.group) return false;
      if (filters.house !== "all" && m.house !== filters.house) return false;
      if (filters.ec && filters.ec !== "all") {
        const n = m.electionCount;
        if (filters.ec === "5+" ? n < 5 : filters.ec === "3-4" ? (n !== 3 && n !== 4) : n !== Number(filters.ec)) return false;
      }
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
  }, [period, dq, qk, qd, qArea, filters, sort]);

  const toggle = (key, isNum) =>
    setSort((s) => (s.key === key
      ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
      : { key, dir: isNum ? "desc" : "asc" }));

  const listHref = `${baseOf({ asOf: route.asOf, per: route.per })}/giin/`;
  const goList = () => { go({ ...EMPTY_ROUTE, asOf: route.asOf, per: route.per, list: true }); };
  // パンくずの「議員一覧」：一覧から来たときは履歴を戻り、元のスクロール位置・絞り込みのまま一覧に帰る
  const backToList = () => {
    if (window.history.state && window.history.state.back === "list") window.history.back();
    else goList();
  };
  const isHome = !sel && route.cmt == null && !route.live && !route.list && route.theme == null && !route.news && route.kiji == null && route.chumoku == null && route.ken == null && route.wadai == null && !route.shashin && !route.shin;
  // トップの検索・絞り込みは、条件を入れて議員一覧へ移る
  const searchFromHome = (q) => { setDq(q); goList(); };
  const filterFromHome = (f) => { setFilters(f); goList(); };
  const [help, setHelp] = useState(null);
  const scrollToList = () => {
    const el = document.getElementById("list");
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - headOffset() - 12, behavior: "smooth" });
  };
  const onFind = () => goList();

  return (
    <>
    <GlobalHeader route={route} period={period} latest={latest} periods={data.periods} asOfList={asOfList}
      rosterAsOf={data.meta.rosterAsOf} listHref={listHref} cbase={cbase}
      hasCommittees={(period.committeeIndex || []).length > 0}
      onHome={() => { go(EMPTY_ROUTE); window.scrollTo({ top: 0 }); }} onList={goList}
      onCommittees={() => openCommittee("")} onThemes={() => openTheme("")} onLive={openLive} onPeriod={goPeriod} onAsOf={setAsOf}
      onHelp={setHelp} onFind={onFind} onShin={SHIN ? openShin : null} onLink={goCorner} />
    <HelpDialog tab={help} setTab={setHelp} rosterAsOf={data.meta.rosterAsOf} />
    {!loading && isHome && (
      <HomeHero count={period.members.length} dq={dq} onSearch={searchFromHome}
        filters={filters} setFilters={filterFromHome} groups={groups}
        period={period} showLive={!route.per && !route.asOf} onFind={goList} />
    )}
    <div className="wrap">
      {route.asOf && (
        <div className="archbanner">
          <svg className="abicon" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10 5.5V10l3 2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          <b className="abt">{fmtJDate(route.asOf)}時点の議員名簿で表示中</b>
          <span className="abd">議員・会派・順位は当時の記録です。</span>
          <button onClick={() => setAsOf(null)}>最新の名簿に戻る</button>
        </div>
      )}

      {route.per && !route.asOf && !sel && (
        <div className="archbanner">
          <svg className="abicon" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10 5.5V10l3 2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          <b className="abt">{periodName(period)}の記録</b>
          <span className="abd">{period.groupFromSpeech
            ? <>会派は会議録に記録された当時のもの、選挙区は議員名簿（{fmtDate(data.meta.rosterAsOf)}時点）のものです。</>
            : <>会派・選挙区は議員名簿（{fmtDate(data.meta.rosterAsOf)}時点）のものです。</>}</span>
          <button onClick={() => goPeriod(latest)}>最新の期間に戻る</button>
        </div>
      )}

      {loading ? (
        <p className="note">読み込み中…</p>
      ) : route.live ? (
        <LiveView byId={latestById} onPick={openLatestMember} />
      ) : route.news ? (
        <NewsPage onLink={goPath} />
      ) : route.shashin ? (
        <PhotoCredits byId={latestById} onPick={openLatestMember} />
      ) : route.shin ? (
        <ShinchakuView byId={latestById} onPick={openLatestMember} onLink={goCorner} />
      ) : route.ken === "" ? (
        <KenIndex onOpen={openKen} />
      ) : route.ken ? (
        <KenView slug={route.ken} onPick={openLatestMember} onIndex={() => openKen("")} onLive={openLive} />
      ) : route.chumoku != null ? (
        <ChumokuView week={route.chumoku || (CHUMOKU && CHUMOKU.weeks[0] && CHUMOKU.weeks[0].week)} byId={latestById} onPick={openLatestMember} onWeek={openChumoku} onLink={goCorner} />
      ) : route.wadai === "" ? (
        <TopicIndex onOpen={openTopic} onLink={goCorner} />
      ) : route.wadai ? (
        <TopicView slug={route.wadai} byId={latestById} onLink={goPath} onIndex={() => openTopic("")} />
      ) : route.kiji === "" ? (
        <KijiIndex onOpen={openKiji} onLink={goCorner} />
      ) : route.kiji ? (
        <KijiView slug={route.kiji} byId={latestById} onLink={goPath} onIndex={() => openKiji("")} />
      ) : route.theme === "" ? (
        <ThemeIndex period={period} base={cbase} onOpen={openTheme} onPick={openMember} />
      ) : route.theme ? (
        <ThemeView period={period} slug={route.theme} base={cbase} onPick={openMember}
          onIndex={() => openTheme("")} onCommittee={openCommittee} />
      ) : route.cmt === "" ? (
        <CommitteeIndex period={period} base={cbase} onOpen={openCommittee} />
      ) : route.cmt ? (
        <CommitteeView period={period} cid={route.cmt} base={cbase} onPick={openMember}
          onIndex={() => openCommittee("")} />
      ) : route.list ? (
        <>
        <div id="list" className="listanchor listpage">
          <ListView period={period} meta={shown.meta} base={baseOf(route)} asPage
            searchBox={<SearchBox value={dq} onSearch={setDq} big />}
            rows={rows} sort={sort} toggle={toggle} setSort={setSort} groups={groups}
            filters={filters} setFilters={setFilters} dq={dq} onSearch={setDq} onReset={resetFilters} onPick={openMember}
            periods={data.periods} latest={latest} asOf={route.asOf} onPeriod={goPeriod} asOfList={asOfList} onAsOf={setAsOf} />
        </div>
        <p className="databar">
          {ICON.doc}
          <span><b>データについて：</b>国会会議録検索システム（国立国会図書館）の会議録を基に集計しています。審議速報は、衆議院・参議院のインターネット審議中継の発言者一覧に基づきます。</span>
        </p>
        </>
      ) : !sel ? (
        <>
        {/* 上半分＝いま（毎日変わるもの）。下半分＝調べる（データ）。お知らせは最後 */}
        {!route.per && !route.asOf && (
          <>
          <div className="homecols even">
            <RecentBox byId={latestById} onPick={openLatestMember} onAll={openShin} />
            {POPULAR && <PopularBox byId={latestById} onPick={openLatestMember} onChumoku={openChumoku} />}
          </div>
          <div className="homecols even">
            {LIVE && LIVE.meetings.length > 0 && <LiveBox byId={latestById} onPick={openLatestMember} onAll={openLive} />}
            <div className="homeside">
              <HomeTopics onOpen={openTopic} />
              <HomeKiji onOpen={openKiji} />
            </div>
          </div>
          </>
        )}
        <HomeEntries onFind={goList} onCommittees={() => openCommittee("")} onThemes={() => openTheme("")}
          onKen={() => openKen("")}
          hasCommittees={(period.committeeIndex || []).length > 0} cbase={cbase} listHref={listHref} />
        <ChumokuSection period={period} onPick={openMember} listHref={listHref} onList={goList} />
        {!route.per && !route.asOf && <HomeNews onLink={goPath} onAll={openNews} />}
        <p className="databar">
          {ICON.doc}
          <span><b>データについて：</b>国会会議録検索システム（国立国会図書館）の会議録を基に集計しています。審議速報は、衆議院・参議院のインターネット審議中継の発言者一覧に基づきます。</span>
        </p>
        </>
      ) : (
        <DetailView m={sel} period={period} archived={!!route.asOf} onPick={openMember}
          onLatest={() => go({ ...EMPTY_ROUTE, id: sel.id })}
          cbase={cbase} onCommittee={openCommittee} listHref={listHref} onList={backToList}
          periods={data.periods} latest={latest} asOf={route.asOf} onPeriod={goPeriod} onKiji={openKiji} onTopic={openTopic}
          onCredits={() => go({ ...EMPTY_ROUTE, shashin: true })} onLink={goPath} />
      )}

      <footer className="foot">
        <SiteMap onLink={goCorner} onHelp={setHelp} />
        {!(route.live || route.news || route.kiji != null || route.chumoku != null || route.wadai != null) && <p>
          集計期間 <span className="mono">{fmtDate(period.dateFrom)}〜{fmtDate(untilOf(period))}</span>の会議
          ／ データ取得日 <span className="mono">{fmtDate((period.collectedAt || "").slice(0, 10))}</span>
          {shown.meta.rosterAsOf && <> ／ 議員名簿 <span className="mono">{fmtDate(shown.meta.rosterAsOf)}</span>時点</>}
        </p>}
        {shown.meta.rosterAsOf && !(route.live || route.news || route.kiji != null || route.chumoku != null || route.wadai != null) && (
          <p>{period.groupFromSpeech && !route.asOf
            ? "会派は会議録に記録された当時のもの（期間内の最後の発言時）、選挙区は議員名簿の時点のものです。"
            : "会派・選挙区は議員名簿の時点のものです。集計期間の当時とは所属が異なる議員がいます。"}</p>
        )}
        <p>出典：{shown.meta.sources.join("／")}。本サイトは公開情報を整理した非公式のものです。</p>
        <p>関連サイト：{RELATED_SITES.map((s, i) => (
          <span key={s.url}>{i > 0 && "／"}<a href={s.url} target="_blank" rel="noopener">{s.name}</a>（{s.note}）</span>
        ))}</p>
        <p className="ver">{VERSION}</p>
      </footer>

      <ToTop />
    </div>
    </>
  );
}
