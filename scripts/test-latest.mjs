// 最新在庫（data/latest.json）を作る処理のテスト。ネットにはつながない。
// 実行： node scripts/test-latest.mjs
import assert from "node:assert/strict";
import { buildLatest, certKind, collect, isVerified, listedAtFromImage, sameContent, shopName, staffPicks, toCar, toCars, validUntil, verifyCars, verifyProblem } from "./update-latest-stock.mjs";
import { compareCar, isGone, parseDetail, signature } from "./gazoo-verify.mjs";

function apiCar(gid, o = {}) {
  return {
    id: "18101" + gid, newIconDispFlg: o.isNew ? "1" : "0", carNm: o.carNm || "アルファード", fullCarNm: o.name || "アルファード Z",
    spComment: o.cm || "人気の高級ミニバン☆快適♪", shopNm: o.shop || "トヨタ認定中古車　福岡西店", telNo: "092-894-8639",
    carPrice: o.price || "519", carPriceDecimal: ".8", totalPrice: o.total || "534", totalPriceDecimal: ".8",
    carExpenses: "15", carExpensesDecimal: "", modelYear: "2024年", carInspectY: "車検整備付", carInspectM: "",
    mileageList: ["27,000km"], totalScore: "4.5", searchColorNm: "パール", warList: ["ロングラン保証付", ""],
    sapocarImageAlt: "サポカーS", view360Flg: "1", repairHistory: "なし", legalMaintenance: "定期点検整備付",
    carImagePath: `/U-Car/carImg/18101/${gid}/${gid}${o.at || "202611211650"}4901_M.jpg`,
    // GAZOOの一覧データで、認定の区分を表す4つの項目
    tvalueInprocDiv: o.cert === "light" ? "5" : o.cert ? "1" : "0",
    gaCar: { aaGzCommTValue: o.cert ? "y" : "n", jpuCd58: o.cert === "light" ? "3" : o.cert ? "1" : "", scprop41: o.cert === "light" ? "U-Car Detail トヨタ認定中古車ライト" : o.cert ? "U-Car Detail トヨタ認定中古車" : "U-Car Detail" },
  };
}

// ---- 変換 ----
assert.equal(shopName("トヨタ認定中古車　八幡店"), "八幡店");
assert.equal(shopName("Ｕ－Ｃａｒ総合センター"), "U-Car総合センター");
assert.equal(listedAtFromImage("/U-Car/carImg/18101/8397714/83977142026112116504901_M.jpg", "8397714"), "2026-11-21T16:50:00+09:00");
assert.equal(certKind(apiCar("1", { cert: "standard" })), "standard");
assert.equal(certKind(apiCar("1", { cert: "light" })), "light");
assert.equal(certKind(apiCar("1")), "");
const c = toCar(apiCar("8397714", { isNew: true, cert: "standard" }), { genres: ["minivan"] });
assert.equal(c.cert, "standard");
assert.equal(c.id, "8397714");
assert.equal(c.priceTotal, 534.8);
assert.equal(c.priceVehicle, 519.8);
assert.equal(c.fee, 15);
assert.equal(c.year, 2024);
assert.equal(c.image, "https://gazoo.com/U-Car/carImg/18101/8397714/83977142026112116504901_L.jpg");
assert.equal(c.url, "https://gazoo.com/DealerU-Car/detail?Id=181018397714&Sdlr=18101");
assert.equal(c.comment, "人気の高級ミニバン　快適");
assert.deepEqual(c.warranty, ["ロングラン保証付"]);
assert.deepEqual(toCar({ ...apiCar("1"), warList: ["保証なし"] }, {}).warranty, [], "「保証なし」を保証ありとして扱わない");
assert.equal(c.shaken, "車検整備付");

