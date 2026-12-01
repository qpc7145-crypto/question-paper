// Centre copies of a paper as real PDFs, generated on the server, with the tracing watermark
// (centre code + issue time) drawn into every page. Unlike the old HTML page, there is no
// element to delete before printing: the watermark is part of the page content.
//
// Rich-text papers are laid out here from their (sanitised) HTML; uploaded PDFs are stamped.
// Only the standard PDF fonts are used: text outside their character sets (e.g. Urdu script)
// is printed as "?"; Greek letters and common maths symbols use the Symbol font.
import { PDFDocument, PDFFont, PDFPage, StandardFonts, degrees, rgb, type RGB } from "pdf-lib";

type Renderable = {
  mode: string;
  contentHtml: string;
  sectionAHtml: string;
  sectionBHtml: string;
  sectionCHtml: string;
  instructions: string;
  totalMarks: number | null;
  durationMinutes: number | null;
  subject: { code: string; title: string; semester: string; examType: string };
};

export type Watermark = { centreCode: string; issuedAt: string };

const A4 = { w: 595.28, h: 841.89 };
const M = { top: 56, bottom: 64, side: 56 };
const INK = rgb(0.06, 0.09, 0.16);
const MUTED = rgb(0.28, 0.33, 0.41);
const RULE = rgb(0.58, 0.64, 0.72);

// ---------------------------------------------------------------- fonts

type FontKey = "regular" | "bold" | "italic" | "boldItalic" | "mono" | "monoBold";

class Fonts {
  private constructor(
    readonly f: Record<FontKey, PDFFont>,
    readonly symbol: PDFFont,
    private readonly latin: Set<number>,
    private readonly symbols: Set<number>,
    private readonly monoSet: Set<number>,
  ) {}

  static async load(doc: PDFDocument) {
    const [regular, bold, italic, boldItalic, mono, monoBold, symbol] = await Promise.all([
      doc.embedFont(StandardFonts.TimesRoman),
      doc.embedFont(StandardFonts.TimesRomanBold),
      doc.embedFont(StandardFonts.TimesRomanItalic),
      doc.embedFont(StandardFonts.TimesRomanBoldItalic),
      doc.embedFont(StandardFonts.Courier),
      doc.embedFont(StandardFonts.CourierBold),
      doc.embedFont(StandardFonts.Symbol),
    ]);
    return new Fonts(
      { regular, bold, italic, boldItalic, mono, monoBold },
      symbol,
      new Set(regular.getCharacterSet()),
      new Set(symbol.getCharacterSet()),
      new Set(mono.getCharacterSet()),
    );
  }

  pick(s: Style): PDFFont {
    if (s.mono) return s.bold ? this.f.monoBold : this.f.mono;
    if (s.bold && s.italic) return this.f.boldItalic;
    if (s.bold) return this.f.bold;
    if (s.italic) return this.f.italic;
    return this.f.regular;
  }

  // Splits text into pieces each drawable with one font.
  segments(text: string, s: Style): { text: string; font: PDFFont }[] {
    const main = this.pick(s);
    const mainSet = s.mono ? this.monoSet : this.latin;
    const out: { text: string; font: PDFFont }[] = [];
    for (const ch of Array.from(text)) {
      const cp = ch.codePointAt(0)!;
      let font = main;
      let c = ch;
      if (!mainSet.has(cp)) {
        if (this.symbols.has(cp)) font = this.symbol;
        else c = "?";
      }
      const last = out[out.length - 1];
      if (last && last.font === font) last.text += c;
      else out.push({ text: c, font });
    }
    return out;
  }
}

// ---------------------------------------------------------------- HTML -> blocks

type Style = { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; mono?: boolean; script?: "sub" | "sup" };
type Run = { text: string; style: Style } | { br: true };
type Align = "left" | "center" | "right";
type Block =
  | { kind: "text"; runs: Run[]; size: number; align: Align; indent: number; marker?: string; spaceBefore: number; spaceAfter: number; quote?: boolean }
  | { kind: "rule" }
  | { kind: "table"; rows: { cells: { runs: Run[]; header: boolean; colspan: number; align: Align }[] }[] };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : "";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

const alignOf = (attrs: string): Align | null => {
  const m = /text-align\s*:\s*(left|right|center|justify)/i.exec(attrs);
  if (!m) return null;
  const a = m[1].toLowerCase();
  return a === "justify" ? "left" : (a as Align);
};
const intAttr = (attrs: string, name: string) => {
  const m = new RegExp(`${name}\\s*=\\s*["']?(\\d+)`, "i").exec(attrs);
  return m ? Number(m[1]) : null;
};

