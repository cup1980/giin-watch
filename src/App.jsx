import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import data from "./data/site_data.json";
import "./App.css";

const VERSION = "v0.7.0";

// 会派の表示色（党派色を避けた識別用の中立パレット）
const PARTY_RGBA = {
  自民: "136,135,128", 中道: "29,158,117", 維新: "186,117,23",
  国民: "127,119,221", 公明: "55,138,221", 共産: "216,90,48",
  参政: "99,153,34", みらい: "120,113,108", 立憲: "29,158,117",
  民主: "127,119,221", れ新: "216,90,48", 社民: "186,117,23",
  沖縄: "99,153,34", 保守: "136,135,128", みら: "120,113,108",
  無: "160,160,155", 無所属: "160,160,155",
};
const rgba = (g, a) => `rgba(${PARTY_RGBA[g] || "136,135,128"},${a})`;
const MEDAL = ["#d4a017", "#9ca3af", "#b07a52"];
const num = (v) => (v == null ? "—" : v.toLocaleString("ja-JP"));
const fmtDate = (s) => (s ? s.replaceAll("-", "/") : "");

const COLS = [
  { key: "name", label: "議員", num: false },
  { key: "group", label: "会派", num: false },
  { key: "house", label: "院", num: false },
  { key: "electionCount", label: "当選", num: true },
  { key: "questionCount", label: "質疑", num: true },
  { key: "cohortPercentile", label: "同期の中で", num: true },
  { key: "answerCount", label: "答弁", num: true },
  { key: "procedureCount", label: "議事進行", num: true },
];

// URL（/giin/{id}/）から議員を解決する。SEO用の静的ページと同じURL体系を
// SPA側でも実URLとして扱い、直リンク・共有・クローラの認識を一致させる。
function pathMemberOf(period) {
  if (typeof window === "undefined") return null;
  const mt = window.location.pathname.match(/^\/giin\/([^/]+)\/?$/);
  if (!mt) return null;
  return period.members.find((x) => x.id === decodeURIComponent(mt[1])) || null;
}

