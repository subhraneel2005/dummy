const mascot = document.getElementById("mascot");
const art = document.getElementById("art");
const form = document.getElementById("form");
const input = document.getElementById("input");
const bubble = document.getElementById("bubble");
const filesBox = document.getElementById("files");
const actions = document.getElementById("actions");
const micBtn = document.getElementById("mic");
const shotBtn = document.getElementById("shot");
const shotChip = document.getElementById("shot-chip");
const speakBtn = document.getElementById("speak");
const SLEEP_AFTER = 3 * 60 * 1000;

Mascot.mount(art);

// Battery: GSAP's ticker runs requestAnimationFrame forever once woken. Put it to sleep whenever nothing is
// running or waiting (a delayed tween counts as waiting); creating a tween wakes it again.
if (window.gsap) {
  gsap.ticker.add(() => {
    if (!gsap.globalTimeline.getChildren(true, true, true).some((t) => !t.paused() && t.progress() < 1)) gsap.ticker.sleep();
  });
}

// the main process polls the cursor only while the mascot is awake
new MutationObserver(() => window.companion.setAsleep(art.dataset.state === "sleep"))
  .observe(art, { attributes: true, attributeFilter: ["data-state"] });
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
  if (form.hidden) bubble.hidden = filesBox.hidden = actions.hidden = true; // closing also clears filled-in details from the screen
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

// Claude Code activity (only when "React to Claude Code" is on): reading -> looks around, editing -> busy
// hands, working -> thinking, turn finished -> a hop. Ignored while the companion is answering or listening.
let claudeTimer = 0;
window.companion.onClaude((mood) => {
  if (busy || !form.hidden || art.dataset.state === "sleep") return;
  clearTimeout(claudeTimer);
  if (mood === "read") {
    Mascot.set(art, "idle");
    Mascot.play(art, "look-around", 1600);
  } else if (mood === "type") Mascot.set(art, "talk");
  else if (mood === "think") Mascot.set(art, "think");
  else {
    rest();
    Mascot.play(art, "hop");
  }
  claudeTimer = setTimeout(() => !busy && form.hidden && rest(), 6000); // quiet for 6 s: back to idle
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
  actions.hidden = true;
  shotChip.hidden = true; // the screenshot goes with this question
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
  actions.hidden = false;
  speakBtn.textContent = "Read aloud";
});

// ---------- copy and read aloud (local speech-dispatcher: nothing leaves the laptop) ----------
document.getElementById("copy").addEventListener("click", (e) => {
  window.companion.copy();
  e.currentTarget.textContent = "Copied";
  setTimeout(() => (document.getElementById("copy").textContent = "Copy"), 1200);
});
speakBtn.addEventListener("click", async () => {
  speakBtn.textContent = (await window.companion.speak()) ? "Stop" : "Read aloud";
});
window.companion.onSpeaking((on) => !on && (speakBtn.textContent = "Read aloud"));

// ---------- screenshot: GNOME's picker; the image goes with the next question ----------
shotBtn.addEventListener("click", async () => {
  if (busy) return;
  touch();
  if (!localStorage.getItem("shotWarned")) {
    localStorage.setItem("shotWarned", "1");
    say("Heads-up: a screenshot is sent to the model as it is. Personal details on screen are not hidden. Click 📷 again to go ahead.");
    return;
  }
  const r = await window.companion.screenshot();
  if (r.error) return say(r.error);
  shotChip.hidden = false;
  input.focus();
});
document.getElementById("shot-x").addEventListener("click", () => {
  window.companion.clearShot();
  shotChip.hidden = true;
});

// ---------- voice: record, Gemini writes it down, then it is asked like a typed question ----------
let recorder = null;
micBtn.addEventListener("click", async () => {
  if (busy) return;
  touch();
  if (recorder) return recorder.stop();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return say("No microphone available (or access was refused).");
  }
  const chunks = [];
  recorder = new MediaRecorder(stream);
  const stopTimer = setTimeout(() => recorder?.stop(), 60000); // at most a minute
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.onstop = async () => {
    clearTimeout(stopTimer);
    stream.getTracks().forEach((t) => t.stop());
    recorder = null;
    micBtn.classList.remove("live");
    micBtn.textContent = "🎤 Speak";
    busy = true;
    Mascot.set(art, "think");
    say("Listening back…");
    let r;
    try {
      r = await window.companion.transcribe(await toWav16k(new Blob(chunks)));
    } catch {
      r = { error: "Could not read the recording." };
    }
    busy = false;
    rest();
    if (r.error) return say(r.error);
    if (!r.text?.trim()) return say("I didn't hear anything.");
    input.value = r.text.trim();
    form.requestSubmit();
  };
  recorder.start();
  micBtn.classList.add("live");
  micBtn.textContent = "■ Stop";
  Mascot.set(art, "listen");
  say("Listening… click Stop when done.");
});

// 16 kHz mono 16-bit WAV (Gemini does not take Chromium's WebM); after dummy's renderer/lib/wav.ts
async function toWav16k(blob) {
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const src = decoded.getChannelData(0);
    const ratio = decoded.sampleRate / 16000;
    const n = Math.ceil(src.length / ratio);
    const view = new DataView(new ArrayBuffer(44 + n * 2));
    const str = (o, t) => [...t].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
    str(0, "RIFF"); view.setUint32(4, 36 + n * 2, true); str(8, "WAVE"); str(12, "fmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true);
    view.setUint16(34, 16, true); str(36, "data"); view.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const pos = i * ratio, k = Math.floor(pos), f = pos - k;
      const a = src[k] ?? 0, b = src[Math.min(k + 1, src.length - 1)] ?? a;
      const v = Math.max(-1, Math.min(1, a + (b - a) * f));
      view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    }
    return view.buffer;
  } finally {
    ctx.close();
  }
}