const HEADING_SIZE: Record<string, number> = { h1: 16, h2: 14, h3: 12.5, h4: 11.5 };
const BASE = 11;

export function htmlToBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  const styleStack: Style[] = [{}];
  const lists: { ordered: boolean; n: number }[] = [];
  let quoteDepth = 0;
  let pre = 0;
  let cur: Extract<Block, { kind: "text" }> | null = null;
  let table: Extract<Block, { kind: "table" }> | null = null;
  let cell: { runs: Run[]; header: boolean; colspan: number; align: Align } | null = null;
  let pendingMarker: string | undefined;

  const style = () => styleStack[styleStack.length - 1];
  const push = (patch: Style) => styleStack.push({ ...style(), ...patch });
  const pop = () => { if (styleStack.length > 1) styleStack.pop(); }; // tolerate stray closing tags
  const hasText = (b: Extract<Block, { kind: "text" }>) => b.runs.some((r) => !("br" in r) && r.text.trim());
  const flush = () => {
    if (cur && (hasText(cur) || cur.marker)) blocks.push(cur); // an empty list item still shows its marker
    cur = null;
  };
  const start = (opts: Partial<Extract<Block, { kind: "text" }>> = {}) => {
    // <li><p>text</p></li>: the paragraph continues the item and keeps its marker.
    if (cur && !hasText(cur)) {
      pendingMarker ??= cur.marker || undefined;
      cur = null;
    }
    flush();
    cur = {
      kind: "text",
      runs: [],
      size: BASE,
      align: "left",
      indent: lists.length * 18 + quoteDepth * 18,
      spaceBefore: 0,
      spaceAfter: 6,
      quote: quoteDepth > 0,
      // Inside a list, later paragraphs of an item align with its text ("" = no marker drawn).
      marker: pendingMarker ?? (lists.length ? "" : undefined),
      ...opts,
    };
    pendingMarker = undefined;
  };
  const addText = (text: string) => {
    const target = (): Run[] => {
      if (cell) return cell.runs;
      if (!cur) start();
      return cur!.runs;
    };
    if (!cell && !cur && !text.trim() && !pre) return; // whitespace between blocks
    if (pre) {
      text.replace(/\t/g, "    ").split(/\r?\n/).forEach((part, i) => {
        if (i > 0) target().push({ br: true });
        if (part) target().push({ text: part, style: { ...style() } });
      });
      return;
    }
    target().push({ text, style: { ...style() } });
  };

  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)/g;
  for (let m; (m = re.exec(html)); ) {
    if (m[4] !== undefined) {
      let t = decode(m[4]);
      if (!pre) t = t.replace(/\s+/g, " ");
      addText(t);
      continue;
    }
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    const attrs = m[3] ?? "";
    switch (tag) {
      case "strong": case "b": closing ? pop() : push({ bold: true }); break;
      case "em": case "i": closing ? pop() : push({ italic: true }); break;
      case "u": closing ? pop() : push({ underline: true }); break;
      case "s": closing ? pop() : push({ strike: true }); break;
      case "code": closing ? pop() : push({ mono: true }); break;
      case "sub": closing ? pop() : push({ script: "sub" }); break;
      case "sup": closing ? pop() : push({ script: "sup" }); break;
      case "span": break;
      case "br":
        if (cell) cell.runs.push({ br: true });
        else { if (!cur) start(); cur!.runs.push({ br: true }); }
        break;
      case "p":
        if (cell) { if (closing) cell.runs.push({ br: true }); break; }
        if (closing) flush();
        else start({ align: alignOf(attrs) ?? "left" });
        break;
      case "h1": case "h2": case "h3": case "h4":
        if (closing) { flush(); pop(); }
        else { push({ bold: true }); start({ size: HEADING_SIZE[tag], align: alignOf(attrs) ?? "left", spaceBefore: 8, spaceAfter: 6 }); }
        break;
      case "pre":
        if (closing) { flush(); pre = Math.max(0, pre - 1); pop(); }
        else { pre++; push({ mono: true }); start({ size: 9.5 }); }
        break;
      case "blockquote":
        flush();
        quoteDepth += closing ? -1 : 1;
        break;
      case "hr": flush(); blocks.push({ kind: "rule" }); break;
      case "ul": case "ol":
        flush();
        if (closing) lists.pop();
        else lists.push({ ordered: tag === "ol", n: (intAttr(attrs, "start") ?? 1) - 1 });
        break;
      case "li":
        if (closing) { flush(); break; }
        {
          const l = lists[lists.length - 1];
          if (l) { l.n++; pendingMarker = l.ordered ? `${l.n}.` : "•"; }
          start();
        }
        break;
      case "table":
        flush();
        if (closing) { if (table) blocks.push(table); table = null; }
        else table = { kind: "table", rows: [] };
        break;
      case "tr":
        if (!closing && table) table.rows.push({ cells: [] });
        break;
      case "td": case "th":
        if (closing) { if (tag === "th" && cell) pop(); cell = null; break; }
        if (table) {
          if (!table.rows.length) table.rows.push({ cells: [] });
          cell = { runs: [], header: tag === "th", colspan: Math.max(1, intAttr(attrs, "colspan") ?? 1), align: alignOf(attrs) ?? "left" };
          table.rows[table.rows.length - 1].cells.push(cell);
          if (tag === "th") push({ bold: true });
        }
        break;
      default:
        break; // thead, tbody, colgroup, col: structure only
    }
  }
  flush();
  if (table) blocks.push(table);
  return blocks;
}

