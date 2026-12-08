const mascot = document.getElementById("mascot");
const form = document.getElementById("form");
const input = document.getElementById("input");
const bubble = document.getElementById("bubble");

function setOpen(open) {
  window.companion.setOpen(open);
  form.hidden = !open;
}

function toggle() {
  setOpen(form.hidden);
  if (form.hidden) bubble.hidden = true; // closing also clears filled-in details from the screen
  else input.focus();
}

function say(text) {
  if (form.hidden) setOpen(true);
  bubble.textContent = text; // textContent: a model reply is never run as HTML
  bubble.hidden = false;
}

mascot.addEventListener("click", toggle);
window.companion.onToggle(toggle);
document.addEventListener("keydown", (e) => e.key === "Escape" && !form.hidden && toggle());

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const question = input.value.trim();
  if (!question) return;
  mascot.dataset.state = "thinking";
  say("Thinking…");
  const reply = await window.companion.ask(question);
  mascot.dataset.state = reply.error ? "idle" : "talking";
  if (reply.error) return say(reply.error);
  input.value = "";
  const missing = reply.missing?.length ? `\n\nNot in your details file: ${reply.missing.join(", ")}` : "";
  say(reply.answer + missing);
});
