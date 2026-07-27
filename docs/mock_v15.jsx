import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Radar, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, ResponsiveContainer,
} from "recharts";

// ── 政策カテゴリ・世論ベンチマーク（架空） ──
const CATS = [
  { key: "kei", label: "景気・物価" }, { key: "sha", label: "社会保障" },
  { key: "gai", label: "外交・安保" }, { key: "kyo", label: "教育" },
  { key: "ene", label: "エネ・環境" }, { key: "gyo", label: "行財政" },
  { key: "bou", label: "防災・地方" }, { key: "chi", label: "治安・司法" },
];
const BENCH = { kei: 30, sha: 26, gai: 11, kyo: 9, ene: 7, gyo: 6, bou: 6, chi: 5 };

// データの「いつ時点か」: 集計対象期間（いつの活動か）とデータ収集日（いつ取得したか）は別物
const META = { periodFrom: "2024-01-01", periodUntil: "2024-12-31", collectedAt: "2025-01-20" };

const PARTY_COLOR = {
  "自由民主党": "#888780", "立憲民主党": "#1D9E75", "日本維新の会": "#BA7517",
  "国民民主党": "#7F77DD", "公明党": "#378ADD", "日本共産党": "#D85A30", "無所属": "#639922",
};
const PARTY_RGBA = {
  "自由民主党": "136,135,128", "立憲民主党": "29,158,117", "日本維新の会": "186,117,23",
  "国民民主党": "127,119,221", "公明党": "55,138,221", "日本共産党": "216,90,48", "無所属": "99,153,34",
};
const SHORT_PARTY = {
  "自由民主党": "自民", "立憲民主党": "立憲", "日本維新の会": "維新",
  "国民民主党": "国民", "公明党": "公明", "日本共産党": "共産", "無所属": "無所属",
};
const MEDAL = ["#d4a017", "#9ca3af", "#b07a52"]; // 金・銀・銅

const ARCH = {
  bal: { kei: 28, sha: 22, gai: 14, kyo: 8, ene: 9, gyo: 8, bou: 6, chi: 5 },
  soc: { kei: 18, sha: 40, gai: 6, kyo: 12, ene: 6, gyo: 8, bou: 6, chi: 4 },
  fis: { kei: 25, sha: 15, gai: 8, kyo: 8, ene: 6, gyo: 30, bou: 4, chi: 4 },
  ene: { kei: 30, sha: 14, gai: 6, kyo: 8, ene: 25, gyo: 10, bou: 4, chi: 3 },
  loc: { kei: 18, sha: 22, gai: 4, kyo: 12, ene: 8, gyo: 2, bou: 28, chi: 6 },
  for: { kei: 6, sha: 6, gai: 45, kyo: 4, ene: 2, gyo: 15, bou: 2, chi: 20 },
};
const ARCH_KEYS = Object.keys(ARCH);

// ── 架空議員の生成 ──
const SUR = ["佐藤","鈴木","高橋","田中","渡辺","伊藤","山本","中村","小林","加藤","吉田","山田","佐々木","山口","松本","井上","木村","林","清水","森","池田","橋本","阿部","石川","前田","藤田","岡田","後藤","長谷川","村上","近藤","石井","斎藤","坂本","遠藤","青木","西村"];
const GIV = ["一郎","花子","健太","美咲","誠","京子","大輔","るみ","浩二","彩","直樹","早苗","隆","真理","聡","由美","剛","奈々","学","千春"];
const GROUPS = ["自由民主党","立憲民主党","日本維新の会","国民民主党","公明党","日本共産党","無所属"];
const COHORTS = [{ ec: 1, n: 9 }, { ec: 2, n: 8 }, { ec: 3, n: 11 }, { ec: 5, n: 6 }, { ec: 9, n: 3 }];
const PREFS = ["東京都","大阪府","神奈川県","愛知県","埼玉県","千葉県","北海道","福岡県","兵庫県","京都府"];

