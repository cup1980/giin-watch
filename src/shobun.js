// 過去の処分・辞職など（議員ページの欄）。src/App.jsx（画面）と scripts/prerender.mjs（静的ページ）が読む。
//
// 決まり（claude/site-rules.md の「過去の処分・辞職など」）
//   - 同じ基準で現職全員を調べて一度に出す。特定の議員・党だけを選んで足さない
//   - a 有罪・辞職・処分：有罪の確定／本人の問題による議員辞職・閣僚辞任・首長や地方議員の辞職／国会の懲罰／党の処分（戒告以上）
//       載せない：交通違反は酒気帯びなどを除く速度違反の罰金、党の方針に反したことへの処分、私生活の件での処分、厳重注意
//   - b 捜査を受けたが不起訴：逮捕・書類送検など捜査が実際に動き、本人の不起訴が報道で確かめられる件だけ
//       載せない：告発だけの件・告発がきっかけの書類送検、「嫌疑なし」、結果が出ていない件
//   - 内容・結果・本人や党の説明・出典をそろえる。評価の言葉は使わない。該当が無い議員に「なし」とは書かない
//   - 出典は報道か公式記録。Wikipedia は探す手がかりだけ。結果を見出しでしか確かめられない件は載せない
//   - 下書きは別ブランチのプレビューで確認し、利用者の了承を得てから main に入れる
//
// 形：議員ID → [{ g: "a"|"b", t: 見出し, what, result, say }]。what・result・say は [{ when, text, src: [{ name, url }] }]（古い順）
//   say が空の件は「出典で確認できていない」と表示する

export const SHOBUN_UPDATED = "2026-12-23";
export const SHOBUN_NOTE = "現職の議員全員について同じ基準で調べ、報道や公式記録で確かめられた件だけを載せています。載せていない件が無いことを示すものではありません。当否や評価を判断するものでもありません。";
export const SHOBUN_GROUPS = [["a", "有罪・辞職・処分"], ["b", "捜査を受けたが不起訴"]];
export const SHOBUN_PARTS = [["what", "内容"], ["result", "結果"], ["say", "本人・党の説明"]];
export const SHOBUN_NOSAY = "本人の説明は出典で確認できていません。";
export const SHOBUN_BNOTE = "不起訴は検察が起訴しないと決めたことで、有罪と判断されたものではありません。";

const s = (name, url) => ({ name, url });
const NIPPON_KAKURYO = s("nippon.com", "https://www.nippon.com/ja/japan-data/h01516/");
const NIPPON_SHOBUN = s("nippon.com", "https://www.nippon.com/ja/japan-data/h01956/");
const SENKYO_SHOBUN = s("選挙ドットコム", "https://go2senkyo.com/articles/?p=93229");
const JIJI_39 = s("時事通信", "https://sp.m.jiji.com/english/show/32139");
const TOKYO_39 = s("東京新聞", "https://www.tokyo-np.co.jp/article/319094");
const BLOOMBERG_39 = s("ブルームバーグ", "https://www.bloomberg.co.jp/news/articles/2024-04-04/SBCN2XT1UM0W00");
const JIJI_4 = s("時事通信", "https://sp.m.jiji.com/english/show/32169");
const CHIBA_1214 = s("千葉日報", "https://www.chibanippo.co.jp/newspack/20231214/1141770");
const CNA_1214 = s("中央通訊社（台湾）", "https://www.cna.com.tw/news/aopl/202312140090.aspx");
const NST_0405 = s("NST新潟総合テレビ", "https://news.nsttv.com/post/20240405-00000006-nst/");

// 2024年4月の自民党の処分（派閥のパーティー収入の不記載）
const jimin2024 = (penalty, say = []) => ({
  g: "a", t: `派閥のパーティー収入の不記載で党の処分（${penalty}）`,
  what: [{ when: "2024年4月", text: "派閥の政治資金パーティーの収入の一部が政治資金収支報告書に記載されていなかった問題で処分の対象になった。党は不記載などが5年間で計500万円以上の議員と安倍派の幹部ら39人を対象にした。幹部は500万円未満でも対象になった。", src: [TOKYO_39, JIJI_39] }],
  result: [{ when: "2024年4月4日", text: `自民党の党紀委員会が「${penalty}」とすることを決めた。`, src: [NIPPON_SHOBUN, BLOOMBERG_39] }],
  say: [{ when: "2024年4月", text: "党は派閥での役職や不記載の額などを踏まえて処分の重さを分けたと報じられた。", src: [SENKYO_SHOBUN] }, ...say],
});
const KYOGI = { when: "2024年4月", text: "還流の扱いを話し合った2022年8月の協議に加わっていたことから、党の執行部は責任が重いと判断したと報じられた。", src: [JIJI_4] };
// 2023年12月の閣僚辞任（安倍派の4人）
const abe4 = (post, say) => ({
  g: "a", t: `${post}を辞任`,
  what: [{ when: "2023年12月", text: "所属していた自民党安倍派の政治資金パーティーをめぐる問題を受け、同派の閣僚4人がそろって辞表を出した。", src: [CHIBA_1214] }],
  result: [{ when: "2023年12月14日", text: `${post}を辞任した。`, src: [CHIBA_1214] }],
  say: [{ when: "2023年12月14日", text: say, src: [CNA_1214] }],
});

