// Mirrors Claude Code activity on the mascot, from Claude Code's own local logs (~/.claude/projects/*/*.jsonl).
// The idea comes from malzinger/clawd-pet (MIT). Differences:
// - inotify (fs.watch) instead of polling every 2 s: zero wakeups while Claude Code is quiet;
// - no hooks added to ~/.claude/settings.json, which would add ~50 ms to every tool call.
// Only the last record of a changed file is read (its last 64 KB). Only a mood name leaves this file.
import { closeSync, openSync, readSync, readdirSync, statSync, watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Mood = "read" | "type" | "think" | "done" | "ask";
const ASKS = new Set(["AskUserQuestion", "ExitPlanMode"]);
const QUIET_ASK_MS = 20_000; // a tool call with no result this long: most likely a permission prompt waiting for you
const ROOT = join(homedir(), ".claude", "projects");
const READ = new Set(["Read", "Grep", "Glob", "WebFetch", "WebSearch", "LS"]);
const TYPE = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

export function moodOf(lines: string[]): Mood | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    let r: { type?: string; message?: { stop_reason?: string; content?: unknown } };
    try {
      r = JSON.parse(lines[i]!);
    } catch {
      continue; // the first line of the tail is usually cut in half
    }
    if (r.type === "user") return "think"; // a tool result or a prompt: Claude is about to work
    if (r.type !== "assistant") continue; // bookkeeping records
    const content = Array.isArray(r.message?.content) ? (r.message!.content as { type?: string; name?: string; text?: string }[]) : [];
    const tool = content.findLast((b) => b.type === "tool_use")?.name;
    if (tool) return ASKS.has(tool) ? "ask" : READ.has(tool) ? "read" : TYPE.has(tool) ? "type" : "think";
    if (r.message?.stop_reason !== "end_turn") return "think";
    const text = content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("").trim();
    return /\?\s*$/.test(text) ? "ask" : "done"; // a turn that ends on a question waits for you
  }
  return null;
}

// true when the newest record is Claude calling a tool whose result has not come yet. Only then can silence mean
// "waiting for you": after a result, silence is just Claude thinking, and the log is written when a message ends.
export function awaitsTool(lines: string[]): boolean {
  for (let i = lines.length - 1; i >= 0; i--) {
    let r: { type?: string; message?: { content?: unknown } };
    try {
      r = JSON.parse(lines[i]!);
    } catch {
      continue;
    }
    if (r.type === "user") return false;
    if (r.type !== "assistant") continue;
    const content = Array.isArray(r.message?.content) ? (r.message!.content as { type?: string }[]) : [];
    return content.some((b) => b.type === "tool_use");
  }
  return false;
}

function tail(file: string, bytes = 65536): string[] {
  const fd = openSync(file, "r");
  try {
    const size = statSync(file).size;
    const buf = Buffer.alloc(Math.min(bytes, size));
    readSync(fd, buf, 0, buf.length, size - buf.length);
    return buf.toString("utf8").split("\n").filter(Boolean);
  } finally {
    closeSync(fd);
  }
}

export function watchClaude(onMood: (m: Mood) => void): () => void {
  const watchers = new Map<string, FSWatcher>();
  const timers = new Map<string, NodeJS.Timeout>();
  const quiet = new Map<string, NodeJS.Timeout>();
  const changed = (file: string) => {
    clearTimeout(timers.get(file)); // a burst of appends -> one read, 150 ms later
    clearTimeout(quiet.get(file));
    timers.set(file, setTimeout(() => {
      timers.delete(file);
      try {
        const lines = tail(file);
        const mood = moodOf(lines);
        if (mood) onMood(mood);
        // a tool call that gets no result for a while is waiting on you (a permission prompt)
        if (awaitsTool(lines)) {
          const size = statSync(file).size;
          quiet.set(file, setTimeout(() => {
            try { if (statSync(file).size === size) onMood("ask"); } catch {}
          }, QUIET_ASK_MS));
        }
      } catch {} // file rotated or removed
    }, 150));
  };
  const watchProject = (dir: string) => {
    if (watchers.has(dir)) return;
    try {
      if (!statSync(dir).isDirectory()) return;
      const w = watch(dir, (_e, name) => name?.endsWith(".jsonl") && changed(join(dir, name)));
      w.on("error", () => { w.close(); watchers.delete(dir); }); // a folder removed or unreadable: never an uncaught error
      watchers.set(dir, w);
    } catch {}
  };
  try {
    for (const d of readdirSync(ROOT, { withFileTypes: true })) if (d.isDirectory()) watchProject(join(ROOT, d.name));
    const top = watch(ROOT, (_e, name) => name && watchProject(join(ROOT, name))); // new projects
    top.on("error", () => top.close());
    watchers.set(ROOT, top);
  } catch {} // no Claude Code here: nothing to watch
  return () => {
    for (const w of watchers.values()) w.close();
    for (const t of [...timers.values(), ...quiet.values()]) clearTimeout(t);
    watchers.clear();
  };
}
