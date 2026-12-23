// 中古車トップの自動更新が止まっていないかの見張り。
// 在庫か最新情報が36時間以上更新されていなければ失敗にする（失敗するとGitHubからメールが届く）。
import { readFile } from "node:fs/promises";

const LIMIT_HOURS = 36;
const FILES = [
  ["data/latest.json", "在庫（GAZOO）", "data/latest-state.json"],
  ["data/news.json", "最新情報・店長（公式サイト）", "data/news-state.json"],
];
const read = async (f) => { try { return JSON.parse(await readFile(f, "utf8")); } catch { return null; } };

let bad = 0;
for (const [file, label, stateFile] of FILES) {
  const data = await read(file);
  const state = await read(stateFile);
  const t = Date.parse((data && data.updatedAt) || "");
  const hours = Number.isFinite(t) ? (Date.now() - t) / 3600000 : Infinity;
  if (hours > LIMIT_HOURS) {
    bad += 1;
    console.log(`::error::${label}が${Number.isFinite(hours) ? Math.round(hours) + "時間" : "一度も"}更新されていません。${state && state.lastError ? "最後のエラー：" + state.lastError : ""}`);
  } else {
    console.log(`${label}：${hours.toFixed(1)}時間前に更新`);
  }
}
process.exit(bad ? 1 : 0);
