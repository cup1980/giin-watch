import { useMemo, useState } from "react";
import data from "./data/members.json";

const VERSION = "v1";

const COLUMNS = [
  { key: "name", label: "議員", numeric: false },
  { key: "groups", label: "会派", numeric: false },
  { key: "houses", label: "院", numeric: false },
  { key: "speechCount", label: "発言", numeric: true },
  { key: "questionCount", label: "質疑", numeric: true },
  { key: "answerCount", label: "答弁", numeric: true },
  { key: "charCount", label: "文字数", numeric: true },
];

function num(v) {
  return v == null ? "—" : v.toLocaleString("ja-JP");
}

export default function App() {
  const { meta, members } = data;
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("all");
  const [house, setHouse] = useState("all");
  const [sort, setSort] = useState({ key: "speechCount", dir: "desc" });

  const collectedCount = members.filter((m) => m.collected).length;

  const groupOptions = useMemo(() => {
    const s = new Set();
    members.forEach((m) => (m.groups || []).forEach((g) => s.add(g)));
    return ["all", ...Array.from(s).sort()];
  }, [members]);

  const houseOptions = useMemo(() => {
    const s = new Set();
    members.forEach((m) => (m.houses || []).forEach((h) => s.add(h)));
    return ["all", ...Array.from(s).sort()];
  }, [members]);

  const maxSpeech = useMemo(
    () => Math.max(1, ...members.map((m) => m.speechCount || 0)),
    [members]
  );

  const rows = useMemo(() => {
    let r = members.filter((m) => {
      if (query && !m.name.includes(query) && !(m.nameYomi || "").includes(query))
        return false;
      if (group !== "all" && !(m.groups || []).includes(group)) return false;
      if (house !== "all" && !(m.houses || []).includes(house)) return false;
      return true;
    });
    const { key, dir } = sort;
    const col = COLUMNS.find((c) => c.key === key);
    r = [...r].sort((a, b) => {
      let av, bv;
      if (col.numeric) {
        av = a[key] ?? -1;
        bv = b[key] ?? -1;
      } else {
        av = Array.isArray(a[key]) ? a[key].join() : a[key] || "";
        bv = Array.isArray(b[key]) ? b[key].join() : b[key] || "";
      }
      if (av < bv) return dir === "asc" ? -1 : 1;
      if (av > bv) return dir === "asc" ? 1 : -1;
      return 0;
    });
    return r;
  }, [members, query, group, house, sort]);

  function toggleSort(key) {
    setSort((s) =>
      s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { key, dir: COLUMNS.find((c) => c.key === key).numeric ? "desc" : "asc" }
    );
  }

  return (
    <div className="wrap">
      <header className="head">
        <p className="eyebrow">国会発言の記録 ／ 非公式</p>
        <h1>国会ウォッチ<span className="prov">（仮）</span></h1>
        <p className="lede">
          各議員が国会でどれだけ発言しているかを、同じ物差しで並べて比べるためのデータベース。
        </p>
        <dl className="metabar">
          <div><dt>集計期間</dt><dd>{meta.dateFrom} 〜 {meta.dateUntil}</dd></div>
          <div><dt>収集状況</dt><dd>{collectedCount} / {members.length} 名</dd></div>
          <div><dt>最終更新</dt><dd>{meta.lastCollected ?? "未収集"}</dd></div>
        </dl>
      </header>

      {collectedCount === 0 && (
        <div className="notice">
          データ未収集です。<code>pipeline/stage1_collect.py</code> を実行して
          <code>src/data/members.json</code> を生成してください。
        </div>
      )}

      <div className="controls">
        <input
          className="search"
          type="search"
          placeholder="議員名・よみで絞り込み"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label>
          会派
          <select value={group} onChange={(e) => setGroup(e.target.value)}>
            {groupOptions.map((g) => (
              <option key={g} value={g}>{g === "all" ? "すべて" : g}</option>
            ))}
          </select>
        </label>
        <label>
          院
          <select value={house} onChange={(e) => setHouse(e.target.value)}>
            {houseOptions.map((h) => (
              <option key={h} value={h}>{h === "all" ? "すべて" : h}</option>
            ))}
          </select>
        </label>
        <span className="count">{rows.length} 名</span>
      </div>

      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th
                  key={c.key}
                  className={`${c.numeric ? "n" : ""} ${sort.key === c.key ? "sorted" : ""}`}
                  onClick={() => toggleSort(c.key)}
                >
                  {c.label}
                  <span className="arrow">
                    {sort.key === c.key ? (sort.dir === "asc" ? "▲" : "▼") : ""}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id}>
                <td className="nm">{m.name}</td>
                <td className="grp">{(m.groups || []).join(" / ") || "—"}</td>
                <td className="hs">{(m.houses || []).join(" / ") || "—"}</td>
                <td className="n">
                  <span className="barcell">
                    <span
                      className="bar"
                      style={{ width: `${((m.speechCount || 0) / maxSpeech) * 100}%` }}
                    />
                    <span className="figure">{num(m.speechCount)}</span>
                  </span>
                </td>
                <td className="n">{num(m.questionCount)}</td>
                <td className="n">{num(m.answerCount)}</td>
                <td className="n">{num(m.charCount)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={COLUMNS.length} className="empty">該当する議員がいません。</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <footer className="foot">
        <p>出典：{meta.source}。本サイトは公開情報を整理した非公式のものです。</p>
        <p className="ver">{VERSION}</p>
      </footer>
    </div>
  );
}
