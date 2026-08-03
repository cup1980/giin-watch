import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import data from "./data/site_data.json";
import "./App.css";

const VERSION = "v0.1.0";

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

const COLS = [
  { key: "name", label: "議員", num: false },
  { key: "group", label: "会派", num: false },
  { key: "house", label: "院", num: false },
  { key: "electionCount", label: "当選", num: true },
  { key: "questionCount", label: "質疑", num: true },
  { key: "cohortScore", label: "同期比", num: true },
  { key: "answerCount", label: "答弁", num: true },
  { key: "procedureCount", label: "議事進行", num: true },
];

function fmtDate(s) {
  return s ? s.replaceAll("-", "/") : "";
}

// 同期内の位置を日本語にする。パーセンタイルは「自分より下が何%か」なので、
// 上位◯% に直すときは 100 から引く。最上位は 0% になってしまうため順位で言い換える。
function rankPhrase(m) {
  const n = m.cohortSize;
  const rank = Math.max(1, Math.round((100 - m.cohortPercentile) / 100 * (n - 1)) + 1);
  if (rank === 1) return `最も多い議員（${n}名中1位）`;
  if (rank === n) return `最も少ない議員（${n}名中${n}位）`;
  const topPct = Math.round((rank / n) * 100);
  return `${n}名中${rank}位（上位${topPct}%）`;
}

