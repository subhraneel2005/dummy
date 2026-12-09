/**
 * Form-filling smoke test: `npm run build && npx electron scripts/companion-act-smoke.mjs`
 *
 * Runs the real "Do it" path (companion-act.ts) on a local test form, with a hand-written model plan pushed
 * through brain.py's real check_plan + fill code and a fake details store (no real personal data). A stand-in
 * mascot page approves every card except the submit, which it denies. Checks: values landed (text, dropdown,
 * date), the password field was refused, the denied submit did not run, and the cards stopped at the denial.
 */
import { BrowserWindow, app } from "electron";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { join } from "node:path";

app.on("window-all-closed", () => {});
const here = import.meta.dirname;
const FORM = `<!doctype html><title>Test form</title>
<form onsubmit="event.preventDefault(); document.title = 'SUBMITTED'">
  <label>Full name <input id="name"></label>
  <label>Country <select id="country"><option value="">Pick</option><option value="in">India</option><option value="us">USA</option></select></label>
  <label>Date of birth <input id="dob" type="date"></label>
  <label>Password <input id="pw" type="password"></label>
  <button>Submit</button>
</form>`;
const STORE = { "name.full": "Test Person", "address.country": "India", dob: "2001-02-03" }; // fake

const failures = [];
const check = (label, ok, detail = "") => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(label);
};

