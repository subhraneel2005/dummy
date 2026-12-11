// The mascot page: the panel (conversation, input, cards), idle life and reminders. act.js runs after this file
// and uses its globals (busy, setBusy, form, input, bubble, say, thinking, speak, setOpen, rest, touch, showFiles,
// actions, art), so keep those names.
const $ = (id) => document.getElementById(id);
const stage = $("stage");
const panel = $("panel");
const log = $("log");
const empty = $("empty");
const mascot = $("mascot");
const art = $("art");
const form = $("form");
const input = $("input");
const sendBtn = $("send");
const bubble = $("bubble"); // the newest answer; earlier ones move above it
const filesBox = $("files");
const actions = $("actions");
const micBtn = $("mic");
const shotBtn = $("shot");
const shotChip = $("shot-chip");
const speakBtn = $("speak");
const remindBox = $("remind");
const SLEEP_AFTER = 10 * 60 * 1000; // asleep: no walking, no eye-follow, near-zero CPU
const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
let REDUCED = motionQuery.matches;

Mascot.mount(art);

// Battery: GSAP's ticker runs requestAnimationFrame forever once woken. Put it to sleep whenever nothing is
// running or waiting (a delayed tween counts as waiting); creating a tween wakes it again.
// Pixel art needs few frames: 20 fps for moves, 12 for the long loops (working, thinking, talking), which
// is what kept the CPU (and the fan) busy while Claude Code worked for minutes at a time.
const LOOPS = ["work", "think", "talk"];
let onBattery = false; // main process: unplugged and "calmer on battery" is on (set from the prefs below)
function applyFps() {
  if (!window.gsap) return;
  const loop = LOOPS.includes(art.dataset.state);
  const fps = onBattery ? (loop ? 8 : 12) : (loop ? 12 : 20);
  gsap.ticker.fps(fps);
  window.frameGap = 1000 / fps; // frames.js: request frames at this rate only
}
if (window.gsap) {
  gsap.ticker.fps(20);
  new MutationObserver(applyFps).observe(art, { attributes: true, attributeFilter: ["data-state"] });
  gsap.ticker.add(() => {
    if (!gsap.globalTimeline.getChildren(true, true, true).some((t) => !t.paused() && t.progress() < 1)) gsap.ticker.sleep();
  });
}

// the main process polls the cursor only while the mascot is awake
new MutationObserver(() => window.companion.setAsleep(art.dataset.state === "sleep"))
  .observe(art, { attributes: true, attributeFilter: ["data-state"] });

let busy = false;
let lastUse = Date.now();
let lastActive = Date.now(); // the user moving the mouse anywhere on screen (the main process watches the cursor)
let typing = 0;

function setBusy(value) {
  busy = value;
  if (!value && wakeAsked) wakeEnd(); // the spoken request is finished: the listener may hear the name again
  document.body.classList.toggle("busy", value);
  sendBtn.disabled = value;
}

function rest() {
  if (!busy) Mascot.set(art, form.hidden ? "idle" : "listen");
}

function touch() {
  lastUse = Date.now();
  if (art.dataset.state === "sleep") {
    rest();
    if (REDUCED) Mascot.set(art, "idle");
    else Mascot.play(art, "hop"); // waking up: a small stretch-jump
  }
}

// ---------- window size: exactly what is drawn, so the empty corners never block clicks on the desktop ----------
let mascotBox = null; // where the mascot is drawn, for the eyes
let fitQueued = false;
function fitWindow() {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => {
    fitQueued = false;
    window.companion.fit(stage.offsetWidth, stage.offsetHeight, !panel.hidden, !form.hidden);
    mascotBox = art.getBoundingClientRect();
  });
}
new ResizeObserver(fitWindow).observe(stage);
window.companion.onAnchor((h, v, avail) => {
  document.body.dataset.h = h;
  document.body.dataset.v = v;
  if (avail > 0) document.documentElement.style.setProperty("--avail", avail + "px"); // the panel's height limit
  fitWindow();
});

