// The wake-word listener (pii/listen.py): its own process, started only when "Listen for my name" is on and the
// local recogniser is installed. Audio never leaves the computer; the only thing that comes back is the name heard.
import { execFile, spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const base = join(homedir(), ".local", "share", "claude-companion", "listen");
const libs = join(base, "libs");
const script = join(import.meta.dirname, "..", "..", "pii", "listen.py");

export type ListenState = "off" | "missing" | "starting" | "listening" | "paused" | "error";

export function modelDir(): string | null {
  try {
    const d = readdirSync(base).find((n) => /^vosk-model/.test(n));
    return d ? join(base, d) : null;
  } catch {
    return null;
  }
}
export const listenInstalled = () => existsSync(join(libs, "vosk")) && modelDir() !== null;

/** Up to five names, letters only, 2-20 characters, lower case, no repeats. */
export function cleanNames(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  return [...new Set(raw.toLowerCase().split(/[,\s]+/).filter((n) => /^[a-z]{2,20}$/.test(n)))].slice(0, 5);
}

/** The names the recogniser's vocabulary contains: a name outside it can never be heard. */
export function usableNames(names: string[]): Promise<string[]> {
  const model = modelDir();
  if (!names.length || !model) return Promise.resolve([]);
  return new Promise((resolve) => {
    execFile("python3", ["-B", script, "names", "--libs", libs, "--model", model, ...names], { timeout: 30_000 }, (err, out) => {
      try { resolve(err ? [] : (JSON.parse(out) as string[]).filter((n) => names.includes(n))); } catch { resolve([]); }
    });
  });
}

let proc: ChildProcessByStdio<Writable, Readable, null> | null = null;
let state: ListenState = "off";
let want: string[] = [];
let tries = 0;
let retry: NodeJS.Timeout | null = null;
let onWake: (name: string) => void = () => {};
let onState: () => void = () => {};

const set = (s: ListenState) => { if (s !== state) { state = s; onState(); } };
export const listenState = () => state;

export function listenHooks(wake: (name: string) => void, changed: () => void) {
  onWake = wake;
  onState = changed;
}

function spawnListener() {
  const model = modelDir();
  if (!want.length || !model) return set("missing");
  set("starting");
  const child = spawn("python3", ["-B", script, "serve", "--names", want.join(","), "--libs", libs, "--model", model], { stdio: ["pipe", "pipe", "ignore"] });
  proc = child;
  child.stdin.on("error", () => {});
  child.on("error", () => { // python3 could not start: "exit" never comes
    if (proc !== child) return;
    proc = null;
    set("error");
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (proc !== child) return; // a listener that was stopped (or replaced) says nothing more
    try {
      const m = JSON.parse(line) as { ready?: boolean; wake?: string; error?: string };
      if (m.ready) { tries = 0; set("listening"); }
      else if (m.wake) { set("paused"); onWake(m.wake); } // the listener has let go of the microphone itself
      else if (m.error) set("error");
    } catch {}
  });
  child.on("exit", (code) => {
    if (proc !== child) return; // stopped on purpose
    proc = null;
    if (code === 3 || code === 4) return set("missing");
    if (code === 5 || code === 2) return set("error"); // no microphone, or no usable name: trying again changes nothing
    if (tries >= 3) return set("error");
    set("starting");
    retry = setTimeout(spawnListener, [2000, 5000, 15000][tries++]); // a crash: a few tries, then it stays off
  });
}

export function startListening(names: string[]) {
  if (proc && names.join() === want.join()) return;
  stopListening();
  want = names;
  tries = 0;
  if (!listenInstalled() || !names.length) return set(listenInstalled() ? "off" : "missing");
  spawnListener();
}

export function stopListening() {
  if (retry) clearTimeout(retry);
  retry = null;
  const p = proc;
  proc = null;
  if (p) {
    try { p.stdin.write('{"quit": true}\n'); p.stdin.end(); } catch {}
    setTimeout(() => p.kill(), 500).unref(); // it ends by itself; this is the backstop
  }
  want = [];
  set("off");
}

export function pauseListening() {
  if (proc && state === "listening") { proc.stdin.write('{"pause": true}\n'); set("paused"); }
}
export function resumeListening() {
  if (proc && state === "paused") { proc.stdin.write('{"resume": true}\n'); set("listening"); }
}