// ---- GAZOOとのやりとり（にせのGAZOOで確認） ----
const stock = [
  apiCar("9061477", { isNew: true, cert: "standard", carNm: "ヤリスクロス", name: "ヤリスクロス Z", total: "167", price: "159" }),
  apiCar("9061299", { isNew: true, cert: "standard" }),
  apiCar("9060942", { cert: "light", carNm: "アクア", name: "アクア X", total: "79", price: "67" }),
];
for (let i = 0; i < 131; i++) stock.push(apiCar(String(8300000 + i), { total: "420", price: "410" }));
const genreModels = { suv: ["ヤリスクロス"], minivan: ["アルファード"], compact: ["アクア"] };
let calls = 0;
async function fakeFetch(url, opt = {}) {
  calls++;
  if (!opt.method) {
    return { ok: true, headers: { getSetCookie: () => ["ak_bmsc=abc; Path=/", "JSESSIONID=xyz; Path=/"] } };
  }
  assert.equal(opt.headers.Cookie, "ak_bmsc=abc; JSESSIONID=xyz");
  const b = JSON.parse(opt.body);
  let list = stock;
  if (b.ge) list = stock.filter((s) => (genreModels[b.ge] || []).includes(s.carNm));
  if (b.eng) list = stock.slice(2, 3);
  const n = Number(b.dct);
  return { ok: true, json: async () => ({ result: "00", carInfoList: list.slice((Number(b.pnm) - 1) * n, Number(b.pnm) * n) }) };
}
const now = new Date("2026-11-25T09:00:00Z");
const got = await collect({ now, fetchImpl: fakeFetch, wait: 0 });
assert.equal(got.all.length, 134, "100台を超えても2ページ目まで読む");
assert.deepEqual(got.genres.map["アクア"], ["compact"]);
const firstCalls = calls;
calls = 0;
const again = await collect({ genres: got.genres, now: new Date(now.getTime() + 4 * 3600000), fetchImpl: fakeFetch, wait: 0 });
assert.ok(calls <= 4 && calls < firstCalls, "2回目からはジャンルを読み直さず、アクセスを減らす");
assert.equal(again.genres.updatedAt, got.genres.updatedAt);
const data = buildLatest({ all: got.all, hybridIds: got.hybridIds, genreMap: got.genres.map, now });
assert.equal(data.stats.total, 134);
assert.equal(data.stats.newArrivals, 2);
assert.deepEqual(data.lists.new, ["9061477", "9061299"]);
assert.deepEqual(data.lists.newCert, ["9061477", "9061299"]); // 認定でも新着でない車（アクア）は入らない
assert.equal(data.stats.newCert, 2);
// 並び順は車両番号ではなく掲載日（番号が大きいだけの車を先頭にしない。写真がなく掲載日が読めない車は最後）
const order = buildLatest({ all: [{ ...apiCar("9099999", { isNew: true }), carImagePath: "" }, apiCar("9062449", { isNew: true, at: "202612221510" }), apiCar("8405202", { isNew: true, cert: "standard", at: "202612231733" })], now });
assert.deepEqual(order.lists.new, ["8405202", "9062449", "9099999"]);
assert.equal(data.lists.minivan[0], "9061299", "新しく掲載された順");
assert.deepEqual(data.lists.suv, ["9061477"]);
assert.equal(data.stats.under100, 1);
assert.equal(data.stats.premium, 132);
assert.deepEqual(Object.keys(data.lists).sort(), ["band-b1", "band-b2", "band-b3", "band-b4", "band-b5", "compact", "hybrid", "minivan", "new", "newCert", "sedan", "shop-久留米インター店", "shop-八幡店", "shop-博多南店", "shop-小倉東店", "shop-福岡インター店", "shop-福岡西店", "shop-飯塚店", "small", "staff", "suv"], "ページで使う一覧だけを作る");
assert.equal(data.stats.genres.minivan, 132);
assert.equal(data.stats.hybrid, 1);
assert.equal(data.stats.cert, 2);
assert.equal(data.stats.certLight, 1);
assert.ok(data.cars["9061477"].genres.includes("suv"));
assert.equal(data.stats.models[0][0], "アルファード");
assert.equal(data.stats.shops["福岡西店"], 134, "店舗ごとの在庫台数");
assert.equal(data.stats.newByShop["福岡西店"], 2, "店舗ごとの新着台数");
assert.deepEqual(data.lists["shop-福岡西店"].slice(0, 2), ["9061477", "9061299"], "店舗ごとに新しい順");
assert.equal(data.lists["shop-福岡西店"].length, 4);
assert.deepEqual(data.lists["band-b2"], ["9060942"], "予算の区切り（50万円より上〜100万円以下）");
assert.deepEqual(data.lists["band-b3"], ["9061477"]);
assert.ok(data.lists["band-b5"].every((id) => data.cars[id]), "一覧に出した車は全部 cars に入っている");
assert.ok(sameContent(data, { ...data, updatedAt: "x" }));

