// =============================================================
// 管理画面（gas-webapp/index.html）とCMSローダー（assets/ucar-cards.js）は
// カードを別々に描いているため、店舗電話番号・オプション枠・埋め込み版数が
// ずれると本番だけ表示が変わってしまう。ずれていたら失敗させる。
// 実行： node scripts/check-consistency.mjs
// =============================================================
import { readFile } from "node:fs/promises";

const ADMIN = "gas-webapp/index.html";
const LOADER = "assets/ucar-cards.core.js";
const BOOT = "assets/ucar-cards.js";
const CRAWLER = "scripts/update-from-gazoo.mjs";
const EMBED_TEMPLATE = "gas-webapp/CMS貼り付け用コード.html";

// `var NAME={...}` / `var NAME=[...]` の中身をそのまま切り出す
function pickLiteral(source, name, open, close) {
  const start = source.indexOf(name);
  if (start < 0) throw new Error(`${name} が見つかりません`);
  const from = source.indexOf(open, start);
  if (from < 0) throw new Error(`${name} の ${open} が見つかりません`);
  let depth = 0;
  for (let i = from; i < source.length; i++) {
    if (source[i] === open) depth++;
    else if (source[i] === close && --depth === 0) return source.slice(from, i + 1);
  }
  throw new Error(`${name} の ${close} が見つかりません`);
}

function evaluate(literal) {
  return JSON.parse(JSON.stringify(new Function("return " + literal)()));
}

function compare(label, a, b, errors) {
  const left = JSON.stringify(a);
  const right = JSON.stringify(b);
  if (left === right) {
    console.log(`OK  ${label}`);
    return;
  }
  errors.push(`${label} が一致しません\n  ${ADMIN}: ${left}\n  ${LOADER}: ${right}`);
}

const admin = await readFile(ADMIN, "utf8");
const loader = await readFile(LOADER, "utf8");
const template = await readFile(EMBED_TEMPLATE, "utf8");
const boot = await readFile(BOOT, "utf8");
const crawler = await readFile(CRAWLER, "utf8");
const errors = [];

compare(
  "店舗電話番号（PHONES / PHONE_BY_STORE）",
  evaluate(pickLiteral(admin, "var PHONES=", "{", "}")),
  evaluate(pickLiteral(loader, "var PHONE_BY_STORE =", "{", "}")),
  errors
);

compare(
  "オプション枠の並び（SLOTS / BADGE_SLOT_GROUPS）",
  evaluate(pickLiteral(admin, "var SLOTS=", "[", "]")),
  evaluate(pickLiteral(loader, "var BADGE_SLOT_GROUPS =", "[", "]")),
  errors
);

// 店舗名が自動更新（Node）と管理画面（GAS/admin）でズレると、電話番号のリストにない
// 店舗名を書き込んでしまい、自動更新が店舗名を同期しなくなる
compare(
  "店舗名の一覧（PHONESのキー / STORES）",
  Object.keys(evaluate(pickLiteral(admin, "var PHONES=", "{", "}"))).sort(),
  evaluate(pickLiteral(crawler, "const STORES = ", "[", "]")).slice().sort(),
  errors
);

// 埋め込みコードの版数は、CDNキャッシュを更新するため両方そろえる
const embedVersion = (admin.match(/var EMBED_VERSION\s*=\s*'([^']+)'/) || [])[1];
const templateVersion = (template.match(/ucar-cards\.js\?v=([^"']+)/) || [])[1];
if (!embedVersion) errors.push(`${ADMIN} の EMBED_VERSION が読み取れません`);
else if (embedVersion !== templateVersion) {
  errors.push(`埋め込み版数が一致しません\n  ${ADMIN}: ${embedVersion}\n  ${EMBED_TEMPLATE}: ${templateVersion}`);
} else {
  console.log(`OK  埋め込み版数（EMBED_VERSION = ${embedVersion}）`);
}

// カード上の帯の「トヨタ認定中古車」は、認定中古車（cert が standard）の車にだけ付ける。
// 認定でない車に付くと、認定車に見えてしまう
const BAND = "<small>トヨタ認定中古車</small>";
for (const [file, source, rule] of [
  [ADMIN, admin, `c.cert==='standard'?'${BAND}':''`],
  [LOADER, loader, `car.cert === "standard" ? "${BAND}" : ""`],
]) {
  if (source.split(BAND).length - 1 !== 1 || !source.includes(rule)) {
    errors.push(`${file} の帯で、認定中古車でない車にも「トヨタ認定中古車」が付くおそれがあります`);
  } else {
    console.log(`OK  帯の「トヨタ認定中古車」は認定中古車だけ（${file}）`);
  }
}

// 読み込み役（ucar-cards.js）が本体を正しく指しているか
if (boot.indexOf('"ucar-cards.core.js?t="') < 0) {
  errors.push(`${BOOT} が ${LOADER} を読み込んでいません`);
} else {
  console.log("OK  読み込み役が本体を指している");
}

if (errors.length) {
  console.error("\n" + errors.join("\n\n"));
  process.exit(1);
}
console.log("\nすべて一致しています");
