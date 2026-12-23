// 最新在庫（data/latest.json）を作る処理のテスト。ネットにはつながない。
// 実行： node scripts/test-latest.mjs
import assert from "node:assert/strict";
import { buildLatest, collect, toCar, shopName, listedAtFromImage, sameContent } from "./update-latest-stock.mjs";

function apiCar(gid, o = {}) {
  return {
    id: "18101" + gid, newIconDispFlg: o.isNew ? "1" : "0", carNm: o.carNm || "アルファード", fullCarNm: o.name || "アルファード Z",
    spComment: o.cm || "人気の高級ミニバン☆快適♪", shopNm: o.shop || "トヨタ認定中古車　福岡西店", telNo: "092-894-8639",
    carPrice: o.price || "519", carPriceDecimal: ".8", totalPrice: o.total || "534", totalPriceDecimal: ".8",
    carExpenses: "15", carExpensesDecimal: "", modelYear: "2024年", carInspectY: "車検整備付", carInspectM: "",
    mileageList: ["27,000km"], totalScore: "4.5", searchColorNm: "パール", warList: ["ロングラン保証付", ""],
    sapocarImageAlt: "サポカーS", view360Flg: "1", repairHistory: "なし", legalMaintenance: "定期点検整備付",
    carImagePath: `/U-Car/carImg/18101/${gid}/${gid}2026112116504901_M.jpg`,
  };
}

// ---- 変換 ----
assert.equal(shopName("トヨタ認定中古車　八幡店"), "八幡店");
assert.equal(shopName("Ｕ－Ｃａｒ総合センター"), "U-Car総合センター");
assert.equal(listedAtFromImage("/U-Car/carImg/18101/8397714/83977142026112116504901_M.jpg", "8397714"), "2026-11-21T16:50:00+09:00");
const c = toCar(apiCar("8397714", { isNew: true }), { genres: ["minivan"], cert: true });
assert.equal(c.id, "8397714");
assert.equal(c.priceTotal, 534.8);
assert.equal(c.priceVehicle, 519.8);
assert.equal(c.fee, 15);
assert.equal(c.year, 2024);
assert.equal(c.image, "https://gazoo.com/U-Car/carImg/18101/8397714/83977142026112116504901_L.jpg");
assert.equal(c.url, "https://gazoo.com/DealerU-Car/detail?Id=181018397714&Sdlr=18101");
assert.equal(c.comment, "人気の高級ミニバン　快適");
assert.deepEqual(c.warranty, ["ロングラン保証付"]);
assert.equal(c.shaken, "車検整備付");

// ---- GAZOOとのやりとり（にせのGAZOOで確認） ----
const stock = [
  apiCar("9061477", { isNew: true, carNm: "ヤリスクロス", name: "ヤリスクロス Z", total: "167", price: "159" }),
  apiCar("9061299", { isNew: true }),
  apiCar("9060942", { carNm: "アクア", name: "アクア X", total: "79", price: "67" }),
];
for (let i = 0; i < 31; i++) stock.push(apiCar(String(8300000 + i), { total: "420", price: "410" }));
const genreMap = { suv: ["9061477"], minivan: ["9061299", ...Array.from({ length: 31 }, (_, i) => String(8300000 + i))], compact: ["9060942"] };
let calls = 0;
async function fakeFetch(url, opt = {}) {
  calls++;
  if (!opt.method) {
    return { ok: true, headers: { getSetCookie: () => ["ak_bmsc=abc; Path=/", "JSESSIONID=xyz; Path=/"] } };
  }
  assert.equal(opt.headers.Cookie, "ak_bmsc=abc; JSESSIONID=xyz");
  const b = JSON.parse(opt.body);
  let list = stock;
  if (b.ge) list = stock.filter((s) => (genreMap[b.ge] || []).includes(s.id.slice(5)));
  if (b.tval) list = stock.slice(0, 2);
  if (b.eng) list = stock.slice(2, 3);
  const page = list.slice((Number(b.pnm) - 1) * 30, Number(b.pnm) * 30);
  return { ok: true, json: async () => ({ result: "00", carInfoList: page }) };
}
const got = await collect(fakeFetch, 0);
assert.equal(got.all.length, 34, "30台を超えても2ページ目まで読む");
const data = buildLatest({ ...got, now: new Date("2026-11-25T09:00:00Z") });
assert.equal(data.stats.total, 34);
assert.equal(data.stats.newArrivals, 2);
assert.deepEqual(data.lists.new, ["9061477", "9061299"]);
assert.equal(data.lists.minivan[0], "9061299", "新しく掲載された順");
assert.deepEqual(data.lists.suv, ["9061477"]);
assert.deepEqual(data.lists.under100, ["9060942"]);
assert.equal(data.lists.premium.length, 10);
assert.equal(data.stats.genres.minivan, 32);
assert.equal(data.stats.hybrid, 1);
assert.equal(data.stats.cert, 2);
assert.ok(data.cars["9061477"].genres.includes("suv"));
assert.equal(data.stats.models[0][0], "アルファード");
assert.equal(data.stats.shops["福岡西店"], 34, "店舗ごとの在庫台数");
assert.equal(data.stats.newByShop["福岡西店"], 2, "店舗ごとの新着台数");
assert.deepEqual(data.lists["shop-福岡西店"].slice(0, 2), ["9061477", "9061299"], "店舗ごとに新しい順");
assert.equal(data.lists["shop-福岡西店"].length, 4);
assert.deepEqual(data.lists["band-b2"], ["9060942"], "予算の区切り（50万円より上〜100万円以下）");
assert.deepEqual(data.lists["band-b3"], ["9061477"]);
assert.ok(data.lists["band-b5"].every((id) => data.cars[id]), "一覧に出した車は全部 cars に入っている");
assert.ok(sameContent(data, { ...data, updatedAt: "x" }));
console.log(`最新在庫のテスト：すべてOK（にせGAZOOへの呼び出し${calls}回）`);