// ---------------------------------------------------------------- layout

type Piece = { text: string; font: PDFFont; size: number; dy: number; style: Style; width: number };
type Line = { pieces: Piece[]; width: number; height: number };

const scriptSize = (size: number, s: Style) => (s.script ? size * 0.7 : size);
const scriptShift = (size: number, s: Style) => (s.script === "sup" ? size * 0.35 : s.script === "sub" ? -size * 0.15 : 0);

// Greedy word wrap over runs with mixed fonts.
function wrap(fonts: Fonts, runs: Run[], size: number, maxWidth: number): Line[] {
  const lines: Line[] = [];
  let line: Line = { pieces: [], width: 0, height: size * 1.35 };
  const newLine = () => {
    // drop trailing spaces
    while (line.pieces.length && !line.pieces[line.pieces.length - 1].text.trim()) {
      line.width -= line.pieces.pop()!.width;
    }
    lines.push(line);
    line = { pieces: [], width: 0, height: size * 1.35 };
  };

  for (const r of runs) {
    if ("br" in r) { newLine(); continue; }
    const sz = scriptSize(size, r.style);
    // Tokens: words and the spaces between them.
    for (const tok of r.text.match(/\s+|[^\s]+/g) ?? []) {
      const isSpace = !tok.trim();
      if (isSpace && !line.pieces.length && !r.style.mono) continue; // keep code indentation
      const segs = fonts.segments(isSpace && !r.style.mono ? " " : tok, r.style).map((s) => ({
        text: s.text, font: s.font, size: sz, dy: scriptShift(size, r.style), style: r.style, width: s.font.widthOfTextAtSize(s.text, sz),
      }));
      const w = segs.reduce((a, s) => a + s.width, 0);
      if (!isSpace && line.width + w > maxWidth && line.pieces.length) newLine();
      // A single word wider than the line is broken by characters.
      if (!isSpace && w > maxWidth) {
        for (const s of segs) {
          let chunk = "";
          for (const ch of Array.from(s.text)) {
            const cw = s.font.widthOfTextAtSize(chunk + ch, s.size);
            if (line.width + cw > maxWidth && (chunk || line.pieces.length)) {
              if (chunk) { const pw = s.font.widthOfTextAtSize(chunk, s.size); line.pieces.push({ ...s, text: chunk, width: pw }); line.width += pw; }
              newLine();
              chunk = ch;
            } else chunk += ch;
          }
          if (chunk) { const pw = s.font.widthOfTextAtSize(chunk, s.size); line.pieces.push({ ...s, text: chunk, width: pw }); line.width += pw; }
        }
        continue;
      }
      line.pieces.push(...segs);
      line.width += w;

    }
  }
  if (line.pieces.length || !lines.length) newLine();
  return lines;
}

class Writer {
  page!: PDFPage;
  y = 0;
  readonly pages: PDFPage[] = [];
  constructor(private doc: PDFDocument, readonly fonts: Fonts) { this.addPage(); }

  get width() { return A4.w - 2 * M.side; }

  addPage() {
    this.page = this.doc.addPage([A4.w, A4.h]);
    this.pages.push(this.page);
    this.y = A4.h - M.top;
  }

  ensure(h: number) {
    if (this.y - h < M.bottom) this.addPage();
  }

  drawLine(line: Line, x0: number, width: number, align: Align, color: RGB = INK) {
    let x = x0 + (align === "center" ? (width - line.width) / 2 : align === "right" ? width - line.width : 0);
    const baseline = this.y - line.height * 0.78;
    for (const p of line.pieces) {
      if (p.text.trim()) {
        this.page.drawText(p.text, { x, y: baseline + p.dy, size: p.size, font: p.font, color });
      }
      if (p.style.underline) this.page.drawLine({ start: { x, y: baseline - 1.5 }, end: { x: x + p.width, y: baseline - 1.5 }, thickness: 0.6, color });
      if (p.style.strike) this.page.drawLine({ start: { x, y: baseline + p.size * 0.3 }, end: { x: x + p.width, y: baseline + p.size * 0.3 }, thickness: 0.6, color });
      x += p.width;
    }
    this.y -= line.height;
  }

