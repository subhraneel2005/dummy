// Permission mode and the usage dial under the chat input (after mascot.js and act.js). Plain values only.
const permSel = document.getElementById("perm");
const dial = document.getElementById("usage");
const dialArc = document.getElementById("dial-arc");
const dialText = document.getElementById("usage-text");
const usagePop = document.getElementById("usage-pop");

// ---------- feedback: written here, saved with its context by the main process and the brain ----------
const fbBtn = document.getElementById("fb"), fbBox = document.getElementById("fb-box"), fbText = document.getElementById("fb-text");
const fbState = document.getElementById("fb-state"), fbSend = document.getElementById("fb-send");
function fbToggle(open) {
  fbBox.hidden = !open;
  fbBtn.setAttribute("aria-expanded", String(open));
  if (open) { fbState.textContent = ""; fbText.focus(); } else fbBtn.focus();
}
fbBtn.addEventListener("click", () => fbToggle(fbBox.hidden));
document.getElementById("fb-cancel").addEventListener("click", () => fbToggle(false));
fbText.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); fbToggle(false); } });
fbSend.addEventListener("click", async () => {
  const sent = fbText.value;
  fbSend.disabled = true;
  fbState.textContent = "Saving, then asking the AI to write it up…";
  let r;
  try { r = await window.companion.feedback({ category: document.getElementById("fb-cat").value, text: sent }); } catch { r = { error: "Could not send." }; }
  fbSend.disabled = false;
  if (r?.error) { fbState.textContent = r.error; return; }
  if (fbText.value === sent) fbText.value = ""; // never wipe what was typed while it was being sent
  fbState.textContent = r.analysis ? `Saved. Noted as: ${r.analysis.summary ?? "recorded"}` : "Saved (the write-up could not be made now; your feedback and its context are kept).";
  setTimeout(() => fbToggle(false), 4000);
});

permSel.addEventListener("change", () => window.companion.setPermission(permSel.value));
const ear = document.getElementById("ear");
window.companion.onPrefs((p) => {
  if (p.permission) permSel.value = p.permission;
  if ("listening" in p) {
    ear.hidden = !p.listening; // the microphone is open for the name: always visible
    // inside a button an icon's own label is not read: the button's name says it
    document.getElementById("mascot").setAttribute("aria-label", p.listening ? "Ask the companion (listening for your name)" : "Ask the companion");
  }
});

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function inHours(ms) {
  const m = Math.max(0, Math.round((ms - Date.now()) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

let lastUsage = null;
function drawUsage(u) {
  lastUsage = u;
  const pct = u.limit > 0 ? Math.min(100, (u.used / u.limit) * 100) : 0;
  dialArc.style.strokeDasharray = `${pct} 100`;
  dial.classList.toggle("warn", pct >= 80 || u.blockedUntil > 0);
  dialText.textContent = u.limit > 0 ? `${u.used}/${u.limit}` : String(u.used);
  const unit = u.api ? "requests today" : "requests today (this backend does not report a limit)";
  const lines = [
    `${u.primary}: ${u.used}${u.limit > 0 ? " of " + u.limit : ""} ${unit}`,
    u.limit > 0 ? (u.learned ? "Limit reported by Google." : "Limit from Setup.") : (u.api ? "Limit unknown: set it in Setup, or it is learned the first time Google refuses a request." : ""),
    u.blockedUntil ? `Google asked to wait until ${clock(u.blockedUntil)}.` : "",
    `Count resets at ${clock(u.resetAt)} (midnight Pacific), in ${inHours(u.resetAt)}.`,
    "Counted on this computer only: use of the same key elsewhere is not seen.",
    ...u.models.map((m) => `  ${m.name}: ${m.n} requests, ${m.tokens} tokens`),
  ].filter(Boolean);
  dial.title = lines.slice(0, 4).join("\n");
  usagePop.textContent = lines.join("\n");
}

async function refreshUsage() {
  try { drawUsage(await window.companion.usage()); } catch {}
}
dial.addEventListener("click", () => {
  usagePop.hidden = !usagePop.hidden;
  dial.setAttribute("aria-expanded", String(!usagePop.hidden));
  if (!usagePop.hidden) refreshUsage();
});
// refresh when the chat opens and every 15 s while it is open: a small local file, nothing is sent anywhere
let usageTimer = null;
new MutationObserver(() => {
  clearInterval(usageTimer);
  usageTimer = null;
  if (!form.hidden) {
    refreshUsage();
    usageTimer = setInterval(refreshUsage, 15000);
  } else usagePop.hidden = true;
}).observe(form, { attributes: true, attributeFilter: ["hidden"] });