// the panel shows while the input or a card is open; with only a card it is compact (no header or chat)
function syncPanel() {
  const wasOpen = !panel.hidden;
  panel.classList.toggle("compact", form.hidden);
  panel.hidden = form.hidden && remindBox.hidden && $("act").hidden;
  if (wasOpen && panel.hidden) mascot.focus();
  fitWindow();
}
// closing: the whole panel fades out first, then its content goes and the window shrinks
let leaveTimer = 0;
function fadeOut(then) {
  if (REDUCED || panel.hidden) return then();
  panel.classList.add("leaving");
  leaveTimer = setTimeout(() => {
    panel.classList.remove("leaving");
    then();
  }, 130);
}
function cancelFade() {
  clearTimeout(leaveTimer);
  panel.classList.remove("leaving");
}
for (const el of [form, remindBox, $("act")]) new MutationObserver(syncPanel).observe(el, { attributes: true, attributeFilter: ["hidden"] });

// ---------- the conversation (display only, cleared when the panel closes: answers can hold personal details) ----------
function scrollDown() {
  log.scrollTop = log.scrollHeight;
}
function updateEmpty() {
  empty.hidden = Boolean(log.querySelector(".msg:not([hidden])"));
}
// the finished answer moves up into the history; the bubble is reused for the next one
function archive() {
  if (bubble.hidden || !bubble.classList.contains("answer") || !bubble.firstChild) return;
  const old = document.createElement("div");
  old.className = "msg bot old";
  old.append(...bubble.childNodes); // moved, not copied: links keep their click handlers
  log.insertBefore(old, bubble);
  bubble.hidden = true; // the bubble is free again; a notice or the next answer starts in it
  bubble.className = "msg bot";
}
function addUser(text) {
  const el = document.createElement("div");
  el.className = "msg user";
  el.textContent = text;
  log.insertBefore(el, bubble);
  updateEmpty();
}
// the saved conversation (brain.py keeps chats in ~/.local/share/claude-companion/chats)
// "draft": New chat was clicked and nothing sent yet. Reopening the panel then shows an empty chat instead of
// restoring the latest one. "historyEpoch" changes on New or opening a chat, so a history reply that was already
// on its way is dropped.
let draft = false;
let historyEpoch = 0;
async function loadHistory() {
  if (busy || draft || log.querySelector(".msg.user")) return;
  const epoch = historyEpoch;
  const r = await window.companion.history();
  if (r.stale || epoch !== historyEpoch || draft || form.hidden || busy || log.querySelector(".msg.user")) return;
  currentChat = r.chat ?? null;
  renderTurns(r.turns);
  scrollDown();
}

function clearChat() {
  typing++;
  log.querySelectorAll(".msg:not(#bubble)").forEach((el) => el.remove());
  bubble.replaceChildren();
  bubble.hidden = filesBox.hidden = actions.hidden = true;
  updateEmpty();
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
  form.hidden = !open;
  rest();
}

function toggle() {
  touch();
  if (form.hidden || panel.classList.contains("leaving")) {
    cancelFade();
    cancelClimb(); // the window snaps back down to the floor: no look-around or climb-down after that
    setOpen(true);
    input.focus();
    scrollDown();
    loadHistory();
  } else {
    const onlyForm = remindBox.hidden && $("act").hidden;
    const close = () => {
      setOpen(false);
      if (!chatsBox.hidden) showChats(false);
      clearChat(); // off the screen; the chat itself stays on disk and comes back when the panel opens
    };
    onlyForm ? fadeOut(close) : close();
  }
}

// a short line in the bubble: kind is "status" (muted) or "error"
function say(text, kind = "status") {
  if (form.hidden) setOpen(true);
  archive(); // a finished answer is kept in the history, not overwritten by a notice
  typing++;
  bubble.hidden = false;
  bubble.className = "msg bot " + kind;
  bubble.textContent = text; // textContent: model text is never run as HTML
  updateEmpty();
  scrollDown();
}

// three bouncing dots (and an optional word) while the model works
function thinking(label = "") {
  say("");
  const dots = document.createElement("span");
  dots.className = "dots";
  dots.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
  bubble.append(dots);
  if (label) bubble.append(" " + label);
}