export const SHOBUN = {
  // ── 有罪・辞職 ──
  "san-7019023": [{ // 鈴木 宗男
    g: "a", t: "受託収賄などの罪で有罪が確定",
    what: [{ when: "2002年", text: "衆院議員だった1997〜98年に北海道の建設会社と製材会社から計1100万円の賄賂を受け取ったとされ、受託収賄など4つの罪に問われた。", src: [s("The Japan Times", "https://japantimes.co.jp/news/2008/02/27/national/high-court-finds-suzuki-took-bribes-rejects-appeal"), s("弁護士ドットコムニュース", "https://www.bengo4.com/c_18/n_9395/")] }],
    result: [
      { when: "2004年", text: "東京地裁が懲役2年・追徴金1100万円の実刑判決を言い渡した。", src: [s("弁護士ドットコムニュース", "https://www.bengo4.com/c_18/n_9395/")] },
      { when: "2010年", text: "最高裁で判決が確定した。同年12月に収監され約1年後に仮釈放された。", src: [s("弁護士ドットコムニュース", "https://www.bengo4.com/c_18/n_9395/")] },
    ],
    say: [{ when: "2019年3月", text: "裁判で無罪を主張し、確定後の2012年に再審（裁判のやり直し）を請求した。東京地裁が2019年3月に請求を退けると会見で「極めて残念」と述べ、弁護団は不服を申し立てる方針を示した。", src: [s("弁護士ドットコムニュース", "https://www.bengo4.com/c_18/n_9395/")] }],
  }],
  "shu-440": [{ // 山本 ジョージ
    g: "a", t: "秘書給与をめぐる詐欺などの事件で議員辞職・有罪",
    what: [{ when: "2000年", text: "山本譲司の名で衆院議員を務めていたときに、政策秘書の給与を国からだまし取ったとして逮捕された。", src: [s("弁護士JPニュース", "https://www.ben54.jp/news/author/64")] }],
    result: [
      { when: "2000年9月まで", text: "衆院議員を辞職した。所属していた民主党は本人に議員辞職と国費の弁済を求めたと説明した。", src: [s("国会会議録", "https://kokkai.ndl.go.jp/txt/115005254X00220000925/5"), s("国会会議録", "https://kokkai.ndl.go.jp/txt/115015254X00320000927/2")] },
      { when: "2001年", text: "実刑判決を受けて服役した。", src: [s("選挙ドットコム", "https://go2senkyo.com/articles/2026/08/01/140350.html"), s("弁護士JPニュース", "https://www.ben54.jp/news/author/64")] },
      { when: "2026年2月8日", text: "衆院選で当選し国会に戻った。", src: [s("選挙ドットコム", "https://go2senkyo.com/articles/2026/08/01/140350.html")] },
    ],
    say: [{ when: "2026年2月", text: "控訴審で争わず一審の判決に従って刑務所に入り、罪を償ったと述べた。やり直しのきく社会であるべきだとの考えも示した。", src: [s("デイリースポーツ", "https://www.daily.co.jp/gossip/subculture/2026/02/19/0020038950.shtml")] }],
  }],
  "san-7022025": [{ // 辻元 清美
    g: "a", t: "秘書給与をめぐる事件で議員辞職・有罪",
    what: [{ when: "2002年3月", text: "衆院議員だったときに、勤務の実態がない人を政策秘書として届け出て国から給与を受け取っていたことが問題になった。", src: [s("女性自身", "https://news.yahoo.co.jp/articles/4f0150d1b3031e81aa541b889f959571a0f8aa88"), s("弁護士JPニュース", "https://www.ben54.jp/news/2706")] }],
    result: [
      { when: "2002年3月28日", text: "衆院本会議で議員辞職が許可された。", src: [s("国会会議録", "https://kokkai.ndl.go.jp/txt/115405254X01720020328/2"), s("国会会議録", "https://kokkai.ndl.go.jp/txt/115405254X01720020328/3")] },
      { when: "2002年8月", text: "給与の総額に金利を加えた約2331万円を衆院に返納した。", src: [s("女性自身", "https://news.yahoo.co.jp/articles/4f0150d1b3031e81aa541b889f959571a0f8aa88")] },
      { when: "2003年7月", text: "給与計約1880万円をだまし取ったとする詐欺の疑いで警視庁に逮捕された。", src: [s("女性自身", "https://news.yahoo.co.jp/articles/4f0150d1b3031e81aa541b889f959571a0f8aa88")] },
      { when: "2004年2月", text: "懲役2年・執行猶予5年の有罪判決を受けた。執行猶予の期間はすでに満了している。その後の選挙で国会に戻った。", src: [s("弁護士JPニュース", "https://www.ben54.jp/news/2706")] },
    ],
    say: [
      { when: "2002年4月25日", text: "衆院予算委員会の参考人質疑で国民に謝罪した。給与の扱いは自分の責任で決めたもので党が決めたのではないと説明した。", src: [s("国会会議録", "https://kokkai.ndl.go.jp/txt/115405261X02620020425/3"), s("国会会議録", "https://kokkai.ndl.go.jp/txt/115405261X02620020425/7"), s("国会会議録", "https://kokkai.ndl.go.jp/txt/115405261X02620020425/43")] },
      { when: "2002年4月25日", text: "同じ質疑で、報道の直後の会見で全面的に否定したがあとで事実と違うと分かったと述べ、その責任を取らなければならないとした。", src: [s("国会会議録", "https://kokkai.ndl.go.jp/txt/115405261X02620020425/55")] },
    ],
  }],
  "shu-291": [{ // 中司 宏
    g: "a", t: "枚方市長のときの談合事件で市長を辞職・有罪が確定",
    what: [{ when: "2007年", text: "大阪府枚方市の清掃工場の建設をめぐる談合の疑いで、市長在任中に大阪地検特捜部に逮捕された。", src: [s("共同通信", "https://www.kanaloco.jp/news/government/article-1305281.html")] }],
    result: [
      { when: "2007年", text: "枚方市長を辞職した。", src: [s("共同通信", "https://www.kanaloco.jp/news/government/article-1305281.html")] },
      { when: "2013年", text: "懲役1年6カ月・執行猶予3年の有罪が確定した。執行猶予の期間はすでに満了している。", src: [s("現代ビジネス", "https://gendai.media/articles/-/171550"), s("共同通信", "https://kumanichi.com/articles/2039438")] },
    ],
    say: [
      { when: "2013年まで", text: "公判で無罪を主張した。有罪の確定後も冤罪だと主張していると報じられた。", src: [s("共同通信", "https://www.kanaloco.jp/news/government/article-1305281.html"), s("現代ビジネス", "https://gendai.media/articles/-/171991")] },
      { when: "2026年9月17日", text: "規制改革担当相に就いた際の取材に「過去も踏まえての任命だと捉えている」と述べた。", src: [s("共同通信", "https://www.kanaloco.jp/news/government/article-1305281.html")] },
    ],
  }],
  "shu-104": [{ // 小野寺 五典
    g: "a", t: "選挙区内での線香の配布で議員辞職・罰金",
    what: [{ when: "1999年8月", text: "選挙区内の500戸あまりに線香を配ったことが、公職選挙法が禁じる寄付にあたるとして問題になった。", src: [s("The Japan Times", "https://www.japantimes.co.jp/news/2000/01/07/national/ldp-junior-quits-over-gifts-to-voters")] }],
    result: [
      { when: "2000年1月6日", text: "責任を取って衆院議員を辞職すると表明した。", src: [s("The Japan Times", "https://www.japantimes.co.jp/news/2000/01/07/national/ldp-junior-quits-over-gifts-to-voters")] },
      { when: "2000年", text: "罰金40万円・公民権停止3年の略式命令を受けた。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXZQOUE17C3K0X10C24A7000000/")] },
    ],
    say: [{ when: "後年のインタビュー", text: "初当選から間もなく政治家としての振る舞いをよく分かっていなかったと振り返った。検察の話を聞いて違反だと考え辞職を決めたと説明した。", src: [s("エンタメNEXT", "https://www.excite.co.jp/news/article/Entamenext_3156/")] }],
  }],
  "shu-210": [ // 菅原 一秀
    {
      g: "a", t: "選挙区内での香典などで議員辞職・罰金",
      what: [{ when: "2019〜21年", text: "選挙区内で香典など計80万円相当を渡したことが、公職選挙法が禁じる寄付にあたるとして捜査を受けた。", src: [s("東洋経済オンライン", "https://toyokeizai.net/articles/-/438815?display=b")] }],
      result: [
        { when: "2020年6月", text: "東京地検特捜部が起訴猶予（罪を問えるが起訴を見送ること）とした。", src: [s("日刊ゲンダイ", "https://www.nikkan-gendai.com/articles/view/news/275201"), s("日本経済新聞", "https://www.nikkei.com/article/DGXZQODG122Z50S1A310C2000000/")] },
        { when: "2021年2月24日", text: "東京第4検察審査会が「起訴相当」と議決し、特捜部が捜査をやり直した。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXZQODG122Z50S1A310C2000000/"), s("東京新聞", "https://www.tokyo-np.co.jp/article/91085")] },
        { when: "2021年6月3日", text: "衆院本会議で議員辞職が許可された。", src: [s("国会会議録", "https://kokkai.ndl.go.jp/txt/120405254X03120210603/2"), s("国会会議録", "https://kokkai.ndl.go.jp/txt/120405254X03120210603/3")] },
        { when: "2021年6月", text: "特捜部が略式起訴し、罰金40万円・公民権停止3年の略式命令が出た。", src: [s("東洋経済オンライン", "https://toyokeizai.net/articles/-/438815?display=b"), s("週刊文春", "https://bunshun.jp/denshiban/articles/b13294")] },
      ],
      say: [{ when: "2021年6月1日", text: "議員辞職願を出した際のコメントで、政治活動の一部が公職選挙法に触れたと認めた。熟慮を重ねて決意したとし、不徳の致すところで申し訳ないと述べた。", src: [s("東京新聞", "https://www.tokyo-np.co.jp/article/107885"), s("日本テレビ", "https://news.goo.ne.jp/article/ntv_news24/politics/ntv_news24-882073.html")] }],
    },
    {
      g: "a", t: "経済産業相を辞任",
      what: [{ when: "2019年10月", text: "公設秘書が選挙区の支援者の葬儀で、代理として香典を渡したと週刊誌に報じられた。", src: [s("東洋経済オンライン", "https://toyokeizai.net/articles/-/311889?display=b")] }],
      result: [{ when: "2019年10月25日", text: "経済産業相を辞任した。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXMZO51377840V21C19A0MM0000/"), NIPPON_KAKURYO] }],
      say: [{ when: "2019年10月25日", text: "辞表を出したあとの会見で、自身の問題で国会が停滞し法案の審議ができないのは本意ではないと述べた。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXMZO51377840V21C19A0MM0000/"), s("ブルームバーグ", "https://www.bloomberg.com/jp/news/articles/2019-10-24/PZUOY7T0G1KZ01")] }],
    },
  ],
  "san-7022005": [{ // 猪瀬 直樹
    g: "a", t: "5000万円の受け取りをめぐり東京都知事を辞職・罰金",
    what: [{ when: "2013年11〜12月", text: "都知事選の前の2012年11月に医療法人「徳洲会」グループ側から5000万円を受け取っていたことが問題になった。", src: [s("nippon.com", "https://www.nippon.com/ja/behind/l00053/"), s("日本経済新聞", "https://www.nikkei.com/article/DGXNZO69070670Z20C14A3CC1000/")] }],
    result: [
      { when: "2013年12月19日", text: "都知事を辞職すると表明した。", src: [s("nippon.com", "https://www.nippon.com/ja/behind/l00053/"), s("ブルームバーグ", "https://www.bloomberg.com/jp/news/articles/2013-12-19/MY15TU6JIJVG01")] },
      { when: "2014年3月28日", text: "東京簡裁が公職選挙法違反（収支報告書の虚偽記入）の罪で罰金50万円の略式命令を出した。公民権は5年間停止された。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXNZO69070670Z20C14A3CC1000/"), s("日刊ゲンダイ", "https://www.nikkan-gendai.com/articles/view/money/333670/3")] },
    ],
    say: [
      { when: "2013年12月19日", text: "会見で辞職の理由について、都政と五輪の準備を滞らせることはできないと述べた。", src: [s("nippon.com", "https://www.nippon.com/ja/behind/l00053/")] },
      { when: "2014年3月28日", text: "会見で5000万円に選挙資金の側面があったことを認めて謝罪した。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXNZO69070670Z20C14A3CC1000/")] },
    ],
  }],
  "san-7025007": [{ // 泉 房穂
    g: "a", t: "明石市長を辞職（職員への発言）",
    what: [{ when: "2019年1月", text: "道路の拡幅工事をめぐり、市の幹部に「火を付けて捕まってこい」などと発言していたことが明らかになった。", src: [s("神戸新聞", "https://kobe-np.co.jp/news/sougou/202210/0015718399.shtml")] }],
    result: [{ when: "2019年2月", text: "明石市長を辞職した。同年3月の出直し選挙で再選された。", src: [s("神戸新聞", "https://kobe-np.co.jp/news/sougou/202210/0015718399.shtml")] }],
    say: [{ when: "2019年2月1日", text: "自らの発言に責任を取りたいとの意向を周囲に示したと報じられた。", src: [s("神戸新聞", "https://www.kobe-np.co.jp/news/gougai/2019/11/18/Images/12028850.pdf")] }],
  }],
  "shu-342": [{ // 原山 大亮
    g: "a", t: "橿原市議を辞職（市長への発言）",
    what: [{ when: "2021年", text: "奈良県橿原市議会の議長だったときに、議長室で市長を怒鳴ったことが2022年4月に報じられた。", src: [s("奈良新聞", "https://www.nara-np.co.jp/news/20220428214108.html"), s("朝日新聞", "https://www.asahi.com/articles/ASQ4W6Q56Q4WPTIL01X.html")] }],
    result: [{ when: "2022年4月27日", text: "橿原市議を辞職した。", src: [s("奈良新聞", "https://www.nara-np.co.jp/news/20220428214108.html")] }],
    say: [{ when: "2022年4月", text: "取材に「感情的になったことは事実。けじめをつける」と話した。", src: [s("奈良新聞", "https://www.nara-np.co.jp/news/20220428214108.html")] }],
  }],

  // ── 閣僚の辞任 ──
  "shu-319": [ // 額賀 福志郎
    {
      g: "a", t: "防衛庁長官を辞任",
      what: [{ when: "1998年", text: "防衛庁の装備品の調達をめぐる背任事件で長官としての責任を問われた。10月16日に参院で問責決議が可決された。", src: [s("参議院", "https://www.sangiin.go.jp/jpn/gikai/library/ketsugi/143-19.html"), s("茨城新聞", "https://news.yahoo.co.jp/articles/205a6675dc3f7177576a5764fb29bd7ee33d84f6")] }],
      result: [{ when: "1998年11月", text: "防衛庁長官を辞任した。", src: [s("茨城新聞", "https://news.yahoo.co.jp/articles/205a6675dc3f7177576a5764fb29bd7ee33d84f6")] }],
      say: [{ when: "1998年10月16日", text: "衆院安全保障委員会で、事実関係を明らかにして厳正に処分しけじめをつけることが自身の責任だと述べた。", src: [s("国会会議録", "https://kokkai.ndl.go.jp/txt/114303815X00719981016/81"), s("国会会議録", "https://kokkai.ndl.go.jp/txt/114303815X00719981016/103")] }],
    },
    {
      g: "a", t: "経済財政担当相を辞任",
      what: [{ when: "2001年1月", text: "財団法人のケーエスデー中小企業経営者福祉事業団（KSD）から資金の提供を受けていたことが問題になった。", src: [s("FINANCE Watch", "https://www.watch.impress.co.jp/finance/news/2001/01/22/doc1727.htm")] }],
      result: [{ when: "2001年1月", text: "混乱を招いた責任を取るとして経済財政担当相を辞任した。", src: [s("茨城新聞", "https://news.yahoo.co.jp/articles/205a6675dc3f7177576a5764fb29bd7ee33d84f6")] }],
      say: [{ when: "2001年1月", text: "資金は秘書が受け取り、その後KSDに返したと説明していたと報じられた。", src: [s("ソウル新聞（韓国）", "https://www.seoul.co.kr/news/2001/01/26/20010126007003")] }],
    },
  ],
  "shu-382": [{ // 前原 誠司
    g: "a", t: "外相を辞任",
    what: [{ when: "2011年3月", text: "政治資金規正法が禁じる外国人からの献金を受け取っていたことが参院予算委員会で取り上げられた。", src: [s("AFP", "https://www.afpbb.com/articles/fp/2789096")] }],
    result: [{ when: "2011年3月6日", text: "外相を辞任した。", src: [s("AFP", "https://www.afpbb.com/articles/fp/2789096")] }],
    say: [{ when: "2011年3月6日", text: "辞任の会見で、政治とカネの問題で不信を招いたとして陳謝した。", src: [s("AFP", "https://www.afpbb.com/articles/fp/2789096")] }],
  }],
  "shu-106": [{ // 小渕 優子
    g: "a", t: "経済産業相を辞任",
    what: [{ when: "2014年10月", text: "関連する政治団体が開いた観劇会などの収支をめぐり、政治資金の問題を指摘された。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXLASFS20008_Q4A021C1MM0000/"), s("琉球新報", "https://ryukyushimpo.jp/editorial/prentry-242451.html")] }],
    result: [
      { when: "2014年10月20日", text: "経済産業相を辞任した。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXLASFS20008_Q4A021C1MM0000/")] },
      { when: "2015年", text: "東京地検特捜部は小渕氏本人を嫌疑不十分（証拠が足りないこと）で不起訴とした。", src: [s("琉球新報", "https://ryukyushimpo.jp/editorial/prentry-242451.html")] },
    ],
    say: [{ when: "2014年10月20日", text: "会見で謝罪し、閣僚の職を辞したうえで疑念を持たれている点を調査し示したいと述べた。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXLASDF20H01_Q4A021C1000000/")] }],
  }],
  "shu-386": [{ // 松島 みどり
    g: "a", t: "法相を辞任",
    what: [{ when: "2014年10月", text: "自身の似顔絵などを載せた「うちわ」を選挙区で配ったことが国会で問題になった。", src: [NIPPON_KAKURYO, s("日本経済新聞", "https://www.nikkei.com/article/DGXLASFS20008_Q4A021C1MM0000/")] }],
    result: [{ when: "2014年10月20日", text: "法相を辞任した。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXLASFS20008_Q4A021C1MM0000/")] }],
    say: [{ when: "2014年10月20日", text: "会見で法に触れることはしていないと述べた。国政に停滞をもたらしていることが辞任の理由だと説明した。", src: [s("IWJ", "https://iwj.co.jp/wj/open/archives/186463")] }],
  }],
  "shu-049": [{ // 稲田 朋美
    g: "a", t: "防衛相を辞任",
    what: [{ when: "2017年7月", text: "南スーダンの国連平和維持活動（PKO）に派遣された陸上自衛隊の日報が隠されていた問題で責任を問われた。", src: [NIPPON_KAKURYO] }],
    result: [{ when: "2017年7月28日", text: "特別防衛監察の結果を公表し、防衛相を辞任すると表明した。", src: [s("THE PAGE", "https://news.yahoo.co.jp/articles/d2d0e990a156876146a1a18791dfef8edc286563"), s("日本経済新聞", "https://www.nikkei.com/article/DGXLZO19369140Y7A720C1CC0000/")] }],
    say: [{ when: "2017年7月28日", text: "会見で、防衛省と自衛隊を監督する大臣として責任を痛感していると述べ給与1か月分を返納するとした。公表の是非を自身が決めたり了承したりした事実はなかったと監察で認定されたとも述べた。", src: [s("ログミー（会見の全文）", "https://logmi.jp/attention/press_conference/222480"), s("THE PAGE", "https://news.yahoo.co.jp/articles/d2d0e990a156876146a1a18791dfef8edc286563")] }],
  }],
  "shu-427": [{ // 山際 大志郎
    g: "a", t: "経済再生担当相を辞任",
    what: [{ when: "2022年10月", text: "世界平和統一家庭連合（旧統一教会）の関連団体の会合への出席など、教団との接点が相次いで明らかになった。", src: [NIPPON_KAKURYO] }],
    result: [{ when: "2022年10月24日", text: "経済再生担当相を辞任した。", src: [NIPPON_KAKURYO] }],
    say: [
      { when: "2022年10月5日", text: "衆院本会議で、教団の反社会性への認識が足りなかったとし、行事への出席が団体にお墨付きを与えたことを反省すると述べた。", src: [s("国会会議録", "https://kokkai.ndl.go.jp/txt/121005254X00220221005/19")] },
      { when: "2022年10月7日", text: "参院本会議で、事務所に資料が無く自分では確認できなかったため外部の指摘を受けて確かめたと説明した。説明責任を十分に果たせなかったことを反省しているとも述べた。", src: [s("国会会議録", "https://kokkai.ndl.go.jp/txt/121015254X00320221007/14")] },
    ],
  }],
  "shu-335": [{ // 葉梨 康弘
    g: "a", t: "法相を辞任",
    what: [{ when: "2022年11月", text: "自民党議員のパーティーで、法相は死刑のはんこを押すときだけニュースになる地味な役職だと述べたことが問題になった。", src: [NIPPON_KAKURYO] }],
    result: [{ when: "2022年11月11日", text: "法相を辞任した。", src: [NIPPON_KAKURYO] }],
    say: [{ when: "2022年11月11日", text: "衆院法務委員会で、死刑を例に挙げたのは極めて軽率だったとおわびし、発言を撤回したと述べた。", src: [s("国会会議録", "https://kokkai.ndl.go.jp/txt/121005206X00720221111/43"), s("国会会議録", "https://kokkai.ndl.go.jp/txt/121005206X00720221111/140")] }],
  }],
  "shu-271": [{ // 寺田 稔
    g: "a", t: "総務相を辞任",
    what: [{ when: "2022年10〜11月", text: "後援会の収支報告書の会計責任者が亡くなった人の名前になっていたことなど、政治資金の問題が相次いで指摘された。", src: [NIPPON_KAKURYO, s("琉球新報", "https://ryukyushimpo.jp/editorial/entry-1620437.html")] }],
    result: [{ when: "2022年11月20日", text: "総務相を辞任した。", src: [NIPPON_KAKURYO] }],
    say: [{ when: "2022年10〜11月", text: "妻への事務所の賃料は適正な価格で問題はないと反論していた。会計責任者の件は自分が確かめる立場にないと説明していた。", src: [s("琉球新報", "https://ryukyushimpo.jp/editorial/entry-1620437.html")] }],
  }],
  "shu-009": [{ // 秋葉 賢也
    g: "a", t: "復興相を辞任",
    what: [{ when: "2022年", text: "家賃の支払いなどで親族に政治資金を還流させた疑いや、秘書が衆院選で選挙運動の報酬を受け取った疑いを国会で追及された。", src: [NIPPON_KAKURYO] }],
    result: [{ when: "2022年12月27日", text: "復興相を辞任した。", src: [NIPPON_KAKURYO] }],
    say: [{ when: "2022年12月27日", text: "辞任が決まる前の会見で、自身に法令違反は無かったと認識していると述べた。説明が不十分だとの声があることは事実だとも述べた。", src: [s("復興庁（会見録）", "https://www.reconstruction.go.jp/topics/22/12/20221228131951.html")] }],
  }],
  "shu-387": [ // 松野 博一
    abe4("官房長官", "政治資金をめぐる疑念で国民の信頼が揺らいでいるとし、国政に遅れを出さないため辞表を出したと会見で述べた。"),
    jimin2024("党の役職停止1年"),
  ],
  "shu-314": [ // 西村 康稔
    abe4("経済産業相", "政治資金の問題で国民に疑念と政治への不信を招いたとして謝罪した。"),
    jimin2024("党員資格停止1年", [KYOGI]),
  ],
  "shu-214": [abe4("総務相", "国政を停滞させるわけにはいかず、安倍派の一員として職を離れなければならないと述べた。派閥からの還流の有無は調べないと分からないとした。")], // 鈴木 淳司
  "shu-406": [abe4("農林水産相", "自身の政治資金は法に基づき適正に処理しているとしたうえで、国政に遅れを出さないため辞表を出すと決めたと述べた。")], // 宮下 一郎
  "shu-078": [{ // 江藤 拓
    g: "a", t: "農林水産相を辞任",
    what: [{ when: "2025年5月", text: "コメの価格の高騰が続くなかで、講演で「コメを買ったことがない」と発言したことが問題になった。", src: [s("共同通信", "https://kumanichi.com/articles/2046848")] }],
    result: [{ when: "2025年5月21日", text: "農林水産相の辞表を出し、小泉進次郎氏に交代した。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXZQOUA20CXM0Q5A520C2000000/"), s("共同通信", "https://kumanichi.com/articles/2046848")] }],
    say: [{ when: "2025年5月19日", text: "参院決算委員会で、コメを買ったことがないと言ったのは間違いだったと訂正した。発言は不適切だったとしておわびした。", src: [s("国会会議録", "https://kokkai.ndl.go.jp/txt/121714103X00720250519/71")] }],
  }],
  "shu-425": [ // 簗 和生
    {
      g: "a", t: "農林水産相を辞任",
      what: [
        { when: "2026年9〜10月", text: "就任前の5月に、衆院選で首長が対立候補を支援した2つの市と町の道路予算を「大幅にカットした」と発言していたことが問題になった。", src: [s("ニューズウィーク日本版", "https://www.newsweekjapan.jp/articles/-/336915")] },
        { when: "2026年10月", text: "地元の支持者をバスで無料送迎したことが公職選挙法に違反する疑いも指摘された。", src: [s("中日新聞", "https://www.chunichi.co.jp/article/1325145"), s("日本経済新聞", "https://www.nikkei.com/article/DGXZQOUA0919Z0Z01C26A0000000/")] },
      ],
      result: [{ when: "2026年10月14日", text: "農林水産相を辞任した。", src: [s("共同通信", "https://www.kanaloco.jp/news/social/article-1312500.html"), s("日本経済新聞", "https://www.nikkei.com/article/DGXZQOUA0919Z0Z01C26A0000000/")] }],
      say: [
        { when: "2026年10月5日", text: "国土交通省への働きかけを否定したうえで、発言を撤回して謝罪した。", src: [s("ニューズウィーク日本版", "https://www.newsweekjapan.jp/articles/-/336915")] },
        { when: "2026年10月14日", text: "国会審議や農林水産行政にこれ以上迷惑をかけられないと辞任の理由を述べた。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXZQOUA0919Z0Z01C26A0000000/"), s("下野新聞", "https://www.shimotsuke.co.jp/articles/-/1439760")] },
      ],
    },
    jimin2024("党の役職停止6カ月"),
  ],

  // ── 党の処分（2024年4月、自民党） ──
  "shu-226": [jimin2024("離党勧告", [{ when: "2024年4月", text: "党の執行部は、派閥の参院側のトップだったことから政治的責任が特に重いと判断したと報じられた。", src: [JIJI_4] }])], // 世耕 弘成
  "shu-205": [jimin2024("党員資格停止1年", [KYOGI])], // 下村 博文
  "shu-241": [jimin2024("党の役職停止1年")], // 武田 良太
  "shu-328": [jimin2024("党の役職停止1年")], // 萩生田 光一
  "shu-347": [jimin2024("党の役職停止1年")], // 平沢 勝栄
  "shu-398": [jimin2024("党の役職停止1年")], // 三ッ林 裕巳
  "san-5995054": [jimin2024("党の役職停止1年")], // 橋本 聖子
  "san-7004013": [jimin2024("党の役職停止1年")], // 山谷 えり子
  "shu-101": [jimin2024("党の役職停止6カ月")], // 小田原 潔
  "shu-136": [jimin2024("党の役職停止6カ月")], // 菅家 一郎
  "shu-295": [jimin2024("党の役職停止6カ月")], // 中根 一幸
  "shu-411": [jimin2024("党の役職停止6カ月")], // 宗清 皇一
  "san-7013053": [jimin2024("党の役職停止6カ月")], // 宮本 周司
  "shu-087": [jimin2024("戒告")], // 大塚 拓
  "shu-107": [jimin2024("戒告")], // 尾身 朝子
  "shu-201": [jimin2024("戒告")], // 柴山 昌彦
  "shu-224": [jimin2024("戒告")], // 関 芳弘
  "shu-235": [jimin2024("戒告", [{ when: "2024年4月4日", text: "処分を厳粛に受け止めるとコメントした。会計責任者が派閥の指示に従った結果だとし、金額だけで処分の線を引く合理的な根拠はないとも述べた。", src: [s("NST新潟総合テレビ", "https://news.nsttv.com/post/20240405-00000002-nst/")] }])], // 高鳥 修一
  "shu-312": [jimin2024("戒告")], // 西村 明宏
  "shu-377": [jimin2024("戒告", [{ when: "2024年4月4日", text: "会見で政治不信を招いたとして謝罪した。収支報告書に記載しなかったのは派閥からの指示だったと説明した。", src: [NST_0405] }])], // 細田 健一
  "shu-459": [jimin2024("戒告")], // 和田 義明
  "san-7004012": [jimin2024("戒告")], // 岡田 直樹
  "san-7019011": [jimin2024("戒告")], // 加田 裕之
  "san-7004033": [jimin2024("戒告")], // 末松 信介
  "san-7013048": [jimin2024("戒告")], // 堀井 巌
  "shu-392": [jimin2024("戒告")], // 丸川 珠代
  "san-7016043": [jimin2024("戒告")], // 山田 宏
  "shu-303": [jimin2024("戒告")], // 中山 泰秀

  // ── 党の処分（そのほか） ──
  "shu-147": [{ // 木原 稔
    g: "a", t: "党の役職停止（勉強会での発言をめぐり）",
    what: [{ when: "2015年6月", text: "代表を務めていた党内の勉強会で、出席者から報道への圧力や沖縄をめぐる発言が出たことが問題になった。問題とされた発言は木原氏本人のものではない。", src: [s("自由民主党", "https://www.jimin.jp/news/press/128166.html")] }],
    result: [
      { when: "2015年6月27日", text: "自民党が1年間の役職停止とした。", src: [s("自由民主党", "https://www.jimin.jp/news/press/128166.html")] },
      { when: "2015年10月2日", text: "自民党が役職停止の期間を3カ月に軽減したと発表した。幹事長は反省の情が顕著だと理由を説明した。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXLASFS02H5J_S5A001C1PP8000/")] },
    ],
    say: [
      { when: "2015年6月27日", text: "党の幹事長は、報道や言論の自由を軽んじ党への信頼を大きく損なう発言があったとし、会の責任者として処分したと説明した。本人は処分があれば従うと答えた。", src: [s("自由民主党", "https://www.jimin.jp/news/press/128166.html")] },
      { when: "2015年10月", text: "処分の軽減を受けて、悔恨と反省の日々を過ごしてきたとのコメントを出した。", src: [s("琉球新報", "https://ryukyushimpo.jp/editorial/prentry-249929.html")] },
    ],
  }],
  "shu-414": [{ // 村上 誠一郎
    g: "a", t: "党の役職停止1年（安倍元首相への発言）",
    what: [{ when: "2022年9月", text: "安倍晋三元首相を「国賊」と表現したと報じられ、党内から処分を求める声が出た。", src: [s("時事通信", "https://sp.m.jiji.com/english/show/22251")] }],
    result: [{ when: "2022年10月12日", text: "自民党の党紀委員会が1年間の党の役職停止を決めた。発言があったと認め、党員の品位を汚す行為にあたると判断した。", src: [s("時事通信", "https://www.jiji.com/jc/article?k=2022101200701&g=pol")] }],
    say: [{ when: "2022年10月12日", text: "党紀委員会に文書を出し、よく記憶していないが不用意な発言なのでおわびして撤回したいと弁明した。処分のあとの会見でも発言を撤回して謝罪した。", src: [s("時事通信", "https://www.jiji.com/jc/article?k=2022101200701&g=pol"), s("東京スポーツ", "https://www.tokyo-sports.co.jp/articles/-/241728")] }],
  }],
  "shu-256": [{ // 田野瀬 太道
    g: "a", t: "緊急事態宣言中の会食で離党勧告",
    what: [{ when: "2021年1月", text: "新型コロナの緊急事態宣言中の夜に、東京・銀座のクラブで同僚議員らと同席していた。", src: [s("デイリースポーツ", "https://www.daily.co.jp/gossip/2021/02/02/0014049094.shtml"), s("プレジデントオンライン", "https://president.jp/articles/-/43013")] }],
    result: [{ when: "2021年2月1日", text: "文部科学副大臣を更迭された。自民党から離党勧告を受けて離党届を出した。", src: [s("デイリースポーツ", "https://www.daily.co.jp/gossip/2021/02/02/0014049094.shtml"), s("プレジデントオンライン", "https://president.jp/articles/-/43013")] }],
    say: [{ when: "2021年2月1日", text: "名乗り出なかったことについて、同席した議員がかばおうとしてくれており心苦しかったと述べた。", src: [s("デイリースポーツ", "https://www.daily.co.jp/gossip/2021/02/02/0014049094.shtml")] }],
  }],

  // ── 捜査を受けたが不起訴 ──
  "shu-277": [{ // 豊田 真由子
    g: "b", t: "元秘書への傷害・暴行の疑いで書類送検 → 不起訴",
    what: [{ when: "2017年", text: "衆院議員だったときに秘書の男性の頭や顔を殴るなどしたとして、傷害と暴行の疑いで書類送検された。", src: [s("東京スポーツ", "https://www.tokyo-sports.co.jp/articles/-/17336")] }],
    result: [{ when: "2017年12月27日", text: "さいたま地検が不起訴とした。元秘書が処罰を求めない書面を出しており、起訴猶予（罪を問えるが起訴を見送ること）とみられると報じられた。", src: [s("東京スポーツ", "https://www.tokyo-sports.co.jp/articles/-/17336")] }],
    say: [{ when: "2017年12月27日", text: "これまでの自分を見つめ直し、再び役に立つ人間になれるよう精進したいとのコメントを出した。", src: [s("東京スポーツ", "https://www.tokyo-sports.co.jp/articles/-/17336")] }],
  }],
  "shu-240": [{ // 武井 俊輔
    g: "b", t: "車検・自賠責保険切れの疑いで書類送検 → 不起訴",
    what: [{ when: "2022年1月", text: "2021年6月に当時の秘書が運転し自身も乗っていた車が東京都内で自転車と接触した。所有する車の車検と自賠責保険が切れていたとして書類送検された。", src: [s("時事通信", "https://www.jiji.com/jc/article?k=2022033001183&g=soc"), s("日本経済新聞", "https://www.nikkei.com/article/DGXZQOUE30AI40Q2A330C2000000/")] }],
    result: [{ when: "2022年3月30日", text: "東京地検が嫌疑不十分（証拠が足りないこと）で不起訴とした。運転していた元秘書は過失運転致傷の罪で略式起訴された。", src: [s("時事通信", "https://www.jiji.com/jc/article?k=2022033001183&g=soc"), s("日本経済新聞", "https://www.nikkei.com/article/DGXZQOUE30AI40Q2A330C2000000/")] }],
    say: [
      { when: "2021年6月10日", text: "ぶつかったという認識はなかったと説明した。車検切れと自賠責保険に入っていなかったことは認めた。", src: [s("東京スポーツ", "https://www.tokyo-sports.co.jp/articles/-/65701")] },
      { when: "2022年4月1日", text: "宮崎市で会見を開き改めて謝罪した。", src: [s("MRT宮崎放送", "https://mrt.jp/localnews/?newsid=202203245889")] },
    ],
  }],
  "shu-198": [{ // 重徳 和彦
    g: "b", t: "強制わいせつの疑いで書類送検 → 不起訴",
    what: [{ when: "2023年12月", text: "女性の体を触ったとして被害届が出ていると週刊誌に報じられた。その後に強制わいせつの疑いで書類送検された。", src: [s("時事通信", "https://www.jiji.com/jc/article?k=2024092600990&g=pol")] }],
    result: [{ when: "2024年9月25日", text: "名古屋地検が不起訴とした。理由は明らかにされていない。", src: [s("時事通信", "https://www.jiji.com/jc/article?k=2024092600990&g=pol"), s("東海テレビ", "https://topics.smt.docomo.ne.jp/article/tokaitv/politics/tokaitv-20240925-2139-36547")] }],
    say: [{ when: "2024年9月26日", text: "報道された当時から事実無根だと否定していた。不起訴を受けて改めて報道の内容を否定するコメントを出した。", src: [s("時事通信", "https://www.jiji.com/jc/article?k=2024092600990&g=pol")] }],
  }],
  "shu-429": [{ // 山口 晋
    g: "b", t: "不同意わいせつの疑いで書類送検 → 不起訴",
    what: [{ when: "2024年9月", text: "2023年11月に東京都内のマンションで女性に同意なくキスをしたとして、不同意わいせつの疑いで書類送検された。", src: [s("共同通信", "https://www.daily.co.jp/society/main/2024/10/08/0018207776.shtml")] }],
    result: [{ when: "2024年10月8日", text: "東京地検が不起訴とした。理由は明らかにされていない。", src: [s("共同通信", "https://www.daily.co.jp/society/main/2024/10/08/0018207776.shtml"), s("ANN", "https://www.khb-tv.co.jp/news/15458447")] }],
    say: [{ when: "2024年10月", text: "警視庁の調べに容疑を否認していた。事務所は適切に判断いただいたものと考えているとし、誤解を招かないよう一層自らを律するとコメントした。", src: [s("ANN", "https://www.ncctv.co.jp/news/article/15458452"), s("ANN", "https://www.khb-tv.co.jp/news/15458447")] }],
  }],
  "shu-040": [{ // 井出 庸生
    g: "b", t: "自転車の事故で重過失傷害の疑いで書類送検 → 不起訴",
    what: [{ when: "2023年7月", text: "東京都千代田区で自転車を運転中に、横断歩道を渡っていた女性にぶつかり軽いけがをさせたとして書類送検された。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXZQOUE06AFI0W3A001C2000000/")] }],
    result: [{ when: "2023年10月6日", text: "東京地検が起訴猶予（罪を問えるが起訴を見送ること）とした。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXZQOUE06AFI0W3A001C2000000/"), s("信濃毎日新聞", "https://www.shinmai.co.jp/news/article/CNTS2023100700203")] }],
    say: [{ when: "2023年7月4日", text: "心からおわびするとし、今後の対応を真摯に行うとのコメントを出した。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXZQOCD04A6F0U3A700C2000000/")] }],
  }],
  "san-7016042": [{ // 山添 拓
    g: "b", t: "線路への立ち入りの疑いで書類送検 → 不起訴",
    what: [{ when: "2021年9月", text: "2020年11月に埼玉県長瀞町で、鉄道の写真を撮るため横断が禁止された線路を渡ったとして書類送検された。", src: [s("東京新聞", "https://www.tokyo-np.co.jp/article/134060")] }],
    result: [{ when: "2021年9月30日", text: "さいたま地検秩父支部が不起訴とした。内容などの事情を考慮したとしている。", src: [s("東京新聞", "https://www.tokyo-np.co.jp/article/134060")] }],
    say: [{ when: "2021年9月18日", text: "列車が近づいていない時間に通行できる道だと思って渡ったと説明し、軽率だったと反省していると投稿した。", src: [s("日本経済新聞", "https://www.nikkei.com/article/DGXZQOUE184N30Y1A910C2000000/"), s("時事通信", "https://www.jiji.com/jc/article?k=2021091900201&g=pol")] }],
  }],
};