// =============================================================
// 1台ずつの照合（間違った情報を載せないための仕組み）
// =============================================================
// ---- 認定の区分：4つの項目がそろったときだけ採用する ----
{
  const ok = apiCar("8400001", { cert: "standard" });
  assert.equal(certKind(ok), "standard");
  assert.equal(certKind({ ...ok, tvalueInprocDiv: "3" }), "standard", "ハイブリッド保証つきの認定中古車");
  assert.equal(certKind(apiCar("8400002", { cert: "light" })), "light");
  assert.equal(certKind({ ...ok, tvalueInprocDiv: "5" }), null, "1つでも食い違ったら、はっきりしない扱い");
  assert.equal(certKind({ ...ok, gaCar: { ...ok.gaCar, aaGzCommTValue: "n" } }), null);
  assert.equal(certKind({ ...ok, gaCar: { ...ok.gaCar, jpuCd58: "9" } }), null, "見たことのない値");
  assert.equal(certKind({ ...ok, tvalueInprocDiv: undefined }), null, "項目がなくなったとき");
}

// ---- 詳しいページ（GAZOOのページと同じ形の見本） ----
function page(c, o = {}) {
  const d = { ...c, ...o };
  const p = (n) => { const [i, f] = Number(n).toFixed(1).split("."); return `${i}<span class="price_decimal">.${f}</span><span>万円</span>`; };
  const icon = d.cert === "light" ? '<img src="/U-Car/resource/img/icon/icon_car_light.jpg?v=1" alt="トヨタ認定中古車ライトアイコン" />' : d.cert ? '<img src="/U-Car/resource/img/icon/icon_car.jpg" alt="トヨタ認定中古車アイコン" />' : "";
  const mark = d.cert === "light" ? '<img src="/U-Car/resource/img/VehicleInfo/relief_mark_light.jpg?v=1">' : d.cert ? '<img src="/U-Car/resource/img/VehicleInfo/relief_mark.jpg">' : "";
  return `<html><body><h2 class="title">福岡トヨペット</h2><div class="icon-cont pc">${d.isNew ? '<span class="icon new">NEW</span>' : ""}</div>
<h2 class="pb-0"> ${icon} <span><span class="name_wrap"><span class="merker_name">トヨタ</span><span class="car_name">${d.name}</span></span></span></h2>
<input type="hidden" id="shopNm" value="福岡トヨペット　トヨタ認定中古車　${d.shop}">
<ul class="price-box"><li class="sum"><p>支払総額</p><div class="sum-price"><p class="number">${p(d.priceTotal)}</p></div></li>
<li class="base"><p>車両価格</p><div class="base-price"><p class="number"> ${p(d.priceVehicle)}</p></div></li><li class="base"><p>諸費用</p><div class="base-price"><p class="number"> ${p(d.fee)}</p></div></li></ul>
<table class="table-01"><tr><th class="th2-1">年式</th><td>${d.year}年(R6年)</td><th>車検</th><td class="td2-2">${d.shaken}</td></tr>
<tr><th>走行距離</th><td>${d.km}</td><th>修復歴</th><td>${d.repair}</td></tr><tr><th>法定整備</th><td colspan="3">${d.maintenance ? "定期点検整備付" : "定期点検整備なし(要整備箇所あり)"}</td></tr>
<tr><th>保証</th><td>${d.warranty.map((w) => `<a href="#">${w}</a><br>`).join("") || "保証なし"}</td></tr></table>
<table><tr><th>エンジン</th><td>${d.hybrid ? "ﾊｲﾌﾞﾘｯﾄﾞ" : "ｶﾞｿﾘﾝ"}</td></tr></table>${mark}</body></html>`;
}
const SOLD = '<html><body><h2>福岡トヨペット</h2><h2>お選びのU-Car（中古車）は売約済みなどの理由で購入不可となっております。</h2></body></html>';
{
  const car = toCar(apiCar("8400001", { cert: "standard", isNew: true, name: "Ｃ－ＨＲＨＥＶ　Ｇ" }), { hybrid: true });
  const same = parseDetail(200, page(car), car.url);
  assert.deepEqual(compareCar(car, same), [], "同じ内容なら食い違いなし");
  assert.equal(same.total, 534.8);
  assert.equal(same.shop, "福岡西店");
  const item = (o) => compareCar(car, parseDetail(200, page(car, o), car.url)).map((d) => d.item).join("・");
  assert.equal(item({ cert: "" }), "認定・認定マーク", "認定でない車に認定ラベルを付けない");
  assert.equal(item({ cert: "light" }), "認定・認定マーク", "認定とライトを取り違えない");
  assert.equal(item({ hybrid: false }), "ハイブリッド");
  assert.equal(item({ priceTotal: 530.1 }), "支払総額");
  assert.equal(item({ year: 2023 }), "年式");
  assert.equal(item({ km: "28,000km" }), "走行距離");
  assert.equal(item({ shaken: "2028年9月" }), "車検");
  assert.equal(item({ repair: "あり" }), "修復歴");
  assert.equal(item({ maintenance: false }), "点検整備");
  assert.equal(item({ warranty: [] }), "保証");
  assert.equal(item({ shop: "八幡店" }), "店舗");
  assert.equal(item({ isNew: false }), "新着");
  assert.equal(item({ name: "C-HR G" }), "車名");
  assert.equal(compareCar({ ...car, fee: 99 }, same).map((d) => d.item).join("・"), "諸費用・支払総額の計算");
  assert.ok(isGone(200, SOLD, car.url), "売約済みの画面");
  assert.ok(isGone(200, "", "https://gazoo.com/DealerU-Car/error/x"));
  assert.ok(!isGone(200, page(car), car.url));
  assert.ok(parseDetail(200, "<html>別の形のページ</html>", car.url).error, "ページの形が変わったら、読めなかったことにする");
  assert.ok(parseDetail(503, "", car.url).error);
  assert.notEqual(signature(car), signature({ ...car, priceTotal: 500 }));
  assert.equal(signature(car), signature({ ...car, comment: "x", listedAt: "y" }), "載せる項目以外の変化では、照合し直さない");
}

