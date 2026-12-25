// =============================================================
// Gazoo解析部分の動作確認。ネットにはつながず、手元のHTML断片で確かめる。
// 実行： node scripts/test-parser.mjs
// =============================================================
import {
  pickMainImage,
  pickPrices,
  parseGazoo,
  looksGone,
  shouldRecheckSoldout,
  isPending,
  parseCert,
  parseStore,
  hasAnshin,
  jstHour,
  normalizeHours,
  lastScheduledTime,
  shouldRunNow,
  nextCertOf,
  restoreCerts,
  alreadyDone,
} from "./update-from-gazoo.mjs";
import { eventDue } from "./event-due.mjs";

let failed = 0;

function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    console.log(`OK  ${label}`);
  } else {
    console.error(`NG  ${label}\n    期待: ${e}\n    実際: ${a}`);
    failed++;
  }
}

const IMG = "/U-Car/carImg/18101/8345111/83451112026050914225101";

// --- メイン画像：高画質から順に選ぶ ---
check(
  "画像は _L を最優先",
  pickMainImage(`<img src="${IMG}_S.jpg"><img src="${IMG}_M.jpg"><img src="${IMG}_L.jpg">`),
  "https://gazoo.com" + IMG + "_L.jpg"
);
check(
  "_L がなければ _M",
  pickMainImage(`<img src="${IMG}_S.jpg"><img src="${IMG}_M.jpg">`),
  "https://gazoo.com" + IMG + "_M.jpg"
);
check("_S しかなければ _S", pickMainImage(`<img src="${IMG}_S.jpg">`), "https://gazoo.com" + IMG + "_S.jpg");
check("画像がなければ null", pickMainImage("<p>写真はありません</p>"), null);

// --- 価格：ブロック優先、ラベル近接はフォールバック ---
const priceBlocks = `
  <div class="price-area">
    <div class="sum-price">支払総額 <span>585.8</span> 万円</div>
    <div class="base-price">車両価格 <span>574.9</span> 万円</div>
  </div>`;
check("価格ブロックから読む", pickPrices(priceBlocks, ""), { priceTotal: 585.8, priceVehicle: 574.9 });

check(
  "ブロックがなければラベル近接で読む",
  pickPrices("<p>ラベルのみ</p>", "支払総額 358.6 万円 車両価格 349.0 万円"),
  { priceTotal: 358.6, priceVehicle: 349 }
);

const reversed = `
  <div class="sum-price">支払総額 <span>300.0</span> 万円</div>
  <div class="base-price">車両価格 <span>574.9</span> 万円</div>`;
check("支払総額 < 車両価格 なら価格を更新しない", pickPrices(reversed, ""), { priceTotal: null, priceVehicle: null });

check("価格が読めなければ null", pickPrices("<p>準備中</p>", "準備中"), { priceTotal: null, priceVehicle: null });

// --- parseGazoo 全体 ---
const page = `
  <div class="sum-price">支払総額 <span>585.8</span> 万円</div>
  <div class="base-price">車両価格 <span>574.9</span> 万円</div>
  <img src="${IMG}_L.jpg">
  <dl><dt>年式</dt><dd>2024年</dd><dt>走行距離</dt><dd>32,000km</dd>
  <dt>修復歴</dt><dd>なし</dd></dl>
  <p>ロングラン保証</p>`;
const parsed = parseGazoo(page);
check("parseGazoo の価格", [parsed.priceTotal, parsed.priceVehicle], [585.8, 574.9]);
check("parseGazoo の画像は _L", parsed.imageUrl, "https://gazoo.com" + IMG + "_L.jpg");
check("parseGazoo の年式・走行距離", [parsed.specs.year, parsed.specs.km], ["2024年式", "3.2万km"]);
check("parseGazoo のバッジ", parsed.badges, ["修無", "ロングラン保証"]);

// --- 掲載されていない状態の判定 ---
check("404 は掲載なし", looksGone(404, ""), true);
check("掲載終了の文言", looksGone(200, "この車両は掲載を終了しました"), true);
check(
  "販売開始前の「売約済み」画面",
  looksGone(200, "お選びのU-Car（中古車）はすでに売約済みとなっております。"),
  true
);
check(
  "error/disabled へ飛ばされた場合",
  looksGone(200, "<p>なにか</p>", "https://gazoo.com/DealerU-Car/error/disabled?Sdlr=18101&Scn="),
  true
);
check("通常ページは掲載ありとみなす", looksGone(200, "<p>販売中</p>", "https://gazoo.com/DealerU-Car/detail?Id=1"), false);

// --- 掲載開始待ちの判定 ---
check("Excel取込直後は掲載待ち", isPending({ autoUpdate: false, gazooPending: true }), true);
check("手動管理は掲載待ちではない", isPending({ autoUpdate: false }), false);
check("自動更新中は掲載待ちではない", isPending({ autoUpdate: true, gazooPending: true }), false);

