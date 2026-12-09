// Checks mascot/md.js, the Markdown renderer for answers: structure, and that model text never becomes markup.
// Run: npm run test:md
import { app, BrowserWindow } from "electron";
import { join } from "node:path";

const cases = {
  table: "Intro line\n| Name | Lang |\n|---|:--:|\n| **a** | `py` |\n| b | js |\n\nafter",
  list: "- one\n  wrapped\n- two\n\n1. x\n2) y",
  inline: "a **b *c* d** e_f_g snake_case_word * not italic",
  xss: "<script>alert(1)</script> <img src=x onerror=alert(1)> [x](javascript:alert(1)) [ok](https://a.b/c)",
  code: "```\n**not bold**\n```",
};
const checks = [
  ["table with paragraphs around it", (o) => /<p[^>]*>Intro line<\/p><div class="table"/.test(o.table) && o.table.includes("<th>Name</th>") && o.table.includes("<td><strong>a</strong></td>") && /<p[^>]*>after<\/p>$/.test(o.table)],
  ["bullet list, wrapped item, then a separate numbered list", (o) => /<ul[^>]*><li>one wrapped<\/li><li>two<\/li><\/ul><ol[^>]*><li>x<\/li><li>y<\/li><\/ol>/.test(o.list)],
  ["nested bold/italic; snake_case left alone", (o) => o.inline.includes("<strong>b <em>c</em> d</strong>") && o.inline.includes("snake_case_word") && !o.inline.includes("<em>f</em>")],
  ["raw HTML stays text; only https links become links", (o) => !/<(script|img)/.test(o.xss) && !o.xss.includes("href") && !/<a[^>]*>x<\/a>/.test(o.xss) && o.xss.includes('title="https://a.b/c"')],
  ["code block is literal", (o) => o.code.includes("**not bold**") && !o.code.includes("<strong>")],
];

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  await win.loadFile(join(import.meta.dirname, "..", "mascot", "sheet.html")).catch(() => {});
  const src = (await import("node:fs")).readFileSync(join(import.meta.dirname, "..", "mascot", "md.js"), "utf8");
  const out = await win.webContents.executeJavaScript(`${src}; (${(cs) => Object.fromEntries(Object.entries(cs).map(([k, v]) => [k, Md.render(v).innerHTML]))})(${JSON.stringify(cases)})`);
  let failed = 0;
  for (const [name, ok] of checks) {
    const pass = ok(out);
    failed += pass ? 0 : 1;
    console.log(`  ${pass ? "ok  " : "FAIL"} ${name}`);
  }
  console.log(failed ? `${failed} failed` : "all ok");
  app.exit(failed ? 1 : 0);
});
