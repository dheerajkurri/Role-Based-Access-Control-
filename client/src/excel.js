// Reads and edits an Excel file in the browser. Only the changed cells are rewritten,
// so formats, charts and everything else in the file stay as they were.
import FormulaParser from "fast-formula-parser";
import JSZip from "jszip";

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const kids = (el, name) => (el ? [...el.children].filter((c) => c.localName === name) : []);
const kid = (el, name) => kids(el, name)[0];
const all = (el, name) => [...el.getElementsByTagNameNS("*", name)];

export function colName(n) {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
const colNumber = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
export function parseRef(ref) {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref);
  return { col: colNumber(m[1]), row: Number(m[2]) };
}
function parseRange(range) {
  const [a, b] = range.split(":");
  return { from: parseRef(a), to: parseRef(b || a) };
}

function parseXml(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("This Excel file cannot be read");
  return doc;
}

function resolve(base, target) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const p of target.split("/")) {
    if (p === "..") parts.pop();
    else if (p !== ".") parts.push(p);
  }
  return parts.join("/");
}

async function relations(zip, path) {
  const file = zip.file(path.replace(/([^/]+)$/, "_rels/$1.rels"));
  if (!file) return [];
  return all(parseXml(await file.async("string")), "Relationship").map((r) => ({
    id: r.getAttribute("Id"), type: r.getAttribute("Type").split("/").pop(),
    path: r.getAttribute("TargetMode") === "External" ? "" : resolve(path, r.getAttribute("Target")),
  }));
}

const plainText = (el) => all(el, "t").filter((t) => t.parentNode.localName !== "rPh")
  .map((t) => t.textContent).join("");

// "date", "time", "percent" or "" for each cell style
function readStyles(doc) {
  if (!doc) return [];
  const custom = {};
  all(doc, "numFmt").forEach((f) => { custom[f.getAttribute("numFmtId")] = f.getAttribute("formatCode"); });
  return kids(all(doc, "cellXfs")[0], "xf").map((xf) => {
    const id = Number(xf.getAttribute("numFmtId"));
    const code = (custom[id] || "").replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
    if ((id >= 14 && id <= 17) || id === 22 || /[dy]/i.test(code)) return { kind: "date" };
    if ((id >= 18 && id <= 21) || (id >= 45 && id <= 47) || /[hs]/i.test(code)) return { kind: "time" };
    if (id === 9 || id === 10 || code.includes("%")) return { kind: "percent" };
    const places = id === 2 || id === 4 ? 2 : (/^[^;]*\.(0+)/.exec(code)?.[1].length ?? null);
    return { kind: "", places, comma: id === 3 || id === 4 || /#,##/.test(code) };
  });
}

// Copies a shared formula to another cell, like filling down in Excel
function shiftFormula(text, rows, cols) {
  return text.split(/("[^"]*"|'[^']*')/).map((part, i) => (i % 2 ? part :
    part.replace(/(?<![A-Za-z0-9_.])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(.])/g, (_, a, c, b, r) =>
      a + (a ? c : colName(colNumber(c) + cols)) + b + (b ? r : Number(r) + rows)))).join("");
}

const isNumber = (v) => typeof v === "number" && Number.isFinite(v);
const same = (a, b) => (isNumber(a) && isNumber(b)
  ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) : a === b);

