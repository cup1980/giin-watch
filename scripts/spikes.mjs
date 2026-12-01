// scripts/spikes.mjs
//
// Wikipediaの閲覧数の「山」（ふだんより急に増えた期間）を見つける。
// split_data.mjs（議員ページ・今週の注目議員）と pipeline/wadai.py（定期タスクで調べる議員の選び方）が使う。
//
// 決め方
//   その日より前の最大30日（7日以上）の中央値を「ふだん」とし、
//   閲覧数が ふだん×RATIO 以上 かつ MIN_VIEWS 以上 の日を「山の日」とする。
//   山の日が続く（GAP日まで空いてもよい）ものを1つの山にまとめ、最も多い日をピークとする。
//
// コマンドとして使う（pipeline/wadai.py から）
//   node scripts/spikes.mjs --recent 3   … 直近3日にかかる山を JSON で出力
//   node scripts/spikes.mjs --all        … 全議員の山

export const SPIKE = { RATIO: 4, MIN_VIEWS: 1500, MIN_BASE_DAYS: 7, WIN: 30, GAP: 1 };

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0;
};
export const dayOf = (from, i) => {
  const t = new Date(`${from}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + i);
  return t.toISOString().slice(0, 10);
};

// d：日別の閲覧数（from から1日ずつ）。戻り値：[{from, until, peak, views, base, ratio}]（古い順）
export function detectSpikes(d, from) {
  const hit = [];
  for (let i = SPIKE.MIN_BASE_DAYS; i < d.length; i++) {
    const base = Math.max(median(d.slice(Math.max(0, i - SPIKE.WIN), i)), 1);
    if (d[i] >= SPIKE.MIN_VIEWS && d[i] >= base * SPIKE.RATIO) hit.push({ i, base });
  }
  const out = [];
  for (const h of hit) {
    const cur = out[out.length - 1];
    if (cur && h.i - cur.j <= SPIKE.GAP + 1) {
      cur.j = h.i;
      if (d[h.i] > d[cur.p]) cur.p = h.i;
    } else out.push({ i: h.i, j: h.i, p: h.i, base: h.base });
  }
  return out.map((x) => ({
    from: dayOf(from, x.i), until: dayOf(from, x.j), peak: dayOf(from, x.p),
    views: d[x.p], base: Math.round(x.base), ratio: Math.round((d[x.p] / x.base) * 10) / 10,
  }));
}

// pageviews.json 全体から { 議員ID: [山…] }
export function allSpikes(PV, ids) {
  const out = {};
  for (const [id, d] of Object.entries(PV.members)) {
    if (ids && !ids.has(id)) continue;
    const s = detectSpikes(d, PV.meta.from);
    if (s.length) out[id] = s;
  }
  return out;
}

// コマンドとして実行されたとき
if (import.meta.url === `file://${process.argv[1]}`) {
  const { readFileSync } = await import("node:fs");
  const PV = JSON.parse(readFileSync("src/data/pageviews.json", "utf8"));
  const all = allSpikes(PV);
  const k = process.argv.indexOf("--recent");
  let out = all;
  if (k > 0) {
    const n = Number(process.argv[k + 1] || 3);
    const cut = dayOf(PV.meta.until, -(n - 1));
    out = Object.fromEntries(Object.entries(all).map(([id, xs]) => [id, xs.filter((x) => x.until >= cut)]).filter(([, xs]) => xs.length));
  }
  process.stdout.write(JSON.stringify({ until: PV.meta.until, spike: SPIKE, members: out }, null, 1) + "\n");
}
