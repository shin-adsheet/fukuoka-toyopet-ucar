
(function () {
  "use strict";
  var body = document.body;
  var CONF = {
    base: body.getAttribute("data-ucar-base") || "",    // 自動更新データの置き場所（GitHub）
    base2: body.getAttribute("data-ucar-base2") || "",  // 上が読めないときの予備
    log: body.getAttribute("data-ucar-log") || "",
    page: body.getAttribute("data-ucar-page") || "top",
    three: body.getAttribute("data-three") || ""
  };
  var REDUCE = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var GAZOO = "https://gazoo.com/DealerU-Car/search_result?";
  var DLR = "Dlr=18101&Sdlr=18101";

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  // 自動更新で入る文章の改行位置：単語の切れ目だけで折り返す（iPhoneでも効くように、CSSではなく見えない印を入れる）
  var SEGJA = window.Intl && Intl.Segmenter ? new Intl.Segmenter("ja", { granularity: "word" }) : null;
  if (SEGJA) document.documentElement.classList.add("has-jp");
  function jp(t) {
    t = String(t == null ? "" : t); if (!SEGJA) return t;
    var out = [], CLOSE = /^[\s、。，．・！？!?」』）】〉》)\]：；:;%％〜～ー…’”/／-]+$/, OPEN = /[（「『【〈《(\[]$/, PUNCT = /[\s、。，．・！？!?」』）】〉》)…]$/;
    var KAN = /[一-龠々]/, KATA = /[ァ-ヴー]/, LAT = /[0-9０-９A-Za-zＡ-Ｚａ-ｚ]/;
    function glue(p, w) {
      var e = p.slice(-1), h = w.charAt(0);
      if (CLOSE.test(w)) return true;
      if (OPEN.test(p) || /^[おご約全各第]$/.test(p) || (p.length === 1 && KAN.test(p))) return true;
      if (OPEN.test(w) || PUNCT.test(p) || w === "お" || w === "ご") return false;
      if (/^[ぁ-ん]{1,3}$/.test(w)) return true;
      if (KATA.test(e) && KATA.test(h)) return (p.match(/[ァ-ヴー]+$/) || [""])[0].length + w.length <= 9;
      if (/[0-9０-９A-Za-zＡ-Ｚａ-ｚ/／.-]$/.test(p) && LAT.test(h)) return true;
      if (/[0-9０-９]$/.test(p) && KAN.test(h)) return true;
      if (w.length === 1 && (/[車店用中後前側内的化式型分]/.test(w) || (KATA.test(e) && LAT.test(w)))) return true;
      return w.length === 1 && KAN.test(w) && !/[ぁ-ん]$/.test(p);
    }
    Array.from(SEGJA.segment(t)).forEach(function (x) {
      if (out.length && glue(out[out.length - 1], x.segment)) out[out.length - 1] += x.segment; else out.push(x.segment);
    });
    return out.join("\u200b").replace(/プ\u200bラド/g, "\u200bプラド").replace(/クルマ\u200bイススロープ/g, "クルマイス\u200bスロープ");
  }
  function hdH() { var h = $(".hd"); return getComputedStyle(h).position === "sticky" ? h.offsetHeight : 0; }
  function telHref(t) { return "tel:" + String(t).replace(/[^0-9+]/g, ""); }
  function snapshot(id) { try { return JSON.parse(document.getElementById(id).textContent); } catch (e) { return null; } }
  function getJSON(url, ms) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; reject(new Error("timeout")); } }, ms || 6000);
      fetch(url)
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(function (j) { if (!done) { done = true; clearTimeout(timer); resolve(j); } })
        .catch(function (e) { if (!done) { done = true; clearTimeout(timer); reject(e); } });
    });
  }
  // 自動更新データを読む。5分ごとに取り直し、だめなら予備の置き場所から読む
  function getData(path) {
    var q = "?t=" + Math.floor(Date.now() / 300000);
    return [CONF.base, CONF.base2].filter(Boolean).reduce(function (p, b) { return p.catch(function () { return getJSON(b + path + q); }); }, Promise.reject(new Error("no base")));
  }

  // ---- 計測：中古車イベントのカードと同じ管理画面（GAS）へ送る（data-ucar-log を入れたときだけ） ----
  function sendLog(uid, kind) {
    if (!CONF.log || !uid) return;
    try {
      var b = JSON.stringify({ p: CONF.page, u: uid, k: kind });
      if (navigator.sendBeacon) navigator.sendBeacon(CONF.log, new Blob([b], { type: "text/plain;charset=UTF-8" }));
      else fetch(CONF.log, { method: "POST", body: b, mode: "no-cors", keepalive: true });
    } catch (e) {}
  }
  document.addEventListener("click", function (ev) {
    var a = ev.target.closest && ev.target.closest("[data-log]");
    if (a) sendLog(a.getAttribute("data-log"), a.getAttribute("data-log-kind") || "d");
  });
  var seen = {};
  var io = window.IntersectionObserver && CONF.log ? new IntersectionObserver(function (es) {
    es.forEach(function (en) {
      var uid = en.target.getAttribute("data-uid");
      if (!uid || seen[uid] || !en.isIntersecting || en.intersectionRatio < 0.5) return;
      seen[uid] = 1; io.unobserve(en.target); sendLog(uid, "i");
    });
  }, { threshold: [0.5] }) : null;
  function watch(root) { if (io) $$("[data-uid]", root).forEach(function (el) { io.observe(el); }); }

  // ---- 店舗データ ----
  var SHOPS = snapshot("ucar-shops") || [];
  var TEL = {}; SHOPS.forEach(function (s) { TEL[s.name] = s.tel; });

  // ---- アイコン ----
  var IC = function (d, w) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (w || 1.9) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>"; };
  var ICON_PIN = IC('<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>', 2);
  var ICON_TEL = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20 15.4c-1.2 0-2.4-.2-3.5-.6-.4-.1-.7 0-1 .2l-1.6 2c-2.8-1.4-5.5-3.9-6.9-6.8l2-1.7c.3-.3.3-.7.2-1-.4-1.1-.6-2.3-.6-3.5 0-.5-.4-1-1-1H4.2C3.6 3 3 3.2 3 4c0 9.3 7.7 17 17 17 .7 0 1-.6 1-1.2v-3.4c0-.6-.4-1-1-1z"/></svg>';
  var ICON_OUT = IC('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>', 2);
  var ICON_CHECK = IC('<path d="m5 12 5 5 9-10"/>', 2.6);
  var ICON_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
  var ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10-6.5a1 1 0 0 0 0-1.72l-10-6.5A1 1 0 0 0 8 5.5z"/></svg>';
  var FAC_ICON = {
    "キッズコーナー": '<path d="M4 20V10l8-6 8 6v10"/><path d="M9 20v-5h6v5"/>',
    "授乳室": '<circle cx="12" cy="7" r="3"/><path d="M6 21c0-4 2.7-7 6-7s6 3 6 7"/>',
    "ベビーシート": '<rect x="4" y="9" width="16" height="7" rx="2"/><path d="M7 16v3M17 16v3"/>',
    "多目的トイレ": '<circle cx="11" cy="5" r="2"/><path d="M11 8v6h5l2 5M8 11a5 5 0 1 0 6 7"/>',
    "バリアフリー・多目的トイレ": '<circle cx="11" cy="5" r="2"/><path d="M11 8v6h5l2 5M8 11a5 5 0 1 0 6 7"/>',
    "WiFi": '<path d="M2 9a15 15 0 0 1 20 0M5 13a10 10 0 0 1 14 0M8.5 16.5a5 5 0 0 1 7 0"/><circle cx="12" cy="20" r="1"/>',
    "子供110番": '<path d="M12 3 4 7v5c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V7z"/>',
    "車検・整備": '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
    "クルマ買取り": '<path d="M7 4l5 7 5-7M12 11v9M8 13.5h8M8 16.5h8"/>'
  };

  // ---- 在庫カード ----
  function priceParts(v) {
    var s = (Math.round(Number(v) * 10) / 10).toFixed(1).split(".");
    return esc(s[0]) + (s[1] && s[1] !== "0" ? "<small>." + esc(s[1]) + "</small>" : "");
  }
  // 価格と一緒に載せる決まりの項目（自動車公正競争規約）：支払総額とその内訳、年式、走行距離、車検、修復歴、保証、点検整備。見た目は軽くしても項目は省かない
  function priceHTML(car) {
    if (car.priceTotal == null) return "";
    var fee = car.fee != null ? car.fee : Math.round((car.priceTotal - car.priceVehicle) * 10) / 10;
    return '<div class="pr"><p class="price"><span>支払総額</span><b class="num">' + priceParts(car.priceTotal) + "</b><i>万円</i></p>"
      + (car.priceVehicle != null ? '<p class="brk"><span>車両 ' + esc(car.priceVehicle) + "万円</span><span>諸費用 " + esc(fee) + "万円</span></p>" : "") + "</div>";
  }
  function kmText(km) {
    if (/万km/.test(String(km || ""))) return String(km);
    var n = Number(String(km || "").replace(/[^0-9]/g, ""));
    if (!n) return km || "-";
    if (n < 10000) return n.toLocaleString("ja-JP") + "km";
    return n % 1000 ? n.toLocaleString("ja-JP") + "km" : (n / 10000).toString() + "万km";
  }
  function shakenText(s) { if (!s) return "-"; if (/整備付/.test(s)) return "整備付"; return s.replace(/^車検\s*/, ""); }
  // GAZOOのデータは、保証がない車にも「保証なし」という値が入っている。保証がある分だけを数える
  function warOf(car) { return (car.warranty || []).filter(function (w) { return w && !/なし/.test(w); }); }
  // 車名は、GAZOOの表記を1文字も変えずに「車種」と「グレード」の2行に分けるだけにする（言い換えたり省いたりしない）
  var STEM = /^(ランクルプラド|ハイエース[VW]|プロボックスV|クラウンP?HEV|エスク[アァ]イア|プリウスアルファ)/;
  function nameParts(car) {
    var n = String(car.name || ""), m = String(car.model || ""), sp = n.indexOf(" ");
    var k = m && n.indexOf(m) === 0 ? m.length : sp > 0 ? sp : (n.match(STEM) || [n])[0].length;
    return [n.slice(0, k).trim(), n.slice(k).replace(/^(PHEV|HEV|HV)(?=[^ ])/, "$1 ").trim()];
  }
  function nameHTML(car, go) {
    var p = nameParts(car);
    return '<span class="m' + (p[0].length > 10 ? " long" : "") + '">' + esc(p[0]) + (go || "") + '</span> <span class="g"><small>' + (esc(p[1]) || "&nbsp;") + "</small><em>" + ICON_PIN + esc(car.shop || "") + "</em></span>";
  }
  function isBiz(car) { return (car.genres || []).indexOf("business") >= 0; }
  // 年式・走行距離・車検は、見出しつきの表にする
  function specHTML(car) {
    return '<dl class="spec">' + [["年式", (car.year || "-") + "年"], ["走行距離", kmText(car.km)], ["車検", shakenText(car.shaken)]].map(function (r) { return "<div><dt>" + r[0] + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("") + "</dl>";
  }
  // 修復歴・保証・点検整備は、よい条件だけにチェックを付ける
  function condHTML(car) {
    var w = warOf(car), hv = w.join(" ").indexOf("ハイブリッド") >= 0;
    function li(ok, t, c) { return '<li class="' + (ok ? "" : c || "no") + '">' + (ok ? ICON_CHECK : ICON_DASH) + t + "</li>"; }
    return '<ul class="ok">' + (car.repair === "あり" ? li(false, "修復歴あり", "warn") : li(car.repair === "なし", "修復歴" + esc(car.repair || "-")))
      + li(w.length > 0, w.length ? "ロングラン保証付" : "保証なし")
      + li(car.maintenance === true, "点検整備" + (car.maintenance == null ? "-" : car.maintenance ? "付" : "なし"))
      + (hv ? '<li class="hv">' + ICON_CHECK + "ハイブリッド保証付</li>" : "") + "</ul>";
  }
  function photo(car, inner, eager) { return '<span class="cph"><img src="' + esc(car.image) + '" alt="" loading="' + (eager ? "eager" : "lazy") + '" decoding="async" width="800" height="600">' + (inner || "") + "</span>"; }
  // 写真の上のラベル。認定の区分は、GAZOOと照合したものだけを使う。色はGAZOOと中古車イベントのカードに合わせる
  // （トヨタ認定中古車＝赤 / トヨタ認定中古車ライト＝緑 / どちらでもない車＝灰色で車の種類）
  var KIND = { suv: "SUV", minivan: "ミニバン", compact: "コンパクト", small: "軽自動車", sedan: "セダン", wagon: "ワゴン", sports: "スポーツ", business: "商用車" };
  function labelHTML(car) {
    var kind = (car.genres || []).map(function (g) { return KIND[g]; }).filter(Boolean)[0] || "中古車", std = car.cert === "standard", light = car.cert === "light";
    return '<span class="lb' + (std ? " std" : light ? " light" : "") + '"><b>' + (std ? ICON_SEAL + "トヨタ認定中古車" : light ? "トヨタ認定中古車ライト" : kind) + "</b>" + (car.hybrid ? "<i>ハイブリッド</i>" : "") + "</span>";
  }
  var ICON_DASH = IC('<path d="M6 12h12"/>', 2.6);
  var ICON_SEAL = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M12 1.6 14.7 4l3.6-.4.8 3.5 3.2 1.7-1.4 3.3 1.4 3.3-3.2 1.7-.8 3.5-3.6-.4L12 22.6l-2.7-2.4-3.6.4-.8-3.5-3.2-1.7 1.4-3.3-1.4-3.3 3.2-1.7.8-3.5 3.6.4zM7.2 12.3l3.5 3.5 6.1-6.3-1.5-1.5-4.6 4.8-2-2z"/></svg>';
  var ICON_GO = IC('<path d="m9 5 7 7-7 7"/>', 2.6);
  function tagName(section, car, i) { return CONF.page + "_" + section + "_" + ("0" + (i + 1)).slice(-2) + "_" + (car.name || "") + "_" + String(car.shop || "").replace(/店$/, ""); }
  // 「在庫を探す」のカード。カード全体が詳しいページへのリンクで、電話だけ別のボタン
  function carCard(car, i, section) {
    var uid = "gz-" + car.id, tel = car.tel || TEL[car.shop] || "", ct = esc(tagName(section, car, i));
    var contact = "https://gazoo.com/DealerU-Car/contact?Id=18101" + esc(car.id) + "&Sdlr=18101";
    return '<article class="car" data-uid="' + esc(uid) + '"><div class="pc">' + labelHTML(car) + photo(car) + (car.isNew ? '<u class="nw">新着</u>' : "") + "</div>"
      + '<div class="bd"><h3><a class="clicktag" href="' + esc(car.url) + '" target="_blank" rel="noopener" data-log="' + esc(uid) + '" data-clicktag="' + ct + '" data-clicktagaction="gazooURL">' + nameHTML(car, car.isNew ? '<u class="nw">新着</u>' : "") + "</a></h3>"
      + priceHTML(car) + specHTML(car) + condHTML(car)
      + '<p class="shopline"><span>' + ICON_PIN + esc(car.shop || "") + '</span><span class="go" aria-hidden="true">詳しく' + ICON_GO + "</span></p></div>"
      + '<div class="call">' + (tel ? '<a class="btn btn-tel" href="' + esc(telHref(tel)) + '" data-log="' + esc(uid) + '" data-log-kind="p" aria-label="' + esc((car.shop || "") + "に電話する（" + tel + "）") + '">' + ICON_TEL + "電話で聞く</a>"
        : '<a class="btn btn-tel" href="' + contact + '" target="_blank" rel="noopener" data-log="' + esc(uid) + '">問い合わせ</a>')
      + '<span class="btn btn-dark see" aria-hidden="true">詳しく見る</span></div></article>';
  }
  // 「最近入った車」と店舗ごとの新着のカード
  function lotInner(car, i, section) {
    var uid = "gz-" + car.id;
    return '<a class="lcar clicktag" data-uid="' + esc(uid) + '" data-log="' + esc(uid) + '" href="' + esc(car.url) + '" target="_blank" rel="noopener" data-clicktag="' + esc(tagName(section, car, i)) + '" data-clicktagaction="gazooURL">'
      + labelHTML(car) + photo(car, "", i < 3) + '<div class="bd"><h3>' + nameHTML(car, "<i>" + ICON_GO + "</i>") + "</h3>" + priceHTML(car) + specHTML(car) + condHTML(car) + "</div></a>";
  }

  // ---- 最新在庫（GAZOO） ----
  var latest = null;
  // 照合した時刻（checkedAt）が付いている車だけを使う
  function carsOf(key) { return ((latest && latest.lists && latest.lists[key]) || []).map(function (id) { return latest.cars[id]; }).filter(function (c) { return c && c.checkedAt; }); }
  function allCars() { return Object.keys(latest.cars).map(function (k) { return latest.cars[k]; }).filter(function (c) { return c.checkedAt; }).sort(function (a, b) { return String(b.listedAt || "").localeCompare(String(a.listedAt || "")); }); }
  function fmtUpdated(iso) { var d = new Date(iso); if (isNaN(d)) return ""; return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2) + " 更新"; }
  // ファーストビューの車：いちばん新しい認定中古車を、車種が重ならないように3台
  function renderFv() {
    var pool = carsOf("newCert").concat(carsOf("new")).filter(function (c) { return c.image; });
    pool = pool.filter(function (c) { return !isBiz(c); }).concat(pool.filter(isBiz));
    var used = {}, list = [];
    pool.forEach(function (c) { if (list.length < 3 && !used[c.model]) { used[c.model] = 1; list.push(c); } });
    $("#fv-cars").innerHTML = list.map(function (c, i) {
      return '<a class="fvcar clicktag" href="' + esc(c.url) + '" target="_blank" rel="noopener" data-log="gz-' + esc(c.id) + '" data-clicktag="' + esc(tagName("fv", c, i)) + '" data-clicktagaction="gazooURL">' + photo(c, "", true) + (c.isNew ? "<i>新着</i>" : "") + '<span class="nm">' + esc(nameParts(c).join(" ")) + "</span></a>";
    }).join("");
  }
  // 最近入った車：新着のトヨタ認定中古車（赤のラベル）だけを、新しい順に12台。認定中古車ライトは別の区分なので入れない。
  // 認定の新着が少ない日は、区分をまとめて言わずに「新しく入った車」として並べる
  function renderLot() {
    var cert = carsOf("newCert").filter(function (c) { return c.cert === "standard" && c.isNew; }), ok = cert.length >= 4, list = ok ? cert : carsOf("new"), el = $("#bays");
    $("#lot-note").textContent = ok ? "新着の​うち、​トヨタ認定中古車を​集めました" : "新しく​入った​車から​並べています";
    // 商用車は後ろに並べる
    list = list.filter(function (c) { return !isBiz(c); }).concat(list.filter(isBiz)).slice(0, 12);
    el.innerHTML = list.map(function (c, i) { return lotInner(c, i, "lot"); }).join("");
    lotPos(); watch(el);
  }
  // 一覧には「この時刻までは正しいとみなしてよい」という期限が入っている。過ぎていたら、古い価格や売約済みの車を見せないように、
  // 車を出さずにGAZOOへ案内する（自動更新が止まったときの備え）
  function usable(d) { return !!(d && d.version >= 2 && d.validUntil && Date.now() < Date.parse(d.validUntil)); }
  var GAZOO_ALL = "https://gazoo.com/DealerU-Car/search_result?Dlr=18101&Sdlr=18101";
  function noStock() {
    latest = null; document.body.classList.add("no-stock");
    var h = '<p class="nostock"><b>ただいま在庫の情報を確認しています</b><span>いまの在庫と価格は、GAZOOでご覧ください。</span><a class="btn btn-main" href="' + GAZOO_ALL + '" target="_blank" rel="noopener">GAZOOで在庫を見る</a></p>';
    $("#bays").innerHTML = h; $("#cards").innerHTML = h; $("#cards-more").hidden = true; $("#fv-cars").innerHTML = "";
    refreshShops();
  }
  function applyLatest(data) {
    if (!usable(data)) { if (!usable(latest)) noStock(); return; }
    latest = data; document.body.classList.remove("no-stock");
    var na = data.stats && data.stats.newArrivals != null ? data.stats.newArrivals : "";
    $$('[data-stat="newArrivals"]').forEach(function (el) { el.textContent = na; });
    var up = fmtUpdated(data.updatedAt);
    $$("[data-updated]").forEach(function (el) { el.textContent = up; });
    var note = $("[data-updated-note]"); if (note) note.textContent = "（在庫：" + up + "）";
    renderFv(); renderLot(); finderReady(); refreshShops();
  }

  // ---- 新着の帯：左右の矢印と、自動送り ----
  var bays = $("#bays"), autoBtns = $$(".bays-auto"), lot = { on: !REDUCE, hold: 0, vis: false, hover: false };
  function bayMove(dir, n) {
    var card = $(".lcar", bays); if (!card) return;
    var max = bays.scrollWidth - bays.clientWidth, x = bays.scrollLeft, w = card.offsetWidth + (parseFloat(getComputedStyle(bays).columnGap) || 0);
    var to = dir > 0 ? (x >= max - 4 ? 0 : Math.min(max, x + w * n)) : (x <= 4 ? max : Math.max(0, x - w * n));
    bays.scrollTo({ left: to, behavior: REDUCE ? "auto" : "smooth" });
  }
  $$("[data-bays]").forEach(function (b) { b.addEventListener("click", function () { lot.hold = Date.now() + 8000; bayMove(Number(b.getAttribute("data-bays")), window.innerWidth > 760 ? 2 : 1); }); });
  function autoUI() { var t = lot.on ? "自動送りを止める" : "自動で送る"; autoBtns.forEach(function (b) { b.innerHTML = lot.on ? ICON_PAUSE : ICON_PLAY; b.setAttribute("aria-label", t); b.title = t; }); }
  function lotPos() {
    var c = $$(".lcar", bays), n = c.length, w = n > 1 ? c[1].offsetLeft - c[0].offsetLeft : 1;
    $("#bays-pos").textContent = n ? Math.min(n, Math.round(bays.scrollLeft / w) + 1) + " / " + n : "";
  }
  bays.addEventListener("scroll", lotPos, { passive: true }); window.addEventListener("resize", lotPos);
  if (!REDUCE) {
    autoBtns.forEach(function (b) { b.hidden = false; b.addEventListener("click", function () { lot.on = !lot.on; lot.hold = 0; autoUI(); }); });
    var wrap = $(".bays-wrap");
    wrap.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") lot.hover = true; });
    wrap.addEventListener("pointerleave", function () { lot.hover = false; });
    ["touchstart", "wheel", "pointerdown", "focusin"].forEach(function (n) { bays.addEventListener(n, function () { lot.hold = Date.now() + 8000; }, { passive: true }); });
    if ("IntersectionObserver" in window) new IntersectionObserver(function (es) { lot.vis = es[0].isIntersecting; }, { threshold: 0.35 }).observe(bays);
    setInterval(function () { if (lot.on && lot.vis && !lot.hover && !document.hidden && Date.now() > lot.hold) bayMove(1, 1); }, 4500);
  }

  // ---- 最新情報（フェア・店舗ブログ＝公式サイトから自動更新、インスタ＝Instagram公式の埋め込み） ----
  var NEWS = snapshot("ucar-news") || { fair: [], blogs: [], shops: {} }, newsKind = "all", IG = "fukuokatoyopet_ucar";
  function jstToday(add) { return new Date(Date.now() + 9 * 3600000 + (add || 0) * 86400000).toISOString().slice(0, 10); }
  function fairs() { var t = jstToday(); return (NEWS.fair || []).filter(function (f) { return !f.until || f.until >= t; }); }
  function fairHtml(big) {
    return fairs().map(function (f) {
      return '<a class="ncard fair' + (big ? " big" : "") + '" href="' + esc(f.url) + '"><img src="' + esc(big ? f.wide || f.img : f.img || f.wide) + '" alt="" loading="lazy"><span><b>' + esc(jp(f.title)) + "</b><small>" + esc(f.when) + (big && f.closed ? "<br>店休日 " + esc(f.closed) : "") + "</small></span></a>";
    }).join("");
  }
  function blogHtml(list) {
    var fresh = jstToday(-3).replace(/-/g, ".");
    return list.map(function (b) {
      return '<a class="ncard" href="' + esc(b.url) + '"><img src="' + esc(b.img) + '" alt="" loading="lazy"><span><small>' + (b.date >= fresh ? '<span class="new">NEW</span>' : "") + esc(b.name) + "　" + esc(b.date.slice(5).replace(".", "/")) + "</small><b>" + esc(jp(b.title)) + "</b></span></a>";
    }).join("");
  }
  // 「すべて」では、同じ店が続かないように1店舗1件ずつ
  function blogsEach(n) { var u = {}; return (NEWS.blogs || []).filter(function (b) { if (u[b.shop]) return false; u[b.shop] = 1; return true; }).slice(0, n); }
  var ICON_IG = IC('<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17" cy="7" r=".6" fill="currentColor"/>', 2);
  function renderNews(kind) {
    var hasFair = fairs().length > 0, fairTab = $('#news-seg [data-news="fair"]');
    fairTab.hidden = !hasFair; if (kind === "fair" && !hasFair) kind = "all";
    newsKind = kind;
    $$("#news-seg button").forEach(function (b) { b.setAttribute("aria-selected", b.getAttribute("data-news") === kind ? "true" : "false"); });
    var rail = $("#news-rail"), ig = $("#news-ig");
    rail.hidden = kind === "insta"; ig.hidden = kind !== "insta";
    if (kind === "insta") {
      if (!ig.firstChild) ig.innerHTML = '<div class="ig-frame"><iframe src="https://www.instagram.com/' + IG + '/embed/" title="Instagram（@' + IG + '）の新しい投稿" scrolling="no"></iframe></div><div class="ig-side"><p>おすすめ車やスタッフ紹介、フェアのお知らせを投稿しています。</p><a class="btn btn-main" href="https://www.instagram.com/' + IG + '/" target="_blank" rel="noopener">Instagramでフォローする</a></div>';
      return;
    }
    rail.innerHTML = kind === "fair" ? fairHtml(true) : kind === "blog" ? blogHtml(NEWS.blogs || [])
      : fairHtml(false) + blogHtml(blogsEach(5)) + '<button type="button" class="ncard ig" data-goto-ig><i>' + ICON_IG + "</i><span><b>インスタの新しい投稿を見る</b></span></button>";
    rail.scrollLeft = 0;
  }
  $("#news-seg").addEventListener("click", function (e) { var b = e.target.closest("button"); if (b) renderNews(b.getAttribute("data-news")); });
  $("#news-rail").addEventListener("click", function (e) { if (e.target.closest("[data-goto-ig]")) renderNews("insta"); });
  // Instagram の埋め込みが知らせてくる高さに合わせる
  window.addEventListener("message", function (e) {
    if (e.origin !== "https://www.instagram.com") return;
    var d = e.data; try { if (typeof d === "string") d = JSON.parse(d); } catch (x) { return; }
    var h = d && d.type === "MEASURE" && d.details && Number(d.details.height), f = $("#news-ig iframe");
    if (h > 100 && h < 3000 && f) f.style.height = Math.ceil(h) + "px";
  });
  function applyNews(data) { NEWS = data; renderNews(newsKind); refreshShops(); }

  // ---- 探す（おすすめ・ジャンル・予算・使い方） ----
  var GENRES = [
    { key: "minivan", label: "ミニバン", q: "Ge=minivan" }, { key: "suv", label: "SUV", q: "Ge=suv" },
    { key: "compact", label: "コンパクト", q: "Ge=compact" }, { key: "small", label: "軽自動車", q: "Ge=small" },
    { key: "sedan", label: "セダン", q: "Ge=sedan" }, { key: "hybrid", label: "ハイブリッド", q: "Ge=hybrid" }
  ];
  var BANDS = [
    { key: "b1", label: "50万円まで", min: 0, max: 50, q: "Pmx=50" }, { key: "b2", label: "50〜100万円", min: 50, max: 100, q: "Pmn=50&Pmx=100" },
    { key: "b3", label: "100〜200万円", min: 100, max: 200, q: "Pmn=100&Pmx=200" }, { key: "b4", label: "200〜300万円", min: 200, max: 300, q: "Pmn=200&Pmx=300" },
    { key: "b5", label: "300万円から", min: 300, max: 1e9, q: "Pmn=300" }
  ];
  var CONDS = [
    { id: "big", label: "家族5人以上で乗ることがある", w: { minivan: 3 }, icon: '<circle cx="8" cy="7" r="3"/><circle cx="16.5" cy="8.5" r="2.4"/><path d="M2.5 20c0-4 2.5-6.2 5.5-6.2s5.5 2.2 5.5 6.2M13.5 20c.3-3 1.5-4.6 3-4.6s3 1.6 3 4.6"/>' },
    { id: "slide", label: "雨の日の送り迎えにスライドドア", w: { minivan: 2, small: 1 }, icon: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M13 5v14M9 12H5m2.5-2.5L5 12l2.5 2.5"/>' },
    { id: "cargo", label: "ベビーカーや荷物をよく積む", w: { minivan: 2, suv: 1 }, icon: '<path d="M4 9h16v11H4zM9 9V5h6v4M4 13h16"/>' },
    { id: "outdoor", label: "週末はキャンプや遠出が多い", w: { suv: 3 }, icon: '<path d="M3 20 12 4l9 16zM9 20l3-6 3 6"/>' },
    { id: "daily", label: "買い物や通勤がほとんど", w: { compact: 2, small: 2 }, icon: '<path d="M3 4h3l2.2 11h10.6L21 7H7"/><circle cx="10" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>' },
    { id: "fuel", label: "ガソリン代をおさえたい", w: { hybrid: 3 }, icon: '<path d="M5 19C5 10 11 5 20 4c-1 9-6 15-15 15zM5 19l8-8"/>' },
    { id: "park", label: "狭い道や駐車がちょっと苦手", w: { compact: 2, small: 2 }, icon: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M10 17V8h3a2.5 2.5 0 0 1 0 5h-3"/>' },
    { id: "quiet", label: "静かで上質な乗り心地がいい", w: { sedan: 3 }, icon: '<path d="M8 4h5l1.2 9H9zM6.5 13h11v3h-11zM9 16l-1 4M15 16l1 4"/>' },
    { id: "first", label: "はじめての車・運転に慣れていない", w: { small: 2, compact: 1 }, icon: '<path d="m6 4 6 4.5L18 4v12l-6 4.5L6 16z"/><path d="M12 8.5 18 4v12l-6 4.5z" fill="currentColor" stroke="none" opacity=".35"/><path d="M12 8.5v12"/>' },
    { id: "tow", label: "雪道や坂道も安心して走りたい", w: { suv: 2 }, icon: '<path d="M3 20h18M5 20l5-9 3 4 2-3 4 8"/>' }
  ];
  var mode = "pick", sel = { genre: "minivan", price: "b3" }, condOn = {};
  function genreLabel(k) { var g = GENRES.filter(function (x) { return x.key === k; })[0]; return g ? g.label : k; }
  // 最初に見せる台数を絞り、残りは「あと○台を見る」で開く
  var cardsAll = false;
  function fitCards() {
    var cs = $$("#cards .car"), w = window.innerWidth, n = cardsAll ? cs.length : w < 560 ? 3 : w < 761 ? 4 : w < 1080 ? 9 : 8, btn = $("#cards-more");
    if (cs.length - n < 2) n = cs.length;
    cs.forEach(function (c, i) { c.hidden = i >= n; });
    btn.hidden = cs.length <= n; btn.textContent = "あと" + (cs.length - n) + "台を見る";
  }
  function setCards(list, section) {
    var el = $("#cards");
    el.innerHTML = list.length ? list.map(function (c, i) { return carCard(c, i, section); }).join("") : '<p class="notice">いま表示できる車がありません。ほかの条件もお試しください。</p>';
    el.classList.remove("swap"); void el.offsetWidth; el.classList.add("swap");
    cardsAll = false; fitCards(); watch(el);
  }
  // 付いてくる条件で選び直したときは、結果の先頭まで戻す
  function toResults(force) {
    var lim = hdH() + $("#find-bar").offsetHeight, top = $("#find-panel").getBoundingClientRect().top;
    if (force || top < lim - 4) window.scrollTo({ top: window.pageYOffset + top - lim, behavior: force && !REDUCE ? "smooth" : "instant" });
  }
  function setMore(url, label, tag) { var a = $("#find-more"); a.href = url; a.textContent = label; a.setAttribute("data-clicktag", CONF.page + "_find-more_" + tag); }
  function chipBtn(key, label, on) { return '<button type="button" class="chip" aria-pressed="' + (on ? "true" : "false") + '" data-k="' + esc(key) + '">' + esc(label) + "</button>"; }
  function renderFinder() {
    if (!latest) return;
    $$("#find-seg button").forEach(function (b) { b.setAttribute("aria-selected", b.getAttribute("data-mode") === mode ? "true" : "false"); });
    var chips = $("#chips"), sub = $("#finder-sub"), use = $("#use");
    use.hidden = mode !== "use";
    chips.hidden = mode === "use" || mode === "pick";
    $("#models").hidden = mode !== "genre";
    sub.textContent = ""; sub.className = "finder-sub";
    if (mode === "pick") {
      var staff = carsOf("staff"); // イベントの管理画面で選んだ車。中身はGAZOOと照合したもの
      sub.textContent = staff.length >= 4 ? "各店のスタッフが選んだ、いまおすすめの車です。" : "新しく入った車から並べています。";
      setCards(staff.length >= 4 ? staff : carsOf("new").slice(0, 8), "pick");
      setMore(GAZOO + DLR, "GAZOOで在庫をすべて見る", "all");
    } else if (mode === "genre") {
      var models = ((latest.stats && latest.stats.models) || []).slice(0, 10);
      chips.innerHTML = GENRES.map(function (g) { return chipBtn(g.key, g.label, sel.genre === g.key); }).join("");
      $("#models").innerHTML = "<b>車種名で探す（GAZOOが開きます）</b><div>" + models.map(function (m) { return '<a class="clicktag" href="' + GAZOO + "Cn=01_" + encodeURIComponent(m[1]) + "&" + DLR + '" target="_blank" rel="noopener" data-clicktag="' + CONF.page + "_model_" + esc(m[0]) + '" data-clicktagaction="gazooURL">' + esc(m[0]) + ICON_OUT + "</a>"; }).join("") + "</div>";
      sub.textContent = "新しく入った車から並べています。";
      var g = GENRES.filter(function (x) { return x.key === sel.genre; })[0];
      setCards(carsOf(sel.genre).slice(0, 12), "genre");
      setMore(GAZOO + g.q + "&" + DLR, g.label + "の在庫をGAZOOですべて見る", sel.genre);
    } else if (mode === "price") {
      chips.innerHTML = BANDS.map(function (b) { return chipBtn(b.key, b.label, sel.price === b.key); }).join("");
      sub.textContent = "新しく入った車から並べています。";
      var b = BANDS.filter(function (x) { return x.key === sel.price; })[0];
      var list = carsOf("band-" + b.key); if (!list.length) list = allCars().filter(function (c) { return c.priceTotal > b.min && c.priceTotal <= b.max; }).slice(0, 12);
      setCards(list, "price");
      setMore(GAZOO + b.q + "&" + DLR, b.label + "の在庫をGAZOOですべて見る", b.key);
    } else {
      updateUse();
    }
  }
  function renderUse() {
    $("#conds").innerHTML = CONDS.map(function (c) { return '<li><button type="button" class="cond" aria-pressed="' + (condOn[c.id] ? "true" : "false") + '" data-cond="' + c.id + '">' + IC(c.icon) + "<span>" + esc(c.label) + "</span></button></li>"; }).join("");
    $("#lamps").innerHTML = CONDS.map(function (c) { return '<li class="lamp' + (condOn[c.id] ? " on" : "") + '" data-lamp="' + c.id + '">' + IC(c.icon) + "</li>"; }).join("");
  }
  function scoreUse() {
    var score = {}, n = 0;
    CONDS.forEach(function (c) { if (!condOn[c.id]) return; n++; Object.keys(c.w).forEach(function (k) { score[k] = (score[k] || 0) + c.w[k]; }); });
    var ranked = Object.keys(score).sort(function (a, b) { return score[b] - score[a]; });
    return { n: n, top: ranked[0], second: ranked[1] };
  }
  function updateUse() {
    CONDS.forEach(function (c) { var l = $('[data-lamp="' + c.id + '"]'); if (l) l.classList.toggle("on", !!condOn[c.id]); });
    var r = scoreUse(), go = $("#cluster-go");
    if (!r.n) {
      $("#cluster-msg").textContent = "当てはまる使い方をタップ";
      $("#cluster-sub").textContent = "ランプが点いて、合いそうなジャンルが分かります。";
      go.disabled = true; go.innerHTML = '<span class="only-pc">ジャンルを決めて在庫を見る</span><span class="only-sp">在庫を見る</span>';
      $("#finder-sub").className = "finder-sub"; $("#finder-sub").textContent = "";
      setCards(carsOf("new").slice(0, 4), "use");
      setMore(GAZOO + DLR, "GAZOOで在庫をすべて見る", "all");
      return;
    }
    $("#cluster-msg").textContent = genreLabel(r.top) + "がおすすめです";
    $("#cluster-sub").innerHTML = r.second ? "次にオススメなのは<b>" + esc(genreLabel(r.second)) + "</b>です。" : "ほかの使い方も選ぶと、次の候補も出ます。";
    var sub = $("#finder-sub"); sub.className = "finder-sub big"; sub.innerHTML = esc(genreLabel(r.top)) + "の最新在庫<small>新しく入った車から並べています</small>";
    go.disabled = false; go.innerHTML = '<span class="only-pc">' + esc(genreLabel(r.top)) + 'の在庫をもっと見る</span><span class="only-sp">在庫を見る</span>';
    go.setAttribute("data-k", r.top);
    var g = GENRES.filter(function (x) { return x.key === r.top; })[0];
    setCards(carsOf(r.top).slice(0, 8), "use");
    setMore(GAZOO + g.q + "&" + DLR, g.label + "の在庫をGAZOOですべて見る", r.top);
  }
  // 選んだ条件のボタンが、横スクロールで隠れないようにする
  function chipIntoView() {
    var c = $("#chips"), b = $('.chip[aria-pressed="true"]', c); if (!b || c.scrollWidth <= c.clientWidth) return;
    c.scrollTo({ left: b.offsetLeft - c.offsetLeft - (c.clientWidth - b.offsetWidth) / 2, behavior: REDUCE ? "auto" : "smooth" });
  }
  var finderInit = false;
  function finderReady() {
    if (!finderInit) {
      finderInit = true;
      renderUse();
      $("#find-seg").addEventListener("click", function (e) { var b = e.target.closest("button"); if (!b) return; mode = b.getAttribute("data-mode"); renderFinder(); toResults(); });
      $("#cards-more").addEventListener("click", function () { var n = $$("#cards .car:not([hidden])").length; cardsAll = true; fitCards(); var a = $$("#cards .car h3 a")[n]; if (a) a.focus({ preventScroll: true }); });
      window.addEventListener("resize", fitCards);
      $("#find-seg").addEventListener("keydown", function (e) {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        var bs = $$("#find-seg button"), i = bs.findIndex(function (b) { return b.getAttribute("data-mode") === mode; });
        i = (i + (e.key === "ArrowRight" ? 1 : -1) + bs.length) % bs.length;
        mode = bs[i].getAttribute("data-mode"); renderFinder(); bs[i].focus();
      });
      $("#chips").addEventListener("click", function (e) {
        var b = e.target.closest("button.chip"); if (!b) return;
        if (mode === "genre") sel.genre = b.getAttribute("data-k"); else if (mode === "price") sel.price = b.getAttribute("data-k");
        var x = $("#chips").scrollLeft; renderFinder(); $("#chips").scrollLeft = x; chipIntoView(); toResults();
      });
      $("#conds").addEventListener("click", function (e) {
        var b = e.target.closest(".cond"); if (!b) return;
        var id = b.getAttribute("data-cond"); condOn[id] = !condOn[id];
        b.setAttribute("aria-pressed", condOn[id] ? "true" : "false");
        updateUse();
      });
      $("#cluster-go").addEventListener("click", function () {
        var k = this.getAttribute("data-k"); if (!k) return;
        sel.genre = k; mode = "genre"; renderFinder(); chipIntoView(); toResults(true);
      });
    }
    renderFinder();
  }
  // ---- 動画（押したときだけ読み込む） ----
  var YT_TOYOTA = "トヨタ公式YouTube", YT_FT = "福岡トヨペット公式YouTube";
  var VIDEOS = {
    clean: { id: "ckUMs2Qx37c", t: "1分で​わかる、​まる​ごと​クリーニング", by: YT_TOYOTA, img: "oardefault", ar: 9 / 16 },
    cert: { id: "t94o-Zn66J8", t: "車両検査証明書の​見かた", by: YT_FT, img: "oardefault", ar: 9 / 16 },
    war: { id: "i4uV4Cmq7Xc", t: "スタッフが​保証を​紹介", by: YT_FT, img: "hqdefault", ar: 16 / 9, start: 40 },
    full: { id: "qbvMJk5kQp4", t: "トヨタ認定中古車の裏側に密着", by: YT_FT, img: "hq720", ar: 16 / 9 }
  };
  var vmodal = $("#vmodal");
  function openVideo(key) {
    var v = VIDEOS[key]; if (!v) return;
    if (!vmodal.showModal) { window.open("https://www.youtube.com/watch?v=" + v.id + (v.start ? "&t=" + v.start : ""), "_blank", "noopener"); return; }
    vmodal.style.setProperty("--ar", v.ar.toFixed(4));
    $("#vm-title").textContent = v.t;
    $("#vbox").innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' + v.id + "?autoplay=1&playsinline=1&rel=0" + (v.start ? "&start=" + v.start : "") + '" title="' + esc(v.t) + '" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>';
    vmodal.showModal();
  }
  vmodal.addEventListener("close", function () { $("#vbox").innerHTML = ""; });
  vmodal.addEventListener("click", function (e) { if (e.target === vmodal) vmodal.close(); });
  $("[data-close-video]").addEventListener("click", function () { vmodal.close(); });
  document.addEventListener("click", function (e) { var b = e.target.closest && e.target.closest("[data-video]"); if (b) openVideo(b.getAttribute("data-video")); });
  function videoBtn(key) {
    var v = VIDEOS[key];
    return '<button type="button" class="vbtn" data-video="' + key + '"><span class="vth"><img src="https://i.ytimg.com/vi/' + v.id + "/" + v.img + '.jpg" alt="" loading="lazy" onerror="this.remove()"></span><span><b>' + esc(v.t) + "</b><small>" + esc(v.by) + "</small></span></button>";
  }

  // ---- 3つの安心（文言は公式ページのとおり） ----
  var NINTEI = "https://fukuoka-toyopet.jp/u-car/nintei", LONGRUN = "https://fukuoka-toyopet.jp/u-car/longrun";
  var ANSHIN = [
    { t: "まるごとクリーニング", k: "シートを​外して​洗浄", p: "エンジンルームから​シートを​外した​洗浄まで、​目に​見えない​ところまで​徹底的に​洗浄しています。", n: "※一部シートを外していないクルマもございます。", link: ["トヨタ認定中古車について", NINTEI], v: "clean" },
    { t: "車両検査証明書", k: "プロの​検査員が​チェック", p: "プロの​検査員が​実施した​検査書で、​総合評価や​内外装の​状態を​ひと目で​確認できます。", n: "", link: ["トヨタ認定中古車について", NINTEI], v: "cert" },
    { t: "ロングラン保証", k: "1年・走行距離無制限", p: "メーカー・年式を​問わず、​走行距離無制限の​1年間無償保証。​トヨタ販売店ならではの​無償保証です。​さらに​1年・​2年を​追加できる​有償の​延長保証​「ロングラン保証α」も​選べます。", n: "※一部対象外の車両もございます。保証内容の詳細は販売店にお問い合わせください。", link: ["ロングラン保証について", LONGRUN], v: "war",
      s: "メーカー・年式を​問わず、​走行距離無制限の​1年間無償保証。​さらに​1年・​2年を​追加できる​有償の​延長保証​「ロングラン保証α」も​選べます。" }
  ];
  var ANSHIN_ICON = [
    '<path d="M7 11V6.5A2.5 2.5 0 0 1 9.5 4h5A2.5 2.5 0 0 1 17 6.5V11M5 11h14v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM8 18v2M16 18v2"/>',
    '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4.5h6v2.5H9zM8.5 12l2 2 4-4.5M8.5 17.5h7"/>',
    '<path d="M12 3 4.5 5.800v5.700c0 4.700 3.200 8.200 7.5 9.5 4.300-1.300 7.5-4.800 7.5-9.5V5.800z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'
  ];
  var anshinIdx = 0, anshin3d = null;
  // PC：回転台の横のパネル
  function panelClass(i) { return "apanel " + (VIDEOS[ANSHIN[i].v].ar < 1 ? "tall" : "wide"); }
  function panelHTML(i) {
    var a = ANSHIN[i];
    return '<div><h3><span class="num">' + (i + 1) + "</span>" + esc(a.t) + '</h3><p class="kb">' + esc(a.p) + "</p>" + (a.n ? '<p class="notice">' + esc(a.n) + "</p>" : "")
      + '<div class="more"><a class="btn btn-line" href="' + a.link[1] + '">' + esc(a.link[0]) + "</a></div></div>" + videoBtn(a.v);
  }
  // 3枚のうち一番高いものに高さを合わせる（自動で切り替わっても下がガタつかない）
  function fitPanel() {
    var p = $("#apanel"), w = p.clientWidth; if (!w) return;
    var g = document.createElement("div"), h = 0; g.setAttribute("aria-hidden", "true");
    p.parentNode.appendChild(g);
    ANSHIN.forEach(function (a, i) { g.className = panelClass(i); g.style.cssText = "position:absolute;left:-9999px;top:0;visibility:hidden;min-height:0;width:" + w + "px"; g.innerHTML = panelHTML(i).replace(/<img[^>]*>/g, ""); h = Math.max(h, g.offsetHeight); });
    g.remove(); p.style.minHeight = h + "px";
  }
  function showAnshin(i, fromScene) {
    anshinIdx = i;
    $$("#atabs button").forEach(function (b) { b.setAttribute("aria-selected", Number(b.getAttribute("data-a")) === i ? "true" : "false"); });
    var a = ANSHIN[i], p = $("#apanel");
    p.className = panelClass(i); p.innerHTML = panelHTML(i);
    var cap = $("#stage-cap"); if (cap) cap.innerHTML = '<span class="n">' + (i + 1) + "</span><span><b>" + esc(a.t) + "</b><small>" + esc(a.k) + "</small></span>";
    $$("#stage-prog button").forEach(function (b, k) { b.setAttribute("aria-current", k === i ? "true" : "false"); });
    if (!anshin3d) $("#stage-fallback").innerHTML = IC(ANSHIN_ICON[i], 1.4);
    if (anshin3d && !fromScene) anshin3d.select(i);
  }
  function anshinProgress(i, p) {
    $$("#stage-prog b").forEach(function (el, k) { el.style.transform = "scaleX(" + (k < i ? 1 : k === i ? p : 0) + ")"; });
  }
  function setPlaying(on) {
    if (!anshin3d) return;
    var b = $("#stage-play"); anshin3d.setPlaying(on);
    b.innerHTML = on ? ICON_PAUSE : ICON_PLAY; b.setAttribute("aria-label", on ? "自動の切り替えを止める" : "自動で切り替える");
    if (!on) anshinProgress(anshinIdx, 0);
  }
  // 自分で選んだら、読んでいる途中で変わらないように自動の切り替えを止める
  function pickAnshin(e) { var b = e.target.closest("button"); if (!b) return; setPlaying(false); showAnshin(Number(b.getAttribute("data-a"))); }
  $("#atabs").addEventListener("click", pickAnshin);
  $("#stage-prog").addEventListener("click", pickAnshin);
  $("#apanel").addEventListener("click", function () { setPlaying(false); });
  $("#stage-play").addEventListener("click", function () { if (anshin3d) setPlaying(!anshin3d.isPlaying()); });
  showAnshin(0);
  fitPanel(); if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitPanel);
  var fitT; window.addEventListener("resize", function () { clearTimeout(fitT); fitT = setTimeout(fitPanel, 200); });
  // スマホ：1枚のカードの中を、3つのタブで切り替える（3Dは小さく、自動では切り替えない）
  var WTAB = ["まるごと<br>クリーニング", "車両検査<br>証明書", "ロングラン<br>保証"], whyBox = $("#why-cards");
  whyBox.innerHTML = '<h3 class="wh">トヨタ認定中古車の3つの安心</h3><div class="wbox"><div class="wtabs" role="tablist" aria-label="3つの安心">' + WTAB.map(function (t, i) {
    return '<button type="button" role="tab" id="wt' + i + '" aria-controls="wp' + i + '" aria-selected="' + (i ? "false" : "true") + '" data-w="' + i + '">' + t + "</button>";
  }).join("") + "</div>" + ANSHIN.map(function (a, i) {
    return '<article class="acard" role="tabpanel" id="wp' + i + '" aria-labelledby="wt' + i + '"' + (i ? " hidden" : "") + '><div class="st" data-stage="' + i + '" aria-hidden="true">' + IC(ANSHIN_ICON[i], 1.5) + '</div><p class="k">' + esc(a.k) + '</p><p class="kb">' + esc(a.s || a.p) + "</p>" + (a.n ? '<p class="notice">' + esc(a.n) + "</p>" : "") + videoBtn(a.v) + '<a class="more" href="' + a.link[1] + '">' + esc(a.link[0]) + ICON_GO + "</a></article>";
  }).join("") + "</div>";
  whyBox.addEventListener("click", function (e) {
    var b = e.target.closest("[data-w]"); if (!b) return;
    $$("[data-w]", whyBox).forEach(function (x) { var on = x === b; x.setAttribute("aria-selected", on ? "true" : "false"); $("#wp" + x.getAttribute("data-w")).hidden = !on; });
  });

  // ---- 自動再生：公式の動画から3つの場面を、約15秒ずつ音なしで見せる（画面に入っている間だけ） ----
  // 場面の中はつながった映像をそのまま流す。細かく頭出しすると、そのたびにYouTubeの題名やボタンが出て見にくいため
  var DG = [[579, 594, "シートを​外して、​床や​後部座席まで​洗浄"], [649.4, 664.4, "ボディも​エンジンルームも​きれいに​仕上げ"], [698.7, 708.3, "有資格者の​検査員が​厳しく​チェック"]];
  var dg = { p: null, ready: false, i: 0, on: false, vis: false, loading: false, seekAt: 0, hold: false }, dgBox = $("#dg-player"), dgLis;
  $("#dg-steps").innerHTML = DG.map(function (c, k) { return '<li><button type="button" data-dg="' + k + '"><i></i>' + esc(c[2]) + "</button></li>"; }).join(""); dgLis = $$("#dg-steps li");
  function dgUI(p) {
    dgLis.forEach(function (li, k) {
      li.className = k < dg.i ? "done" : k === dg.i ? "on" : "";
      var b = li.firstChild; b.setAttribute("aria-current", k === dg.i ? "true" : "false");
      b.firstChild.style.transform = k === dg.i ? (window.innerWidth > 760 ? "scaleY(" : "scaleX(") + p.toFixed(3) + ")" : "";
    });
    $("#dg-now").textContent = DG[dg.i][2];
  }
  function dgGo(i) { dg.i = i; dg.seekAt = Date.now(); dgUI(0); if (dg.ready) dg.p.seekTo(DG[i][0], true); }
  function loadYT() {
    return new Promise(function (res, rej) {
      if (window.YT && window.YT.Player) { res(window.YT); return; }
      var prev = window.onYouTubeIframeAPIReady; window.onYouTubeIframeAPIReady = function () { if (prev) prev(); res(window.YT); };
      var s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; s.onerror = rej; document.head.appendChild(s); setTimeout(rej, 9000);
    });
  }
  // 動画に字幕が入っているので、YouTubeの自動字幕は重ねない
  function noCC(p) { try { p.unloadModule("captions"); } catch (e) {} }
  function dgStart() {
    dg.on = true; dgBox.classList.remove("tap");
    if (dg.ready) { dg.p.playVideo(); return; }
    if (dg.loading) return; dg.loading = true;
    loadYT().then(function (YT) {
      var d = document.createElement("div"); d.id = "dg-yt"; $("#dg-player").appendChild(d);
      dg.p = new YT.Player("dg-yt", {
        host: "https://www.youtube-nocookie.com", videoId: VIDEOS.full.id, width: "100%", height: "100%",
        playerVars: { autoplay: 1, mute: 1, controls: 0, playsinline: 1, rel: 0, fs: 0, iv_load_policy: 3, start: Math.floor(DG[dg.i][0]) },
        events: {
          onReady: function (e) { dg.ready = true; e.target.mute(); dgGo(dg.i); var f = e.target.getIframe(); if (f) { f.title = "トヨタ認定中古車ができるまで（音なし）"; } if (dg.on && dg.vis) e.target.playVideo(); setInterval(dgTick, 120); },
          onStateChange: function (e) {
            if (e.data === 1) { dg.on = true; noCC(e.target); }
            // 見ている人が動画を押して止めたときは、画面に戻ってきても勝手に再生しない
            else if (e.data === 2 && !dg.hold && Date.now() - dg.seekAt > 1500) dg.on = false;
          },
          onApiChange: function (e) { noCC(e.target); },
          onError: function () { dg.on = false; }
        }
      });
    }).catch(function () { dg.loading = false; dg.on = false; dgBox.classList.add("tap"); });
  }
  function dgTick() {
    if (!dg.on || !dg.vis || dg.p.getPlayerState() !== 1) return;
    var t = dg.p.getCurrentTime(), c = DG[dg.i];
    if (t >= c[0] - 0.8 && t < c[1]) { dgUI(Math.max(0, (t - c[0]) / (c[1] - c[0]))); return; }
    if (Date.now() - dg.seekAt < 1500) return; // 頭出しの途中
    dgGo(t >= c[1] && t < c[1] + 2 ? (dg.i + 1) % DG.length : dg.i);
  }
  // 場面の名前を押すと、その場面から
  $("#dg-steps").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    dg.auto = false; dgGo(Number(b.getAttribute("data-dg")));
    if (!dg.on) dgStart(); else if (dg.ready) dg.p.playVideo();
  });
  $("#dg-poster").addEventListener("click", function () { dg.auto = false; dg.vis = true; dgStart(); });
  dgUI(0);
  var saver = navigator.connection && navigator.connection.saveData;
  if ("IntersectionObserver" in window) {
    dg.auto = !REDUCE && !saver; dgBox.classList.toggle("tap", !dg.auto); // 自動で始めないときだけ、表紙に再生の印を出す
    new IntersectionObserver(function (es) {
      dg.vis = es[0].intersectionRatio >= 0.5;
      if (dg.vis && dg.auto) { dg.auto = false; dgStart(); return; }
      if (dg.ready && dg.on) { dg.hold = !dg.vis; if (dg.vis) dg.p.playVideo(); else dg.p.pauseVideo(); }
    }, { threshold: [0, 0.5] }).observe($("#dg-player"));
  }

  // ---- 店舗（在庫台数・新着＝GAZOO、店長・ブログ＝公式サイトから自動更新） ----
  var GEO = snapshot("ucar-geo");
  var shopIdx = -1, mapApi = null, mapPlace = null, stage = $("#mapstage"), panel = $("#mpanel"), detail = $("#shop-detail"), shopsInit = false;
  var AREA_NAME = { fukuoka: "福岡エリア", kitakyushu: "北九州エリア", chikuho: "筑豊エリア", chikugo: "筑後エリア" };
  var ICON_ROUTE = IC('<path d="m12 3 9 9-9 9-9-9z"/><path d="M9 14v-2.5a1 1 0 0 1 1-1h4.5M12.5 8.5l2 2-2 2"/>', 1.9);
  var ICON_CAR = IC('<path d="M4 16v-4l2-5.5a1.5 1.5 0 0 1 1.400-1h9.200a1.5 1.5 0 0 1 1.400 1L20 12v4zM4 12h16"/><path d="M5 16v2.5M19 16v2.5"/><circle cx="7.5" cy="14" r=".7"/><circle cx="16.5" cy="14" r=".7"/>', 1.9);
  var ICON_DOWN = IC('<path d="M12 5v14M6 13l6 6 6-6"/>', 2.2);
  var ICON_CLOCK = IC('<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>', 1.9);
  var ICON_X = IC('<path d="M6 6l12 12M18 6 6 18"/>', 2.6);
  var ICON_L = IC('<path d="m15 5-7 7 7 7"/>', 2.8), ICON_R = IC('<path d="m9 5 7 7-7 7"/>', 2.8);
  var ICON_MAN = IC('<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.5-4.300 3.5-6.5 7.5-6.5s7 2.200 7.5 6.5"/>', 1.6);
  function sStock(s) { return latest && latest.stats && latest.stats.shops ? latest.stats.shops[s.name] : null; }
  function sNew(s) { return latest && latest.stats && latest.stats.newByShop ? latest.stats.newByShop[s.name] || 0 : null; }
  function countHtml(s) {
    var n = sStock(s), w = sNew(s);
    return '<ul class="scount">' + (n != null ? '<li>在庫<span class="num">' + n + "</span>台</li>" : "") + (w ? '<li class="n">新着<span class="num">' + w + "</span>台</li>" : "") + "</ul>";
  }
  // 店長：公式サイトの「店長紹介」に合わせる。文章が変わったら新しい文章（長いときは文の切れ目で短く）を出す
  function manager(s) {
    var m = (NEWS.shops || {})[s.key]; if (!m || !m.manager) return { name: s.manager, photo: s.photo, msg: s.msg };
    var msg = s.msg;
    if (m.msgKey !== s.msgKey && m.msg) { msg = m.msg; if (msg.length > 170) { var cut = msg.slice(0, 170).lastIndexOf("。"); msg = cut > 40 ? msg.slice(0, cut + 1) : msg.slice(0, 160) + "…"; } }
    return { name: m.manager, photo: m.photo, msg: msg };
  }
  function shopBlogs(s) { return (NEWS.blogs || []).filter(function (b) { return b.shop === s.key; }).slice(0, 2); }
  function routeUrl(s) { return "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent("トヨタ認定中古車 " + s.name + " " + s.addr); }
  function gmapUrl(s) { return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("トヨタ認定中古車 " + s.name + " " + s.addr); }
  function stockUrl(s) { return GAZOO + "Dlr=18101&Shp=" + encodeURIComponent(s.shp) + "&Sdlr=18101"; }
  function telA(s, cls, label) { return '<a class="' + cls + '" href="' + telHref(s.tel) + '" data-log="shop-' + esc(s.name) + '" data-log-kind="p">' + label + "</a>"; }
  function stockA(s, cls, label) { return '<a class="' + cls + ' clicktag" href="' + stockUrl(s) + '" target="_blank" rel="noopener" data-clicktag="' + CONF.page + "_shop-stock_" + esc(s.name) + '" data-clicktagaction="gazooURL">' + label + "</a>"; }

  function tabCount(i) { var n = i < 0 ? null : sStock(SHOPS[i]); return i < 0 ? "7店舗" : n != null ? "在庫" + n + "台" : AREA_NAME[SHOPS[i].region].replace("エリア", ""); }
  function renderShopFrame() {
    $("#shop-tabs").innerHTML = '<button type="button" aria-pressed="true" data-i="-1"><b>すべて</b><small></small></button>' + SHOPS.map(function (s, i) { return '<button type="button" aria-pressed="false" data-i="' + i + '"><b>' + esc(s.name.replace(/店$/, "")) + "</b><small></small></button>"; }).join("");
    $("#pins").innerHTML = SHOPS.map(function (s, i) { return '<button type="button" class="pin" aria-pressed="false" data-i="' + i + '" aria-label="' + esc(s.name) + 'の情報を出す"><b>' + esc(s.name.replace(/店$/, "")) + "</b><small></small></button>"; }).join("") + '<span class="me-label" id="me-label" hidden>現在地</span>';
    $("#tel-list").innerHTML = SHOPS.map(function (s) { return "<li>" + telA(s, "", "<b>" + esc(s.name) + '</b><span class="num">' + esc(s.tel) + "</span>") + "</li>"; }).join("");
  }
  function updateCounts() { $$("#shop-tabs button, #pins .pin").forEach(function (b) { $("small", b).textContent = tabCount(Number(b.getAttribute("data-i"))); }); }

  // 地図の横（スマホは下）から出るパネル
  function renderPanel() {
    var s = SHOPS[shopIdx]; if (!s) return;
    panel.innerHTML = '<button type="button" class="mp-close" data-shop="-1" aria-label="閉じて、地図全体に戻る">' + ICON_X + "</button>"
      + '<div class="mp-ph"><img src="' + esc(s.photos[0].img) + '" alt="' + esc(s.name + "の" + s.photos[0].cap) + '" width="900" height="600"></div>'
      + '<div class="mp-bd"><div class="mp-hd"><p class="mp-kind"><span class="l">トヨタ認定中古車・</span>' + esc(AREA_NAME[s.region]) + "</p><h3>" + esc(s.name) + "</h3>" + countHtml(s) + "</div>"
      + '<div class="mp-acts"><a class="on" href="' + routeUrl(s) + '" target="_blank" rel="noopener"><i>' + ICON_ROUTE + "</i>ルート</a>"
      + telA(s, "", "<i>" + ICON_TEL + "</i>電話") + stockA(s, "", "<i>" + ICON_CAR + "</i>在庫")
      + '<button type="button" data-to-detail><i>' + ICON_DOWN + "</i>くわしく</button></div>"
      + '<ul class="mp-info"><li>' + ICON_PIN + "<span>" + esc(s.addr) + "</span></li><li>" + ICON_CLOCK + '<span>10:00〜18:00　<a href="https://fukuoka-toyopet.jp/calendar">休業日を見る</a></span></li><li>' + ICON_TEL + "<span>" + telA(s, "", esc(s.tel)) + "</span></li>"
      + (s.points.length ? "<li>" + ICON_CHECK + "<span>" + s.points.map(esc).join("<br>") + "</span></li>" : "") + "</ul></div>";
    panel.scrollTop = 0;
  }
  function setInset() {
    if (!mapApi) return;
    var open = shopIdx >= 0, sp = window.innerWidth <= 760;
    mapApi.setInset(open ? (sp ? { b: panel.offsetHeight + 8 } : { l: panel.offsetWidth + 14 }) : {});
  }

  // 7店舗の一覧
  function gridHtml() {
    return '<ul class="sgrid">' + SHOPS.map(function (s, i) {
      return '<li class="scard"><button type="button" class="ph" data-shop="' + i + '" data-jump tabindex="-1" aria-hidden="true"><img src="' + esc(s.photos[0].img) + '" alt="" loading="lazy" width="900" height="600"></button><div class="bd"><small>' + esc(AREA_NAME[s.region]) + "</small><h3>" + esc(s.name) + "</h3>" + countHtml(s)
        + '<div class="acts">' + telA(s, "btn btn-tel", ICON_TEL + "電話") + '<button type="button" class="btn btn-dark" data-shop="' + i + '" data-jump>店舗を見る</button></div></div></li>';
    }).join("") + '<li class="scard near"><div class="bd"><p>どのお店が近いか<br>迷ったら</p><button type="button" class="btn btn-main" data-near>現在地から探す</button></div></li></ul>';
  }
  // 選んだ店舗のくわしい情報
  function shopHtml(s) {
    var m = manager(s), cars = carsOf("shop-" + s.name), blogs = shopBlogs(s), n = sStock(s);
    return '<article class="sd"><header class="sd-h"><small>トヨタ認定中古車・' + esc(AREA_NAME[s.region]) + "</small><h3>" + esc(s.name) + "</h3>" + countHtml(s) + "</header>"
      + '<div class="sd-top"><div><div class="sgal-w"><div class="sgal" id="sgal">' + s.photos.map(function (p, i) { return '<figure><img src="' + esc(p.img) + '" alt="' + esc(s.name + "の" + p.cap) + '" loading="' + (i ? "lazy" : "eager") + '" width="1200" height="800"><figcaption>' + esc(p.cap) + "　" + (i + 1) + "/" + s.photos.length + "</figcaption></figure>"; }).join("") + '</div><button type="button" class="ar p" data-gal="-1" aria-label="前の写真">' + ICON_L + '</button><button type="button" class="ar n" data-gal="1" aria-label="次の写真">' + ICON_R + "</button></div>"
      + '<div class="sth" id="sth">' + s.photos.map(function (p, i) { return '<button type="button" data-g="' + i + '" aria-current="' + (i ? "false" : "true") + '" aria-label="' + esc(p.cap) + 'の写真"><img src="' + esc(p.img) + '" alt="" loading="lazy"></button>'; }).join("") + "</div></div>"
      + '<div class="sd-r"><figure class="mgr"><span class="av">' + (m.photo ? '<img src="' + esc(m.photo) + '" alt="店長 ' + esc(m.name) + '" loading="lazy" width="904" height="603" onerror="this.remove()">' : ICON_MAN) + "</span><figcaption><small>店長</small>" + esc(m.name) + "</figcaption><blockquote>" + esc(jp(m.msg)) + "</blockquote></figure>"
      + (s.points.length ? '<ul class="spoints">' + s.points.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ul>" : "")
      + '<dl class="sinfo"><dt>住所</dt><dd>' + esc(s.addr).replace(/[0-9][0-9-]*$/, '<span class="nb">$&</span>') + '　<a href="' + gmapUrl(s) + '" target="_blank" rel="noopener">地図</a></dd><dt>電話</dt><dd>' + telA(s, "", esc(s.tel)) + '</dd><dt>営業時間</dt><dd>10:00〜18:00　<a href="https://fukuoka-toyopet.jp/calendar">休業日</a></dd></dl>'
      + '<ul class="sfac">' + s.fac.map(function (f) { return "<li>" + (FAC_ICON[f] ? IC(FAC_ICON[f], 2) : ICON_CHECK) + esc(f) + "</li>"; }).join("") + "</ul>"
      + '<div class="sacts">' + telA(s, "btn btn-main", ICON_TEL + "電話する") + '<a class="btn btn-tel" href="' + routeUrl(s) + '" target="_blank" rel="noopener">' + ICON_ROUTE + "ルートを見る</a></div></div></div>"
      + (cars.length ? "<div><h4>" + esc(s.name) + 'に新しく入った車</h4><div class="scars">' + cars.map(function (c, i) { return lotInner(c, i, "shop"); }).join("") + "</div></div>" : "")
      + '<div class="sd-more">' + stockA(s, "btn btn-dark", esc(s.name) + "の在庫" + (n != null ? n + "台" : "") + "を見る") + '<a class="btn btn-tel" href="' + esc(s.url) + '">公式の店舗ページ</a></div>'
      + (blogs.length ? "<div><h4>" + esc(s.name) + 'のブログ</h4><div class="sblogs">' + blogs.map(function (b) { return '<a class="sblog" href="' + esc(b.url) + '"><img src="' + esc(b.img) + '" alt="" loading="lazy"><span><small>' + esc(b.date) + "</small><b>" + esc(jp(b.title)) + "</b></span></a>"; }).join("") + "</div></div>" : "")
      + "</article>";
  }
  function renderDetail() {
    var s = SHOPS[shopIdx];
    detail.innerHTML = s ? shopHtml(s) : gridHtml();
    if (!s) return;
    var gal = $("#sgal"), th = $$("#sth button");
    gal.addEventListener("scroll", function () { var i = Math.round(gal.scrollLeft / gal.clientWidth); th.forEach(function (d, k) { d.setAttribute("aria-current", k === i ? "true" : "false"); }); }, { passive: true });
    watch(detail);
  }
  function galTo(i) { var g = $("#sgal"), n = g.children.length; g.scrollTo({ left: g.clientWidth * ((i + n) % n), behavior: REDUCE ? "auto" : "smooth" }); }
  function barBottom() { return hdH() + $(".shop-bar").offsetHeight; }
  function toDetail(force) {
    var top = detail.getBoundingClientRect().top, lim = barBottom();
    if (force || top < lim - 4) window.scrollTo({ top: window.pageYOffset + top - lim - 12, behavior: REDUCE ? "auto" : "smooth" });
  }
  function selectShop(i, from) {
    shopIdx = i;
    $$("#shop-tabs button, #pins .pin").forEach(function (b) { b.setAttribute("aria-pressed", Number(b.getAttribute("data-i")) === i ? "true" : "false"); });
    if (i >= 0) renderPanel();
    stage.classList.toggle("open", i >= 0);
    renderDetail(); setInset();
    if (mapApi && from !== "near") { if (i >= 0) mapApi.selectShop(i, true); else if (from !== "area") mapApi.overview(); }
    if (i < 0) $("#near-msg").textContent = "";
    var t = $('#shop-tabs button[data-i="' + i + '"]'), bar = t && t.parentNode;
    if (bar && bar.scrollWidth > bar.clientWidth) bar.scrollTo({ left: t.offsetLeft - (bar.clientWidth - t.offsetWidth) / 2, behavior: REDUCE ? "auto" : "smooth" });
    if (from === "tab") toDetail(false);
  }
  // 地図のエリアを押したとき：店舗が1つならその店へ、2つ以上ならエリアに近づく
  function pickArea(k) {
    var idx = SHOPS.map(function (s, i) { return s.region === k ? i : -1; }).filter(function (i) { return i >= 0; });
    if (idx.length === 1) { selectShop(idx[0], "map"); return; }
    if (shopIdx >= 0) selectShop(-1, "area");
    mapApi.selectArea(k);
  }
  // 現在地から近いお店（位置はこの画面の中だけで使い、送らない）
  function nearMe() {
    var msg = $("#near-msg"), btns = $$("#near-btn, [data-near]");
    if (!navigator.geolocation) { msg.textContent = "この端末では位置情報が使えません。地図のピンか店舗名から選んでください。"; return; }
    btns.forEach(function (b) { b.disabled = true; }); msg.textContent = "現在地を確認しています…";
    navigator.geolocation.getCurrentPosition(function (pos) {
      $$("#near-btn, [data-near]").forEach(function (b) { b.disabled = false; });
      var me = [pos.coords.longitude, pos.coords.latitude], best = 0, bestD = 1e9;
      SHOPS.forEach(function (s, i) { var d = window.UcarScenes ? window.UcarScenes.haversine(me, s.ll) : 0; if (d < bestD) { bestD = d; best = i; } });
      if (mapApi) mapApi.overview();
      selectShop(best, "near");
      if (mapApi) mapApi.showUser(me, best);
      var km = bestD < 10 ? bestD.toFixed(1) : Math.round(bestD);
      msg.innerHTML = "現在地から一番近いのは<b>" + esc(SHOPS[best].name) + "</b>です（直線で約" + km + "km）。" + (bestD > 60 ? "福岡県の外にいるようです。" : "") + ' <a href="' + routeUrl(SHOPS[best]) + '" target="_blank" rel="noopener">ルートを見る</a>';
      var r = stage.getBoundingClientRect(); if (r.top < barBottom() - 40 || r.top > window.innerHeight * 0.6) window.scrollTo({ top: window.pageYOffset + r.top - barBottom() - 10, behavior: REDUCE ? "auto" : "smooth" });
    }, function () {
      $$("#near-btn, [data-near]").forEach(function (b) { b.disabled = false; });
      msg.textContent = "位置情報を使えませんでした。地図のピンか店舗名から選んでください。";
    }, { enableHighAccuracy: false, timeout: 9000, maximumAge: 600000 });
  }
  // 在庫や最新情報が届いたら、いま開いている内容を書き直す（スクロール位置は変えない）
  function refreshShops() {
    if (!shopsInit) {
      shopsInit = true;
      renderShopFrame();
      if (window.UcarScenes && GEO) { mapPlace = window.UcarScenes.drawFallback($("#map-fallback"), GEO, SHOPS, $("#pins")); window.addEventListener("resize", function () { if (!mapApi && mapPlace) mapPlace(); }); }
      $("#shop-tabs").addEventListener("click", function (e) { var b = e.target.closest("button"); if (b) selectShop(Number(b.getAttribute("data-i")), "tab"); });
      $("#pins").addEventListener("click", function (e) { var b = e.target.closest(".pin"); if (b) selectShop(Number(b.getAttribute("data-i")), "pin"); });
      $("#shops").addEventListener("click", function (e) {
        var b = e.target.closest("[data-shop]"), g = e.target.closest("[data-gal]"), t = e.target.closest("[data-g]");
        if (b) { selectShop(Number(b.getAttribute("data-shop")), "card"); if (b.hasAttribute("data-jump")) toDetail(true); return; }
        if (e.target.closest("[data-near], #near-btn")) { nearMe(); return; }
        if (e.target.closest("[data-to-detail]")) { toDetail(true); return; }
        if (g) { var gal = $("#sgal"); galTo(Math.round(gal.scrollLeft / gal.clientWidth) + Number(g.getAttribute("data-gal"))); return; }
        if (t) galTo(Number(t.getAttribute("data-g")));
      });
      window.addEventListener("resize", setInset);
    }
    updateCounts();
    if (shopIdx >= 0) renderPanel();
    renderDetail();
    if (!mapApi && mapPlace) mapPlace();
  }

  // ---- Three.js：読み込めたら 3D に切り替える（描画は scene3d.js） ----
  function loadThree() {
    if (window.THREE) return Promise.resolve(window.THREE);
    if (!CONF.three) return Promise.reject(new Error("no three"));
    return new Promise(function (res, rej) { var s = document.createElement("script"); s.src = CONF.three; s.async = true; s.onload = function () { window.THREE ? res(window.THREE) : rej(new Error("no THREE")); }; s.onerror = rej; document.head.appendChild(s); });
  }
  function webglOK() { try { var c = document.createElement("canvas"); return !!(c.getContext("webgl") || c.getContext("experimental-webgl")); } catch (e) { return false; } }

  // ---- 今いるセクション：ヘッダー（PC）と下のメニュー（スマホ）に色を付ける ----
  var spyIds = $$("[data-spy]").map(function (a) { return a.getAttribute("data-spy"); }).filter(function (v, i, a) { return a.indexOf(v) === i; }), spyIn = {};
  if ("IntersectionObserver" in window) {
    var spyIo = new IntersectionObserver(function (es) {
      es.forEach(function (e) { spyIn[e.target.id] = e.isIntersecting; });
      var cur = spyIds.filter(function (id) { return spyIn[id]; }).pop() || "";
      $$("[data-spy]").forEach(function (a) { if (a.getAttribute("data-spy") === cur) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current"); });
    }, { rootMargin: "-38% 0px -61% 0px" });
    spyIds.forEach(function (id) { var el = document.getElementById(id); if (el) spyIo.observe(el); });
    // 付いてくる帯：ヘッダーの下に張り付いている間だけ影を付ける
    $$("#find-bar, #shop-bar").forEach(function (bar) {
      var mark = document.createElement("i"); mark.setAttribute("aria-hidden", "true"); mark.style.cssText = "display:block;height:1px;margin-bottom:-1px";
      bar.parentNode.insertBefore(mark, bar);
      new IntersectionObserver(function (es) { bar.classList.toggle("stuck", !es[0].isIntersecting && es[0].boundingClientRect.top < 200); }, { rootMargin: "-" + (hdH() + 1) + "px 0px 0px 0px" }).observe(mark);
    });
  }

  // ---- そのほかの動き ----
  var dock = $(".dock"), fv = $(".fv");
  if (dock && fv && "IntersectionObserver" in window) new IntersectionObserver(function (es) { dock.classList.toggle("show", !es[0].isIntersecting); }, { rootMargin: "-30% 0px 0px 0px" }).observe(fv);
  else if (dock) dock.classList.add("show");
  var sheet = $("#tel-sheet");
  $$("[data-open-tel]").forEach(function (b) { b.addEventListener("click", function () { if (sheet.showModal) sheet.showModal(); else sheet.setAttribute("open", ""); }); });
  $("[data-close-tel]").addEventListener("click", function () { sheet.close(); });
  sheet.addEventListener("click", function (e) { if (e.target === sheet) sheet.close(); });

  // 注意書きは、スマホでは折りたたむ（PCは開いたまま）
  (function () { var q = window.matchMedia("(max-width:760px)"), fit = function () { $("#ndet").open = !q.matches; }; fit(); if (q.addEventListener) q.addEventListener("change", fit); })();

  // ---- 起動 ----
  if (CONF.log) sendLog("_pv", "v");
  if (!REDUCE) autoUI();
  // 自動更新データを待ち、遅いときは埋め込みの写しを先に出しておく（届いたら入れ替える）
  function boot(path, snap, apply) {
    var done = false, t = setTimeout(function () { if (!done && snap) apply(snap); }, 1200);
    getData(path).then(function (d) { done = true; clearTimeout(t); try { apply(d); } catch (e) { console.error(e); if (apply === applyLatest) noStock(); } }).catch(function () { if (!done) { clearTimeout(t); if (snap) apply(snap); } });
  }
  renderNews("all");
  boot("data/latest.json", snapshot("ucar-latest-snapshot"), applyLatest);
  boot("data/news.json", snapshot("ucar-news"), applyNews);
  // 開いたままの画面も、10分おきと、画面に戻ってきたときに新しい一覧へ入れ替える。期限を過ぎたら車を消す
  var asked = Date.now();
  function recheck() {
    if (document.hidden) return;
    if (Date.now() - asked < 600000) { if (latest && !usable(latest)) noStock(); return; }
    asked = Date.now();
    getData("data/latest.json").then(function (d) { if (!latest || d.updatedAt !== latest.updatedAt) applyLatest(d); }).catch(function () { if (latest && !usable(latest)) noStock(); });
  }
  setInterval(recheck, 60000);
  document.addEventListener("visibilitychange", recheck);
  if (webglOK() && window.UcarScenes) {
    var sp = window.matchMedia("(max-width:760px)"), whyDone = {};
    // 3つの安心：スマホはカードごとの小さい3D、PCは回転台（画面の幅が変わったときだけ、もう片方も用意する）
    var initWhy = function (T) {
      var k = sp.matches ? "sp" : "pc"; if (whyDone[k]) return; whyDone[k] = 1;
      try {
        if (k === "sp") { window.UcarScenes.initAnshinCards(T, { hosts: $$("#why-cards [data-stage]") }); return; }
        anshin3d = window.UcarScenes.initAnshin(T, { host: $("#stage3d"), tagsEl: $("#tags3d"), fallback: $("#stage-fallback"), onProgress: anshinProgress });
        anshin3d.onSelect(function (i) { showAnshin(i, true); });
        anshin3d.select(anshinIdx);
        $("#stage3d").classList.add("is3d");
      } catch (e) { console.warn(e); }
    };
    var start = function () {
      Promise.all([loadThree(), window.UcarScenes.fontsReady()]).then(function (r) {
        var T = r[0];
        initWhy(T);
        if (sp.addEventListener) sp.addEventListener("change", function () { initWhy(T); });
        try {
          if (GEO) {
            refreshShops();
            mapApi = window.UcarScenes.initMap(T, { host: $("#map3"), geo: GEO, shops: SHOPS, pinsEl: $("#pins"), meLabel: $("#me-label"), hintEl: $("#map-hint"), fallback: $("#map-fallback"),
              onShop: function (i) { selectShop(i, "map"); }, onArea: pickArea });
            $("#map3").classList.add("is3d");
            if (shopIdx >= 0) { setInset(); mapApi.selectShop(shopIdx, true); }
          }
        } catch (e) { console.warn(e); }
      }).catch(function () {});
    };
    if (document.readyState === "complete") setTimeout(start, 50); else window.addEventListener("load", function () { setTimeout(start, 50); });
  }
})();

