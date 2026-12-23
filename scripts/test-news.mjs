// 最新情報（data/news.json）を作る処理のテスト。ネットにはつながない。
// 実行： node scripts/test-news.mjs
import assert from "node:assert/strict";
import { SHOPS, blogTitle, cleanText, collectNews, parseBlogs, parseFairLinks, parseFairPage, parseManager, parsePeriod } from "./update-news.mjs";

// ---- 題名の整え方（公式ブログの実際の題名） ----
assert.equal(blogTitle("💛トヨタ認定中古車福岡西🎍年末年始休業日のお知らせ🎍"), "年末年始休業日のお知らせ");
assert.equal(blogTitle("【トヨタ認定中古車博多南店】おすすめ車シエンタHEV Ｚ"), "おすすめ車シエンタHEV Z");
assert.equal(blogTitle("福岡トヨペット㈱トヨタ認定中古車飯塚店🌸井上君のクッキングブログ♪♪"), "井上君のクッキングブログ");
assert.equal(blogTitle("【トヨタ認定中古車 小倉東店】　✨中古車のCHRISTMAS🎄FAIR開催中✨"), "中古車のCHRISTMAS FAIR開催中");
assert.equal(blogTitle("【トヨタ認定中古車八幡店】21日㊏,22日㊐限定の美味しいもの😋💕"), "21日（土）,22日（日）限定の美味しいもの");
assert.equal(blogTitle("🎅クリスマスフェア開催中📣福岡トヨペットトヨタ認定中古車福岡インター店"), "クリスマスフェア開催中");
assert.equal(blogTitle("トヨタ認定中古車八幡店"), "トヨタ認定中古車八幡店", "店名だけの題名は消さない");
assert.equal(cleanText("A&amp;B&nbsp;💖　C"), "A&B C");

// ---- 店舗ページ ----
const card = (id, date, title, img) => `
       <div class="new-blog-list-0001 boxheight-align-item">
          <div class="new-blog-list-0001-inner boxheight-align-item-element">
            <p class="new-blog-list-0001__store-name overflow--txt" data-orgtext="トヨタ認定中古車　福岡西店">トヨタ認定中古車　福岡西店</p>
            <div class="new-blog-list-0001__container ">
                      <img class="store-list-0001__container__image-area__image__source delayload auto-noimage-3-2" src="/assets/a/images/common/spaceimage-3-2.png" alt="８３" data-delayload="${img}">
                <div class="new-blog-list-0001__container__title-area__txt overflow--txt" data-orgtext="${title}">
                  ${title}                </div>
                <div class="new-blog-list-0001__container-txt-area__date">
                  ${date}                </div>
              <p class="new-blog-list-0001__container__txt-area overflow--txt" data-orgtext="本文&darr;">本文</p>
            <a href="/blog/store/detail/${id}?shop_id=7651"  class="new-blog-list-0001__container__btn">この記事を読む</a>
        </div>`;
const manager = (name, msg) => `
  <div class="store-manager-0001 clearfix">
      <div class="store-manager-0001__column ">
              <img class="store-manager-0001__column__img delayload auto-noimage-3-2"  onerror="javascript:markNoimage(this);" data-delayload="/file/cms/18101/6985986/image.png" src="/assets/a/images/common/spaceimage.png" alt="32_U福岡西川村店長">
              <div class="store-manager-0001__inner">
                    <div class="ww-text store-manager-0001__txt">${msg}</div>
                              <p class="ww-text staff-introduction-0001__work">店長</p>
                              <div class="ww-text store-manager-0001__staff_name">
            ${name}          </div>`;
const shopHtml = `<div class="new-blog-list-0001-wrap-inner clearfix">${card(521685, "2026.11.20", "【トヨタ認定中古車福岡西店】秋のおもてなし", "/file/cms/18101/7286629/image.jpg")}${card(525178, "2026.12.19", "💛トヨタ認定中古車福岡西🎍年末年始休業日のお知らせ🎍", "/file/cms/18101/7340063/image.png")}${card(524116, "2026.12.11", "クリスマスフェア開催中です", "/file/cms/18101/7325542/image.png")}</div>${manager("川村　直人", "こんにちは！ 店長の川村です。<br />\n日頃より、ありがとうございます。&nbsp;")}`;
const blogs = parseBlogs(shopHtml);
assert.equal(blogs.length, 3);
assert.deepEqual(blogs[0], { date: "2026.12.19", title: "年末年始休業日のお知らせ", url: "https://fukuoka-toyopet.jp/blog/store/detail/525178?shop_id=7651", img: "https://fukuoka-toyopet.jp/file/cms/18101/7340063/image.png" }, "新しい順");
const mgr = parseManager(shopHtml);
assert.equal(mgr.manager, "川村 直人");
assert.equal(mgr.photo, "https://fukuoka-toyopet.jp/file/cms/18101/6985986/image.png");
assert.equal(mgr.msg, "こんにちは! 店長の川村です。 日頃より、ありがとうございます。".replace("!", "！"));
assert.match(mgr.msgKey, /^[0-9a-f]{10}$/);
assert.equal(parseManager("<div>店長紹介なし</div>"), null);