  paragraph(runs: Run[], o: { size?: number; align?: Align; indent?: number; color?: RGB; marker?: string } = {}) {
    const size = o.size ?? BASE;
    const indent = o.indent ?? 0;
    const markerW = o.marker !== undefined ? 16 : 0;
    const lines = wrap(this.fonts, runs, size, this.width - indent - markerW);
    lines.forEach((line, i) => {
      this.ensure(line.height);
      if (i === 0 && o.marker) {
        const f = this.fonts.f.regular;
        const mw = f.widthOfTextAtSize(o.marker, size);
        this.page.drawText(o.marker, { x: M.side + indent + markerW - mw - 4, y: this.y - line.height * 0.78, size, font: f, color: o.color ?? INK });
      }
      this.drawLine(line, M.side + indent + markerW, this.width - indent - markerW, o.align ?? "left", o.color);
    });
  }

  rule(thickness = 0.6, color: RGB = RULE) {
    this.ensure(10);
    this.y -= 5;
    this.page.drawLine({ start: { x: M.side, y: this.y }, end: { x: A4.w - M.side, y: this.y }, thickness, color });
    this.y -= 5;
  }

  table(t: Extract<Block, { kind: "table" }>) {
    const cols = Math.max(1, ...t.rows.map((r) => r.cells.reduce((a, c) => a + c.colspan, 0)));
    const colW = this.width / cols;
    const pad = 4;
    const size = 10;
    for (const row of t.rows) {
      const laid = row.cells.map((c) => {
        const w = colW * c.colspan;
        return { c, w, lines: wrap(this.fonts, trimBreaks(c.runs), size, w - 2 * pad) };
      });
      const h = Math.max(size * 1.35, ...laid.map((l) => l.lines.reduce((a, x) => a + x.height, 0))) + 2 * pad;
      this.ensure(Math.min(h, A4.h - M.top - M.bottom));
      const top = this.y;
      let x = M.side;
      for (const l of laid) {
        if (l.c.header) this.page.drawRectangle({ x, y: top - h, width: l.w, height: h, color: rgb(0.95, 0.96, 0.98) });
        this.page.drawRectangle({ x, y: top - h, width: l.w, height: h, borderColor: RULE, borderWidth: 0.6 });
        this.y = top - pad;
        for (const line of l.lines) this.drawLine(line, x + pad, l.w - 2 * pad, l.c.align);
        x += l.w;
      }
      this.y = top - h;
    }
    this.y -= 8;
  }
}

const trimBreaks = (runs: Run[]) => {
  const r = [...runs];
  while (r.length && "br" in r[r.length - 1]) r.pop();
  return r;
};

const plain = (text: string, style: Style = {}): Run[] => [{ text, style }];

function writeBlocks(w: Writer, blocks: Block[]) {
  for (const b of blocks) {
    if (b.kind === "rule") w.rule();
    else if (b.kind === "table") w.table(b);
    else {
      w.y -= b.spaceBefore;
      w.paragraph(trimBreaks(b.runs), { size: b.size, align: b.align, indent: b.indent, marker: b.marker, color: b.quote ? MUTED : INK });
      w.y -= b.spaceAfter;
    }
  }
}

// ---------------------------------------------------------------- watermark