export default function App() {
  const periods = data.periods;
  const [pIdx, setPIdx] = useState(0);
  const period = periods[pIdx];

  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("all");
  const [house, setHouse] = useState("all");
  const [onlyActive, setOnlyActive] = useState(true);
  const [sort, setSort] = useState({ key: "questionCount", dir: "desc" });
  const [sel, setSel] = useState(null);

  // 遷移時は先頭から表示
  useEffect(() => {
    if (sel) window.scrollTo({ top: 0 });
  }, [sel]);
  // 期間を変えたら選択を解除（期間ごとに数値が変わるため）
  useEffect(() => setSel(null), [pIdx]);

  const groups = useMemo(
    () => ["all", ...Array.from(new Set(period.members.map((m) => m.group))).sort()],
    [period]
  );

  const rows = useMemo(() => {
    const r = period.members.filter((m) => {
      if (onlyActive && !m.active) return false;
      if (query && !m.name.replace(/\s/g, "").includes(query.replace(/\s/g, ""))) return false;
      if (group !== "all" && m.group !== group) return false;
      if (house !== "all" && m.house !== house) return false;
      return true;
    });
    const { key, dir } = sort;
    const col = COLS.find((c) => c.key === key);
    return [...r].sort((a, b) => {
      let av = a[key], bv = b[key];
      if (col.num) {
        av = av == null ? -Infinity : av;
        bv = bv == null ? -Infinity : bv;
      } else {
        av = av || ""; bv = bv || "";
      }
      if (av < bv) return dir === "asc" ? -1 : 1;
      if (av > bv) return dir === "asc" ? 1 : -1;
      return 0;
    });
  }, [period, query, group, house, onlyActive, sort]);

  const toggle = (key, isNum) =>
    setSort((s) =>
      s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: isNum ? "desc" : "asc" }
    );

  return (
    <div className="wrap">
      <header className="head">
        <p className="eyebrow">国会での発言の記録 ／ 非公式</p>
        <h1>国会ウォッチ</h1>
        <p className="lede">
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
          <p className="note">
            2026年2月の衆議院選挙で顔ぶれが変わったため、期間をまたいだ比較はしていません。
            数値・順位はいずれも選択中の期間の中だけで計算しています。
          </p>
        )}
      </header>

      {!sel ? (
        <ListView />
      ) : (
        <DetailView />
      )}

      <footer className="foot">
        <p>
          集計期間 <span className="mono">{fmtDate(period.dateFrom)}〜{fmtDate(period.dateUntil)}</span>
          ／ データ収集日 <span className="mono">{(period.collectedAt || "").slice(0, 10).replaceAll("-", "/")}</span>
        </p>
        <p>出典：{data.meta.sources.join("／")}。本サイトは公開情報を整理した非公式のものです。</p>
        <p className="ver">{VERSION}</p>
      </footer>
    </div>
  );

  function ScoreBar({ score }) {
    if (score == null) return <span className="dim">—</span>;
    const w = Math.abs(score) / 2; // 0〜50%
    return (
      <span className="sbar">
        <span className="strack">
          <span className="sbase" />
          <span
            className={`sfill ${score < 0 ? "neg" : "pos"}`}
            style={{ width: `${w}%`, [score < 0 ? "right" : "left"]: "50%" }}
          />
        </span>
        <span className="sval">{score > 0 ? `+${score}` : score}</span>
      </span>
    );
  }

  function RankCard({ title, subtitle, rows: rs, render }) {
    const max = Math.max(...rs.map((r) => Math.abs(r.v)), 1);
    return (
      <div className="card">
        <div className="chead">
          <span className="cbar" />
          <span className="ctitle">{title}</span>
        </div>
        {subtitle && <p className="csub">{subtitle}</p>}
        <div className="blist">
          {rs.map((r, i) => (
            <div key={r.m.id} className="brow" onClick={() => setSel(r.m)}>
              <span className="brank" style={{ color: i < 3 ? MEDAL[i] : "#a8a29e" }}>{i + 1}</span>
              <div className="btrack">
                <div className="bfill" style={{ width: `${(Math.abs(r.v) / max) * 100}%`, background: rgba(r.m.group, i < 3 ? 0.5 : 0.34) }} />
                <div className="blabel">
                  <span className="bname">{r.m.name}</span>
                  <span className="bmeta">{r.m.group}・{r.m.house}・{r.m.electionCount}回</span>
                </div>
                <div className="bval">{render(r)}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  function ListView() {
    const active = period.members.filter((m) => m.active);
    const scored = active.filter((m) => m.cohortScore != null);

    const topQ = [...active].sort((a, b) => b.questionCount - a.questionCount).slice(0, 5)
      .map((m) => ({ m, v: m.questionCount }));
    const [mode, setMode] = useState("多い");
    const byScore = [...scored]
      .sort((a, b) => (mode === "多い" ? b.cohortScore - a.cohortScore : a.cohortScore - b.cohortScore))
      .slice(0, 5).map((m) => ({ m, v: Math.abs(m.cohortScore) || 1 }));
    const topChair = [...active].filter((m) => m.procedureCount > 0)
      .sort((a, b) => b.procedureCount - a.procedureCount).slice(0, 5)
      .map((m) => ({ m, v: m.procedureCount }));

    // 横スクロールの状態（並べ替えで位置が戻らないよう保持する）
    const scRef = useRef(null);
    const posRef = useRef({ left: 0, top: 0 });
    const [more, setMore] = useState(false);
    useLayoutEffect(() => {
      const el = scRef.current;
      if (el) {
        el.scrollLeft = posRef.current.left;
        setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
      }
    });
    const onScroll = () => {
      const el = scRef.current;
      if (!el) return;
      posRef.current = { left: el.scrollLeft, top: el.scrollTop };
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
              rows={topQ} render={(r) => num(r.m.questionCount)} />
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
              <p className="csub">当選回数と院が同じ議員の中での質疑数の順位。中央値が0、最多が+100</p>
              <div className="blist">
                {byScore.map((r, i) => (
                  <div key={r.m.id} className="brow" onClick={() => setSel(r.m)}>
                    <span className="brank" style={{ color: i < 3 ? MEDAL[i] : "#a8a29e" }}>{i + 1}</span>
                    <div className="btrack">
                      <div className="bfill" style={{ width: `${Math.abs(r.m.cohortScore)}%`, background: rgba(r.m.group, i < 3 ? 0.5 : 0.34) }} />
                      <div className="blabel">
                        <span className="bname">{r.m.name}</span>
                        <span className="bmeta">{r.m.group}・{r.m.house}・{r.m.electionCount}回</span>
                      </div>
                      <div className="bval">
                        <span className={r.m.cohortScore < 0 ? "neg" : "pos"}>
                          {r.m.cohortScore > 0 ? `+${r.m.cohortScore}` : r.m.cohortScore}
                        </span>
                        <span className="sub">質疑{r.m.questionCount}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            {topChair.length > 0 && (
              <RankCard title="議事進行が多い議員"
                subtitle="委員長など議事を進める発言。質疑には含めていません"
                rows={topChair} render={(r) => num(r.m.procedureCount)} />
            )}
          </div>
        </section>

        <section className="sec">
          <h2>議員一覧</h2>
          <div className="controls">
            <input className="search" type="search" placeholder="議員名で絞り込み"
              value={query} onChange={(e) => setQuery(e.target.value)} />
            <label>会派
              <select value={group} onChange={(e) => setGroup(e.target.value)}>
                {groups.map((g) => <option key={g} value={g}>{g === "all" ? "すべて" : g}</option>)}
              </select>
            </label>
            <label>院
              <select value={house} onChange={(e) => setHouse(e.target.value)}>
                <option value="all">すべて</option><option value="衆">衆議院</option><option value="参">参議院</option>
              </select>
            </label>
            <label className="chk">
              <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} />
              発言のあった議員のみ
            </label>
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
                    <tr key={m.id} onClick={() => setSel(m)}>
                      <td className="fix nm">{m.name}</td>
                      <td className="dim">{m.group}</td>
                      <td className="dim">{m.house}</td>
                      <td className="n">{m.electionCount}</td>
                      <td className="n strong">{num(m.questionCount)}</td>
                      <td className="n"><ScoreBar score={m.cohortScore} /></td>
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
          <p className="note">
            「同期比」は当選回数と院が同じ議員の中での質疑数の順位を、中央値0・最多+100・最少−100として表したものです。
            同じ当選回数の議員が5人に満たない場合は「—」になります。
            発言の機会は役職や所属委員会によって構造的に変わるため、数値がそのまま評価を意味するものではありません。
          </p>
        </section>
      </>
    );
  }

  function DetailView() {
    const m = sel;
    const cohort = period.cohorts.find((c) => c.house === m.house && c.electionCount === m.electionCount);
    const peers = period.members
      .filter((x) => x.active && x.house === m.house && x.electionCount === m.electionCount)
      .sort((a, b) => b.questionCount - a.questionCount);

    return (
      <>
        <button className="back" onClick={() => setSel(null)}>← 一覧へ戻る</button>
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
          <p className="note">
            この期間、{m.chairOf.slice(0, 3).join("・")}で議事進行役（委員長等）を務めています。
            議事進行の発言は質疑に含めていません。
          </p>
        )}

        <section className="sec">
          <h2>同じ当選回数の議員との比較</h2>
          {m.cohortScore == null ? (
            <p className="note">
              {m.house}議院・当選{m.electionCount}回の議員は{cohort ? cohort.size : 0}名で、
              5名に満たないため比較を表示していません。
            </p>
          ) : (
            <>
              <p className="lead">
                質疑<b>{num(m.questionCount)}回</b>は、同じ当選回数の議員{m.cohortSize}名の中で
                <b> {rankPhrase(m)}</b>です（同期の中央値は{m.cohortMedian}回）。
              </p>
              <div className="peers">
                {peers.map((p) => (
                  <div key={p.id} className={`peer ${p.id === m.id ? "self" : ""}`}
                    onClick={() => p.id !== m.id && setSel(p)}>
                    <span className="pname">{p.name}{p.id === m.id ? "（表示中）" : ""}</span>
                    <span className="pgrp">{p.group}</span>
                    <span className="ptrack">
                      <span className="pfill" style={{ width: `${(p.questionCount / Math.max(...peers.map((x) => x.questionCount), 1)) * 100}%`, background: rgba(p.group, 0.38) }} />
                    </span>
                    <span className="pval">{num(p.questionCount)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>

        {m.meetings.length > 0 && (
          <section className="sec">
            <h2>よく発言した会議</h2>
            <div className="meets">
              {m.meetings.map((x) => (
                <div key={x.name} className="meet">
                  <span>{x.name}</span><span className="mono">{x.count}回</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {m.committees.length > 0 && (
          <section className="sec">
            <h2>所属委員会</h2>
            <div className="chips">
              {m.committees.map((c, i) => (
                <span key={i} className="chip">
                  {c.name}{c.role ? <b>（{c.role}）</b> : null}
                </span>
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
      </>
    );
  }
}