// 同期内の位置を5段階の帯にする。順位ベースなので突出値に影響されない。
// 数値1つ（±100等）に押し込めると突出組の差が消えるため、一覧は帯で丸め、
// 乖離の大きさそのものは詳細の分布プロットで見せる二段構成にしている。
function bandOf(p) {
  if (p == null) return null;
  if (p >= 80) return { k: 4, label: "同期の上位", tone: "#0f766e" };
  if (p >= 60) return { k: 3, label: "やや多い", tone: "#3d9488" };
  if (p >= 40) return { k: 2, label: "同期なみ", tone: "#78716c" };
  if (p >= 20) return { k: 1, label: "やや少ない", tone: "#c99552" };
  return { k: 0, label: "同期の下位", tone: "#b45309" };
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

function BandCell({ p }) {
  const b = bandOf(p);
  if (!b) return <span className="dim">—</span>;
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
              style={{ width: `${(Math.abs(r.v) / max) * 100}%`, background: rgba(r.m.group, i < 3 ? 0.5 : 0.34) }} />
            <div className="blabel">
              <span className="bname">{r.m.name}</span>
              {!hideMeta && (
                <span className="bmeta">
                  {ecTag ? `${r.m.house}・${r.m.electionCount}回` : `${r.m.group}・${r.m.house}・${r.m.electionCount}回`}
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

// 同期の中での位置カード。多い／少ないを切り替える。
function CohortCard({ scored, onPick }) {
  const [mode, setMode] = useState("多い");
  const rows = [...scored]
    .sort((a, b) =>
      mode === "多い"
        ? (b.cohortPercentile - a.cohortPercentile) || (b.questionCount - a.questionCount)
        : (a.cohortPercentile - b.cohortPercentile) || (a.questionCount - b.questionCount))
    .slice(0, 5)
    .map((m) => ({ m, v: mode === "多い" ? m.cohortPercentile || 1 : 100 - m.cohortPercentile || 1 }));
  return (
    <div className="card">
      <div className="chead">
        <span className="cbar" />
        <span className="ctitle">同期の中での位置</span>
        <span className="toggle">
          {["多い", "少ない"].map((x) => (
            <button key={x} className={mode === x ? "on" : ""} onClick={() => setMode(x)}>{x}</button>
          ))}
        </span>
      </div>
      <p className="csub">当選回数と院が同じ議員の中での質疑数の位置</p>
      <BarList rows={rows} onPick={onPick} ecTag hideMeta
        render={(r) => (
          <>
            <span style={{ color: bandOf(r.m.cohortPercentile)?.tone }}>{bandOf(r.m.cohortPercentile)?.label}</span>
            <span className="sub">質疑{r.m.questionCount}</span>
          </>
        )} />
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
      <input className="search" type="search" placeholder="議員名で絞り込み"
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
              <title>{p2.name}（質疑{p2.questionCount}回）タップで詳細へ</title>
            </circle>
          ) : null
        )}
        <circle cx={x(me.questionCount)} cy="66" r="6.5" fill="var(--accent)" />
        {hov ? (
          <text x={clampX(x(hov.questionCount))} y="15" fontSize="11.5" fill="var(--ink)"
            fontWeight="600" textAnchor="middle" pointerEvents="none">
            {hov.name}（{hov.questionCount}回）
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

function ListView({ period, rows, sort, toggle, groups, filters, setFilters, dq, onSearch, onPick }) {
  const active = period.members.filter((m) => m.active);
  const scored = active.filter((m) => m.cohortPercentile != null);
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
      </dl>

      <section className="sec">
        <h2>注目</h2>
        <div className="cards">
          <RankCard title="質疑が多い議員" subtitle="国会で質問に立った回数"
            rows={topQ} onPick={onPick} render={(r) => num(r.m.questionCount)} />
          <CohortCard scored={scored} onPick={onPick} />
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

        <p className="hint">議員名は固定／横スクロールで全項目</p>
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
                    <td className="fix nm">{m.name}</td>
                    <td className="dim">{m.group}</td>
                    <td className="dim">{m.house}</td>
                    <td className="n">{m.electionCount}</td>
                    <td className="n strong">{num(m.questionCount)}</td>
                    <td className="n"><BandCell p={m.cohortPercentile} /></td>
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
          「同期の中で」は、当選回数と院が同じ議員の中での質疑数の位置を5段階の帯で表したものです
          （上位20%＝「同期の上位」など、順位ベースのため一部の突出した議員に影響されません）。
          同じ当選回数の議員が5人に満たない場合は「—」になります。
          発言の機会は役職や所属委員会によって構造的に変わるため、帯がそのまま評価を意味するものではありません。
        </p>
      </section>
    </>
  );
}

/* ───────── 詳細 ───────── */

function DetailView({ m, period, onPick, onBack }) {
  const cohort = period.cohorts.find((c) => c.house === m.house && c.electionCount === m.electionCount);
  const peers = period.members
    .filter((x) => x.active && x.house === m.house && x.electionCount === m.electionCount)
    .sort((a, b) => b.questionCount - a.questionCount);
  const navItems = [
    { id: "sec-cohort", label: "同期との比較", show: true },
    { id: "sec-speeches", label: "質疑の記録", show: (m.recentQuestions || []).length > 0 },
    { id: "sec-meetings", label: "よく発言した会議", show: m.meetings.length > 0 },
    { id: "sec-committees", label: "所属委員会", show: m.committees.length > 0 },
  ].filter((x) => x.show);
  const peerMax = Math.max(...peers.map((x) => x.questionCount), 1);

  return (
    <div className="detail">
      <button className="back" onClick={onBack}>← 一覧へ戻る</button>
      <div className="dhead">
        <h1>{m.name}</h1>
        <span className="dim">{m.groupFull || m.group}・{m.house}議院</span>
        <span className="chip">選挙区：{m.district}（{m.districtType}）</span>
        <span className="chip">当選{m.electionCount}回{m.firstElected ? `・初当選${m.firstElected}年` : ""}</span>
      </div>

      <div className="stats">
        {[["質疑", m.questionCount], ["答弁", m.answerCount], ["議事進行", m.procedureCount],
          ["質疑の文字数", m.questionChars]].map(([l, v]) => (
          <div key={l} className="stat"><div className="sl">{l}</div><div className="sv">{num(v)}</div></div>
        ))}
      </div>

      {m.chairOf.length > 0 && (
        <p className="note readblock">
          この期間、{m.chairOf.slice(0, 3).join("・")}で議事進行役（委員長等）を務めています。
          議事進行の発言は質疑に含めていません。
        </p>
      )}

      {navItems.length > 1 && <PageNav items={navItems} />}

      <section className="sec" id="sec-cohort">
        <h2>同じ当選回数の議員との比較</h2>
        {m.cohortPercentile == null ? (
          <p className="note readblock">
            {m.house}議院・当選{m.electionCount}回の議員は{cohort ? cohort.size : 0}名で、
            5名に満たないため比較を表示していません。
          </p>
        ) : (
          <>
            <p className="lead readblock">
              質疑<b>{num(m.questionCount)}回</b>は、同じ当選回数の議員{m.cohortSize}名の中で
              <b> {rankPhrase(m)}</b>です（同期の中央値は{m.cohortMedian}回）。
            </p>
            <Dotplot me={m} peers={peers} median={m.cohortMedian} onPick={onPick} />
            <div className="peers">
              {peers.map((p) => (
                <div key={p.id} className={`peer ${p.id === m.id ? "self" : ""}`}
                  onClick={() => p.id !== m.id && onPick(p)}>
                  <span className="pname">{p.name}{p.id === m.id ? "（表示中）" : ""}</span>
                  <span className="pgrp">{p.group}</span>
                  <span className="ptrack">
                    <span className="pfill"
                      style={{ width: `${(p.questionCount / peerMax) * 100}%`, background: rgba(p.group, 0.38) }} />
                  </span>
                  <span className="pval">{num(p.questionCount)}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {(m.recentQuestions || []).length > 0 && (
        <section className="sec" id="sec-speeches">
          <h2>質疑の記録</h2>
          <div className="rqs">
            {m.recentQuestions.map((q, i) => (
              <div key={i} className="rq">
                <div className="rqhead">
                  <span className="mono">{fmtDate(q.date)}</span>
                  <span className="rqmeet">{q.meeting}</span>
                </div>
                <p className="rqbody">{q.excerpt}</p>
                {q.url && <a className="rqlink" href={q.url} target="_blank" rel="noreferrer">会議録で全文を読む ↗</a>}
              </div>
            ))}
          </div>
          <p className="note readblock">
            選択中の期間内で新しい順に最大10件。抜粋は発言の冒頭部分（挨拶等を除く約400字まで）で、
            全文は国会会議録検索システムでご覧いただけます。
          </p>
        </section>
      )}

      {m.meetings.length > 0 && (
        <section className="sec" id="sec-meetings">
          <h2>よく発言した会議</h2>
          <div className="meets">
            {m.meetings.map((x) => (
              <div key={x.name} className="meet"><span>{x.name}</span><span className="mono">{x.count}回</span></div>
            ))}
          </div>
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
  const periods = data.periods;
  const [pIdx, setPIdx] = useState(0);
  const period = periods[pIdx];

  const [dq, setDq] = useState("");   // 検索実行後の絞り込み語
  const [filters, setFilters] = useState({ group: "all", house: "all", onlyActive: true });
  const [sort, setSort] = useState({ key: "questionCount", dir: "desc" });
  const [sel, setSel] = useState(() => pathMemberOf(periods[0]));

  useEffect(() => { if (sel) window.scrollTo({ top: 0 }); }, [sel]);

  // 選択とURLを同期（pushで履歴に積む。戻る/進むはpopstateで復元）
  const openMember = (m, push = true) => {
    setSel(m);
    const url = m ? `/giin/${m.id}/` : "/";
    if (push) window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  };
  useEffect(() => {
    const onPop = () => setSel(pathMemberOf(period));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [period]);

  // 期間を切り替えても議員は開いたままにし、その期間の数値に差し替える。
  // その期間のデータが無い（在職外など）場合だけ一覧へ戻す。
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; }
    if (!sel) return;
    const next = period.members.find((x) => x.id === sel.id);
    if (next) setSel(next);
    else { setSel(null); window.history.replaceState(null, "", "/"); }
  }, [pIdx]);

  const groups = useMemo(
    () => ["all", ...Array.from(new Set(period.members.map((m) => m.group))).sort()],
    [period]
  );

  const rows = useMemo(() => {
    const r = period.members.filter((m) => {
      if (filters.onlyActive && !m.active) return false;
      if (dq && !m.name.replace(/\s/g, "").includes(dq.replace(/\s/g, ""))) return false;
      if (filters.group !== "all" && m.group !== filters.group) return false;
      if (filters.house !== "all" && m.house !== filters.house) return false;
      return true;
    });
    const { key, dir } = sort;
    const col = COLS.find((c) => c.key === key);
    return r.sort((a, b) => {
      let av = a[key], bv = b[key];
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

  return (
    <div className="wrap">
      <header className="head">
        <p className="eyebrow">国会での発言の記録 ／ 非公式</p>
        <h1>
          <a href="/" className="sitetitle"
            onClick={(e) => { e.preventDefault(); openMember(null); window.scrollTo({ top: 0 }); }}>
            国会ウォッチ
          </a>
        </h1>
        <p className="lede readblock">
          各議員が国会でどれだけ質疑をしているかを、当選回数の近い議員どうしで比べられるようにしたデータベースです。
        </p>
        <div className="periodbar">
          <span className="plabel">期間</span>
          {periods.map((p, i) => (
            <button key={p.label} className={`pbtn ${i === pIdx ? "on" : ""}`} onClick={() => setPIdx(i)}>
              {fmtDate(p.dateFrom)}〜{fmtDate(p.dateUntil)}
            </button>
          ))}
        </div>
        {periods.length > 1 && (
          <p className="note readblock">
            2026年2月の衆議院選挙で顔ぶれが変わったため、期間をまたいだ比較はしていません。
            数値・順位はいずれも選択中の期間の中だけで計算しています。
          </p>
        )}
      </header>

      {!sel ? (
        <ListView period={period} rows={rows} sort={sort} toggle={toggle} groups={groups}
          filters={filters} setFilters={setFilters} dq={dq} onSearch={setDq} onPick={openMember} />
      ) : (
        <DetailView m={sel} period={period} onPick={openMember} onBack={() => openMember(null)} />
      )}

      <footer className="foot">
        <p>
          集計期間 <span className="mono">{fmtDate(period.dateFrom)}〜{fmtDate(period.dateUntil)}</span>
          ／ データ収集日 <span className="mono">{fmtDate((period.collectedAt || "").slice(0, 10))}</span>
        </p>
        <p>出典：{data.meta.sources.join("／")}。本サイトは公開情報を整理した非公式のものです。</p>
        <p className="ver">{VERSION}</p>
      </footer>

      <ToTop />
    </div>
  );
}
