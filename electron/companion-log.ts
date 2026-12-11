// One event log for the whole companion: ~/.cache/claude-companion/logs/events.jsonl (brain.py writes the same file).
// One JSON object per line: time, source, event, the request id (rid) and small facts such as timings, counts, model
// names and reason codes. Never a question, an answer, page text, a label that could hold a name, or a key.
// COMPANION_DATA_DIR moves every path the companion writes into one folder (the tests use it).
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DATA = process.env.COMPANION_DATA_DIR ?? "";
export const CACHE_DIR = DATA ? join(DATA, "cache") : join(homedir(), ".cache", "claude-companion");
export const CHATS_DIR = DATA ? join(DATA, "chats") : join(homedir(), ".local", "share", "claude-companion", "chats");
export const FEEDBACK_DIR = DATA ? join(DATA, "feedback") : join(homedir(), ".local", "share", "claude-companion", "feedback");
export const LOGS_DIR = join(CACHE_DIR, "logs");
const FILE = join(LOGS_DIR, "events.jsonl");
const CAP = 2_000_000;

export const newRid = () => "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function log(src: string, ev: string, fields: Record<string, unknown> = {}, rid?: string) {
  try {
    mkdirSync(LOGS_DIR, { recursive: true, mode: 0o700 });
    try {
      if (statSync(FILE).size > CAP) {
        for (const i of [2, 1]) if (existsSync(`${FILE}.${i}`)) renameSync(`${FILE}.${i}`, `${FILE}.${i + 1}`);
        renameSync(FILE, FILE + ".1");
      }
    } catch {}
    const rec: Record<string, unknown> = { t: new Date().toISOString().slice(0, 19), src, ev };
    if (rid) rec.rid = rid;
    for (const [k, v] of Object.entries(fields)) rec[k] = typeof v === "number" || typeof v === "boolean" || v == null ? v : String(v).slice(0, 80);
    appendFileSync(FILE, JSON.stringify(rec) + "\n", { mode: 0o600 });
  } catch {}
}

/** The last `max` events (all sources), or only those of the given request ids. */
export function recentEvents(max = 80, rids?: string[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const f of [FILE + ".1", FILE]) {
    try {
      for (const line of readFileSync(f, "utf8").split("\n")) {
        if (!line) continue;
        try { const e = JSON.parse(line); if (!rids || rids.includes(e.rid)) out.push(e); } catch {}
      }
    } catch {}
  }
  return out.slice(-max);
}
