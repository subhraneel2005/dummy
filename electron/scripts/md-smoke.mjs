// Checks mascot/md.js, the Markdown renderer for answers: structure, and that model text never becomes markup.
// Run: npm run test:md
import { app, BrowserWindow } from "electron";
import { join } from "node:path";

setTimeout(() => { console.log("  FAIL timeout (renderer hang?)"); app.exit(1); }, 20000);

const cases = {
  table: "Intro line\n| Name | Lang |\n|---|:--:|\n| **a** | `py` |\n| b | js |\n\nafter",
  list: "- one\n  wrapped\n- two\n\n1. x\n2) y",
  inline: "a **b *c* d** e_f_g snake_case_word * not italic",
  xss: "<script>alert(1)</script> <img src=x onerror=alert(1)> [x](javascript:alert(1)) [ok](https://a.b/c) [http](http://example.com)",
  code: "```\n**not bold**\n```",
  sep: "- First\u2028second",
  ol3: "3. Check\n4. Next",
  ol1: "1. One",
  fence: "````\n```\nx\n````\nafter\n\n~~~\ny\n```\n~~~\nend",
};
const checks = [
  ["table with paragraphs around it", (o) => /<p[^>]*>Intro line<\/p><div class="table"/.test(o.table) && o.table.includes("<th>Name</th>") && o.table.includes("<td><strong>a</strong></td>") && /<p[^>]*>after<\/p>$/.test(o.table)],
  ["bullet list, wrapped item, then a separate numbered list", (o) => /<ul[^>]*><li>one wrapped<\/li><li>two<\/li><\/ul><ol[^>]*><li>x<\/li><li>y<\/li><\/ol>/.test(o.list)],
  ["nested bold/italic; snake_case left alone", (o) => o.inline.includes("<strong>b <em>c</em> d</strong>") && o.inline.includes("snake_case_word") && !o.inline.includes("<em>f</em>")],
  ["raw HTML stays text; only https links become links", (o) => !/<(script|img)/.test(o.xss) && !/<a[^>]*>x<\/a>/.test(o.xss) && o.xss.includes('title="https://a.b/c"') && o.xss.includes('href="https://a.b/c"') && (o.xss.match(/href=/g) || []).length === 1 && !/href=["']?\s*javascript:/i.test(o.xss) && !/<a[^>]*>http<\/a>/.test(o.xss) && o.xss.includes("[http](http://example.com)")],
  ["code block is literal", (o) => o.code.includes("**not bold**") && !o.code.includes("<strong>")],
  ["U+2028 in a list line renders and terminates (no endless empty lists)", (o) => /^<ul[^>]*><li>First<\/li><\/ul><p[^>]*>second<\/p>$/.test(o.sep)],
  ["ordered list keeps its start number; 1 has no start attribute", (o) => /<ol start="3"[^>]*><li>Check<\/li><li>Next<\/li><\/ol>/.test(o.ol3) && /^<ol(?! start)[^>]*><li>One<\/li><\/ol>$/.test(o.ol1)],
  ["fence closes only on same char, at least as long", (o) => o.fence.includes("<code>```\nx</code>") && /<p[^>]*>after<\/p>/.test(o.fence) && o.fence.includes("<code>y\n```</code>") && /<p[^>]*>end<\/p>$/.test(o.fence)],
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
