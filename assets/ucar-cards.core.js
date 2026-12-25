(function () {
  "use strict";

  if (window.FukuokaToyopetUcarRenderAll) {
    window.FukuokaToyopetUcarRenderAll();
    return;
  }

  var STYLE_ID = "fukuoka-toyopet-ucar-style";
  var BADGE_CLASS = { "ロングラン保証": "b-longrun", "ハイブリッド保証": "b-hv", "あんしん診断": "b-anshin" };
  var BADGE_SLOT_GROUPS = [["修無"], ["ロングラン保証"], ["整付"], ["ハイブリッド保証"], ["リ済込", "車検整備付"], ["あんしん診断"]];
  // 受話器の絵文字（☎）は古く見えるため、線の細い今どきのアイコンを埋め込む
  var PHONE_ICON = '<svg class="utc-btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20.01 15.38c-1.23 0-2.42-.2-3.53-.56-.35-.12-.74-.03-1.01.24l-1.57 1.97c-2.83-1.35-5.48-3.9-6.89-6.83l1.95-1.66c.27-.28.35-.67.24-1.02-.37-1.11-.56-2.3-.56-3.53 0-.54-.45-.99-.99-.99H4.19C3.65 3 3 3.24 3 3.99 3 13.28 10.73 21 20.01 21c.71 0 .99-.63.99-1.18v-3.45c0-.54-.45-.99-.99-.99z"/></svg>';
  // カードの色。ページごとに選べる。custom は #rrggbb をそのまま使う。
  var THEMES = {
    red:    { accent: "#e60012", phone: "#2077c8" },
    blue:   { accent: "#1462b4", phone: "#0f8a6a" },
    black:  { accent: "#222629", phone: "#2077c8" },
    orange: { accent: "#e2650f", phone: "#2077c8" },
    green:  { accent: "#127a45", phone: "#2077c8" }
  };
  function themeOf(value) {
    var v = String(value || "red").trim();
    if (/^#[0-9a-f]{6}$/i.test(v)) return { accent: v, phone: THEMES.red.phone };
    return THEMES[v] || THEMES.red;
  }

  var PHONE_BY_STORE = {
    "福岡西店": "092-894-8639",
    "博多南店": "092-581-3131",
    "福岡インター店": "092-938-1422",
    "小倉東店": "093-472-1234",
    "八幡店": "093-621-5352",
    "飯塚店": "0948-82-2594",
    "久留米インター店": "0942-44-6144"
  };

  // 価格の数字は太いゴシック（Noto Sans JP の極太）で表示する。使う文字だけ読み込むので軽い。
  function addPriceFont() {
    if (document.getElementById(STYLE_ID + "-font")) return;
    var link = document.createElement("link");
    link.id = STYLE_ID + "-font";
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@900&display=swap&text=" + encodeURIComponent("0123456789.万円");
    document.head.appendChild(link);
  }

  function addStyle() {
    addPriceFont();
    var style = document.getElementById(STYLE_ID);
    if (style) {
      // CMS側のCSSがあとから読み込まれても負けないよう、常に最後尾へ置き直す
      document.head.appendChild(style);
      return;
    }
    style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = [
      // カードは 780:714 の比率で固定。中の文字と余白はカード幅（cqw）に比例させ、
      // どの幅でも同じ見た目のまま拡大縮小する。固定pxのままだと、幅が縮んだときに
      // 中身が入りきらず、スマホでボタンが切れてしまう。
      // ※カード自身の padding / border-radius に cqw は使えない（外側の基準になるため）。
      ".event-ucar-cards{display:flex;flex-wrap:wrap;justify-content:space-between;margin:10px auto 0;padding:0 5%;}",
      ".event-ucar-cards .utc-card{width:49%;aspect-ratio:780/714;margin-bottom:1.2%;background:var(--utc-accent,#e60012);border-radius:14px;padding:6px;box-sizing:border-box;position:relative;font-family:inherit;overflow:hidden;container-type:inline-size;}",
      ".event-ucar-cards .utc-card-main{display:block;height:100%;color:#222;}",
      ".event-ucar-cards .utc-head{display:flex;height:9.1cqw;box-sizing:border-box;justify-content:space-between;align-items:center;color:#fff;padding:0.8cqw 2.1cqw 1.2cqw;font-weight:bold;}",
      ".event-ucar-cards .utc-head small{font-size:2.8cqw;font-weight:normal;margin-right:1.2cqw;}",
      ".event-ucar-cards .utc-store{font-size:4.3cqw;}.event-ucar-cards .utc-id{font-size:3.8cqw;letter-spacing:.05em;}",
      ".event-ucar-cards .utc-inner{height:calc(100% - 9.1cqw);box-sizing:border-box;background:#fff;border-radius:2.1cqw;padding:2.1cqw;display:flex;flex-direction:column;overflow:hidden;}",
      ".event-ucar-cards .utc-body{display:flex;gap:2.1cqw;}.event-ucar-cards .utc-photo{width:52%;position:relative;flex:none;}",
      ".event-ucar-cards .utc-photo .ph{width:100%;aspect-ratio:4/3;background:#eee;overflow:hidden;}.event-ucar-cards .utc-photo img{width:100%;height:100%;object-fit:contain;display:block;}",
      ".event-ucar-cards .utc-stock{position:absolute;top:0.8cqw;right:0.8cqw;background:#fff;border:1px solid #333;font-size:2.8cqw;padding:0 1.2cqw;font-weight:bold;}",
      // 写真の左上に付く認定区分のラベル。Gazooの見出しアイコンから自動で決まる。
      ".event-ucar-cards .utc-cert{position:absolute;top:0;left:0;z-index:4;display:flex;align-items:center;background:#c8161d;padding:0.35cqw 0.45cqw;}",
      ".event-ucar-cards .utc-cert.light{background:#0e7a45;}",
      ".event-ucar-cards .utc-cert span{background:#fff;color:#1a1a1a;font-weight:bold;font-size:1.7cqw;line-height:1.35;padding:0.1cqw 0.55cqw;white-space:nowrap;}",
      ".event-ucar-cards .utc-info{flex:1;min-width:0;}.event-ucar-cards .utc-badges{margin:0 0 1.4cqw;padding:0;list-style:none;display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.8fr);gap:0.6cqw 0.8cqw;}",
      ".event-ucar-cards .utc-badges li{min-width:0;font-size:2.6cqw;line-height:1.4;padding:0.4cqw 1cqw;font-weight:bold;text-align:center;white-space:nowrap;background:#888;color:#fff;}.event-ucar-cards .utc-badges li.is-off{visibility:hidden;}",
      ".event-ucar-cards .utc-badges li.b-longrun{background:#1a2f80;}.event-ucar-cards .utc-badges li.b-hv{background:#1e9cd7;}.event-ucar-cards .utc-badges li.b-anshin{background:#21b8b3;color:#fff;}",
      ".event-ucar-cards .utc-price{text-align:right;}.event-ucar-cards .utc-price-label{display:block;color:var(--utc-accent,#e60012);font-weight:bold;font-size:3.3cqw;}",
      ".event-ucar-cards .utc-price-main{color:var(--utc-accent,#e60012);font-weight:900;font-size:10.4cqw;line-height:1;font-family:'Noto Sans JP','Hiragino Sans','Hiragino Kaku Gothic ProN',Meiryo,sans-serif;-webkit-text-stroke:0;text-shadow:none;}.event-ucar-cards .utc-price-main small{font-size:6.2cqw;}.event-ucar-cards .utc-price-main .utc-unit{font-size:4.3cqw;margin-left:0.4cqw;font-weight:900;}",
      ".event-ucar-cards .utc-price-sub{display:block;font-size:2.9cqw;color:#333;margin-top:0.8cqw;line-height:1.5;}.event-ucar-cards .utc-name{font-size:4.7cqw;font-weight:bold;margin:1.6cqw 0 0.6cqw;}.event-ucar-cards .utc-specs{font-size:2.9cqw;margin:0 0 1.6cqw;line-height:1.7;}",
      ".event-ucar-cards .utc-btns{display:flex;gap:1.4cqw;margin-top:auto;}.event-ucar-cards .utc-btn{display:flex;align-items:center;justify-content:center;min-width:0;background:var(--utc-accent,#e60012);color:#fff;text-align:center;text-decoration:none;font-weight:bold;font-size:4cqw;border-radius:999px;padding:2.1cqw 1.6cqw;position:relative;line-height:1.2;}",
      ".event-ucar-cards .utc-btn-icon{width:1.15em;height:1.15em;margin-right:.35em;flex:none;fill:currentColor;}",
      ".event-ucar-cards .utc-detail-btn{flex:1.35;}.event-ucar-cards .utc-phone-btn{flex:1;background:var(--utc-phone,#2077c8);}.event-ucar-cards .utc-detail-btn::after{content:'▶';position:absolute;right:2.1cqw;font-size:2.3cqw;top:50%;transform:translateY(-50%);}",
      ".event-ucar-cards .utc-soldout-img{position:absolute;z-index:5;width:58%;max-width:270px;left:50%;top:50%;transform:translate(-50%,-50%);pointer-events:none;}.event-ucar-cards .utc-card.soldout a{pointer-events:none;cursor:default;opacity:.65;}",
      // スマホは1列。文字はカード幅に連動するので、ここで大きさを指定し直す必要はない。
      "@media screen and (max-width:767px){.event-ucar-cards{display:block;padding:0 4%;}.event-ucar-cards .utc-card{width:100%;margin-bottom:12px;}}",
      "@media screen and (min-width:768px){.event-ucar-cards.alternate .utc-card:nth-child(4n+2),.event-ucar-cards.alternate .utc-card:nth-child(4n+3){--utc-accent:var(--utc-accent2);--utc-phone:var(--utc-phone2);}}",
      "@media screen and (max-width:767px){.event-ucar-cards.alternate .utc-card:nth-child(even){--utc-accent:var(--utc-accent2);--utc-phone:var(--utc-phone2);}}",
      ".event-ucar-cards.has-bubble{padding-top:18px;}.event-ucar-cards.has-bubble .utc-card{margin-bottom:24px;}.event-ucar-cards.has-big-face{padding-top:44px;}.event-ucar-cards.has-big-face .utc-card{margin-bottom:48px;}.event-ucar-cards.has-stack{padding-top:64px;}.event-ucar-cards.has-stack .utc-card{margin-bottom:68px;}.event-ucar-cards .utc-bubble.stack{z-index:6}.event-ucar-cards .utc-cap{position:absolute;top:-6.6cqw;z-index:8;pointer-events:none;filter:drop-shadow(0 .35cqw .8cqw rgba(0,0,0,.28))}.event-ucar-cards .utc-cap .utc-bubble-text{min-height:8cqw;padding:0 3.2cqw}.event-ucar-cards .utc-cap.b-burst{top:-8.4cqw}.event-ucar-cards .utc-cap .utc-bubble-text::after{left:auto;right:-1.15cqw;bottom:auto;top:calc(50% - 1.05cqw);border-bottom:0;border-top:inherit;transform:rotate(45deg)}.event-ucar-cards .utc-bubble.stack .utc-bubble-face{margin-right:0}.event-ucar-cards .utc-bubble.stack .utc-bubble-text{position:absolute;right:calc(100% - 4cqw);bottom:calc(100% - 3.5cqw);z-index:3}.event-ucar-cards .utc-bubble.stack .utc-bubble-text::after{left:auto;right:16%}.event-ucar-cards .utc-card.has-bubble{overflow:visible;}.event-ucar-cards .utc-id{margin-left:2cqw;flex:none;}.event-ucar-cards .utc-store{white-space:nowrap;}",
      ".event-ucar-cards .utc-bubble{position:absolute;top:-3.2cqw;right:-3cqw;z-index:6;transform-origin:top right;display:flex;align-items:center;pointer-events:none;filter:drop-shadow(0 .35cqw .8cqw rgba(0,0,0,.28));}",
      ".event-ucar-cards .utc-bubble-face{width:9.5cqw;height:9.5cqw;border-radius:50%;background:#fff;border:.55cqw solid #fff;object-fit:cover;flex:none;position:relative;z-index:2;margin-right:-1.4cqw;box-sizing:border-box;}",
      ".event-ucar-cards .utc-bubble-text{position:relative;display:block;text-align:center;font-weight:900;line-height:1.15;min-height:7.4cqw;padding:0 1.4cqw;box-sizing:border-box;white-space:nowrap;}",
      ".event-ucar-cards .utc-bubble-text span{display:flex;align-items:center;justify-content:center;min-height:inherit;}",
      ".event-ucar-cards .utc-bubble-text::after{content:'';position:absolute;left:24%;bottom:-1.15cqw;width:2.1cqw;height:2.1cqw;background:inherit;border-right:inherit;border-bottom:inherit;transform:rotate(45deg);}",
      ".event-ucar-cards .b-round .utc-bubble-text,.event-ucar-cards .b-rect .utc-bubble-text{background:#fff;color:var(--utc-accent,#e60012);border:.5cqw solid var(--utc-accent,#e60012);}",
      ".event-ucar-cards .b-round .utc-bubble-text{border-radius:999px;}.event-ucar-cards .b-rect .utc-bubble-text{border-radius:1.4cqw;}",
      ".event-ucar-cards .b-pop .utc-bubble-text{background:#ffe100;color:#1a1a1a;border:.5cqw solid #fff;border-radius:999px;}",
      ".event-ucar-cards .b-burst .utc-bubble-text{background:#ffe100;color:#e60012;min-height:10cqw;padding:0 3cqw;clip-path:polygon(50% 0,59% 13%,75% 5%,76% 21%,93% 17%,86% 33%,100% 42%,87% 52%,97% 67%,80% 69%,81% 87%,65% 80%,55% 97%,45% 82%,30% 94%,26% 77%,9% 81%,15% 64%,0 55%,13% 45%,4% 28%,21% 26%,21% 9%,37% 14%);}.event-ucar-cards .b-burst .utc-bubble-text::after{display:none;}"
    ].join("")
      // CMSページ側のCSSに負けないよう、クラスを重ねて詳細度を上げる
      .replace(/\.event-ucar-cards/g, ".event-ucar-cards.event-ucar-cards");
    document.head.appendChild(style);
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  var SITE_ORIGIN = "https://fukuoka-toyopet.jp";
  // ページ表示を数えるときの車ID代わり。実在する車と区別するための決め打ち。
  var PV_UID = "_pv";

  function imageSource(value, base) {
    if (!value) return "";
    if (/^data:|^https?:/.test(value)) return value;
    if (value.indexOf("images/") === 0) return base + value;
    // CMS内のパス（/file/... など）は本サイト側の絶対URLにする。
    // 管理画面プレビュー（index.html の imgSrc）と表示を揃えるため。
    if (value.charAt(0) === "/") return SITE_ORIGIN + value;
    return value;
  }

  // 吹き出し（管理画面 index.html の bubbleOf / bubbleFit / bubbleTag と同じ計算）
  var BUBBLE_SHAPES = ["round", "rect", "pop", "burst"];
  var FACE_SIZES = { s: 7.5, m: 9.5, l: 13, xl: 17 };
  function bubbleOf(c) {
    var b = c && c.bubble;
    if (!b || BUBBLE_SHAPES.indexOf(b.shape) < 0) return null;
    var text = String(b.text || "").trim().slice(0, 12), face = String(b.face || "");
    if (!text && !face) return null;
    var fs = FACE_SIZES[b.faceSize] || (face && text ? 17 : 9.5);
    var len = text.length, font = len <= 5 ? 3.3 : len <= 8 ? 2.6 : 2.2, half = Math.ceil(len / 2);
    var lines = len <= 5 ? [text] : [text.slice(0, half), text.slice(half)];
    var cols = lines.reduce(function (n, l) { return Math.max(n, l.length); }, 0);
    var tw = text ? cols * font + (b.shape === "burst" ? 6 : 2.8) + 1 : 0;
    // 似顔絵と文言の両方があるときは、似顔絵を右上に大きく、文言は1行でその左上（枠の上）に乗せる
    if (face && text) return { shape: b.shape, text: text, face: face, font: len <= 8 ? 4.4 : len <= 10 ? 4 : 3.5, lines: [text], faceSize: fs, stack: true, width: fs };
    return { shape: b.shape, text: text, face: face, font: font, lines: lines, faceSize: fs, width: (face ? fs : 0) + tw - (face && text ? 1.4 : 0) };

  }
  // 店舗名が長いときは吹き出しを縮め、掲載番号は吹き出しの分だけ左へずらす
  function bubbleFit(b, store) {
    if (!b) return { scale: 1, shift: 0 };
    var room = 100 - (2.1 + 23.6 + 4.3 * String(store || "").length) - 16 - 2;
    var scale = Math.min(1, Math.max(0.6, (room + 2) / b.width));
    return { scale: Math.round(scale * 100) / 100, shift: Math.max(0, Math.round((b.width * scale - 2) * 10) / 10) };
  }
  function bubbleTag(b, fit, base) {
    if (!b) return "";
    // 似顔絵＋文言：似顔絵は右上に大きく、文言は1行で似顔絵の左（カードの枠の上）に乗せる
    if (b.stack) {
      var sc = fit.scale || 1, fw = b.faceSize * sc;
      return '<div class="utc-bubble stack" style="top:' + Math.min(-3.2, 10.5 - fw).toFixed(1) + "cqw" + (sc < 1 ? ";transform:scale(" + sc + ")" : "") + '"><img class="utc-bubble-face" src="' + esc(imageSource(b.face, base)) + '" alt="" style="width:' + b.faceSize + "cqw;height:" + b.faceSize + 'cqw"></div>'
        + '<div class="utc-cap b-' + b.shape + '" style="right:' + (Math.round((fw - 2.5) * 10) / 10) + 'cqw"><span class="utc-bubble-text" style="font-size:' + b.font + 'cqw"><span>' + esc(b.text) + "</span></span></div>";
    }
    var fs = b.faceSize || 9.5, lift = b.face ? Math.max(0, Math.round((fs - 9.5) * 6) / 10) : 0, st = [];
    if (lift) st.push("top:" + (-3.2 - lift).toFixed(1) + "cqw");
    if (fit.scale < 1) st.push("transform:scale(" + fit.scale + ")");
    var face = b.face ? '<img class="utc-bubble-face" src="' + esc(imageSource(b.face, base)) + '" alt=""' + (fs !== 9.5 ? ' style="width:' + fs + "cqw;height:" + fs + 'cqw"' : "") + ">" : "";
    var text = b.text ? '<span class="utc-bubble-text" style="font-size:' + b.font + 'cqw"><span>' + b.lines.map(esc).join("<br>") + "</span></span>" : "";
    return '<div class="utc-bubble b-' + b.shape + (b.stack ? " stack" : "") + '"' + (st.length ? ' style="' + st.join(";") + '"' : "") + ">" + face + text + "</div>";
  }

  function card(car, index, pageId, base) {
    var fee = null;
    if (car.priceTotal != null && car.priceVehicle != null) {
      fee = Math.round((Number(car.priceTotal) - Number(car.priceVehicle)) * 10) / 10;
      if (isNaN(fee) || fee < 0) fee = null;
    }
    // 支払総額がまだ無い間（掲載開始前など）は、車両価格を主役にして「万円」だけが
    // 残らないようにする。どちらも無ければ価格欄そのものを出さない。
    var showTotal = car.priceTotal != null;
    var mainPrice = showTotal ? car.priceTotal : car.priceVehicle;
    var priceLabel = showTotal ? "支払総額" : "車両価格";
    var price = mainPrice == null ? "" : String(mainPrice);
    var priceParts = price.split(".");
    var specs = car.specs || {};
    var specText = [specs.year, specs.km, specs.shaken, specs.fuel, specs.mission, specs.color ? "色：" + specs.color : ""]
      .filter(Boolean).map(function (value) { return "■" + esc(value); }).join("　");
    var active = car.badges || [];
    var badges = BADGE_SLOT_GROUPS.map(function (group) {
      var label = group.filter(function (badge) { return active.indexOf(badge) >= 0; })[0] || group[0];
      var enabled = active.indexOf(label) >= 0;
      return '<li class="' + ((BADGE_CLASS[label] || "") + (enabled ? "" : " is-off")).trim() + '">' + esc(label) + "</li>";
    }).join("");
    var source = imageSource(car.image, base);
    var image = source ? '<img src="' + esc(source) + '" alt="' + esc((car.store || "") + " " + (car.name || "") + " " + price + "万円") + '" loading="lazy">' : "";
    var priceSub = !showTotal || car.priceVehicle == null ? "" : '<span class="utc-price-sub">車両価格 ' + esc(car.priceVehicle) + "万円" + (fee != null ? "<br>諸費用 " + fee + "万円" : "") + "</span>";
    var priceBlock = price === "" ? "" : '<div class="utc-price"><span class="utc-price-label">' + priceLabel + '</span><span class="utc-price-main">' + esc(priceParts[0] || "") + (priceParts[1] ? "<small>." + esc(priceParts[1]) + "</small>" : "") + '<span class="utc-unit">万円</span></span>' + priceSub + "</div>";
    var sold = car.soldout ? '<img class="utc-soldout-img" src="' + esc(base + "assets/soldout.png") + '" alt="売約済">' : "";
    var phone = PHONE_BY_STORE[car.store] || "";
    var tag = pageId + "_" + ("0" + (index + 1)).slice(-2) + "_" + (car.name || "") + "_" + (car.store || "").replace(/店$/, "");
    var detailButton = '<a class="utc-btn utc-detail-btn clicktag" data-clicktag="' + esc(tag) + '" data-clicktagaction="gazooURL" href="' + esc(car.gazooUrl || "#") + '" target="_blank" rel="noopener">詳しくはこちら</a>';
    var phoneButton = phone ? '<a class="utc-btn utc-phone-btn" href="tel:' + esc(phone.replace(/[^0-9+]/g, "")) + '" aria-label="' + esc((car.store || "") + "へ電話で確認する") + '">' + PHONE_ICON + "確認する</a>" : "";
    var bb = bubbleOf(car), fit = bubbleFit(bb, car.store);
    return '<div class="utc-card' + (car.soldout ? " soldout" : "") + (bb ? " has-bubble" : "") + '" data-uid="' + esc(car.uid || "") + '"><div class="utc-card-main">'
      + '<div class="utc-head"' + (bb ? ' style="padding-right:' + fit.shift + 'cqw"' : "") + '>' + storeTag(car) + '<span class="utc-id">' + esc(car.id || "") + "</span></div>"
      + '<div class="utc-inner"><div class="utc-body"><div class="utc-photo"><div class="ph">' + image + "</div>" + certTag(car) + (car.stock ? '<span class="utc-stock">' + esc(car.stock) + "</span>" : "") + "</div>"
      + '<div class="utc-info"><ul class="utc-badges">' + badges + "</ul>" + priceBlock + "</div></div>"
      + '<h3 class="utc-name">' + esc(car.name || "") + '</h3><p class="utc-specs">' + specText + '</p><div class="utc-btns">' + detailButton + phoneButton + "</div></div></div>" + sold + bubbleTag(bb, fit, base) + "</div>";
  }

  // 写真の明るさ自動補正（管理画面 index.html と同じ計算）。ページごとに ON/OFF。
  function photoFilter(m){var b=Math.min(1.45,Math.max(1,.52/Math.max(m,.08)));return b<1.03?'':'brightness('+b.toFixed(2)+') contrast(1.06) saturate(1.08)'}
  function photoFix(img){var src=img.currentSrc||img.src;if(!src||img.getAttribute('data-photo-fix'))return;img.setAttribute('data-photo-fix','1');var mild='brightness(1.15) contrast(1.05) saturate(1.06)';if(!/^data:|^https:\/\/raw\.githubusercontent\.com\//.test(src)){img.style.filter=mild;return}var t=new Image();t.crossOrigin='anonymous';t.onload=function(){try{var c=document.createElement('canvas');c.width=32;c.height=24;var x=c.getContext('2d');x.drawImage(t,0,0,32,24);var d=x.getImageData(0,0,32,24).data,s=0;for(var i=0;i<d.length;i+=4)s+=.2126*d[i]+.7152*d[i+1]+.0722*d[i+2];img.style.filter=photoFilter(s/(d.length/4)/255)}catch(e){img.style.filter=mild}};t.onerror=function(){img.style.filter=mild};t.src=src}

  function pageThemeOf(data, pageId) {
    var pages = (data && data.pages) || [];
    var found = pages.filter(function (p) { return p && p.id === pageId; })[0];
    return themeOf(found && found.theme);
  }

  // 管理画面で「非公開」にしたクルマはサイトに出さない
  function published(cars) {
    return cars.filter(function (car) { return car && car.hidden !== true; });
  }

  // 帯の左側。「トヨタ認定中古車 ○○店」は正式な店名だが、認定でない車に付けると認定車に見えてしまうため、
  // 認定中古車にだけ付ける（認定中古車ライトは別の商品なので、店名だけにする）。管理画面 index.html と同じ
  function storeTag(car) {
    return '<span class="utc-store">' + (car.cert === "standard" ? "<small>トヨタ認定中古車</small>" : "") + esc(car.store || "") + "</span>";
  }

  var CERT_LABEL = { standard: "認定中古車", light: "認定中古車ライト" };
  function certTag(car) {
    var label = CERT_LABEL[car && car.cert];
    if (!label) return "";
    return '<span class="utc-cert' + (car.cert === "light" ? " light" : "") + '"><span>' + esc(label) + "</span></span>";
  }

  function carsForPage(data, pageId) {
    var all = data && Array.isArray(data.cars) ? data.cars : [];
    if (!data || !Array.isArray(data.pages) || !data.pages.length) return published(all);
    var selectedPage = data.pages.filter(function (page) { return page && page.id === pageId; })[0];
    if (!selectedPage) return [];
    var byUid = {};
    all.forEach(function (car) { if (car && car.uid) byUid[car.uid] = car; });
    return published((selectedPage.carUids || []).map(function (uid) { return byUid[uid]; }));
  }

  // どのカードのどのボタンが押されたかを管理画面へ知らせる。
  // 表示や遷移を邪魔しないよう、送信の失敗は黙って捨てる。
  function sendClick(logUrl, pageId, uid, kind) {
    if (!logUrl || !uid) return;
    try {
      var body = JSON.stringify({ p: pageId, u: uid, k: kind });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(logUrl, new Blob([body], { type: "text/plain;charset=UTF-8" }));
      } else {
        fetch(logUrl, { method: "POST", body: body, mode: "no-cors", keepalive: true });
      }
    } catch (e) {}
  }

  // class名は前方一致だと utc-card-main が utc-card に引っかかるため、区切り込みで見る
  function hasClass(node, name) {
    return node && node.nodeType === 1 && (" " + (node.className || "") + " ").indexOf(" " + name + " ") >= 0;
  }
  function closestBy(node, stop, match) {
    while (node && node !== stop) {
      if (match(node)) return node;
      node = node.parentNode;
    }
    return null;
  }

  function bindClickLog(box, pageId) {
    var logUrl = box.getAttribute("data-ucar-log") || "";
    if (!logUrl || box.getAttribute("data-ucar-logging") === "1") return;
    box.setAttribute("data-ucar-logging", "1");
    box.addEventListener("click", function (event) {
      var btn = closestBy(event.target, box, function (n) {
        return hasClass(n, "utc-detail-btn") || hasClass(n, "utc-phone-btn");
      });
      if (!btn) return;
      var card = closestBy(btn, box, function (n) {
        return n.nodeType === 1 && n.getAttribute && n.getAttribute("data-uid");
      });
      if (!card) return;
      sendClick(logUrl, pageId, card.getAttribute("data-uid"), hasClass(btn, "utc-phone-btn") ? "p" : "d");
    });
  }

  // どのカードまで見られたかを数える。画面に半分以上入った状態が1秒続いたら
  // 「見られた」とみなし、1回の閲覧につき1カード1回だけ送る。
  function watchViews(box, pageId, logUrl) {
    if (!logUrl || !window.IntersectionObserver) return;
    var timers = {};
    var seen = {};
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var uid = entry.target.getAttribute("data-uid");
        if (!uid || seen[uid]) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          if (timers[uid]) return;
          timers[uid] = setTimeout(function () {
            seen[uid] = 1;
            io.unobserve(entry.target);
            sendClick(logUrl, pageId, uid, "i");
          }, 1000);
        } else if (timers[uid]) {
          clearTimeout(timers[uid]);
          timers[uid] = null;
        }
      });
    }, { threshold: [0, 0.5, 1] });
    Array.prototype.forEach.call(box.querySelectorAll(".utc-card[data-uid]"), function (el) { io.observe(el); });
  }

  function renderBox(box) {
    if (!box || box.getAttribute("data-ucar-loading") === "1") return;
    var base = box.getAttribute("data-ucar-base") || "https://raw.githubusercontent.com/shin-adsheet/fukuoka-toyopet-ucar/main/";
    var pageId = box.getAttribute("data-ucar-page") || "main";
    var logUrl = box.getAttribute("data-ucar-log") || "";
    bindClickLog(box, pageId);
    // ページが表示された回数。到達率やクリック率の分母になる。
    if (logUrl && box.getAttribute("data-ucar-pv") !== "1") {
      box.setAttribute("data-ucar-pv", "1");
      sendClick(logUrl, pageId, PV_UID, "v");
    }
    box.setAttribute("data-ucar-loading", "1");
    fetch(base + "data/cars.json?t=" + Date.now())
      .then(function (response) { if (!response.ok) throw new Error("HTTP " + response.status); return response.json(); })
      .then(function (data) {
        var theme = pageThemeOf(data, pageId);
        box.style.setProperty("--utc-accent", theme.accent);
        box.style.setProperty("--utc-phone", theme.phone);
        // 交互色（2色目）。PCは市松、スマホは1枚ごと
        var pgAlt = ((data && data.pages) || []).filter(function (p) { return p && p.id === pageId; })[0];
        var alt = pgAlt && pgAlt.themeAlt ? themeOf(pgAlt.themeAlt) : null;
        box.style.setProperty("--utc-accent2", alt ? alt.accent : theme.accent);
        box.style.setProperty("--utc-phone2", alt ? alt.phone : theme.phone);
        if (alt) box.classList.add("alternate"); else box.classList.remove("alternate");
        var pageCarsList = carsForPage(data, pageId);
        box.innerHTML = pageCarsList.map(function (car, index) { return card(car, index, pageId, base); }).join("");
        if (pageCarsList.some(function (car) { return !!bubbleOf(car); })) box.classList.add("has-bubble"); else box.classList.remove("has-bubble");
        if (pageCarsList.some(function (car) { var bb = bubbleOf(car); return !!(bb && bb.stack); })) box.classList.add("has-stack"); else box.classList.remove("has-stack");
        if (pageCarsList.some(function (car) { var bb = bubbleOf(car); return !!(bb && bb.face && bb.faceSize >= 13); })) box.classList.add("has-big-face"); else box.classList.remove("has-big-face");
        var pg = ((data && data.pages) || []).filter(function (p) { return p && p.id === pageId; })[0];
        if (pg && pg.photoBoost === true) Array.prototype.forEach.call(box.querySelectorAll(".ph img"), photoFix);
        box.setAttribute("data-ucar-ready", "1");
        watchViews(box, pageId, logUrl);
      })
      .catch(function () { box.textContent = ""; })
      .finally(function () { box.removeAttribute("data-ucar-loading"); });
  }

  // どの版が動いているか確認できるようにする（ブラウザのコンソールで確認可能）
  window.FukuokaToyopetUcarVersion = "20261225-1";

  window.FukuokaToyopetUcarRenderAll = function () {
    addStyle();
    Array.prototype.forEach.call(document.querySelectorAll(".event-ucar-cards[data-ucar-page]"), renderBox);
  };

  window.FukuokaToyopetUcarRenderAll();
})();
