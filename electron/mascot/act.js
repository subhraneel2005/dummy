// "Do it" (after mascot.js, whose globals it uses): plan a form fill or screen action, then one approval card
// per step. The main process decides what runs; this page only answers the card it was shown.
const actBox = document.getElementById("act");
const actText = document.getElementById("act-text");
const doBtn = document.getElementById("do");
let actId = null;
let actShownAt = 0;

const actAll = document.getElementById("act-all");
window.companion.onActCard((id, text, more) => {
  actId = id;
  actBox.hidden = !id;
  if (!id) return;
  actAll.hidden = !(more > 0);
  actAll.textContent = `Approve all (${more + 1})`;
  if (form.hidden) setOpen(true);
  bubble.hidden = true; // room for the card
  actText.textContent = text; // textContent: model text is never run as HTML
  actShownAt = Date.now();
  Mascot.set(art, "listen");
});

function decide(yes) { // true, false or "all"
  if (!actId || Date.now() - actShownAt < 600) return; // a stray double-click must not approve the next card
  window.companion.actDecide(actId, yes);
  actId = null;
  actBox.hidden = true;
  if (yes) thinking("Working");
  Mascot.set(art, "think");
}
document.getElementById("act-yes").addEventListener("click", () => decide(true));
document.getElementById("act-no").addEventListener("click", () => decide(false));
actAll.addEventListener("click", () => decide("all"));

doBtn.addEventListener("click", async () => {
  if (busy) return;
  const text = input.value.trim();
  if (!text) return say("Type what to do first, e.g. “fill the form at https://… with my details” or “click Save”.");
  touch();
  if (!localStorage.getItem("doWarned")) {
    localStorage.setItem("doWarned", "1");
    return say("Heads-up: without a web address, “Do it” sends a screenshot of your whole screen to the model, as it is " +
      "(personal details on screen are not hidden). Every step still waits for your Approve. Click 🖱 Do it again to go ahead.");
  }
  archive();
  addUser(text);
  input.value = "";
  setBusy(true);
  Mascot.set(art, "think");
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
  input.value = "";
  speak([r.say, r.done.length ? "**Done**\n- " + r.done.join("\n- ") : "Nothing done.",
    r.skipped.length ? "**Skipped**\n- " + r.skipped.join("\n- ") : ""].filter(Boolean).join("\n\n"));
});