// an answer: Markdown, fading in block by block while the mouth moves, then a happy hop
function speak(text) {
  if (form.hidden) setOpen(true);
  const id = ++typing;
  bubble.hidden = false;
  bubble.className = "msg bot answer";
  bubble.replaceChildren(Md.render(text));
  bubble.firstChild.classList.toggle("reveal", !REDUCED);
  updateEmpty();
  // short answers: show everything (buttons too); long ones: start reading at the top of the answer
  log.scrollTop = log.scrollHeight - bubble.offsetTop <= log.clientHeight ? log.scrollHeight : bubble.offsetTop - 8;
  Mascot.set(art, "talk");
  setTimeout(() => {
    if (id !== typing) return;
    rest();
    if (!REDUCED) Mascot.play(art, "hop");
  }, REDUCED ? 0 : Math.min(2600, 500 + text.length * 6));
}

// Petting, after malzinger/clawd-pet (MIT): a double-click is a pet and gets a happy jump;
// 3 pets within 3 s make it annoyed. A single click still opens the input, 250 ms later,
// so a double-click never toggles it.
const PET_WINDOW_MS = 3000;
const PET_SPAM = 3;
let pets = [];
let clickTimer = 0;
mascot.addEventListener("click", (e) => {
  if (Date.now() < suppressClick) return;
  if (e.detail === 0) return toggle(); // Enter/Space on the button: no double-click possible
  if (e.detail === 1) clickTimer = setTimeout(toggle, 250);
});
// five pixel hearts float up and fade (clawd-pet's petting), drawn by CSS, removed after their 1.2 s
function hearts() {
  if (REDUCED) return;
  const box = $("hearts");
  for (let i = 0; i < 5; i++) {
    const h = document.createElement("span");
    h.className = "heart";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 7 6");
    svg.setAttribute("shape-rendering", "crispEdges");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M1 0h2v1h1V0h2v1h1v2H6v1H5v1H4v1H3V5H2V4H1V3H0V1h1z");
    svg.append(path);
    h.append(svg);
    h.style.left = 12 + i * 16 + Math.random() * 6 + "%";
    h.style.setProperty("--dx", (Math.random() * 24 - 12).toFixed(0) + "px");
    h.style.animationDelay = i * 90 + "ms";
    box.append(h);
    setTimeout(() => h.remove(), 1400 + i * 90);
  }
}
function pet() {
  touch();
  const now = Date.now();
  pets = pets.filter((t) => now - t < PET_WINDOW_MS).concat(now);
  const annoyed = pets.length >= PET_SPAM;
  if (!annoyed) hearts();
  const state = art.dataset.state;
  if (busy) return;
  if (REDUCED) { // a still pose, then back to the one it was in
    const pose = annoyed ? "annoyed" : "celebrate";
    Mascot.set(art, pose);
    setTimeout(() => art.dataset.state === pose && Mascot.set(art, state === "sleep" ? "idle" : state), 1350);
    return;
  }
  Mascot.play(art, annoyed ? "annoyed" : "double-jump", 1300);
  // back to the pose it was in (at the laptop, listening...) once the reaction is over
  setTimeout(() => art.dataset.state === state && state !== "idle" && Mascot.set(art, state), 1350);
}
mascot.addEventListener("dblclick", () => {
  clearTimeout(clickTimer);
  if (Date.now() < suppressClick) return;
  pet();
});
// stroking: moving the pointer back and forth over Clawd (4 turns within 1.2 s) is petting too
let stroke = { dir: 0, x: 0, turns: [] , until: 0 };
mascot.addEventListener("pointermove", (e) => {
  if (e.buttons) return; // a held button is a drag, not a stroke
  const dx = e.clientX - stroke.x;
  if (Math.abs(dx) < 6) return;
  const dir = Math.sign(dx);
  stroke.x = e.clientX;
  if (dir === stroke.dir) return;
  stroke.dir = dir;
  const now = Date.now();
  stroke.turns = stroke.turns.filter((t) => now - t < 1200).concat(now);
  if (stroke.turns.length >= 4 && now > stroke.until) {
    stroke = { dir: 0, x: e.clientX, turns: [], until: now + 1500 };
    pet();
  }
});
mascot.addEventListener("pointerenter", touch);
// commands from the keyboard shortcuts and the tray
window.companion.onCommand((cmd) => {
  if (cmd === "toggle") return toggle();
  if (form.hidden) toggle();
  if (cmd === "speak") micBtn.click();
  if (cmd === "screenshot") shotBtn.click();
  if (cmd === "wake") startHandsFree();
});

