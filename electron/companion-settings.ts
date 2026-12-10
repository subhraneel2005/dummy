// Companion settings (plain JSON) and secrets (encrypted with the OS keyring via safeStorage).
// A secret goes in from the setup page and out only to brain.py's stdin; it is never sent back to a page.
import { app, safeStorage } from "electron";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Backend = "agy" | "claude" | "gemini-api";
export interface Settings {
  backend: Backend;
  model: string; // "" = the backend's default
  vault: string;
  useNotes: boolean; // personal mode: answer from the vault (redacted) or not at all
  reactClaude: boolean; // mirror Claude Code activity; reads tool names from its local logs
  roam: boolean; // walks along the bottom of the screen and plays at the edges when idle
  water: boolean; // hourly drink-water reminder
  pos: { x: number; y: number } | null; // where the mascot was left (window top-left while closed)
  activity: "calm" | "normal" | "lively"; // how often it plays while you use the laptop
  chatDays: number; // chats not opened for this long are deleted (0 = never); starred chats are kept
}

const DEFAULTS: Settings = {
  backend: "agy",
  model: "",
  vault: join(homedir(), "Obsidian", "Main"),
  useNotes: true,
  reactClaude: false,
  roam: true,
  water: true,
  pos: null,
  activity: "normal",
  chatDays: 30,
};
const settingsFile = () => join(app.getPath("userData"), "companion.json");
const secretsFile = () => join(app.getPath("userData"), "secrets.json");

export function isFirstRun() {
  return !existsSync(settingsFile());
}

export function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(readFileSync(settingsFile(), "utf8")) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings) {
  writeFileSync(settingsFile(), JSON.stringify(s, null, 2), { mode: 0o600 });
}

function loadSecrets(): Record<string, string> {
  try {
    return JSON.parse(readFileSync(secretsFile(), "utf8"));
  } catch {
    return {};
  }
}

// Refuses rather than storing a key in plain text when no keyring is available.
export function saveSecret(backend: Backend, value: string): string | null {
  if (!safeStorage.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === "basic_text") {
    return "No system keyring available, so the key would be stored in plain text. Not saved.";
  }
  const all = loadSecrets();
  all[backend] = safeStorage.encryptString(value.trim()).toString("base64");
  writeFileSync(secretsFile(), JSON.stringify(all), { mode: 0o600 });
  return null;
}

export function hasSecret(backend: Backend) {
  return Boolean(loadSecrets()[backend]);
}

export function readSecret(backend: Backend): string {
  const enc = loadSecrets()[backend];
  if (!enc) return "";
  try {
    return safeStorage.decryptString(Buffer.from(enc, "base64"));
  } catch {
    return "";
  }
}