// ---- 照合の流れ（にせのGAZOO） ----
{
  const at = (i) => String(202612230000 - i);
  const all = [];
  for (let i = 0; i < 30; i++) all.push(apiCar(String(8400000 + i), { isNew: true, cert: i % 5 === 4 ? "light" : i % 5 === 3 ? "" : "standard", at: at(i), name: `アルファード Z${i}` }));
  const cars = toCars({ all, genreMap: { アルファード: ["minivan"] } });
  const byUrl = new Map(cars.map((c) => [c.url, c]));
  const change = {}; // 車両番号 → 詳しいページ側だけ違う内容
  const special = {}; // 車両番号 → 返す応答
  let hits = [];
  const web = async (url) => {
    const c = byUrl.get(url);
    hits.push(c.id);
    if (special[c.id]) return special[c.id](url);
    return { status: 200, url, text: async () => page(c, change[c.id]) };
  };
  change["8400000"] = { cert: "" }; // 一覧では認定、ページでは認定なし
  change["8400001"] = { priceTotal: 1, priceVehicle: 1, fee: 0 };
  special["8400002"] = (url) => ({ status: 200, url, text: async () => SOLD });
  special["8400005"] = async () => { throw new Error("通信エラー"); };
  const t1 = new Date("2026-12-24T01:00:00Z");
  const v1 = await verifyCars({ cars, records: {}, now: t1, fetchImpl: web, wait: 0, max: 100 });
  const build = (v, now) => buildLatest({ all, genreMap: { アルファード: ["minivan"] }, now, records: v.records });
  const d1 = build(v1, t1);
  const shown = Object.keys(d1.cars);
  for (const id of ["8400000", "8400001", "8400002", "8400005"]) assert.ok(!shown.includes(id), `${id} は載せない`);
  assert.ok(Object.values(d1.lists).flat().every((id) => d1.cars[id] && isVerified(cars.find((c) => c.id === id), v1.records) && d1.cars[id].checkedAt), "一覧に出る車は、全部照合済み");
  assert.ok(d1.lists.newCert.length > 0 && d1.lists.newCert.every((id) => d1.cars[id].cert === "standard"), "「認定中古車」の一覧に、ライトや認定なしを混ぜない");
  assert.equal(d1.stats.newCert, 18);
  assert.equal(d1.stats.newCertLight, 6);
  assert.equal(d1.lists.new.length, 12, "外れた車の分は、次の車を繰り上げて照合する");
  assert.deepEqual(v1.result.excluded.map((x) => x.id).sort(), ["8400000", "8400001", "8400002", "8400005"]);
  assert.match(v1.result.excluded.find((x) => x.id === "8400000").diff.map((d) => d.item).join(), /認定/);
  assert.equal(v1.result.pending, 0);
  assert.equal(new Set(hits).size, hits.length, "同じ回に同じ車を2度見ない");

  // 次の回：変わっていない車は見に行かない。外れた車だけ見直す
  hits = [];
  delete special["8400005"];
  const v2 = await verifyCars({ cars, records: v1.records, now: new Date("2026-12-24T01:30:00Z"), fetchImpl: web, wait: 0, max: 100 });
  assert.deepEqual(hits.sort(), ["8400000", "8400001", "8400002", "8400005"]);
  assert.ok(v2.records["8400005"].ok, "通信エラーだった車は、次の回で照合できたら載る");

  // 値段が変わった車は、照合が済むまで載せない
  const all3 = all.map((c) => (c.id.endsWith("8400006") ? { ...c, totalPrice: "500", carPrice: "485" } : c));
  const cars3 = toCars({ all: all3, genreMap: { アルファード: ["minivan"] } });
  assert.ok(!isVerified(cars3.find((c) => c.id === "8400006"), v2.records));
  assert.ok(!buildLatest({ all: all3, genreMap: { アルファード: ["minivan"] }, records: v2.records }).cars["8400006"]);
  hits = [];
  const v3 = await verifyCars({ cars: cars3, records: v2.records, now: new Date("2026-12-24T02:00:00Z"), fetchImpl: async (u) => (hits.push(u), { status: 200, url: u, text: async () => page(cars3.find((c) => c.url === u), change[cars3.find((c) => c.url === u).id]) }), wait: 0, max: 100 });
  assert.ok(v3.records["8400006"].ok);
  assert.ok(buildLatest({ all: all3, genreMap: { アルファード: ["minivan"] }, records: v3.records }).cars["8400006"]);

  // 上限を超えた分は次の回へ。GAZOOに止められたら、そこでやめる
  hits = [];
  const v4 = await verifyCars({ cars, records: {}, now: t1, fetchImpl: web, wait: 0, max: 5 });
  assert.equal(hits.length, 5);
  assert.ok(v4.result.pending > 0);
  assert.ok(Object.keys(build(v4, t1).cars).length < 5, "照合が済んだ車だけを載せる");
  hits = [];
  const v5 = await verifyCars({ cars, records: v2.records, now: new Date("2026-12-25T03:00:00Z"), fetchImpl: async (u) => (hits.push(u), { status: 403, url: u, text: async () => "" }), wait: 0, max: 100 });
  assert.equal(hits.length, 1);
  assert.equal(v5.result.blocked, "HTTP 403");
  assert.ok(Object.keys(build(v5, t1).cars).length > 15, "止められても、内容が変わっていない照合済みの車は残る");

  // 1日たった車は、少しずつ見直す
  hits = [];
  await verifyCars({ cars, records: v2.records, now: new Date("2026-12-25T03:00:00Z"), fetchImpl: web, wait: 0, max: 100, recheck: 3 });
  assert.equal(hits.length, 3 + 3, "外れていた3台＋見直し3台");

  // 認定の区分がはっきりしない車は、どの一覧にも出さない
  const odd = all.map((c, i) => (i === 7 ? { ...c, tvalueInprocDiv: "8" } : c));
  const v6 = await verifyCars({ cars: toCars({ all: odd }), records: {}, now: t1, fetchImpl: web, wait: 0, max: 100 });
  assert.equal(v6.result.unknownCert.length, 1);
  assert.ok(!Object.keys(buildLatest({ all: odd, records: v6.records }).cars).includes("8400007"));

  // GAZOOの作りが変わったら、全体を止めて知らせる
  assert.equal(verifyProblem({ result: v1.result, total: 460 }), "");
  assert.match(verifyProblem({ result: { ...v1.result, unknownCert: Array(40).fill({}) }, total: 460 }), /はっきりしない/);
  assert.match(verifyProblem({ result: { ...v1.result, pages: 20, errors: 15, mismatches: 0 }, total: 460 }), /作りが変わった/);
}