// ---------- hands-free: the name was heard (the listener runs on this computer; no audio left it) ----------
// Say the name, wait for the ear, then speak. The recording stops by itself when you stop talking, what was heard is
// shown for 3 seconds (Escape cancels) and then asked or acted on like any spoken request.
let wakeFlow = false; // this request came from the name: the listener stays paused until it is over
let wakeAsked = false;
let wakeCountdown = null;
function wakeEnd() {
  wakeAsked = false;
  if (!wakeFlow) return;
  wakeFlow = false;
  window.companion.listenResume();
}
function startHandsFree() {
  if (wakeFlow || busy || recorder || micStarting) return window.companion.listenResume();
  wakeFlow = true;
  if (form.hidden) toggle();
  handsFree = true;
  micBtn.click(); // every way the recording can fail to start ends the flow itself (wakeEnd in the handler)
}
let handsFree = false; // read by the microphone button for the one recording the name started
// the recording ends after ~1.2 s of quiet once speech was heard; nothing heard in 6 s (or 15 s in all) ends it too
function watchSilence(stream, stop) {
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Uint8Array(analyser.fftSize);
  const state = { heard: false, close() { clearInterval(timer); ctx.close().catch(() => {}); } };
  let quiet = 0, t = 0, floor = 1;
  const timer = setInterval(() => {
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) { const d = (v - 128) / 128; sum += d * d; }
    t += 100;
    const level = Math.sqrt(sum / buf.length);
    if (t <= 500) floor = Math.min(floor, level); // the first half second sets the room's own noise
    if (t > 500 && level > Math.max(0.012, floor * 2.5)) { state.heard = true; quiet = 0; } else quiet += 100;
    if ((state.heard && quiet >= 1200) || (!state.heard && t >= 6000) || t >= 15000) { clearInterval(timer); stop(); }
  }, 100);
  return state;
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !wakeCountdown) return;
  clearTimeout(wakeCountdown);
  wakeCountdown = null;
  input.value = "";
  say("Cancelled.");
  rest();
  wakeEnd();
});
window.companion.onNotice((text) => say(text, "error"));
window.companion.onNewChat(() => {
  if (busy) return;
  draft = true;
  historyEpoch++;
  currentChat = null;
  clearChat();
});

// control-screen mode: while on, Enter acts on the screen (like Do it), with a fresh screenshot each time
let prefs = { activity: "normal", climb: true, screen: false };
const controlBtn = $("control");
window.companion.onPrefs((p) => {
  prefs = { ...prefs, ...p };
  if ("battery" in p && p.battery !== onBattery) { onBattery = Boolean(p.battery); applyFps(); }
  controlBtn.setAttribute("aria-pressed", String(prefs.screen));
  input.placeholder = prefs.screen ? "Tell me what to do on your screen…" : "Ask anything…";
});
let controlBusy = false; // GNOME's dialog can take a while: a second click must not start a second request
controlBtn.addEventListener("click", async () => {
  if (busy || controlBusy) return;
  if (!prefs.screen && !localStorage.getItem("doWarned")) {
    localStorage.setItem("doWarned", "1");
    return say("Heads-up: in control mode every request sends a screenshot of your whole screen to the model, as it is " +
      "(personal details on screen are not hidden). You still see the whole plan first. Click Control again to turn it on.");
  }
  controlBusy = true;
  controlBtn.disabled = true;
  say(prefs.screen ? "Turning control mode off…" : "GNOME will ask you to allow remote control: turn on “Allow remote interaction” and click Share.");
  try {
    const onNow = await window.companion.screenMode(!prefs.screen);
    say(onNow ? "Control mode is on: tell me what to do on the screen." : "Control mode is off.");
  } finally {
    controlBusy = false;
    controlBtn.disabled = false;
  }
});

