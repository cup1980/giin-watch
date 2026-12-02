// 都道府県のページ（/ken/{slug}/）用の対応表。src/App.jsx と scripts/prerender.mjs の両方から読む。
// 名前は議員名簿・区割りの表記（「県」「府」「都」を付けない）に合わせる。

export const PREFS = [
  ["北海道", "hokkaido"], ["青森", "aomori"], ["岩手", "iwate"], ["宮城", "miyagi"], ["秋田", "akita"], ["山形", "yamagata"],
  ["福島", "fukushima"], ["茨城", "ibaraki"], ["栃木", "tochigi"], ["群馬", "gunma"], ["埼玉", "saitama"], ["千葉", "chiba"],
  ["東京", "tokyo"], ["神奈川", "kanagawa"], ["新潟", "niigata"], ["富山", "toyama"], ["石川", "ishikawa"], ["福井", "fukui"],
  ["山梨", "yamanashi"], ["長野", "nagano"], ["岐阜", "gifu"], ["静岡", "shizuoka"], ["愛知", "aichi"], ["三重", "mie"],
  ["滋賀", "shiga"], ["京都", "kyoto"], ["大阪", "osaka"], ["兵庫", "hyogo"], ["奈良", "nara"], ["和歌山", "wakayama"],
  ["鳥取", "tottori"], ["島根", "shimane"], ["岡山", "okayama"], ["広島", "hiroshima"], ["山口", "yamaguchi"], ["徳島", "tokushima"],
  ["香川", "kagawa"], ["愛媛", "ehime"], ["高知", "kochi"], ["福岡", "fukuoka"], ["佐賀", "saga"], ["長崎", "nagasaki"],
  ["熊本", "kumamoto"], ["大分", "oita"], ["宮崎", "miyazaki"], ["鹿児島", "kagoshima"], ["沖縄", "okinawa"],
].map(([name, slug]) => ({ name, slug }));

// 衆議院の比例代表ブロック（App.jsx の BLOCKS と同じ）
export const PR_BLOCKS = {
  北海道: ["北海道"], 東北: ["青森", "岩手", "宮城", "秋田", "山形", "福島"], 北関東: ["茨城", "栃木", "群馬", "埼玉"],
  南関東: ["千葉", "神奈川", "山梨"], 東京: ["東京"], 北陸信越: ["新潟", "富山", "石川", "福井", "長野"],
  東海: ["岐阜", "静岡", "愛知", "三重"], 近畿: ["滋賀", "京都", "大阪", "兵庫", "奈良", "和歌山"],
  中国: ["鳥取", "島根", "岡山", "広島", "山口"], 四国: ["徳島", "香川", "愛媛", "高知"],
  九州: ["福岡", "佐賀", "長崎", "熊本", "大分", "宮崎", "鹿児島", "沖縄"],
};

export const prefLong = (p) => (p === "北海道" ? p : p === "東京" ? "東京都" : p === "大阪" || p === "京都" ? `${p}府` : `${p}県`);
export const prefBySlug = (s) => PREFS.find((p) => p.slug === s) || null;
export const prefByName = (n) => PREFS.find((p) => p.name === n) || null;
export const blockOfPref = (p) => Object.keys(PR_BLOCKS).find((b) => PR_BLOCKS[b].includes(p));

// その都道府県に関係する議員を分けて返す（最新の名簿）
//   smd: 衆議院の小選挙区（区の番号順）／ san: 参議院の選挙区（合区を含む）／ pr: 衆議院の比例代表ブロック
export function membersOfPref(members, pref) {
  const smd = members.filter((m) => m.house === "衆" && m.districtType === "小選挙区" && new RegExp(`^${pref}\\d+$`).test(m.district))
    .sort((a, b) => Number(a.district.slice(pref.length)) - Number(b.district.slice(pref.length)));
  const san = members.filter((m) => m.house === "参" && m.districtType === "選挙区" && String(m.district).split("・").includes(pref));
  const block = blockOfPref(pref);
  const pr = members.filter((m) => m.house === "衆" && m.districtType !== "小選挙区" && m.district === block);
  return { smd, san, pr, block };
}
