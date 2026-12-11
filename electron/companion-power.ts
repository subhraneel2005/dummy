// On battery the mascot is calmer: less play, slower eye-following, fewer frames. Electron's power events do not fire on
// Linux, so the power supply is read directly (a few tiny files, once a minute).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => { try { return readFileSync(p, "utf8").trim(); } catch { return ""; } };

/** True when a battery is discharging and no mains supply is online. `root` is /sys/class/power_supply (a test passes its own). */
export function onBattery(root = "/sys/class/power_supply"): boolean {
  let names: string[] = [];
  try { names = readdirSync(root); } catch { return false; }
  let mains = false, discharging = false;
  for (const n of names) {
    const type = read(join(root, n, "type"));
    if (type === "Mains" && read(join(root, n, "online")) === "1") mains = true;
    // a mouse, keyboard or headset also shows up as a "Battery" (scope Device): only the machine's own counts
    if (type === "Battery" && read(join(root, n, "scope")) !== "Device" && read(join(root, n, "status")) === "Discharging") discharging = true;
  }
  return discharging && !mains;
}

export type Activity = "calm" | "normal" | "lively";
/** The liveliness actually used: one step calmer while saving power. */
export const effectiveActivity = (a: Activity, saving: boolean): Activity => (!saving ? a : a === "lively" ? "normal" : "calm");
