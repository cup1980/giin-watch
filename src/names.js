// 議員名の五十音順。src/App.jsx（議員一覧の「五十音から探す」・議員ページの「関連する議員」）と
// scripts/prerender.mjs（議員一覧の静的ページ）の両方から読む。
// 読みは院の公式名簿のもの。古い時点アーカイブには読みが無いので、呼び出し側から補える（yomiOf）。

const KANA = [
  ["あ", "あいうえお"], ["か", "かきくけこがぎぐげご"], ["さ", "さしすせそざじずぜぞ"], ["た", "たちつてとだぢづでど"], ["な", "なにぬねの"],
  ["は", "はひふへほばびぶべぼぱぴぷぺぽ"], ["ま", "まみむめも"], ["や", "やゆよ"], ["ら", "らりるれろ"], ["わ", "わをん"],
];
const own = (m) => m.yomi || "";

// 読みの順（読みが無い人は最後に名前の順）
export const byYomi = (yomiOf = own) => (a, b) => {
  const x = yomiOf(a), y = yomiOf(b);
  if (!x !== !y) return x ? -1 : 1;
  return (x || a.name).localeCompare(y || b.name, "ja") || (a.id < b.id ? -1 : 1);
};

// [["あ行", [議員…]], …]。該当者のいない行は出さない
export function kanaRows(members, yomiOf = own) {
  const xs = [...members].sort(byYomi(yomiOf));
  const rowOf = (m) => { const c = yomiOf(m)[0]; const r = c && KANA.find(([, cs]) => cs.includes(c)); return r ? `${r[0]}行` : "その他"; };
  const out = new Map([...KANA.map(([k]) => [`${k}行`, []]), ["その他", []]]);
  for (const m of xs) out.get(rowOf(m)).push(m);
  return [...out].filter(([, ys]) => ys.length);
}