// drag Clawd itself to move it (a press that moves more than 4 px is a drag, not a click)
let drag = null;
mascot.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  drag = { x: e.screenX, y: e.screenY, moving: false, id: e.pointerId };
});
mascot.addEventListener("pointermove", (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.screenX - drag.x, dy = e.screenY - drag.y;
  if (!drag.moving && Math.hypot(dx, dy) < 5) return;
  if (!drag.moving) {
    drag.moving = true;
    mascot.setPointerCapture(e.pointerId); // the release still arrives here wherever the pointer is
    mascot.classList.add("dragging");
    touch();
    window.companion.dragStart();
  }
});
const endDrag = (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  if (drag.moving) {
    window.companion.dragEnd();
    mascot.classList.remove("dragging");
    suppressClick = Date.now() + 300; // the release that ends a drag is not a click
    if (!busy && free() && !REDUCED) Mascot.play(art, "hop");
  }
  drag = null;
};
let suppressClick = 0;
mascot.addEventListener("pointerup", endDrag);
mascot.addEventListener("pointercancel", endDrag);
window.companion.onLook((x, y) => {
  lastActive = Date.now();
  if (art.dataset.state === "sleep" && !busy) { // you are back: wake up with a stretch
    Mascot.set(art, "idle");
    if (!REDUCED) Mascot.play(art, "stretch", 1300);
    return;
  }
  if (!mascotBox) return;
  const clamp = (v) => Math.round(Math.max(-1, Math.min(1, v)) * 5) / 5;
  Mascot.look(art, clamp((x - mascotBox.left - mascotBox.width / 2) / 400), clamp((y - mascotBox.top - mascotBox.height / 2) / 400));
});
$("close").addEventListener("click", () => !form.hidden && toggle());
// ---------- previous chats: open one, star it (never deleted), or delete it ----------
const chatsBox = $("chats");
const chatList = $("chat-list");
const chatsBtn = $("chats-btn");
let currentChat = null;
function showChats(show) {
  chatsBox.hidden = !show;
  log.hidden = show;
  chatsBtn.setAttribute("aria-pressed", String(show));
  if (show) listChats();
  else scrollDown();
}
const ago = (t) => {
  const d = (Date.now() / 1000 - t) / 86400;
  return d < 1 ? new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d < 7 ? new Date(t * 1000).toLocaleDateString([], { weekday: "short" }) : new Date(t * 1000).toLocaleDateString();
};
async function listChats() {
  const r = await window.companion.chats();
  const chats = r.chats ?? [];
  chatList.replaceChildren(...chats.map((c) => {
    const row = document.createElement("div");
    row.className = "chat-row" + (c.id === currentChat ? " current" : "");
    row.setAttribute("role", "listitem");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "chat-open";
    open.append(Object.assign(document.createElement("b"), { textContent: c.title }), // textContent: never HTML
      Object.assign(document.createElement("span"), { textContent: `${ago(c.updated)} · ${c.turns} message${c.turns > 1 ? "s" : ""}` }));
    open.addEventListener("click", () => openChat(c.id));
    const star = document.createElement("button");
    star.type = "button";
    star.className = "icon star" + (c.starred ? " on" : "");
    star.textContent = c.starred ? "★" : "☆";
    star.title = c.starred ? "Starred: kept forever (click to unstar)" : "Star: keep this chat forever";
    star.setAttribute("aria-label", c.starred ? "Unstar this chat" : "Star this chat");
    star.addEventListener("click", () => {
      c.starred = !c.starred;
      window.companion.starChat(c.id, c.starred);
      star.textContent = c.starred ? "★" : "☆";
      star.setAttribute("aria-label", c.starred ? "Unstar this chat" : "Star this chat");
      star.classList.toggle("on", c.starred);
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon";
    del.textContent = "🗑";
    del.title = "Delete this chat (click twice)";
    del.setAttribute("aria-label", "Delete this chat");
    del.addEventListener("click", async () => {
      if (!del.classList.contains("armed")) { // a second click within 3 s confirms
        del.classList.add("armed");
        del.textContent = "Delete?";
        del.setAttribute("aria-label", "Confirm delete this chat");
        return setTimeout(() => { del.classList.remove("armed"); del.textContent = "🗑"; del.setAttribute("aria-label", "Delete this chat"); }, 3000);
      }
      const r = await window.companion.deleteChat(c.id);
      if (!r.ok) { // the file could not be removed: keep the row, say so
        del.classList.remove("armed");
        del.textContent = "Failed";
        del.setAttribute("aria-label", "Delete failed; try again");
        return setTimeout(() => { del.textContent = "🗑"; del.setAttribute("aria-label", "Delete this chat"); }, 2500);
      }
      if (c.id === currentChat) { currentChat = null; draft = true; historyEpoch++; clearChat(); }
      row.remove();
      if (!chatList.children.length) chatList.append(Object.assign(document.createElement("div"), { className: "chat-empty", textContent: "No saved chats." }));
    });
    row.append(open, star, del);
    return row;
  }));
  if (!chats.length) chatList.append(Object.assign(document.createElement("div"), { className: "chat-empty", textContent: "No saved chats yet." }));
}
function renderTurns(turns) {
  for (const t of turns ?? []) {
    addUser(t.q);
    const old = document.createElement("div");
    old.className = "msg bot old";
    old.append(Md.render(t.a));
    log.insertBefore(old, bubble);
  }
  updateEmpty();
}
async function openChat(id) {
  if (busy) return;
  historyEpoch++;
  const epoch = historyEpoch;
  const r = await window.companion.openChat(id);
  if (r.stale || epoch !== historyEpoch) return;
  if (r.missing) { // deleted since the list was drawn: say so and redraw; never show another chat in its place
    await listChats();
    chatList.prepend(Object.assign(document.createElement("div"), { className: "chat-empty", textContent: "That chat no longer exists." }));
    return;
  }
  clearChat();
  draft = false;
  currentChat = r.chat ?? id;
  renderTurns(r.turns);
  showChats(false);
  input.focus();
}
chatsBtn.addEventListener("click", () => !busy && showChats(chatsBox.hidden));

$("new").addEventListener("click", () => {
  if (busy) return;
  window.companion.newChat();
  draft = true;
  historyEpoch++;
  currentChat = null;
  showChats(false);
  clearChat();
  input.focus();
});
document.addEventListener("keydown", (e) => {
  touch();
  if (e.key === "Escape") {
    const actBox = $("act");
    if (!actBox.hidden) { e.preventDefault(); $("act-no").click(); }
    else if (!panel.hidden) {
      e.preventDefault();
      if (!form.hidden) toggle();
      else if (!remindBox.hidden) closeRemind(false);
      else { setOpen(false); mascot.focus(); }
    }
  }
});
// Enter sends, Shift+Enter makes a new line
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    form.requestSubmit();
  }
});