// --- 売約の再確認期間 ---
const now = Date.parse("2026-08-23T00:00:00Z");
check("売約直後は再確認する", shouldRecheckSoldout({ soldoutAt: "2026-08-20T00:00:00Z" }, now), true);
check("14日を過ぎたら再確認しない", shouldRecheckSoldout({ soldoutAt: "2026-08-01T00:00:00Z" }, now), false);
check("記録がなければ一度は確認する", shouldRecheckSoldout({}, now), true);
check(
  "soldoutAt がなければ lastGazooCheck を使う",
  shouldRecheckSoldout({ lastGazooCheck: "2026-08-01T00:00:00Z" }, now),
  false
);

// --- 認定中古車 / 認定中古車ライトの見分け ---
// 実際のGazooのHTMLから写した形。装備表には必ず「先進ライト」があるので、
// 本文全体から「ライト」を探すとすべてライト判定になってしまう点に注意。
const EQUIP = '<table class="equip"><tr><th>先進ライト</th><td>○</td></tr></table>';
const certPage = (icon) =>
  '<div class="head"><span class="icon confirm">実車確認可能</span></div> <h2 class="pb-0"> ' +
  icon +
  ' <span><span class="name_wrap"><span class="merker_name">トヨタ</span><span class="car_name">カローラクロス</span></span></span> </h2>' +
  EQUIP;

check(
  "認定中古車のアイコン",
  parseCert(certPage('<img src="/U-Car/resource/img/icon/icon_car.jpg" alt="トヨタ認定中古車アイコン" />')),
  "standard"
);
check(
  "認定中古車ライトのアイコン",
  parseCert(certPage('<img src="/U-Car/resource/img/icon/icon_car_light.jpg?v=20260309" alt="トヨタ認定中古車ライトアイコン">')),
  "light"
);
check("アイコンがなければ判定しない", parseCert(certPage("")), "");
// 認定マークがなくなった車から、認定ラベルを外す
check("ページを読めていてマークがなければ、認定を外す", nextCertOf("standard", { cert: "", priceTotal: 110.8, specs: { year: "2016年式" } }), "");
check("ページを読めていないときは、今の認定を残す", nextCertOf("standard", { cert: "", priceTotal: null, specs: {} }), "standard");
check("認定からライトへ変わったら直す", nextCertOf("standard", { cert: "light", priceTotal: 100, specs: { year: "2020年式" } }), "light");
check("もともと認定でない車はそのまま", nextCertOf(undefined, { cert: "", priceTotal: 100, specs: { year: "2020年式" } }), "");
{
  const mk = () => ({ a: {}, b: {}, c: {} });
  const log = (cars, seen) => ({ seen, dropped: Object.values(cars).map((car) => ({ car, cert: "standard" })) });
  const x = mk();
  check("マークを1台も読めず3台の認定が消えたら、元に戻す", restoreCerts(log(x, 0)) + "/" + x.a.cert, "3/standard");
  const y = mk();
  check("ほかの車でマークを読めていれば、認定なしのまま", restoreCerts(log(y, 1)) + "/" + (y.a.cert || "なし"), "0/なし");
}
check("売約済みページなど見出しがなければ判定しない", parseCert("<html>" + EQUIP + "</html>"), "");
// 「先進ライト」だけでライト判定にならないこと
check(
  "装備の先進ライトに引っ張られない",
  parseCert(certPage('<img src="/U-Car/resource/img/icon/icon_car.jpg" alt="トヨタ認定中古車アイコン" />')),
  "standard"
);
// ページ下部にライトのバナーがあっても、見出しのアイコンを優先する
check(
  "下部のライトバナーに引っ張られない",
  parseCert(
    certPage('<img src="/U-Car/resource/img/icon/icon_car.jpg" alt="トヨタ認定中古車アイコン" />') +
      '<p><img src="/U-Car/resource/img/banners/banner_charm_04.png" alt="トヨタ認定中古車ライト"></p>'
  ),
  "standard"
);

// --- あんしん診断（本文には無く、画像のaltとファイル名にだけ出る）---
const ANSHIN_LI = '<li class="supportcar02 relief" ><img src="/U-Car/resource/img/VehicleInfo/icon_supportcar_s_relief.png" class="pc" alt="サポカーS(あんしん診断)"></li>';
check("あんしん診断の画像があれば検出", hasAnshin(ANSHIN_LI), true);
check("parseGazooのバッジに入る", parseGazoo("<div>修復歴 なし</div>" + ANSHIN_LI).badges.includes("あんしん診断"), true);
check(
  "トヨタのあんしんマーク（全車共通）には反応しない",
  hasAnshin('<img src="/U-Car/resource/img/VehicleInfo/relief_mark.jpg" alt="トヨタのあんしんマーク 安心がみえるトヨタの安心ブランド">'),
  false
);
check("画像が無ければ付けない", parseGazoo("<div>修復歴 なし</div>").badges.includes("あんしん診断"), false);

