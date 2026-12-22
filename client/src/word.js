// Shows a Word file and writes changed text back into the same file. Only the text of the
// changed paragraphs is touched, so styles, pictures, tables and headers stay as they were.
import { renderAsync } from "docx-preview";
import JSZip from "jszip";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const PATH = "word/document.xml";
const MARK = "portal_edit_";
const all = (el, name) => [...el.getElementsByTagNameNS(W, name)];
const textOf = (p) => all(p, "t").map((t) => t.textContent).join("");
const xml = (doc) => new XMLSerializer().serializeToString(doc);

function setText(p, text) {
  const nodes = all(p, "t"), old = textOf(p);
  if (text === old) return;
  const doc = p.ownerDocument;
  if (!nodes.length) {
    const run = doc.createElementNS(W, "w:r"), t = doc.createElementNS(W, "w:t");
    run.append(t);
    p.append(run);
    nodes.push(t);
  }
  let start = 0;
  while (start < old.length && start < text.length && old[start] === text[start]) start++;
  let end = 0;
  while (end < old.length - start && end < text.length - start
         && old[old.length - 1 - end] === text[text.length - 1 - end]) end++;
  const added = text.slice(start, text.length - end), stop = old.length - end;
  let at = 0, placed = false;
  for (const t of nodes) {
    const s = t.textContent, from = at, to = at + s.length;
    at = to;
    let out = s.slice(0, Math.max(0, start - from));
    if (!placed && start <= to) { out += added; placed = true; }
    out += s.slice(Math.min(s.length, Math.max(0, stop - from)));
    if (out !== s) {
      t.textContent = out;
      t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
    }
  }
}

export class WordFile {
  static async open(blob, frame, isLive) {
    const file = new WordFile();
    file.zip = await JSZip.loadAsync(blob);
    const source = await file.zip.file(PATH)?.async("string");
    let shown = blob;
    if (source) {
      const parse = () => new DOMParser().parseFromString(source, "application/xml");
      file.doc = parse();
      file.paragraphs = all(file.doc, "p");
      // The copy on the screen gets a hidden mark in each paragraph, to find it again
      const marked = parse();
      all(marked, "p").forEach((p, i) => {
        const mark = marked.createElementNS(W, "w:bookmarkStart");
        mark.setAttributeNS(W, "w:id", String(900000 + i));
        mark.setAttributeNS(W, "w:name", MARK + i);
        const first = p.firstElementChild;
        p.insertBefore(mark, first?.localName === "pPr" ? first.nextSibling : p.firstChild);
      });
      const copy = await JSZip.loadAsync(blob);
      copy.file(PATH, xml(marked));
      shown = await copy.generateAsync({ type: "blob" });
    }
    if (!isLive()) return null;
    const page = (file.page = frame.contentDocument);
    page.body.replaceChildren();
    await renderAsync(shown, page.body, page.head, { useBase64URL: true, renderAltChunks: false });
    const own = page.createElement("style");
    own.textContent = "body{margin:0}.docx-wrapper{background:#e9eef3!important}"
      + "@media(max-width:850px){.docx-wrapper{padding:8px!important}.docx-wrapper>section{width:auto!important;padding:20px!important}}"
      + "[contenteditable]{outline:1px dashed #9cc9c6;outline-offset:2px;min-height:1em;cursor:text;white-space:pre-wrap}"
      + "[contenteditable]:focus{outline:2px solid #1f8f8a}@media print{body{display:none}}";
    page.head.append(own);
    page.querySelectorAll("a").forEach((a) => a.removeAttribute("href"));

    file.shown = new Map();         // paragraph on the screen -> number of its original
    page.querySelectorAll(`[id^="${MARK}"]`).forEach((mark) => {
      const p = mark.closest("p"), i = Number(mark.id.slice(MARK.length));
      mark.remove();
      const real = file.paragraphs[i];
      // Skipped: text boxes, tabs, line breaks and fields, where the text would not match
      if (p && real && !all(real, "p").length && !all(real, "sectPr").length
          && !file.shown.has(p) && p.textContent === textOf(real)) file.shown.set(p, i);
    });
    file.locked = file.paragraphs.filter((p, i) => textOf(p).trim() && ![...file.shown.values()].includes(i)).length;
    return file;
  }

  startEditing(onChange) {
    for (const p of this.shown.keys()) this.enable(p, onChange);
  }

  enable(p, onChange) {
    p.setAttribute("contenteditable", "plaintext-only");
    p.addEventListener("input", onChange);
    p.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.split(p, onChange);
        onChange();
      } else if (e.key === "Backspace" && p.textContent === "" && p.previousElementSibling && !p.querySelector("img,svg")) {
        e.preventDefault();
        const before = p.previousElementSibling;
        p.remove();
        before.focus?.();
        onChange();
      }
    });
    p.addEventListener("paste", (e) => {        // one line of plain text
      e.preventDefault();
      const text = e.clipboardData.getData("text/plain").replace(/\s*[\r\n]+\s*/g, " ");
      this.page.execCommand("insertText", false, text);
    });
  }

  // Enter: the text after the cursor moves to a new paragraph with the same style
  split(p, onChange) {
    const selection = this.page.getSelection(), range = this.page.createRange();
    selection.deleteFromDocument();
    range.setStart(selection.anchorNode, selection.anchorOffset);
    range.setEnd(p, p.childNodes.length);
    const next = p.cloneNode(false);
    next.append(range.extractContents());
    p.after(next);
    this.shown.set(next, this.shown.get(p));
    this.enable(next, onChange);
    next.focus();
    selection.collapse(next, 0);
  }

  async save() {
    const groups = new Map();
    for (const [p, i] of this.shown) {
      if (!groups.has(i)) groups.set(i, []);
      if (p.isConnected) groups.get(i).push(p);
    }
    const doc = this.doc.cloneNode(true), originals = all(doc, "p");
    const order = [...this.page.querySelectorAll("p")];
    for (const [i, parts] of groups) {
      const real = originals[i], template = real.cloneNode(true);
      ["drawing", "pict", "object", "bookmarkStart", "bookmarkEnd", "commentRangeStart", "commentRangeEnd",
       "commentReference", "footnoteReference", "endnoteReference"].forEach((n) => all(template, n).forEach((x) => x.remove()));
      parts.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      const clean = (p) => p.textContent.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
      if (!parts.length) {
        // A table cell must keep at least one paragraph
        const others = [...real.parentNode.children].filter((c) => c !== real && c.localName === "p");
        if (real.parentNode.localName === "tc" && !others.length) setText(real, "");
        else real.remove();
        continue;
      }
      setText(real, clean(parts[0]));
      let last = real;
      for (const p of parts.slice(1)) {
        const extra = template.cloneNode(true);
        [...extra.attributes].filter((a) => /paraId|textId/.test(a.name)).forEach((a) => extra.removeAttributeNode(a));
        setText(extra, clean(p));
        last.after(extra);
        last = extra;
      }
    }
    this.zip.file(PATH, xml(doc));
    return this.zip.generateAsync({ type: "blob", compression: "DEFLATE" });
  }
}