// ---- スタッフのおすすめ：イベント用データからは「どの車か」だけを受け取り、中身はGAZOOのものを使う ----
{
  const all = [0, 1, 2, 3, 4].map((i) => apiCar(String(8400000 + i), { cert: i ? "standard" : "" }));
  const admin = {
    cars: [...[0, 1, 2, 3, 4].map((i) => ({ uid: "u" + i, id: String(8400000 + i), cert: "standard", priceTotal: 1 })), { uid: "u9", id: "8399999", cert: "standard" }, { uid: "h", id: "8400001", hidden: true }],
    pages: [{ id: "old", carUids: ["u1", "u2", "u3", "u4"] }, { id: "new", carUids: ["u4", "u0", "u9", "h", "u1", "u2"] }, { id: "few", carUids: ["u1", "u2"] }],
  };
  const staff = staffPicks(admin, (id) => all.some((c) => c.id.endsWith(id)));
  assert.deepEqual(staff, ["8400004", "8400000", "8400001", "8400002"], "新しいページの順。売れた車・非表示の車・台数の少ないページは使わない");
  const d = buildLatest({ all, staff });
  assert.deepEqual(d.lists.staff, staff);
  assert.equal(d.cars["8400000"].cert, "", "イベント用データで「認定」になっていても、GAZOOで認定でなければ認定にしない");
  assert.equal(d.cars["8400000"].priceTotal, 534.8);
}

// ---- 一覧の期限 ----
assert.equal(validUntil(new Date("2026-12-24T03:00:00Z"), 4), "2026-12-24T07:00:00.000Z", "昼12時に作った一覧は、4時間後まで");
assert.equal(validUntil(new Date("2026-12-24T03:00:00Z")), "2026-12-24T09:00:00.000Z", "決めていなければ、昼12時に作った一覧は6時間後まで");
assert.equal(validUntil(new Date("2026-12-24T11:00:00Z"), 4), "2026-12-25T00:30:00.000Z", "夜8時に作った一覧は、翌朝9時30分まで");
assert.equal(validUntil(new Date("2026-12-24T18:00:00Z"), 4), "2026-12-25T00:30:00.000Z", "夜中の3時に作った一覧も、その朝9時30分まで");

console.log(`最新在庫のテスト：すべてOK（アクセス 初回${firstCalls}回・2回目から${calls}回）`);
