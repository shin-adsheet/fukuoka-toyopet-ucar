// 中古車イベント（フェア）のページを、いま更新する時刻かどうか。30分ごとの起動（ucar-top-timer.yml）が使う。
// 更新時刻は管理画面で決めたもの（data/settings.json の updateHours。いまは朝6時と夜8時）。
// 実行： node scripts/event-due.mjs → yes か no を出す
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeHours, shouldRunNow } from "./update-from-gazoo.mjs";

export function eventDue(settings, state, now = new Date()) {
  return shouldRunNow(normalizeHours(settings && settings.updateHours), now, state && state.lastRunAt, "schedule");
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const read = async (f) => { try { return JSON.parse(await readFile(f, "utf8")); } catch { return {}; } };
  console.log(eventDue(await read("data/settings.json"), await read("data/update-state.json")) ? "yes" : "no");
}
