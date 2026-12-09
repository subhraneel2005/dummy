// A small Markdown renderer that builds DOM nodes. Model text only ever becomes text nodes (never innerHTML).
// Covers what answers use: paragraphs, headings, lists, code blocks, quotes, rules, **bold**, *italic*, `code`,
// [links](https://…). Links open in the default browser through the main process, https only.
var Md = (function () {
  const h = (tag, cls) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    return el;
  };

  // inline: `code` first (its content is literal), then links, bold, italic
  const INLINE = /(`[^`\n]+`)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(\*\*|__)(?=\S)([\s\S]*?\S)\4|(\*|_)(?=\S)([^*_\n]*?\S)\6(?![\w*])/g;
  function inline(parent, text) {
    let last = 0;
    for (const m of text.matchAll(INLINE)) {
      if (m.index > last) parent.append(text.slice(last, m.index));
      if (m[1]) parent.append(Object.assign(h("code"), { textContent: m[1].slice(1, -1) }));
      else if (m[2]) {
        const a = h("a");
        a.textContent = m[2];
        a.title = m[3];
        a.addEventListener("click", (e) => {
          e.preventDefault();
          window.companion?.openLink?.(m[3]);
        });
        parent.append(a);
      } else if (m[4]) inline(parent.appendChild(h("strong")), m[5]);
      else if (m[6]) inline(parent.appendChild(h("em")), m[7]);
      last = m.index + m[0].length;
    }
    if (last < text.length) parent.append(text.slice(last));
    return parent;
  }

  function render(src) {
    const root = h("div", "md");
    const lines = String(src).replace(/\r\n?/g, "\n").split("\n");
    let i = 0;
    const isList = (l) => /^\s*([-*+]|\d+[.)])\s+/.test(l);
    const isBlockStart = (l) => /^(#{1,6}\s|```|>\s?|\s*([-*_])(\s*\2){2,}\s*$)/.test(l) || isList(l);
    const isRule = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l ?? "");
    const cells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      let m;
      if ((m = line.match(/^```\s*([\w+-]*)/))) {
        const code = [];
        for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
        i++;
        const pre = root.appendChild(h("pre"));
        pre.appendChild(h("code")).textContent = code.join("\n");
      } else if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
        inline(root.appendChild(h("h" + Math.min(3, m[1].length))), m[2].replace(/\s+#+\s*$/, ""));
        i++;
      } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
        root.appendChild(h("hr"));
        i++;
      } else if (line.includes("|") && isRule(lines[i + 1])) {
        const wrap = root.appendChild(h("div", "table")); // scrolls sideways when wide
        const table = wrap.appendChild(h("table"));
        const head = table.appendChild(h("thead")).appendChild(h("tr"));
        cells(line).forEach((c) => inline(head.appendChild(h("th")), c));
        const body = table.appendChild(h("tbody"));
        for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) {
          const tr = body.appendChild(h("tr"));
          cells(lines[i]).forEach((c) => inline(tr.appendChild(h("td")), c));
        }
      } else if (/^>\s?/.test(line)) {
        const q = [];
        for (; i < lines.length && /^>\s?/.test(lines[i]); i++) q.push(lines[i].replace(/^>\s?/, ""));
        inline(root.appendChild(h("blockquote")), q.join("\n"));
      } else if (isList(line)) {
        const ordered = /^\s*\d+[.)]/.test(line);
        const list = root.appendChild(h(ordered ? "ol" : "ul"));
        let item = null;
        const same = (l) => isList(l) && /^\s*\d+[.)]/.test(l) === ordered; // a different kind starts a new list
        for (; i < lines.length; i++) {
          const l = lines[i];
          if (same(l) && (m = l.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/))) item = inline(list.appendChild(h("li")), m[1]);
          else if (l.trim() && /^\s{2,}/.test(l) && item) inline(item, " " + l.trim()); // wrapped item text
          else if (!l.trim() && i + 1 < lines.length && same(lines[i + 1])) continue; // loose list
          else break;
        }
      } else {
        const para = [];
        const startsBlock = (k) => isBlockStart(lines[k]) || (lines[k].includes("|") && isRule(lines[k + 1]));
        for (; i < lines.length && lines[i].trim() && !(para.length && startsBlock(i)); i++) para.push(lines[i]);
        const p = root.appendChild(h("p"));
        para.forEach((l, k) => {
          if (k) p.append(h("br"));
          inline(p, l);
        });
      }
    }
    [...root.children].forEach((el, k) => el.style.setProperty("--i", String(Math.min(k, 8))));
    return root;
  }

  return { render };
})();