// --- 店舗名の読み取り ---
// 実際のGazooのHTMLで確認した形（全角スペース区切り、半角スペース区切りの両方がある）
check(
  "shopNmから店舗名を取り出す（全角スペース）",
  parseStore('<input type="hidden" id="shopNm" value="福岡トヨペットトヨタ認定中古車　福岡インター店" />'),
  "福岡インター店"
);
check(
  "shopNmから店舗名を取り出す（半角スペース）",
  parseStore('<input type="hidden" id="shopNm" value="福岡トヨペットトヨタ認定中古車 小倉東店" />'),
  "小倉東店"
);
check("shopNmが無ければ空", parseStore("<html></html>"), "");
check(
  "知らない店舗名は採用しない（誤読み取り対策）",
  parseStore('<input type="hidden" id="shopNm" value="福岡トヨペットトヨタ認定中古車　どこかの店" />'),
  ""
);

// --- 自動更新を動かす時刻の判定 ---
// GitHubの定期実行は最大数時間ずれるため、「予定時刻ちょうど」ではなく
// 「予定時刻を過ぎてまだ動かしていないか」で判定する。
const jst = (s) => new Date(Date.parse(s + "+09:00"));

check("日本時間の時を取り出す", jstHour(jst("2026-09-07T06:30:00")), 6);
check("時刻の並び替えと重複除去", normalizeHours([20, 6, 20, 99, "x"]), [6, 20]);
check("空なら既定値", normalizeHours([]), [6, 20]);

check(
  "13時なら直近の予定は今日6時",
  new Date(lastScheduledTime([6, 20], jst("2026-09-07T13:00:00"))).toISOString(),
  jst("2026-09-07T06:00:00").toISOString()
);
check(
  "3時なら直近の予定は前日20時",
  new Date(lastScheduledTime([6, 20], jst("2026-09-07T03:00:00"))).toISOString(),
  jst("2026-09-06T20:00:00").toISOString()
);

check(
  "予定時刻を過ぎていて未実行なら動かす",
  shouldRunNow([6, 20], jst("2026-09-07T07:50:00"), jst("2026-09-06T20:05:00").toISOString(), "schedule"),
  true
);
check(
  "同じ予定分をすでに実行済みなら動かさない",
  shouldRunNow([6, 20], jst("2026-09-07T09:30:00"), jst("2026-09-07T06:40:00").toISOString(), "schedule"),
  false
);
check(
  "次の予定時刻が来たらまた動かす",
  shouldRunNow([6, 20], jst("2026-09-07T22:10:00"), jst("2026-09-07T06:40:00").toISOString(), "schedule"),
  true
);
check(
  "記録がなければ動かす",
  shouldRunNow([6, 20], jst("2026-09-07T09:30:00"), "", "schedule"),
  true
);
check(
  "手動実行はいつでも動かす",
  shouldRunNow([6, 20], jst("2026-09-07T09:30:00"), jst("2026-09-07T09:00:00").toISOString(), "workflow_dispatch"),
  true
);
// 管理画面の「サイトへ反映」で2つ続けて起動したとき、確認は1回で済ませる
check("頼まれたあとに始まった確認が済んでいれば、読み直さない", alreadyDone("2026-12-25T06:00:00Z", "2026-12-25T06:00:25.500Z"), true);
check("頼まれる前に始まった確認しかなければ、確認する", alreadyDone("2026-12-25T06:00:30Z", "2026-12-25T06:00:25.500Z"), false);
check("頼まれた時刻が分からなければ、確認する", alreadyDone("", "2026-12-25T06:00:25.500Z"), false);
check("前回の記録がなければ、確認する", alreadyDone("2026-12-25T06:00:00Z", undefined), false);
// フェアのページの更新時刻（朝6時・夜8時）を過ぎたら、次の30分ごとの起動で1回だけ動かす
{
  const s = { updateHours: [6, 20] };
  const due = (now, last) => eventDue(s, { lastRunAt: jst(last).toISOString() }, jst(now));
  check("夜7時50分はまだ動かさない", due("2026-12-25T19:50:00", "2026-12-25T15:16:00"), false);
  check("夜8時12分に動かす", due("2026-12-25T20:12:00", "2026-12-25T15:16:00"), true);
  check("夜8時42分は、もう済んでいるので動かさない", due("2026-12-25T20:42:00", "2026-12-25T20:14:00"), false);
  check("夜中の2時は動かさない", due("2026-12-26T02:00:00", "2026-12-25T20:14:00"), false);
  check("翌朝6時20分に動かす", due("2026-12-26T06:20:00", "2026-12-25T20:14:00"), true);
  check("管理画面で時刻を増やしたら、その時刻にも動かす", eventDue({ updateHours: [6, 13, 20] }, { lastRunAt: jst("2026-12-25T06:20:00").toISOString() }, jst("2026-12-25T13:05:00")), true);
}
check(
  "管理画面から公開された直後（push）は、時刻に関係なく確認する",
  shouldRunNow([6, 20], jst("2026-09-07T09:30:00"), jst("2026-09-07T09:00:00").toISOString(), "push"),
  true
);
// 以前の不具合の再現：6時ちょうどに起動しなくても取りこぼさない
check(
  "6時に起動できず7時50分になっても動かす",
  shouldRunNow([6, 20], jst("2026-09-07T07:50:00"), jst("2026-09-06T20:00:00").toISOString(), "schedule"),
  true
);

if (failed) {
  console.error(`\n${failed}件失敗しました`);
  process.exit(1);
}
console.log("\nすべて通りました");
