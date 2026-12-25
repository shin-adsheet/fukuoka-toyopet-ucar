// 中古車トップの自動更新が止まっていないかの見張り。
// 在庫の一覧が期限（validUntil）を過ぎてページに車が出ていないとき、または最新情報が36時間以上更新されていないときは
// 失敗にする（失敗するとGitHubからメールが届く。30分ごとの起動では確認しないので、続けて届くことはない）。
import { readFile } from "node:fs/promises";

const FILES = [
  ["data/latest.json", "在庫（GAZOO）", "data/latest-state.json", 14],
  ["data/news.json", "最新情報・店長（公式サイト）", "data/news-state.json", 36],
];
const read = async (f) => { try { return JSON.parse(await readFile(f, "utf8")); } catch { return null; } };

let bad = 0;
for (const [file, label, stateFile, limit] of FILES) {
  const data = await read(file);
  const state = await read(stateFile);
  const t = Date.parse((data && data.updatedAt) || "");
  const hours = Number.isFinite(t) ? (Date.now() - t) / 3600000 : Infinity;
  const expired = !!(data && data.validUntil) && Date.now() > Date.parse(data.validUntil);
  if (hours > limit || expired) {
    bad += 1;
    console.log(`::error::${label}が${Number.isFinite(hours) ? Math.round(hours) + "時間" : "一度も"}更新されていません。${expired ? "期限を過ぎたため、ページは車を出さずにGAZOOへ案内しています。" : ""}${state && state.lastError ? "最後のエラー：" + state.lastError : ""}`);
  } else {
    console.log(`${label}：${hours.toFixed(1)}時間前に更新`);
  }
}
process.exit(bad ? 1 : 0);