function stampPage(page: PDFPage, font: PDFFont, wm: Watermark, pageNo: number, pages: number) {
  const { width, height } = page.getSize();
  const label = `${wm.centreCode}  ·  ${wm.issuedAt}`;
  const size = Math.max(12, Math.min(width, height) / 30);
  const tw = font.widthOfTextAtSize(label, size);
  // Tiled diagonally across the whole page, so cropping or covering one copy doesn't remove it.
  // The grid is laid out along the rotated axes so neighbouring copies never overlap.
  const angle = (30 * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const stepU = tw + size * 4; // along the text
  const stepV = size * 6; // between rows
  const reach = Math.hypot(width, height);
  for (let v = -reach, row = 0; v < reach; v += stepV, row++) {
    for (let u = -reach + (row % 2) * (stepU / 2); u < reach; u += stepU) {
      const x = u * cos - v * sin;
      const y = u * sin + v * cos;
      if (x < -tw || x > width || y < -tw || y > height + size) continue;
      page.drawText(label, { x, y, size, font, color: rgb(0.45, 0.5, 0.58), opacity: 0.13, rotate: degrees(30) });
    }
  }
  const footer = `Copy issued to centre ${wm.centreCode} at ${wm.issuedAt}  ·  Confidential  ·  Page ${pageNo} of ${pages}`;
  const fs = 7.5;
  const fw = font.widthOfTextAtSize(footer, fs);
  page.drawText(footer, { x: Math.max(12, (width - fw) / 2), y: 24, size: fs, font, color: MUTED });
}

async function stampAll(doc: PDFDocument, wm: Watermark) {
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const charset = new Set(font.getCharacterSet());
  const ascii = (s: string) => Array.from(s, (c) => (charset.has(c.codePointAt(0)!) ? c : "?")).join("");
  const safe = { centreCode: ascii(wm.centreCode), issuedAt: ascii(wm.issuedAt) };
  const pages = doc.getPages();
  pages.forEach((p, i) => stampPage(p, font, safe, i + 1, pages.length));
  doc.setSubject(`Issued to centre ${safe.centreCode} at ${safe.issuedAt}`);
  doc.setKeywords([`centre:${safe.centreCode}`, `issued:${safe.issuedAt}`]);
  doc.setProducer("Question Paper Bank");
  doc.setCreator("Question Paper Bank");
}

// ---------------------------------------------------------------- entry points

export async function renderPaperPdf(p: Renderable, opts: { institution: string; watermark: Watermark }) {
  const doc = await PDFDocument.create();
  const fonts = await Fonts.load(doc);
  const w = new Writer(doc, fonts);

  // Header
  w.paragraph(plain(opts.institution, { bold: true }), { size: 16, align: "center" });
  w.y -= 2;
  w.paragraph([{ text: p.subject.code, style: { bold: true } }, { text: ` — ${p.subject.title}`, style: {} }], { size: 12, align: "center" });
  w.paragraph(plain(`${p.subject.examType} Examination · ${p.subject.semester}`), { size: 12, align: "center" });
  w.y -= 4;
  w.rule(1.5, INK);
  const meta = [p.durationMinutes ? `Time allowed: ${p.durationMinutes} minutes` : "", p.totalMarks ? `Maximum marks: ${p.totalMarks}` : ""]
    .filter(Boolean)
    .join("     ·     ");
  if (meta) { w.paragraph(plain(meta), { size: 10, align: "center", color: MUTED }); w.y -= 6; }

  if (p.instructions.trim()) {
    const runs: Run[] = [{ text: "Instructions:", style: { bold: true } }];
    for (const line of p.instructions.trim().split(/\r?\n/)) runs.push({ br: true }, { text: line, style: {} });
    const top = w.y;
    const startPage = w.page;
    w.y -= 6;
    w.paragraph(runs, { size: 10.5, indent: 8 });
    w.y -= 6;
    if (w.page === startPage) {
      w.page.drawRectangle({ x: M.side, y: w.y, width: w.width, height: top - w.y, borderColor: RULE, borderWidth: 0.8 });
    }
    w.y -= 12;
  }

  if (p.mode === "STRUCTURED") {
    for (const [title, html] of [["Section A", p.sectionAHtml], ["Section B", p.sectionBHtml], ["Section C", p.sectionCHtml]] as const) {
      if (!html.replace(/<[^>]*>/g, "").trim()) continue;
      w.y -= 8;
      w.ensure(40);
      w.paragraph(plain(title.toUpperCase(), { bold: true }), { size: 12.5 });
      w.rule();
      writeBlocks(w, htmlToBlocks(html));
    }
  } else {
    writeBlocks(w, htmlToBlocks(p.contentHtml));
  }

  doc.setTitle(`${p.subject.code} — ${p.subject.examType} ${p.subject.semester}`);
  await stampAll(doc, opts.watermark);
  return Buffer.from(await doc.save());
}

// Stamps an uploaded PDF. Returns null when the file can't be safely modified (encrypted or
// unreadable); the caller decides what to do then.
export async function watermarkPdf(bytes: Buffer, watermark: Watermark) {
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    await stampAll(doc, watermark);
    return Buffer.from(await doc.save());
  } catch (e) {
    console.error("[pdf] could not watermark the uploaded PDF:", (e as Error).message ?? e);
    return null;
  }
}

export function pdfResponse(pdf: Buffer, filename: string, attachment: boolean) {
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(pdf.length),
      "Content-Disposition": `${attachment ? "attachment" : "inline"}; filename="${filename.replace(/[^\w.\-]+/g, "_")}"`,
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