// Claude Code (only when "React to Claude Code" is on): a turn finished -> confetti; Claude is waiting for you
// (a question, a permission prompt) -> waves until something happens. While Claude works, Clawd just lives its life:
// no endless loop for minutes on end (that was the fan).
let waveTimer = 0;
window.companion.onClaude((mood) => {
  clearInterval(waveTimer);
  if (art.dataset.state === "sleep") { Mascot.set(art, "idle"); }
  const ok = () => !busy && form.hidden && art.dataset.state === "idle" && Date.now() >= walkingUntil;
  if (mood === "done" && ok() && !REDUCED) Mascot.play(art, "celebrate", 1300);
  if (mood === "ask") {
    if (REDUCED) return;
    let n = 0;
    const call = () => (++n > 6 ? clearInterval(waveTimer) : ok() && Mascot.play(art, "wave", 1300));
    call();
    waveTimer = setInterval(call, 15000); // a wave every 15 s, at most 6, until Claude moves on
  }
});

// idle life: every 10-20 s while you are using the laptop, every 25-45 s when you are away. A stroll along the
// screen (at an edge it may climb the wall), or a move in place. Asleep after 10 minutes without you; moving the
// mouse wakes it.
const pick = (list) => list[Math.floor(Math.random() * list.length)];
// time pass and sports (the Sprout fallback art ignores moves it does not have)
const MOVES = ["look-around", "sway", "hop", "juggle", "stretch", "sweep", "conduct", "read", "dribble", "jump-rope",
  "kick", "pushups", "juggle", "dribble"];
