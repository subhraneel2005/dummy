const mascot = document.getElementById("mascot");
const art = document.getElementById("art");
const form = document.getElementById("form");
const input = document.getElementById("input");
const bubble = document.getElementById("bubble");
const filesBox = document.getElementById("files");
const SLEEP_AFTER = 3 * 60 * 1000;

Mascot.mount(art);
let busy = false;
let lastUse = Date.now();
let typing = 0;

function rest() {
  if (!busy) Mascot.set(art, form.hidden ? "idle" : "listen");
}

function touch() {
  lastUse = Date.now();
  if (art.dataset.state === "sleep") {
    rest();
    Mascot.play(art, "hop"); // waking up: a small stretch-jump
  }
}

// notes the answer names, as file icons: drag one into another app, or click to open it
function showFiles(names) {
  filesBox.replaceChildren(...names.map((name, i) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "file";
    chip.draggable = true;
    chip.title = "Drag into another app, or click to open";
    chip.append(Object.assign(document.createElement("span"), { textContent: name }));
    chip.addEventListener("dragstart", (e) => { e.preventDefault(); window.companion.drag(i); });
    chip.addEventListener("click", () => window.companion.showFile(i));
    return chip;
  }));
  filesBox.hidden = !names.length;
}

function setOpen(open) {
  window.companion.setOpen(open);
  form.hidden = !open;
  rest();
}

function toggle() {
  touch();
  setOpen(form.hidden);
  if (form.hidden) bubble.hidden = filesBox.hidden = true; // closing also clears filled-in details from the screen
  else input.focus();
}

function say(text) {
  if (form.hidden) setOpen(true);
  bubble.hidden = false;
  bubble.textContent = text; // textContent: a model reply is never run as HTML
}

// the answer types out over at most ~1.2 s while the mouth moves, then a happy hop
function speak(text) {
  const id = ++typing;
  const step = Math.max(2, Math.ceil(text.length / 70));
  let shown = 0;
  Mascot.set(art, "talk");
  bubble.hidden = false;
  const tick = () => {
    if (id !== typing) return;
    shown = Math.min(text.length, shown + step);
    bubble.textContent = text.slice(0, shown);
    if (shown < text.length) return requestAnimationFrame(tick);
    rest();
    Mascot.play(art, "hop");
  };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) shown = text.length;
  tick();
}

// Petting, after malzinger/clawd-pet (MIT): a double-click is a pet and gets a happy jump;
// 3 pets within 3 s make it annoyed. A single click still opens the input, 250 ms later,
// so a double-click never toggles it.
const PET_WINDOW_MS = 3000;
const PET_SPAM = 3;
let pets = [];
let clickTimer = 0;
mascot.addEventListener("click", (e) => {
  if (e.detail === 0) return toggle(); // Enter/Space on the button: no double-click possible
  if (e.detail === 1) clickTimer = setTimeout(toggle, 250);
});
mascot.addEventListener("dblclick", () => {
  clearTimeout(clickTimer);
  touch();
  const now = Date.now();
  pets = pets.filter((t) => now - t < PET_WINDOW_MS).concat(now);
  if (!busy) Mascot.play(art, pets.length >= PET_SPAM ? "annoyed" : "hop", 900);
});mascot.addEventListener("pointerenter", touch);
window.companion.onToggle(toggle);
window.companion.onLook((dx, dy) => art.dataset.state !== "sleep" && Mascot.look(art, dx, dy));
document.addEventListener("keydown", (e) => {
  touch();
  if (e.key === "Escape" && !form.hidden) toggle();
});

// idle life: a fidget every 25-45 s, sleep after 3 min without use
(function idle() {
  setTimeout(() => {
    if (art.dataset.state === "idle") {
      if (Date.now() - lastUse > SLEEP_AFTER) Mascot.set(art, "sleep");
      else Mascot.play(art, ["look-around", "sway", "hop"][Math.floor(Math.random() * 3)], 1600);
    }
    idle();
  }, 25000 + Math.random() * 20000);
})();

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const question = input.value.trim();
  if (!question || busy) return;
  touch();
  busy = true;
  typing++;
  Mascot.set(art, "think");
  showFiles([]);
  say("Thinking…");
  const reply = await window.companion.ask(question);
  busy = false;
  lastUse = Date.now();
  if (reply.error) {
    Mascot.set(art, "sad");
    say(reply.error);
    setTimeout(() => art.dataset.state === "sad" && rest(), 4000);
    return;
  }
  input.value = "";
  showFiles(reply.files ?? []);
  const missing = reply.missing?.length ? `\n\nNot in your details file: ${reply.missing.join(", ")}` : "";
  speak(reply.answer + missing);
});
