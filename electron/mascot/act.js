// "Do it" (after mascot.js, whose globals it uses): plan a form fill or screen action, then one approval card
// per step. The main process decides what runs; this page only answers the card it was shown.
const actBox = document.getElementById("act");
const actText = document.getElementById("act-text");
let actId = null;
let actShownAt = 0;

const actAll = document.getElementById("act-all");
const actYes = document.getElementById("act-yes");
const actNo = document.getElementById("act-no");
const actLabel = document.getElementById("act-label");
// the overview card shows the whole plan: Approve all / Step by step / Cancel; a step card: Approve / Deny
window.companion.onActCard((id, text, opts) => {
  actId = id;
  actBox.hidden = !id;
  if (!id) return;
  actAll.hidden = !opts.overview;
  actBox.classList.toggle("overview", Boolean(opts.overview));
  actLabel.textContent = opts.overview ? "Clawd plans to:" : "Clawd wants to:";
  actYes.textContent = opts.overview ? "Step by step" : "Approve";
  actYes.classList.toggle("accent", !opts.overview);
  actNo.textContent = opts.overview ? "Cancel" : "Deny (stop)";
  if (form.hidden) setOpen(true);
  bubble.hidden = true; // room for the card
  actText.textContent = text; // textContent: model text is never run as HTML
  actShownAt = Date.now();
  actYes.disabled = actAll.disabled = true; // visibly off for the first 0.6 s, so it is clear why a click does nothing
  setTimeout(() => {
    actYes.disabled = actAll.disabled = false;
    const firstEnabled = actBox.querySelector("button:not(:disabled):not([hidden])");
    if (firstEnabled && !actBox.hidden) firstEnabled.focus();
  }, 600);
  Mascot.set(art, "listen");
});

function decide(yes) { // true, false or "all"
  if (!actId) return;
  // a stray double-click must not approve the next card; Deny and Cancel always work at once
  if (yes !== false && Date.now() - actShownAt < 600) return;
  window.companion.actDecide(actId, yes);
  actId = null;
  actBox.hidden = true;
  if (yes) thinking("Working");
  Mascot.set(art, "work");
}
document.getElementById("act-yes").addEventListener("click", () => decide(true));
document.getElementById("act-no").addEventListener("click", () => decide(false));
actAll.addEventListener("click", () => decide("all"));

// Control screen mode sends every request here (mascot.js); a web address in it uses Clawd's own browser
async function doIt() {
  if (busy) return;
  const text = input.value.trim();
  if (!text) return;
  touch();
  archive();
  addUser(text);
  input.value = "";
  setBusy(true);
  Mascot.set(art, "work");
  showFiles([]);
  actions.hidden = true;
  thinking("Planning");
  const r = await window.companion.act(text);
  setBusy(false);
  actBox.hidden = true;
  if (r.error) {
    if (!input.value) input.value = text; // easy to retry
    Mascot.set(art, "sad");
    say(r.error, "error");
    setTimeout(() => art.dataset.state === "sad" && rest(), 4000);
    return;
  }
  speak([r.say, r.done.length ? "**Done**\n- " + r.done.join("\n- ") : "Nothing done.",
    r.skipped.length ? "**Skipped**\n- " + r.skipped.join("\n- ") : ""].filter(Boolean).join("\n\n"));
}