const free = () => !busy && panel.hidden && art.dataset.state === "idle";
let walkingUntil = 0;
let climbTimers = [];
let idleTimer = 0;
function cancelClimb() {
  climbTimers.forEach(clearTimeout);
  climbTimers = [];
  art.classList.remove("climb-left", "climb-right");
}
async function stroll() {
  if (REDUCED) return false;
  const walk = await window.companion.stroll(); // null when walking is off or there is no room
  if (REDUCED || !walk || !free()) return false;
  walkingUntil = Date.now() + walk.ms;
  if (walk.climb) { // up the screen edge, a look around up there, and back down
    art.classList.add("climb-" + walk.climb);
    Mascot.play(art, "climb-up", walk.up);
    // kept, so opening the panel can cancel them (the window is put back on the floor then)
    climbTimers = [
      setTimeout(() => Mascot.play(art, "look-around", walk.hang), walk.up),
      setTimeout(() => Mascot.play(art, "climb-down", walk.down), walk.up + walk.hang),
      setTimeout(() => art.classList.remove("climb-" + walk.climb), walk.ms),
    ];
    return true;
  }
  Mascot.play(art, "walk-" + walk.dir, walk.ms);
  if (walk.edge) setTimeout(() => free() && Mascot.play(art, pick(["juggle", "stretch", "celebrate", "look-around", "sweep"]), 2600), walk.ms + 300);
  return true;
}
const GAP = { calm: [45000, 75000], normal: [6000, 12000], lively: [3000, 6000] }; // while you use the laptop
function idle() { // under reduced motion it still runs: the mascot must fall asleep (CPU), it just never plays or walks
  const active = Date.now() - lastActive < 60000;
  const [lo, hi] = active ? GAP[prefs.activity] ?? GAP.normal : [30000, 50000];
  idleTimer = setTimeout(async () => {
    if (free() && Date.now() >= walkingUntil) {
      if (Date.now() - Math.max(lastUse, lastActive) > SLEEP_AFTER) Mascot.set(art, "sleep");
      else if (!REDUCED) {
        const strolled = Math.random() < 0.4 && (await stroll());
        if (!REDUCED && !strolled) Mascot.play(art, pick(MOVES), 2600);
      }
    }
    idle();
  }, lo + Math.random() * (hi - lo));
}
idle();
const motionChanged = (event) => {
  REDUCED = event.matches;
  if (REDUCED) {
    clearInterval(waveTimer);
    cancelClimb();
    walkingUntil = 0;
  }
};
if (motionQuery.addEventListener) motionQuery.addEventListener("change", motionChanged);
else motionQuery.addListener(motionChanged);

// ---------- reminders: Clawd waves to call you, then shows a small card ----------
window.companion.onRemind((kind) => {
  if (kind !== "water" || !remindBox.hidden) return;
  touch();
  $("remind-text").textContent = pick([
    "Time for a glass of water 💧", "Hydration check! Drink some water.", "Water break: a few sips?"]);
  remindBox.hidden = false;
  if (!busy && !REDUCED) Mascot.play(art, "wave", 1200);
});
function closeRemind(later) {
  window.companion.reminded(later);
  const close = () => (remindBox.hidden = true);
  form.hidden && $("act").hidden ? fadeOut(close) : close();
}
$("remind-done").addEventListener("click", () => {
  closeRemind(false);
  if (busy) return;
  if (!REDUCED) {
    Mascot.play(art, "drink", 2400);
    setTimeout(() => free() && Mascot.play(art, "celebrate", 1200), 2500); // confetti for drinking up
  }
});
$("remind-later").addEventListener("click", () => closeRemind(true));

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const question = input.value.trim();
  if (!question || busy) return;
  if (!chatsBox.hidden) showChats(false);
  if (prefs.screen) return doIt(); // control mode: every request acts on the screen (act.js)
  touch();
  archive();
  addUser(question);
  input.value = "";
  setBusy(true);
  Mascot.set(art, "work"); // Clawd at its laptop while it works on your request
  showFiles([]);
  actions.hidden = true;
  thinking();
  const reply = await window.companion.ask(question);
  if (reply.shotUsed) shotChip.hidden = true; // only once main has taken it: a rejected question keeps its attachment visible
  setBusy(false);
  lastUse = Date.now();
  if (reply.error) {
    if (!input.value) input.value = question; // easy to retry
    Mascot.set(art, "sad");
    say(reply.error, "error");
    setTimeout(() => art.dataset.state === "sad" && rest(), 4000);
    return;
  }
  currentChat = reply.chat ?? currentChat;
  draft = false; // a chat exists now
  const missing = reply.missing?.length ? `\n\n*Not in your details file: ${reply.missing.join(", ")}*` : "";
  showFiles(reply.files ?? []);
  actions.hidden = false;
  speakBtn.textContent = "Read aloud";
  speak((reply.answer || "(no answer)") + missing);
});