export class Workbook {
  static async open(blob) {
    const book = new Workbook();
    const zip = (book.zip = await JSZip.loadAsync(blob));
    const main = (await relations(zip, "")).find((r) => r.type === "officeDocument")?.path || "xl/workbook.xml";
    const load = async (path) => (path && zip.file(path) ? parseXml(await zip.file(path).async("string")) : null);
    book.path = main;
    book.doc = await load(main);
    if (!book.doc) throw new Error("This Excel file cannot be read");
    const rels = await relations(zip, main);
    const strings = await load(rels.find((r) => r.type === "sharedStrings")?.path);
    book.strings = strings ? kids(strings.documentElement, "si").map(plainText) : [];
    book.styles = readStyles(await load(rels.find((r) => r.type === "styles")?.path));
    const pr = all(book.doc, "workbookPr")[0];
    book.offset = ["1", "true"].includes(pr?.getAttribute("date1904")) ? 1462 : 0;
    book.names = {};
    all(book.doc, "definedName").forEach((n) => { book.names[n.getAttribute("name")] = n.textContent; });
    book.sheets = [];
    for (const s of all(book.doc, "sheet")) {
      const rel = rels.find((r) => r.id === s.getAttributeNS(REL, "id"));
      if (rel?.type !== "worksheet" || (s.getAttribute("state") || "visible") !== "visible") {
        book.hidden = true;
        if (rel?.type !== "worksheet") continue;
      }
      const sheet = { name: s.getAttribute("name"), path: rel.path, doc: await load(rel.path), locked: [],
                      hidden: (s.getAttribute("state") || "visible") !== "visible" };
      for (const t of (await relations(zip, rel.path)).filter((r) => r.type === "table")) {
        const range = parseRange(all(await load(t.path), "table")[0].getAttribute("ref"));
        sheet.locked.push({ row: range.from.row, from: range.from.col, to: range.to.col });
      }
      book.readCells(sheet);
      book.sheets.push(sheet);
    }
    book.checkFormulas();
    return book;
  }

  readCells(sheet) {
    const shared = {};
    sheet.cells = new Map();
    sheet.rows = sheet.cols = 0;
    let row = 0;
    for (const r of kids(all(sheet.doc, "sheetData")[0], "row")) {
      row = Number(r.getAttribute("r")) || row + 1;
      let col = 0;
      for (const c of kids(r, "c")) {
        const ref = c.getAttribute("r");
        col = ref ? parseRef(ref).col : col + 1;
        const type = c.getAttribute("t") || "n", v = kid(c, "v")?.textContent;
        let value = null;
        if (type === "inlineStr") value = plainText(c);
        else if (v != null) {
          value = type === "s" ? this.strings[Number(v)] ?? "" : type === "b" ? v === "1"
            : type === "n" ? Number(v) : v;
        }
        const f = kid(c, "f");
        let formula = f ? f.textContent : null;
        if (f?.getAttribute("t") === "shared") {
          const id = f.getAttribute("si");
          if (formula) shared[id] = { formula, row, col };
          else if (shared[id]) formula = shiftFormula(shared[id].formula, row - shared[id].row, col - shared[id].col);
        }
        if (value === null && !f) {
          sheet.cells.set(`${row},${col}`, { value: null, style: Number(c.getAttribute("s")) || 0, el: c });
          continue;
        }
        sheet.cells.set(`${row},${col}`, { value, formula, style: Number(c.getAttribute("s")) || 0, el: c });
        sheet.rows = Math.max(sheet.rows, row);
        sheet.cols = Math.max(sheet.cols, col);
      }
    }
  }