function rng(seed) { let s = seed % 2147483647; if (s <= 0) s += 2147483646; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

const MOCK = (() => {
  const out = []; let gi = 0;
  COHORTS.forEach((co) => {
    for (let i = 0; i < co.n; i++) {
      const r = rng((co.ec * 100 + i) * 7 + 13);
      const name = `${SUR[gi % SUR.length]} ${GIV[(gi * 3 + 5) % GIV.length]}`;
      const house = r() < 0.45 ? "参" : "衆";
      const group = GROUPS[Math.floor(r() * GROUPS.length)];
      const archKey = i === 1 ? "for" : ARCH_KEYS[Math.floor(r() * ARCH_KEYS.length)];
      // 質疑：当選回数(年功)と相関させる＝コホート補正の必要性が出る。i===0は低活動の外れ値。
      const base = 18 + co.ec * 7;
      let question = i === 0 ? Math.round(4 + r() * 9) : Math.round(base * (0.4 + r() * 1.5));
      const answer = group === "自由民主党" && co.ec >= 5 && r() < 0.5 ? Math.round(80 + r() * 200) : 0;
      const shitsumon = i === 2 ? Math.round(40 + r() * 60) : Math.round(r() * 35);
      const lawProposal = Math.round(r() * 5);
      const topics = {}; CATS.forEach((c) => { topics[c.key] = Math.max(0, Math.round(ARCH[archKey][c.key] + (r() - 0.5) * 6)); });
      const tenureTotal = house === "参" ? co.ec * 6 : co.ec * 3;
      const prefIdx = gi % PREFS.length;
      const district = house === "参"
        ? PREFS[prefIdx]
        : `${PREFS[prefIdx].replace(/[都府県道]$/, "")}${(gi % 12) + 1}区`;
      const electionType = house === "参" ? "選挙区" : "小選挙区";
      out.push({
        id: `m${gi}`, name, group, house, electionCount: co.ec,
        firstElected: 2024 - tenureTotal, tenureTotal, tenureCurrent: tenureTotal,
        district, electionType,
        committee: ["予算委員会","厚生労働委員会","財務金融委員会","経済産業委員会","国土交通委員会","内閣委員会","外務委員会","安全保障委員会"][gi % 8],
        question, answer, speech: question + answer, shitsumon, lawProposal, topics,
        viewCount: Math.round(300 + r() * 9000),
      });
      gi++;
    }
  });
  return out;
})();

function distance(t) { return Math.round(CATS.reduce((s, c) => s + Math.abs((t[c.key] || 0) - BENCH[c.key]), 0) / 2); }

// 選挙の対戦データ（その選挙区で争った候補）。一次情報＝選挙結果の想定。落選者含む・現職はリンク。
const ELECTIONS = (() => {
  const map = {};
  MOCK.forEach((m, idx) => {
    const r = rng(idx * 31 + 5);
    const baseYear = m.house === "参" ? 2022 : 2021;
    const mkRace = (year, repeatChallenger) => {
      const winnerVotes = Math.round(70000 + r() * 70000);
      const cands = [{ name: m.name, party: m.group, votes: winnerVotes, result: "当選", memberId: m.id }];
      // 次点：一定確率で「現在は現職」の議員にリンク
      const linkM = MOCK[(idx * 5 + 7) % MOCK.length];
      const linkable = r() < 0.4 && linkM.id !== m.id;
      const runnerName = repeatChallenger ? repeatChallenger.name : (linkable ? linkM.name : `${SUR[(idx * 2 + 3) % SUR.length]} ${GIV[(idx * 4 + 1) % GIV.length]}`);
      const runnerParty = repeatChallenger ? repeatChallenger.party : (linkable ? linkM.group : GROUPS[Math.floor(r() * GROUPS.length)]);
      cands.push({ name: runnerName, party: runnerParty, votes: Math.round(winnerVotes * (0.7 + r() * 0.27)), result: "次点", memberId: repeatChallenger ? repeatChallenger.memberId : (linkable ? linkM.id : null) });
      const third = Math.round(winnerVotes * (0.2 + r() * 0.3));
      cands.push({ name: `${SUR[(idx * 7 + 9) % SUR.length]} ${GIV[(idx * 6 + 2) % GIV.length]}`, party: GROUPS[Math.floor(r() * GROUPS.length)], votes: third, result: "落選", memberId: null });
      return { year, candidates: cands };
    };
    const recent = mkRace(baseYear);
    const races = [recent];
    // 4割で前回もあり、同じ次点＝リターンマッチ
    if (r() < 0.4) races.push(mkRace(baseYear - (m.house === "参" ? 3 : 4), recent.candidates[1]));
    map[m.id] = { district: m.district, electionType: m.electionType, races };
  });
  return map;
})();

// コホート（同当選回数）内での乖離率。同期平均との差を%で。5人未満はdev=null。
function cohortStats(m) {
  const peers = MOCK.filter((x) => x.electionCount === m.electionCount);
  const vals = peers.map((x) => x.question);
  if (peers.length < 5) return { dev: null, mean: null, peers, size: peers.length, vals };
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
  const dev = Math.round(((m.question - mean) / mean) * 100); // 符号付き。マイナス＝同期平均より少ない
  return { dev, mean: Math.round(mean * 10) / 10, peers, size: peers.length, vals };
}
const num = (v) => v.toLocaleString("ja-JP");

const COLS = [
  { key: "name", label: "議員", num: false }, { key: "group", label: "会派", num: false },
  { key: "house", label: "院", num: false }, { key: "electionCount", label: "当選", num: true },
  { key: "question", label: "質疑", num: true }, { key: "cohortDev", label: "同期乖離", num: true },
  { key: "shitsumon", label: "質問主意書", num: true }, { key: "lawProposal", label: "議員立法", num: true },
  { key: "dist", label: "世論距離", num: true },
];

export default function App() {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("all");
  const [sort, setSort] = useState({ key: "cohortDev", dir: "asc" });
  const [sel, setSel] = useState(null);

  // 一覧→詳細・詳細間の遷移時はページ最上部から表示する
  useEffect(() => {
    if (sel) {
      try { window.scrollTo({ top: 0, behavior: "auto" }); } catch (e) {}
      if (typeof document !== "undefined" && document.documentElement) document.documentElement.scrollTop = 0;
    }
  }, [sel]);

  // 一覧テーブルのスクロール状態（App側に保持＝並べ替えで作り直されても位置が残る）
  const scRef = useRef(null);
  const posRef = useRef({ left: 0, top: 0 });
  const lockRef = useRef({ axis: null, left: 0, top: 0 });
  const startRef = useRef({ x: 0, y: 0 });
  const [more, setMore] = useState(false);

  useLayoutEffect(() => {
    const el = scRef.current;
    if (el) { el.scrollLeft = posRef.current.left; el.scrollTop = posRef.current.top; setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 2); }
  });
  // ソート切替時は縦位置を先頭へ（左右位置は維持）
  useLayoutEffect(() => { posRef.current.top = 0; const el = scRef.current; if (el) el.scrollTop = 0; }, [sort]);
  const onScroll = () => {
    const el = scRef.current; if (!el) return;
    if (lockRef.current.axis === "x") el.scrollTop = lockRef.current.top;
    else if (lockRef.current.axis === "y") el.scrollLeft = lockRef.current.left;
    posRef.current = { left: el.scrollLeft, top: el.scrollTop };
    setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  };
  const onTouchStart = (e) => {
    const el = scRef.current, t = e.touches[0];
    startRef.current = { x: t.clientX, y: t.clientY };
    lockRef.current = { axis: null, left: el ? el.scrollLeft : 0, top: el ? el.scrollTop : 0 };
  };
  const onTouchMove = (e) => {
    if (lockRef.current.axis) return;
    const t = e.touches[0];
    const dx = Math.abs(t.clientX - startRef.current.x), dy = Math.abs(t.clientY - startRef.current.y);
    if (Math.max(dx, dy) > 8) lockRef.current.axis = dx > dy ? "x" : "y";
  };
  // 慣性スクロール中もロックを維持するため、touchEndでは解除しない（次のtouchStartで再判定）
  const onTouchEnd = () => {};


  const groups = useMemo(() => ["all", ...Array.from(new Set(MOCK.map((m) => m.group))).sort()], []);
  const enriched = useMemo(() => MOCK.map((m) => ({ ...m, dist: distance(m.topics), cohortDev: cohortStats(m).dev })), []);

  const rows = useMemo(() => {
    let r = enriched.filter((m) => (!query || m.name.includes(query)) && (group === "all" || m.group === group));
    const { key, dir } = sort;
    return [...r].sort((a, b) => {
      let av = a[key], bv = b[key];
      if (av == null) av = dir === "asc" ? Infinity : -Infinity;
      if (bv == null) bv = dir === "asc" ? Infinity : -Infinity;
      if (av < bv) return dir === "asc" ? -1 : 1;
      if (av > bv) return dir === "asc" ? 1 : -1;
      return 0;
    });
  }, [enriched, query, group, sort]);

  const toggle = (key, n) => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: n ? "desc" : "asc" }));

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900 font-sans">
      <div className="max-w-5xl mx-auto px-5 py-10">{!sel ? <ListView /> : <DetailView />}</div>
    </div>
  );

  function devCell(d) {
    if (d == null) return <span className="text-stone-300">—</span>;
    const tone = d < 0 ? "text-amber-700 font-semibold" : "text-teal-700";
    return <span className={tone}>{d > 0 ? "+" : ""}{d}%</span>;
  }

  function ScatterMap() {
    const [xKey, setXKey] = useState("question");
    const AX = [{ key: "question", label: "質疑数" }, { key: "tenureTotal", label: "在職年数" }, { key: "cohortDev", label: "同期乖離" }];
    const pts = enriched.filter((m) => m[xKey] != null);
    const xs = pts.map((m) => m[xKey]);
    const xmin = Math.min(0, ...xs);
    const xmax = Math.max(1, ...xs);
    const ymax = Math.max(...pts.map((m) => m.dist), 1);
    const L = 40, R = 344, T = 18, B = 286;
    const xp = (v) => L + ((v - xmin) / (xmax - xmin)) * (R - L);
    const yp = (v) => B - (v / ymax) * (B - T);
    const rad = (sh) => 4 + Math.sqrt(sh) * 1.05;
    return (
      <div className="rounded-lg border border-stone-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <span className="text-xs text-stone-500">横軸：</span>
          {AX.map((a) => (
            <button key={a.key} onClick={() => setXKey(a.key)}
              className={`text-xs px-2.5 py-1 rounded-full border ${xKey === a.key ? "border-teal-600 text-teal-700 bg-teal-50" : "border-stone-300 text-stone-500"}`}>{a.label}</button>
          ))}
          <span className="ml-auto text-[11px] text-stone-400">○大きさ＝質問主意書</span>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 mb-1 text-[11px] text-stone-500">
          {Object.entries(PARTY_COLOR).map(([g, c]) => (
            <span key={g} className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full" style={{ background: c }} />{g.replace(/(党|の会)$/, "")}</span>
          ))}
        </div>
        <svg viewBox="0 0 360 312" width="100%" role="img" aria-label="議員を横軸の指標と縦軸の世論との距離で配置した散布図。バブルの大きさは質問主意書数、色は会派。">
          <line x1={L} y1={B} x2={R} y2={B} stroke="#a8a29e" strokeWidth="1" />
          <line x1={L} y1={T} x2={L} y2={B} stroke="#a8a29e" strokeWidth="1" />
          <text x={(L + R) / 2} y="305" fill="#a8a29e" fontSize="11" textAnchor="middle">{AX.find((a) => a.key === xKey).label} →</text>
          <text x="12" y={(T + B) / 2} fill="#a8a29e" fontSize="11" textAnchor="middle" transform={`rotate(-90 12 ${(T + B) / 2})`}>世論との距離 ↑</text>
          {pts.map((m) => (
            <circle key={m.id} cx={xp(m[xKey])} cy={yp(m.dist)} r={rad(m.shitsumon)}
              fill={PARTY_COLOR[m.group] || "#888780"} fillOpacity="0.7" style={{ cursor: "pointer" }}
              onClick={() => setSel({ member: m, tab: "cohort" })}>
              <title>{m.name}（{m.group}）／{AX.find((a) => a.key === xKey).label} {m[xKey]}・世論距離 {m.dist}・質問主意書 {m.shitsumon}</title>
            </circle>
          ))}
        </svg>
        <p className="text-[11px] text-stone-400 mt-1">隅にいるほど外れ値。バブルをタップで詳細へ。位置は事実の配置で評価ではありません。</p>
      </div>
    );
  }

  function BarList({ rows, ecTag }) {
    const max = Math.max(...rows.map((r) => r.num), 1);
    return (
      <div className="space-y-2 px-3 pb-3 pt-1">
        {rows.map((r, i) => {
          const top3 = i < 3;
          return (
            <div key={r.m.id} className="flex items-center gap-2 cursor-pointer" onClick={() => setSel({ member: r.m, tab: "cohort" })}>
              <span className="w-4 text-right text-xs font-semibold tabular-nums" style={{ color: top3 ? MEDAL[i] : "#a8a29e" }}>{i + 1}</span>
              <div className="relative flex-1 h-7 rounded-md overflow-hidden bg-stone-100 hover:bg-stone-200/60">
                <div className="absolute inset-y-0 left-0 rounded-md"
                  style={{ width: `${Math.round((r.num / max) * 100)}%`, background: `rgba(${PARTY_RGBA[r.m.group] || "136,135,128"},${top3 ? 0.55 : 0.38})` }} />
                <div className="absolute inset-y-0 left-2.5 flex items-center gap-1.5">
                  <span className="text-sm font-medium text-stone-900">{r.m.name}</span>
                  <span className="text-[11px] text-stone-500 hidden sm:inline">{SHORT_PARTY[r.m.group] || r.m.group}{ecTag ? `・${r.m.electionCount}回` : ""}</span>
                </div>
                <div className="absolute inset-y-0 right-2.5 flex items-center font-mono text-sm text-stone-800">{r.label}</div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  function CardHead({ title, subtitle, right }) {
    return (
      <div className="px-4 pt-3 pb-2 border-b border-stone-100">
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-4 rounded-sm bg-teal-500" />
          <span className="text-sm font-semibold">{title}</span>
          {right && <span className="ml-auto">{right}</span>}
        </div>
        {subtitle && <p className="text-[11px] text-stone-400 mt-1 ml-3">{subtitle}</p>}
      </div>
    );
  }

  function RankCard({ title, subtitle, rows }) {
    return (
      <div className="rounded-lg border border-stone-200 bg-white overflow-hidden">
        <CardHead title={title} subtitle={subtitle} />
        <BarList rows={rows} />
      </div>
    );
  }

  function CohortDevCard() {
    const [mode, setMode] = useState("少ない");
    const elig = enriched.filter((m) => m.cohortDev != null);
    const rows = [...elig].sort((a, b) => mode === "少ない" ? a.cohortDev - b.cohortDev : b.cohortDev - a.cohortDev)
      .slice(0, 5).map((m) => ({ m, num: Math.abs(m.cohortDev), label: `${m.cohortDev > 0 ? "+" : ""}${m.cohortDev}%`, ec: m.electionCount }));
    return (
      <div className="rounded-lg border border-stone-200 bg-white overflow-hidden">
        <CardHead title="同期との質疑の乖離"
          right={<span className="flex gap-1">{["少ない", "多い"].map((p) => (
            <button key={p} onClick={() => setMode(p)}
              className={`text-[11px] px-2 py-0.5 rounded border ${mode === p ? "border-teal-600 text-teal-700 bg-teal-50" : "border-stone-300 text-stone-500"}`}>{p}</button>
          ))}</span>} />
        <BarList rows={rows} ecTag />
        <p className="text-[11px] text-stone-400 px-4 pb-3 -mt-1">同期平均との乖離率。{mode === "少ない" ? "マイナスが大きい順" : "プラスが大きい順"}・当選回数の層をまたいで比較可。</p>
      </div>
    );
  }

  function ViewsCard() {
    const [period, setPeriod] = useState("週");
    const factor = { 日: 1 / 30, 週: 1 / 4, 月: 1 };
    const rows = [...enriched].map((m) => {
      const seed = (m.id.charCodeAt(1) || 1) * period.charCodeAt(0);
      const jitter = 0.7 + ((seed % 31) / 31) * 0.6;
      const num = Math.max(1, Math.round(m.viewCount * factor[period] * jitter));
      return { m, num, label: num.toLocaleString("ja-JP") };
    }).sort((a, b) => b.num - a.num).slice(0, 5);
    return (
      <div className="rounded-lg border border-stone-200 bg-white overflow-hidden">
        <CardHead title="見られている議員"
          right={<span className="flex gap-1">{["日", "週", "月"].map((p) => (
            <button key={p} onClick={() => setPeriod(p)}
              className={`text-[11px] w-7 py-0.5 rounded border ${period === p ? "border-teal-600 text-teal-700 bg-teal-50" : "border-stone-300 text-stone-500"}`}>{p}</button>
          ))}</span>} />
        <BarList rows={rows} />
        <p className="text-[11px] text-stone-400 px-4 pb-3 -mt-1">アクセス数（{period}間・ダミー）。集計ロジックは後検討。</p>
      </div>
    );
  }

  function ListView() {
    const byDist = [...enriched].sort((a, b) => b.dist - a.dist).slice(0, 5).map((m) => ({ m, num: m.dist, label: m.dist }));
    const byShitsumon = [...enriched].sort((a, b) => b.shitsumon - a.shitsumon).slice(0, 5).map((m) => ({ m, num: m.shitsumon, label: m.shitsumon }));
    return (
      <>
        <p className="text-xs tracking-widest text-teal-700 font-semibold mb-1">国会発言の記録 ／ 非公式</p>
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">国会ウォッチ<span className="text-base font-medium text-stone-400 ml-1">（仮）</span></h1>
        <p className="text-stone-500 mt-2 max-w-xl">当選回数で同期に揃え、その中での活動量と世論とのズレを並べる。行や数字をタップで詳細へ。</p>
        <div className="mt-3 inline-block rounded bg-amber-100 border border-amber-300 text-amber-800 text-xs px-3 py-1">⚠ モックデータ（架空の議員・ダミー数値）。</div>

        <section className="mt-7">
          <h2 className="text-lg font-bold mb-3">全体マップ</h2>
          <ScatterMap />
        </section>

        <section className="mt-8">
          <h2 className="text-lg font-bold mb-3">注目</h2>
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
            <ViewsCard />
            <CohortDevCard />
            <RankCard title="質問主意書が多い議員" subtitle="内閣への文書質問の提出数（件）" rows={byShitsumon} />
            <RankCard title="世論との距離が大きい議員" subtitle="国民の重視課題と質疑構成のズレ・所属委員会の影響あり" rows={byDist} />
          </div>
          <p className="text-[11px] text-stone-400 mt-2">ランキングは収集データから自動生成（アクセス以外）。乖離・距離のランキングは事実の並べ替えで、評価ラベルではありません。</p>
        </section>

        <h2 className="text-lg font-bold mt-8 mb-1">全議員一覧</h2>
        <div className="flex flex-wrap items-center gap-3 mt-3 mb-3">
          <input type="search" placeholder="議員名で絞り込み" value={query} onChange={(e) => setQuery(e.target.value)}
            className="flex-1 min-w-[200px] px-3 py-2 rounded-md border border-stone-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600" />
          <label className="text-xs text-stone-500 flex items-center gap-2">会派
            <select value={group} onChange={(e) => setGroup(e.target.value)} className="px-2 py-2 rounded-md border border-stone-300 bg-white text-sm">
              {groups.map((g) => <option key={g} value={g}>{g === "all" ? "すべて" : g}</option>)}
            </select>
          </label>
          <span className="ml-auto text-sm text-stone-500 tabular-nums">{rows.length} 名</span>
        </div>

        <div className="flex items-center justify-between mb-1">
          <span className="text-[11px] text-stone-400">議員名・ヘッダーは固定／<span className="sm:hidden">→ </span>横スクロールで全項目<span className="sm:hidden"> →</span></span>
        </div>
        <div className="relative">
          <div ref={scRef} onScroll={onScroll} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}
            className="max-h-[70vh] overflow-auto border border-stone-200 rounded-lg bg-white">
            <table className="w-full text-sm">
              <thead><tr>
                {COLS.map((c) => (
                  <th key={c.key} onClick={() => toggle(c.key, c.num)}
                    className={`sticky top-0 z-10 bg-stone-100 px-3 py-3 text-[12px] tracking-wide border-b border-stone-200 cursor-pointer select-none whitespace-nowrap ${c.num ? "text-right" : "text-left"} ${sort.key === c.key ? "text-teal-700" : "text-stone-500"} ${c.key === "name" ? "left-0 z-30 shadow-[2px_0_3px_rgba(0,0,0,0.05)]" : ""}`}>
                    {c.label}<span className="text-[9px] ml-0.5">{sort.key === c.key ? (sort.dir === "asc" ? "▲" : "▼") : ""}</span>
                  </th>
                ))}
                <th className="sticky top-0 z-10 bg-stone-100 border-b border-stone-200 w-5"></th>
              </tr></thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.id} className="hover:bg-teal-50/40 cursor-pointer group" onClick={() => setSel({ member: m, tab: "cohort" })}>
                    <td className="sticky left-0 z-20 bg-white group-hover:bg-teal-50 px-3 py-2.5 font-semibold whitespace-nowrap border-b border-stone-100 group-hover:text-teal-800 shadow-[2px_0_3px_rgba(0,0,0,0.05)]">{m.name}</td>
                    <td className="px-3 py-2.5 text-stone-500 text-[13px] border-b border-stone-100 whitespace-nowrap">{m.group}</td>
                    <td className="px-3 py-2.5 text-stone-500 border-b border-stone-100">{m.house}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums border-b border-stone-100">{m.electionCount}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums border-b border-stone-100">{m.question}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums border-b border-stone-100">{devCell(m.cohortDev)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums border-b border-stone-100">{m.shitsumon}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums border-b border-stone-100">{m.lawProposal}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums border-b border-stone-100">{m.dist}</td>
                    <td className="px-1 text-stone-300 border-b border-stone-100 group-hover:text-teal-500">›</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className={`pointer-events-none absolute top-0 right-0 bottom-0 z-40 rounded-r-lg bg-gradient-to-l from-white via-white/70 to-transparent transition-opacity duration-300 ${more ? "opacity-100 w-16" : "opacity-0 w-0"}`} />
        </div>
        <p className="text-xs text-stone-400 mt-2">「同期乖離」＝同じ当選回数の議員の平均と比べた質疑数の乖離率（<span className="text-amber-700">マイナス</span>＝同期平均より少ない／<span className="text-teal-700">プラス</span>＝多い）。同期平均で正規化するため当選回数の層が違っても比較可。同期5人未満は「—」。年功・役職・所属委員会で活動は構造的に変わるため、相対値であって評価ではありません。</p>
        <footer className="mt-5 pt-3 border-t border-stone-200 text-xs text-stone-400 space-y-1">
          <p>
            集計対象期間：<span className="font-mono">{META.periodFrom} 〜 {META.periodUntil}</span>（この期間の国会活動を集計）
            <span className="mx-2 text-stone-300">/</span>
            データ収集日：<span className="font-mono">{META.collectedAt}</span>（この日時点で各ソースから取得）
          </p>
          <div className="flex justify-between items-center">
            <p>出典：国会会議録検索システム／衆参 質問主意書・議案情報・議員情報／内閣府 世論調査。非公式。</p>
            <p className="font-mono">mock v15</p>
          </div>
        </footer>
      </>
    );
  }

  function DetailView() {
    const m = sel.member;
    const d = distance(m.topics);
    const cs = cohortStats(m);
    const tab = sel.tab;
    const setTab = (t) => setSel({ member: m, tab: t });
    const tabs = [
      { key: "cohort", label: "同期内の位置" }, { key: "map", label: "世論関心マップ" },
      { key: "district", label: "選挙区で争った候補" },
      { key: "speech", label: `発言 ${num(m.speech)}` }, { key: "shitsumon", label: `質問主意書 ${num(m.shitsumon)}` },
      { key: "law", label: `議員立法 ${num(m.lawProposal)}` },
    ];
    const radarData = CATS.map((c) => ({ category: c.label, 世論: BENCH[c.key], 議員: m.topics[c.key] || 0 }));

    return (
      <>
        <button onClick={() => setSel(null)} className="text-sm text-teal-700 hover:underline mb-4">← 一覧へ戻る</button>
        <div className="flex items-baseline gap-3 flex-wrap">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">{m.name}</h1>
          <span className="text-sm text-stone-500">{m.group}・{m.house}議院</span>
          <span className="text-xs text-stone-500 bg-stone-100 rounded px-2 py-0.5">選挙区：{m.district}（{m.electionType}）</span>
          <span className="text-xs text-stone-500 bg-stone-100 rounded px-2 py-0.5">所属：{m.committee}</span>
        </div>
        <div className="flex flex-wrap gap-2 mt-4">
          {[["当選回数", `${m.electionCount}回`], ["在職(延べ概算)", `${m.tenureTotal}年`], ["初当選", `${m.firstElected}`],
            ["質疑", m.question], ["答弁(政府側)", m.answer], ["世論との距離", d]].map(([l, v]) => (
            <div key={l} className="rounded-md border border-stone-200 bg-white px-3 py-2 min-w-[84px]">
              <div className="text-[11px] text-stone-400">{l}</div>
              <div className="font-mono tabular-nums text-base">{typeof v === "number" ? num(v) : v}</div>
            </div>
          ))}
        </div>

        <div className="mt-6">
          <div className="text-[11px] text-stone-400 mb-1.5">表示する内容を選択</div>
          <div className="flex flex-wrap gap-1.5">
            {tabs.map((t) => (
              <button key={t.key} onClick={() => setTab(t.key)}
                className={`px-3 py-1.5 text-sm rounded-full border whitespace-nowrap transition-colors ${tab === t.key ? "bg-teal-600 border-teal-600 text-white font-medium shadow-sm" : "bg-white border-stone-300 text-stone-600 hover:border-teal-400 hover:text-teal-700"}`}>{t.label}</button>
            ))}
          </div>
        </div>

        <div className="mt-4">
          {tab === "cohort" && <CohortView m={m} cs={cs} />}
          {tab === "map" && (
            <div>
              <div className="flex gap-4 mb-2 text-xs text-stone-500">
                <span className="flex items-center gap-1.5"><span className="w-3.5 h-0.5 bg-teal-600 inline-block" />世論の重視課題</span>
                <span className="flex items-center gap-1.5"><span className="w-3.5 h-0.5 bg-amber-600 inline-block" />{m.name}の質疑</span>
              </div>
              <div style={{ width: "100%", height: 320 }} className="rounded-lg border border-stone-200 bg-white">
                <ResponsiveContainer>
                  <RadarChart data={radarData} outerRadius="72%">
                    <PolarGrid stroke="#e7e5e4" />
                    <PolarAngleAxis dataKey="category" tick={{ fontSize: 11, fill: "#57534e" }} />
                    <PolarRadiusAxis angle={90} domain={[0, 45]} tick={{ fontSize: 9, fill: "#a8a29e" }} tickFormatter={(v) => `${v}%`} />
                    <Radar dataKey="世論" stroke="#0f766e" fill="#0f766e" fillOpacity={0.18} strokeWidth={2} />
                    <Radar dataKey="議員" stroke="#b45309" fill="#b45309" fillOpacity={0.06} strokeWidth={2} strokeDasharray="5 3" />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
              <p className="text-xs text-stone-500 mt-3 leading-relaxed">世論の重視課題（内閣府調査・出典明記で引用）にこの議員の質疑構成を重ねたもの。<span className="font-semibold">世論との距離 {d}</span>。所属の{m.committee}で話題は構造的に偏るため一つの見方です。話題分類はAI推定（全議員一律・各発言へのリンクで確認可）。</p>
            </div>
          )}
          {tab === "district" && <DistrictView m={m} />}
          {tab === "speech" && <SimpleList kind="speech" m={m} />}
          {tab === "shitsumon" && <SimpleList kind="shitsumon" m={m} />}
          {tab === "law" && <SimpleList kind="law" m={m} />}
        </div>
        <footer className="mt-8 pt-3 border-t border-stone-200 text-xs text-stone-400 flex justify-between items-center">
          <span>集計：{META.periodFrom}〜{META.periodUntil} ／ 収集日：{META.collectedAt}</span>
          <span className="font-mono">mock v15</span>
        </footer>
      </>
    );
  }

  function CohortView({ m, cs }) {
    if (cs.dev == null)
      return <p className="text-sm text-stone-500 py-8">当選{m.electionCount}回の議員は{cs.size}人で、サンプルが5人未満のため同期内比較は表示しません。</p>;
    const less = cs.dev < 0;
    const vals = cs.vals, max = Math.max(...vals, 1), L = 20, R = 320;
    const x = (v) => L + (v / max) * (R - L);
    return (
      <div>
        <div className="rounded-lg border border-stone-200 bg-white px-4 py-3 mb-3">
          <div className="text-[12px] text-stone-500 mb-1">A. 同期平均との乖離（当選{m.electionCount}回・n={cs.size}）</div>
          <div className="text-sm">
            質疑数 <span className="font-mono">{m.question}</span> は、同期平均 <span className="font-mono">{cs.mean}</span> より
            <span className={`font-semibold ${less ? "text-amber-700" : "text-teal-700"}`}> {cs.dev > 0 ? "+" : ""}{cs.dev}%</span>
            <span className="text-stone-500">（{less ? "少ない" : "多い"}）</span>
          </div>
        </div>
        <div className="rounded-lg border border-stone-200 bg-white px-4 py-3">
          <div className="text-[12px] text-stone-500 mb-2">B. 分布プロット（同期{cs.size}人の質疑数・破線＝同期平均）</div>
          <svg viewBox="0 0 340 90" width="100%" role="img" aria-label={`当選${m.electionCount}回${cs.size}人の質疑数分布。同期平均は${cs.mean}、この議員は${m.question}。`}>
            <line x1={L} y1="60" x2={R} y2="60" stroke="#d6d3d1" strokeWidth="1" />
            <line x1={x(cs.mean)} y1="30" x2={x(cs.mean)} y2="60" stroke="#d6d3d1" strokeWidth="1" strokeDasharray="3 3" />
            <text x={x(cs.mean)} y="24" fill="#a8a29e" fontSize="10" textAnchor="middle">同期平均 {cs.mean}</text>
            {vals.map((v, i) => v !== m.question ? (
              <circle key={i} cx={x(v)} cy={i % 2 ? 60 : 48} r="5" fill="#a8a29e" opacity="0.55" />
            ) : null)}
            <circle cx={x(m.question)} cy="60" r="6.5" fill={less ? "#b45309" : "#0f766e"} />
            <text x={x(m.question)} y="80" fill={less ? "#b45309" : "#0f766e"} fontSize="11" textAnchor="middle">この議員 {m.question}</text>
            <text x={L} y="80" fill="#a8a29e" fontSize="10">0</text>
            <text x={R} y="80" fill="#a8a29e" fontSize="10" textAnchor="end">{max}（質疑数）</text>
          </svg>
        </div>
        <div className="rounded-lg border border-stone-200 bg-white px-4 py-3 mt-3">
          <div className="text-[12px] text-stone-500 mb-2">同期の議員（当選{m.electionCount}回・{cs.size}人）— タップで詳細へ</div>
          <div className="space-y-0.5">
            {[...cs.peers].sort((a, b) => b.question - a.question).map((p) => {
              const pdev = Math.round(((p.question - cs.mean) / cs.mean) * 100);
              const self = p.id === m.id;
              return (
                <div key={p.id}
                  onClick={() => !self && setSel({ member: { ...p, dist: distance(p.topics), cohortDev: cohortStats(p).dev }, tab: "cohort" })}
                  className={`flex items-center gap-2 px-2 py-1.5 rounded ${self ? "bg-teal-50" : "cursor-pointer hover:bg-stone-50"}`}>
                  <span className={`text-sm flex-1 truncate ${self ? "font-bold text-teal-800" : "font-medium"}`}>{p.name}{self ? "（表示中）" : ""}</span>
                  <span className="text-[11px] text-stone-500 w-9 text-right">{SHORT_PARTY[p.group]}</span>
                  <span className="font-mono text-[12px] text-stone-600 w-9 text-right">{p.question}</span>
                  <span className={`font-mono text-[12px] w-12 text-right ${pdev < 0 ? "text-amber-700" : "text-teal-700"}`}>{pdev > 0 ? "+" : ""}{pdev}%</span>
                  <span className={`text-xs w-3 ${self ? "text-transparent" : "text-teal-600"}`}>›</span>
                </div>
              );
            })}
          </div>
        </div>
        <p className="text-xs text-stone-400 mt-3">同じ当選回数の平均と比べた相対値です。年功・役職・所属委員会で活動は構造的に変わるため、乖離そのものが評価を意味するわけではありません。</p>
      </div>
    );
  }

  function DistrictView({ m }) {
    const e = ELECTIONS[m.id];
    const rematch = e.races.length > 1 && e.races[0].candidates[1]?.name === e.races[1].candidates[1]?.name;
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2 flex-wrap text-sm">
          <span className="font-semibold">{e.district}</span>
          <span className="text-xs text-stone-500 bg-stone-100 rounded px-2 py-0.5">{e.electionType}</span>
          {rematch && <span className="text-xs text-amber-700 bg-amber-100 rounded px-2 py-0.5">因縁の再戦（リターンマッチ）</span>}
        </div>
        {e.races.map((race, ri) => {
          const v0 = race.candidates[0].votes, v1 = race.candidates[1]?.votes || 0;
          const marginPct = Math.round(((v0 - v1) / v0) * 100);
          const maxv = v0;
          return (
            <div key={ri} className="rounded-lg border border-stone-200 bg-white p-4">
              <div className="flex items-baseline justify-between mb-3">
                <span className="text-sm font-semibold">{race.year}年</span>
                <span className="text-[11px] text-stone-500">当落差 {marginPct}%（{num(v0 - v1)}票）{marginPct <= 5 ? "・激戦" : ""}</span>
              </div>
              <div className="space-y-2">
                {race.candidates.map((c, ci) => {
                  const isMember = c.memberId === m.id;
                  const linkable = c.memberId && c.memberId !== m.id;
                  const lost = c.result === "落選";
                  return (
                    <div key={ci} className="flex items-center gap-2">
                      <span className={`text-[11px] w-9 text-center rounded px-1 py-0.5 ${c.result === "当選" ? "bg-teal-100 text-teal-700" : c.result === "次点" ? "bg-stone-200 text-stone-600" : "bg-stone-100 text-stone-400"}`}>{c.result}</span>
                      <div className="relative flex-1 h-6 rounded bg-stone-100 overflow-hidden">
                        <div className="absolute inset-y-0 left-0 rounded" style={{ width: `${Math.round((c.votes / maxv) * 100)}%`, background: `rgba(${PARTY_RGBA[c.party] || "136,135,128"},0.34)` }} />
                        <div className="absolute inset-y-0 left-2 flex items-center gap-1.5">
                          <span className={`text-sm ${isMember ? "font-bold" : lost && !linkable ? "text-stone-400" : "font-medium"}`}>{c.name}</span>
                          <span className="text-[11px] text-stone-500">{SHORT_PARTY[c.party] || c.party}</span>
                          {linkable && (
                            <button onClick={() => { const t = MOCK.find((x) => x.id === c.memberId); if (t) setSel({ member: { ...t, dist: distance(t.topics), cohortDev: cohortStats(t).dev }, tab: "cohort" }); }}
                              className="text-[11px] text-teal-700 underline">現職→</button>
                          )}
                        </div>
                        <div className="absolute inset-y-0 right-2 flex items-center font-mono text-[12px] text-stone-600">{num(c.votes)}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        <p className="text-xs text-stone-400">同じ選挙区で争った候補（落選者含む）。得票・当落は選挙時点の公表結果（一次情報・出典明記）。かつての挑戦者が現在は現職の場合はリンクで辿れます。{m.electionType === "小選挙区" && "小選挙区は定数1のため、現在この区の現職はこの議員のみ。比較は過去に争った候補との対戦です。"}</p>
      </div>
    );
  }

  function SimpleList({ kind, m }) {
    const cnt = kind === "speech" ? m.speech : kind === "shitsumon" ? m.shitsumon : m.lawProposal;
    if (!cnt) return <p className="text-sm text-stone-400 py-8 text-center">この区分の記録はありません。</p>;
    const shown = Math.min(cnt, 6);
    const T = ["物価高対策", "社会保障", "エネルギー政策", "防災体制", "教育無償化", "外交方針"];
    return (
      <div className="space-y-2">
        {Array.from({ length: shown }, (_, i) => (
          <div key={i} className="rounded-md border border-stone-200 bg-white px-4 py-3 flex items-center gap-3">
            <span className="text-xs text-stone-400 font-mono whitespace-nowrap">2024-{String((i % 12) + 1).padStart(2, "0")}</span>
            <p className="text-sm text-stone-800 flex-1">
              {kind === "speech" ? `${T[i % T.length]}について政府の見解を質す（モック抜粋）` :
               kind === "shitsumon" ? `${T[i % T.length]}の運用に関する質問主意書` : `${T[i % T.length]}推進法案`}
            </p>
            <span className="text-teal-700 text-xs whitespace-nowrap">{kind === "law" ? "審議中" : "↗"}</span>
          </div>
        ))}
        {cnt > shown && <p className="text-xs text-stone-400 pt-2">全 {num(cnt)} 件中 上位 {shown} 件（モック）。実装版は全件＋ページング＋公式リンク。</p>}
      </div>
    );
  }
}