// ---------- copy and read aloud (local speech-dispatcher: nothing leaves the laptop) ----------
$("copy").addEventListener("click", (e) => {
  window.companion.copy();
  e.currentTarget.textContent = "Copied ✓";
  setTimeout(() => ($("copy").textContent = "Copy"), 1200);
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
    say("Heads-up: a screenshot is sent to the model as it is. Personal details on screen are not hidden. Click Screen again to go ahead.");
    return;
  }
  const r = await window.companion.screenshot();
  if (r.error) return say(r.error, "error");
  shotChip.hidden = false;
  input.focus();
});
$("shot-x").addEventListener("click", () => {
  window.companion.clearShot();
  shotChip.hidden = true;
});

// ---------- voice: record, Gemini writes it down, then it is asked like a typed question ----------
let recorder = null;
let micStarting = false; // reserved before the microphone is asked for: a second click cannot start a second recorder
micBtn.addEventListener("click", async () => {
  if (micStarting || (busy && !recorder)) return;
  touch();
  if (recorder) return recorder.stop();
  micStarting = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    micStarting = false;
    say("No microphone available (or access was refused).", "error");
    return wakeEnd();
  }
  const chunks = [];
  const hands = handsFree;
  handsFree = false;
  let rec, quietWatch = null;
  try {
    rec = new MediaRecorder(stream);
  } catch {
    stream.getTracks().forEach((t) => t.stop()); // never leave an acquired microphone open
    micStarting = false;
    say("Could not start recording.", "error");
    return wakeEnd();
  }
  recorder = rec;
  micStarting = false;
  const stopTimer = setTimeout(() => rec.state !== "inactive" && rec.stop(), 60000); // at most a minute: this recorder's own
  if (hands) quietWatch = watchSilence(stream, () => rec.state !== "inactive" && rec.stop());
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.onstop = async () => {
    clearTimeout(stopTimer);
    const spoke = !quietWatch || quietWatch.heard; // a hands-free recording in which nobody spoke is not sent anywhere
    quietWatch?.close();
    stream.getTracks().forEach((t) => t.stop());
    if (recorder === rec) recorder = null;
    micBtn.classList.remove("live");
    micBtn.querySelector("span").textContent = "Speak";
    if (!spoke) { // the name was heard but nothing followed
      rest();
      say("I didn't hear a request.");
      return wakeEnd();
    }
    const draftBefore = input.value; // the composer stays editable while the recording is written down
    setBusy(true);
    Mascot.set(art, "think");
    thinking("Listening back");
    let r;
    try {
      r = await window.companion.transcribe(await toWav16k(new Blob(chunks)));
    } catch {
      r = { error: "Could not read the recording." };
    }
    setBusy(false);
    rest();
    if (r.error) { say(r.error, "error"); return wakeEnd(); }
    const heard = r.text?.trim();
    if (!heard) { say("I didn't hear anything."); return wakeEnd(); }
    if (input.value !== draftBefore) { // the user typed meanwhile: never replace or send their draft
      say(`I heard: “${heard}”\n\nYour typed text was left as it is.`);
      return wakeEnd();
    }
    input.value = heard;
    if (hands) { // a request started by voice alone: a short pause to cancel before it is asked or acted on
      say(`Heard: “${heard}”\nDoing it in 3 seconds. Press Escape to cancel.`);
      wakeCountdown = setTimeout(() => {
        wakeCountdown = null;
        wakeAsked = true; // setBusy(false) after the answer ends the flow
        form.requestSubmit();
        if (!busy) wakeEnd(); // nothing started (an empty or refused request)
      }, 3000);
      return;
    }
    form.requestSubmit();
  };
  try {
    rec.start();
  } catch {
    clearTimeout(stopTimer); // nothing recorded: put everything back and let the microphone go
    stream.getTracks().forEach((t) => t.stop());
    if (recorder === rec) recorder = null;
    say("Could not start recording.", "error");
    return wakeEnd();
  }
  micBtn.classList.add("live");
  micBtn.querySelector("span").textContent = "Stop";
  Mascot.set(art, "listen");
  say(hands ? "Yes? I'm listening…" : "Listening… click Stop when done.");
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