  // ---------- Formulas ----------
  calculate() {
    const byName = Object.fromEntries(this.sheets.map((s) => [s.name.toLowerCase(), s]));
    const results = new Map();
    const busy = new Set();
    const get = (name, row, col) => {
      const sheet = byName[String(name).toLowerCase()];
      if (!sheet) throw new Error("unknown sheet");
      const cell = sheet.cells.get(`${row},${col}`);
      return cell ? (cell.formula != null ? run(sheet, cell, row, col) : cell.value) : null;
    };
    // One parser cannot start a second formula while it is busy, so each depth has its own
    const parsers = [];
    let depth = 0;
    const makeParser = () => new FormulaParser({
      onCell: ({ sheet, row, col }) => get(sheet, row, col),
      onRange: ({ sheet, from, to }) => {
        const s = byName[String(sheet).toLowerCase()];
        if (!s) throw new Error("unknown sheet");
        const lastRow = Math.min(to.row, Math.max(s.rows, from.row));
        const lastCol = Math.min(to.col, Math.max(s.cols, from.col));
        const out = [];
        for (let r = from.row; r <= lastRow; r++) {
          const line = [];
          for (let c = from.col; c <= lastCol; c++) line.push(get(sheet, r, c));
          out.push(line);
        }
        return out;
      },
      onVariable: (name, sheet) => {
        const m = /^(?:'?([^'!]+)'?!)?(\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?)$/.exec(this.names[name] || "");
        if (!m) throw new Error("unknown name");
        const { from, to } = parseRange(m[2]);
        return m[2].includes(":") ? { sheet: m[1] || sheet, from, to } : { sheet: m[1] || sheet, ...from };
      },
    });
    const run = (sheet, cell, row, col) => {
      if (results.has(cell)) return this.known(results.get(cell));
      if (busy.has(cell)) throw new Error("circular formula");
      busy.add(cell);
      let value;                                   // undefined = could not be calculated
      const parser = (parsers[depth] ??= makeParser());
      depth += 1;
      try {
        value = parser.parse(cell.formula, { sheet: sheet.name, row, col });
        if (value !== null && typeof value === "object") value = undefined;
      } catch { value = undefined; }
      depth -= 1;
      busy.delete(cell);
      if (cell.trusted === false) value = undefined;
      results.set(cell, value);
      return this.known(value);
    };
    for (const s of this.sheets) {
      for (const [key, cell] of s.cells) {
        if (cell.formula == null) continue;
        try { run(s, cell, ...key.split(",").map(Number)); }
        catch { /* recorded as undefined: this formula could not be calculated */ }
      }
    }
    return results;
  }

  known(value) {
    if (value === undefined) throw new Error("depends on an unknown value");
    return value;
  }

  // A formula is only recalculated later if we get the same answer as Excel now
  checkFormulas() {
    for (const [cell, value] of this.calculate()) {
      const excel = typeof cell.value === "string" && isNumber(value) ? Number(cell.value) : cell.value;
      cell.trusted = value !== undefined && (cell.value === null || same(value, excel));
    }
  }

  // ---------- Showing and changing cells ----------
  style(cell) { return this.styles[cell?.style] || { kind: "" }; }

  text(cell) {
    if (!cell) return "";
    if (cell.old) return "=" + cell.formula;
    const v = cell.value, { kind, places, comma } = this.style(cell);
    if (v === null || v === undefined) return "";
    if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
    if (!isNumber(v)) return String(v);
    if (kind === "date" || kind === "time") {
      const d = new Date(Math.round((v + this.offset - 25569) * 86400) * 1000);
      const iso = d.toISOString();
      const time = iso.slice(11, 16);
      if (kind === "time") return time;
      return iso.slice(0, 10).split("-").reverse().join("/") + (v % 1 ? " " + time : "");
    }
    const round = (n) => String(Number(n.toPrecision(12)));
    if (kind === "percent") return String(Number((v * 100).toFixed(2))) + "%";
    if (places != null || comma) {
      return v.toLocaleString("en-IN", { useGrouping: Boolean(comma), minimumFractionDigits: places ?? 0,
                                         maximumFractionDigits: places ?? 10 });
    }
    return round(v);
  }

  // What the edit box starts with: the full number, without rounding or commas
  editText(cell) {
    return cell && isNumber(cell.value) && !this.style(cell).kind ? String(cell.value) : this.text(cell);
  }

  canEdit(sheet, row, col) {
    return sheet.cells.get(`${row},${col}`)?.formula == null
      && !sheet.locked.some((l) => l.row === row && col >= l.from && col <= l.to);
  }

  parseInput(text, cell) {
    const t = text.trim(), { kind } = this.style(cell);
    if (t === "") return null;
    if (/^-?(0|[1-9]\d*)(\.\d+)?%$/.test(t)) return Number((Number(t.slice(0, -1)) / 100).toPrecision(15));
    if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(t) && t.replace(/\D/g, "").length <= 15) {
      return kind === "percent" ? Number(t) / 100 : Number(t);
    }
    if (kind === "date") {
      const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(t), i = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
      const [y, mo, d] = m ? [m[3], m[2], m[1]] : i ? i.slice(1) : [];
      const at = y && new Date(Date.UTC(y, mo - 1, d));
      if (!at || at.getUTCDate() !== Number(d)) throw new Error("Type the date as DD/MM/YYYY");
      return at.getTime() / 86400000 + 25569 - this.offset;
    }
    return text;
  }

  // Returns true if something changed
  setCell(sheet, row, col, text) {
    const key = `${row},${col}`;
    let cell = sheet.cells.get(key);
    if (text === this.editText(cell)) return false;
    const value = this.parseInput(text, cell);
    if (!cell && value === null) return false;
    if (!cell) {
      cell = { style: 0, formula: null, el: this.createCell(sheet, row, col) };
      sheet.cells.set(key, cell);
    }
    cell.value = value;
    this.write(cell);
    sheet.rows = Math.max(sheet.rows, row);
    sheet.cols = Math.max(sheet.cols, col);
    for (const [c, result] of this.calculate()) {
      c.old = result === undefined;
      c.value = result === undefined ? null : result;
      this.write(c);
    }
    return true;
  }

  createCell(sheet, row, col) {
    const data = all(sheet.doc, "sheetData")[0], make = (name) => sheet.doc.createElementNS(NS, name);
    let r = kids(data, "row").find((x) => Number(x.getAttribute("r")) === row);
    if (!r) {
      r = make("row");
      r.setAttribute("r", row);
      data.insertBefore(r, kids(data, "row").find((x) => Number(x.getAttribute("r")) > row) || null);
    }
    r.removeAttribute("spans");
    const c = make("c");
    c.setAttribute("r", colName(col) + row);
    r.insertBefore(c, kids(r, "c").find((x) => parseRef(x.getAttribute("r")).col > col) || null);
    return c;
  }

  write(cell) {
    const { el, value } = cell, doc = el.ownerDocument;
    kids(el, "v").concat(kids(el, "is")).forEach((x) => x.remove());
    el.removeAttribute("t");
    if (value === null || value === undefined) return;
    if (typeof value === "string" && cell.formula == null) {
      const is = doc.createElementNS(NS, "is"), t = doc.createElementNS(NS, "t");
      t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
      t.textContent = value;
      is.append(t);
      el.append(is);
      el.setAttribute("t", "inlineStr");
      return;
    }
    const v = doc.createElementNS(NS, "v");
    v.textContent = typeof value === "boolean" ? (value ? "1" : "0") : String(value);
    if (typeof value !== "number") el.setAttribute("t", typeof value === "boolean" ? "b" : "str");
    el.append(v);
  }

  async save() {
    const xml = (doc) => {
      const text = new XMLSerializer().serializeToString(doc);
      return text.startsWith("<?xml") ? text : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + text;
    };
    // Excel calculates every formula again when it opens the file
    const root = this.doc.documentElement;
    let calc = kid(root, "calcPr");
    if (!calc) {
      calc = this.doc.createElementNS(NS, "calcPr");
      const later = ["oleSize", "customWorkbookViews", "pivotCaches", "smartTagPr", "smartTagTypes", "webPublishing",
                     "fileRecoveryPr", "webPublishObjects", "extLst"];
      root.insertBefore(calc, [...root.children].find((c) => later.includes(c.localName)) || null);
    }
    calc.setAttribute("fullCalcOnLoad", "1");
    this.zip.file(this.path, xml(this.doc));
    this.sheets.forEach((s) => this.zip.file(s.path, xml(s.doc)));
    return this.zip.generateAsync({ type: "blob", compression: "DEFLATE" });
  }
}