async function run() {
  const server = createServer((_q, r) => r.end(FORM)).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${server.address().port}/`;

  // stand-in for the mascot page: the real preload, auto-answering cards
  const mascot = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
  await mascot.loadURL("data:text/html," + encodeURIComponent(`<script>
    window.companion.onActCard((id, text, opts) => id && setTimeout(() =>
      window.companion.actDecide(id, opts.overview ? true : !text.includes("Submit")), 20)); // overview: step by step
  </script>`));

  const { act, registerAct } = await import("../dist/companion-act.js");
  const browser = await import("../dist/browser/window.js");
  registerAct(() => mascot);
  let sentToModel = "";
  const request = async (msg) => {
    sentToModel = JSON.stringify(msg);
    const ref = (name) => msg.page.fields.find((f) => f.name.includes(name))?.ref;
    const raw = JSON.stringify({ say: "Filling it in.", actions: [
      { do: "fill", ref: ref("Full name"), value: "{{name.full}}" },
      { do: "fill", ref: ref("Country"), value: "{{address.country}}" },
      { do: "fill", ref: ref("Date of birth"), value: "{{dob}}" },
      { do: "fill", ref: ref("Password"), value: "{{name.full}}" }, // must be refused by the page-side guard
      { do: "click", ref: ref("Submit") },
    ] });
    const py = `import json, sys; sys.path.insert(0, ${JSON.stringify(join(here, "..", "..", "pii"))}); import brain
d = json.load(sys.stdin); print(json.dumps(brain.check_plan(d["raw"], d["store"], d["page"])))`;
    return JSON.parse(execFileSync("python3", ["-I", "-c", py], { input: JSON.stringify({ raw, store: STORE, page: msg.page }) }));
  };

  const r = await act(`fill my details at ${url}`, { request, mascot: () => mascot });
  console.log("result", JSON.stringify({ done: r.done?.length, skipped: r.skipped?.length, error: r.error }));
  const snap = await browser.snapshotPage({ includeOffscreen: true });
  const value = (name) => browser.callRef(snap.nodes.find((n) => n.name.includes(name)).ref, "function () { return this.value }");
  check("text field filled from the store", (await value("Full name")) === "Test Person");
  check("dropdown matched by option text", (await value("Country")) === "in");
  check("date set in code", (await value("Date of birth")) === "2001-02-03");
  check("password field left empty", (await value("Password")) === "");
  check("password refusal reported", r.skipped.some((s) => s.includes("password")), r.skipped.join(" | "));
  check("denied submit did not run", browser.pageInfo().title === "Test form", browser.pageInfo().title);
  check("denial stopped the plan", r.skipped.some((s) => s.includes("not approved")) && r.done.length === 3, JSON.stringify(r));
  check("model saw no stored value", !sentToModel.includes("Test Person") && !sentToModel.includes("2001"));

  // "Approve all" on the first card: the other fills run without cards, the submit still asks (and is denied)
  const all = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
  await all.loadURL("data:text/html," + encodeURIComponent(`<script>window.cards = [];
    window.companion.onActCard((id, text, opts) => id && (window.cards.push(text), setTimeout(() =>
      window.companion.actDecide(id, opts.overview ? "all" : !text.includes("Submit")), 20)));
  </script>`));
  registerAct(() => all);
  await browser.open(url);
  const r2 = await act(`fill my details at ${url}`, { request, mascot: () => all });
  const cards = await all.webContents.executeJavaScript("window.cards");
  check("overview card lists every step with its value", cards[0].includes("1. Fill") && cards[0].includes("Test Person") && cards[0].includes("asks again"), cards[0]);
  check("approve all: no card per fill, the submit still asked", cards.length === 2 && cards[1].includes("Submit"), JSON.stringify(cards));
  check("approve all: fills done, submit not run", r2.done.length === 3 && browser.pageInfo().title === "Test form", JSON.stringify(r2));

  // the screen: plan what is visible, scroll, look again; one "Approve all" covers every pass
  const plans = [
    { say: "Filling what I can see.", more: true, actions: [{ do: "click", x: 400, y: 300, what: "Email" }, { do: "type", text: "{{name.full}}" },
      { do: "scroll", x: 500, y: 600, amount: 5 }] },
    { say: "", more: false, actions: [{ do: "click", x: 400, y: 500, what: "City" }, { do: "type", text: "{{address.country}}" }] },
  ];
  const asked = [];
  const screenRequest = async (msg) => {
    asked.push(msg.done ?? null);
    const raw = JSON.stringify(plans[asked.length - 1] ?? { actions: [] });
    const py = `import json, sys; sys.path.insert(0, ${JSON.stringify(join(here, "..", "..", "pii"))}); import brain
d = json.load(sys.stdin); print(json.dumps(brain.check_plan(d["raw"], d["store"])))`;
    return JSON.parse(execFileSync("python3", ["-I", "-c", py], { input: JSON.stringify({ raw, store: STORE }) }));
  };
  const scr = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
  await scr.loadURL("data:text/html," + encodeURIComponent(`<script>window.cards = [];
    window.companion.onActCard((id, text, opts) => id && (window.cards.push(text), setTimeout(() => window.companion.actDecide(id, opts.overview ? "all" : true), 20)));
  </script>`));
  registerAct(() => scr);
  const { fakeSent, closePageWindow } = await import("../dist/companion-act.js");
  await closePageWindow();
  const r3 = await act("fill all the fields on the screen", { request: screenRequest, mascot: () => scr });
  const scrCards = await scr.webContents.executeJavaScript("window.cards");
  check("screen: two passes, one card", asked.length === 2 && scrCards.length === 1, JSON.stringify({ asked, scrCards }));
  check("screen: the second look knows what is filled", JSON.stringify(asked[1]) === JSON.stringify(["Email"]), JSON.stringify(asked));
  check("screen: clicked, typed and scrolled", JSON.stringify(fakeSent.map((m) => Object.keys(m)[0])) === JSON.stringify(["click", "type", "scroll", "click", "type"]), JSON.stringify(fakeSent));
  check("screen: summary pairs field and value", JSON.stringify(r3.done) === JSON.stringify(["Email: Test Person", "City: India"]), JSON.stringify(r3));
  server.close();
}

app.whenReady().then(async () => {
  try {
    await run();
  } catch (e) {
    check("ran without throwing", false, e.stack);
  }
  console.log(failures.length ? `${failures.length} FAILED` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