// ---- フェア ----
const home = `
	<a href="/event/event202612" class="clicktag slick-slide " target="_self">
	<img class="auto-noimage-8-3 slider-0001-images device-image" src="/file/cms/18101/7308157/image.jpg" data-pc="/file/cms/18101/7308157/image.jpg" data-sp="/file/cms/18101/7308163/image.jpg" alt="ハッピークリスマスフェア12月5日〜27日"></a>
	<a href="/event/event202612_u-car" class="clicktag slick-slide " target="_self">
	<img class="auto-noimage-8-3 slider-0001-images device-image" src="/file/cms/18101/7308222/image.jpg" data-pc="/file/cms/18101/7308222/image.jpg" data-sp="/file/cms/18101/7308228/image.jpg" alt="中古車クリスマスフェア" data-pc-alt="中古車クリスマスフェア"></a>
      <li class="image-0003__item boxheight-align-item"><a class="clicktag"  href="/event/event202612_u-car" target="_self"><div class="boxheight-align-item-element">
	<img class="auto-noimage-3-2 device-image image-change delayload  " src="/assets/a/images/common/spaceimage.png" data-pc="/file/cms/18101/7308250/image.jpg" data-sp="/file/cms/18101/7308250/image.jpg" alt="中古車クリスマスフェア"><span class="image-0003__item--title-1 ww-text ">【福岡トヨペット中古車】フロアスタッフが選んだオススメ中古車</span></div></a></li>
	<a href="/event/event202610_kinto" class="clicktag"><img class="auto-noimage-8-3" src="/file/cms/18101/7210789/image.jpg" alt="KINTO_CP11_2610_top_1660×628"></a>`;
const links = parseFairLinks(home);
assert.equal(links.length, 1, "中古車のフェアだけ拾う");
assert.deepEqual(links[0], { url: "https://fukuoka-toyopet.jp/event/event202612_u-car", title: "中古車クリスマスフェア", img: "https://fukuoka-toyopet.jp/file/cms/18101/7308250/image.jpg", wide: "https://fukuoka-toyopet.jp/file/cms/18101/7308222/image.jpg" });
const page = parseFairPage(`<title>福岡トヨペットの中古車　クリスマスフェア | トヨタ車のことなら福岡トヨペット[公式]</title><style>.a{}</style><h1>中古車クリスマスフェア</h1><dl><dt>開催期間</dt><dd>12月2日（水）〜25日（金）</dd></dl><p>店休日12月7日・14日・21日（月）</p><p>フロアスタッフセレクト</p><p>フェア期間中の土日限定。</p>`, "https://fukuoka-toyopet.jp/event/event202612_u-car");
assert.equal(page.when, "12月2日（水）〜25日（金）");
assert.equal(page.closed, "12月7日・14日・21日（月）");
assert.equal(page.from, "2026-12-02");
assert.equal(page.until, "2026-12-25");
assert.deepEqual(parsePeriod("11月21日（土）・22日（日）・28日（土）・29日（日）", 2026), { from: "2026-11-21", until: "2026-11-29" });
assert.deepEqual(parsePeriod("12月26日（土）〜1月11日（月）", 2026), { from: "2026-12-26", until: "2027-01-11" }, "年またぎ");

// ---- まとめ（にせの公式サイトで確認。読めない店舗は前回の内容を残す） ----
const site = (broken = []) => async (url) => {
  const p = url.replace("https://fukuoka-toyopet.jp", "");
  if (broken.includes(p)) return { ok: false, status: 503 };
  if (p === "/") return { ok: true, text: async () => home };
  if (p.startsWith("/event/")) return { ok: true, text: async () => "<title>x</title><p>開催期間 12月2日（水）〜25日（金）</p>" };
  return { ok: true, text: async () => shopHtml };
};
const first = await collectNews({ now: new Date("2026-12-23T00:00:00Z"), fetchImpl: site(), wait: 0 });
assert.equal(first.fair.length, 1);
assert.equal(first.blogs.length, SHOPS.length * 2);
assert.equal(first.blogs[0].date, "2026.12.19");
assert.equal(Object.keys(first.shops).length, 7);
assert.deepEqual(first.errors, []);
const second = await collectNews({ prev: first, now: new Date("2026-12-26T00:00:00Z"), fetchImpl: site(["/shop/ucar-yahata"]), wait: 0 });
assert.equal(second.fair.length, 0, "終わったフェアは消える");
assert.equal(second.shops.yahata.manager, "川村 直人", "読めない店舗は前回の内容を残す");
assert.equal(second.blogs.filter((b) => b.shop === "yahata").length, 2);
assert.equal(second.errors.length, 1);
await assert.rejects(collectNews({ prev: first, fetchImpl: site(["/", ...SHOPS.map((s) => s.path)]), wait: 0 }), /1つも読めません/);
console.log("最新情報のテスト：すべてOK");
