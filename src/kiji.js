// 記事本文の追加・編集は隣の kiji-articles.js で行う。
// このファイルは読みもの一覧・記事ページ・SNSの表紙設定を共通化する。
export * from "./kiji-articles.js";
import { KIJI as articles } from "./kiji-articles.js";

// public/images/kiji/{slug}-glass-{640,1440}.jpg がそろった記事だけ登録する。
const glassCovers = new Map([
  ["daijin-yakusoku", "「大臣らの26の約束」と青いガラスのチェックリスト"],
  ["nennai-yakusoku", "「高市首相の11の約束」と青いガラスの卓上カレンダー"],
  ["noto-shitsumon", "「能登半島地震から3年」と青いガラスの家"],
  ["shitsugi-jikan", "「議席と質疑時間」と青いガラスのストップウォッチ"],
  ["onaji-hyo", "「賛否が割れた22件」と青いガラスの投票箱"],
  ["shusho-kuchiguse", "「首相11人の口ぐせ」と青いガラスの吹き出し"],
  ["kaiha-ido-2026", "「会派を移った議員」と青いガラスの左右の矢印"],
  ["teisu-sakugen-suji", "「比例代表31議席減」と青いガラスの議席"],
  ["kyushokuhi-kokaikeika", "「給食費誰が集める？」と青いガラスの牛乳パックと食器"],
]);

export const KIJI = articles.map(article => {
  const coverAlt = glassCovers.get(article.slug);
  if (!coverAlt) return article;
  return { ...article, cover: `/images/kiji/${article.slug}-glass`, coverAlt };
});
