import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { Diagram, DiagramNode, Lang, SchemaField, SideCell, Status } from "./model.js";
import { statusLabel } from "./model.js";

const require = createRequire(import.meta.url);

const COLORS = {
  bg: "#0e1116",
  ink: "#f4f1ea",
  muted: "#a8b0bd",
  line: "#2a3140",
  panel: "#161b22",
  arrow: "#6b7280",
  nameQuiet: "#d6dbe3",
  unchanged: { fill: "#1c232d", stroke: "#3a4454", text: "#c5ced9", chip: "#4b5563", bar: "#6b7280" },
  added: { fill: "#10261c", stroke: "#34d399", text: "#bbf7d0", chip: "#059669", bar: "#34d399" },
  removed: { fill: "#2a1416", stroke: "#f87171", text: "#fecaca", chip: "#dc2626", bar: "#f87171" },
  changed: { fill: "#2a2110", stroke: "#fbbf24", text: "#fde68a", chip: "#d97706", bar: "#fbbf24" },
  absent: { fill: "#12161c", stroke: "#3a4454", text: "#7b8494" },
};

const WIDTH = 1440;
const PAD = 40;
const COL_GAP = 36;
const CARD_H = 74;
const ROW_GAP = 26;
const ROW_PITCH = CARD_H + ROW_GAP;
const PANEL_TOP_PAD = 48;
const PANEL_BOTTOM_PAD = 24;
const FOOTER_BASE = 56;

export interface RenderResult {
  svg: string;
  html: string;
  png: Buffer;
  width: number;
  height: number;
}

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function palette(status: Status) {
  return COLORS[status];
}

function wrap(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const lines: string[] = [];
  let rest = text;
  while (rest.length > max) {
    lines.push(rest.slice(0, max));
    rest = rest.slice(max);
  }
  if (rest) lines.push(rest);
  return lines.slice(0, 2);
}

function copy(lang: Lang) {
  return lang === "ja"
    ? {
        before: "変更前",
        after: "変更後",
        evidence: "根拠ファイル",
        notes: "描けなかった関係",
        legend: "色だけに頼らず、追加・削除・変更・そのまま も書く",
        absent: "この版にはない",
      }
    : {
        before: "Before",
        after: "After",
        evidence: "Evidence files",
        notes: "Relationships not drawn",
        legend: "Color is not enough. Each box also says Added, Removed, Changed, or Unchanged.",
        absent: "Not in this version",
      };
}

function headerHeight(diagram: Diagram): number {
  return diagram.summary ? 196 : 168;
}

function rowCount(diagram: Diagram): number {
  if (diagram.kind === "schema" && diagram.schema) {
    return Math.max(alignedFields(diagram).length, 1);
  }
  return Math.max(diagram.nodes.length, 1);
}

function panelHeight(diagram: Diagram): number {
  return PANEL_TOP_PAD + rowCount(diagram) * ROW_PITCH - ROW_GAP + PANEL_BOTTOM_PAD;
}

function boxHeight(diagram: Diagram): number {
  return headerHeight(diagram) + panelHeight(diagram) + footerHeight(diagram);
}

function footerHeight(diagram: Diagram): number {
  return FOOTER_BASE + diagram.evidence.length * 20 + diagram.notes.length * 20;
}

function renderCell(
  x: number,
  y: number,
  w: number,
  h: number,
  name: string,
  side: SideCell,
  lang: Lang,
  column: "before" | "after",
): string {
  const labels = copy(lang);
  if (!side.present) {
    return `
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${COLORS.absent.fill}" stroke="${COLORS.absent.stroke}" stroke-dasharray="5 5"/>
      <text data-name="${esc(name)}" data-side="${column}" x="${x + 22}" y="${y + 34}" font-size="20" font-weight="700" fill="${COLORS.absent.text}">${esc(name)}</text>
      <text x="${x + 22}" y="${y + 58}" font-size="14" fill="${COLORS.absent.text}">${esc(labels.absent)}</text>
    `;
  }
  const colors = palette(side.status);
  const label = statusLabel(side.status, lang);
  const quiet = side.status === "unchanged";
  const detail = side.detail ? wrap(side.detail, 48) : [];
  const chipW = side.status === "unchanged" ? 108 : 96;
  return `
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="${quiet ? 1.5 : 2.5}"/>
    <rect x="${x}" y="${y + 10}" width="6" height="${h - 20}" rx="3" fill="${colors.bar}"/>
    <text data-name="${esc(name)}" data-side="${column}" x="${x + 24}" y="${y + 32}" font-size="${quiet ? 18 : 22}" font-weight="700" fill="${quiet ? COLORS.nameQuiet : COLORS.ink}">${esc(name)}</text>
    <rect x="${x + w - chipW - 16}" y="${y + 14}" width="${chipW}" height="26" rx="13" fill="${colors.chip}"/>
    <text x="${x + w - chipW / 2 - 16}" y="${y + 32}" font-size="12" font-weight="700" fill="#ffffff" text-anchor="middle">${esc(label)}</text>
    ${detail
      .map(
        (line, index) =>
          `<text x="${x + 24}" y="${y + 58 + index * 16}" font-size="15" fill="${colors.text}">${esc(line)}</text>`,
      )
      .join("")}
  `;
}

function renderArrow(cx: number, y1: number, y2: number): string {
  return `
    <line x1="${cx}" y1="${y1}" x2="${cx}" y2="${y2 - 8}" stroke="${COLORS.arrow}" stroke-width="2"/>
    <polygon points="${cx - 5},${y2 - 8} ${cx + 5},${y2 - 8} ${cx},${y2}" fill="${COLORS.arrow}"/>
  `;
}

function renderLegend(lang: Lang, y: number): string {
  const items: Status[] = ["unchanged", "added", "removed", "changed"];
  const labels = copy(lang);
  let x = PAD;
  const parts = [
    `<text x="${PAD}" y="${y}" font-size="13" fill="${COLORS.muted}">${esc(labels.legend)}</text>`,
  ];
  for (const status of items) {
    const colors = palette(status);
    const label = statusLabel(status, lang);
    parts.push(`
      <rect x="${x}" y="${y + 14}" width="18" height="18" rx="4" fill="${colors.fill}" stroke="${colors.stroke}"/>
      <text x="${x + 26}" y="${y + 28}" font-size="14" fill="${COLORS.ink}">${esc(label)}</text>
    `);
    x += lang === "ja" ? 130 : 150;
  }
  return parts.join("");
}

function renderFooter(diagram: Diagram, y: number): string {
  const labels = copy(diagram.lang);
  const lines = [
    `<text x="${PAD}" y="${y}" font-size="14" font-weight="700" fill="${COLORS.ink}">${esc(labels.evidence)}</text>`,
    ...diagram.evidence.map(
      (file, index) =>
        `<text x="${PAD}" y="${y + 22 + index * 20}" font-size="14" fill="${COLORS.muted}">${esc(file)}</text>`,
    ),
  ];
  if (diagram.notes.length > 0) {
    const notesY = y + 28 + diagram.evidence.length * 20;
    lines.push(`<text x="${PAD}" y="${notesY}" font-size="14" font-weight="700" fill="${COLORS.ink}">${esc(labels.notes)}</text>`);
    diagram.notes.forEach((note, index) => {
      lines.push(`<text x="${PAD}" y="${notesY + 22 + index * 20}" font-size="13" fill="${COLORS.muted}">${esc(note)}</text>`);
    });
  }
  return lines.join("");
}

function alignedFields(diagram: Diagram): Array<{ name: string; before?: SchemaField; after?: SchemaField }> {
  const before = diagram.schema?.before ?? [];
  const after = diagram.schema?.after ?? [];
  const names = [...new Set([...before.map((field) => field.name), ...after.map((field) => field.name)])];
  return names.map((name) => ({
    name,
    before: before.find((field) => field.name === name),
    after: after.find((field) => field.name === name),
  }));
}

export function renderSvg(diagram: Diagram): { svg: string; width: number; height: number } {
  const height = boxHeight(diagram);
  const labels = copy(diagram.lang);
  const colW = (WIDTH - PAD * 2 - COL_GAP) / 2;
  const leftX = PAD;
  const rightX = PAD + colW + COL_GAP;
  const headerH = headerHeight(diagram);
  const panelTop = headerH;
  const bodyTop = panelTop + PANEL_TOP_PAD;
  const showFlow = diagram.kind !== "schema";
  const cardW = colW - 32;

  const rows: string[] = [];
  if (diagram.kind === "schema" && diagram.schema) {
    alignedFields(diagram).forEach((field, index) => {
      const y = bodyTop + index * ROW_PITCH;
      const beforeSide: SideCell = field.before
        ? { present: true, status: field.before.status, detail: field.before.type }
        : { present: false, status: "unchanged" };
      const afterSide: SideCell = field.after
        ? { present: true, status: field.after.status, detail: field.after.type }
        : { present: false, status: "unchanged" };
      rows.push(renderCell(leftX + 16, y, cardW, CARD_H, field.name, beforeSide, diagram.lang, "before"));
      rows.push(renderCell(rightX + 16, y, cardW, CARD_H, field.name, afterSide, diagram.lang, "after"));
    });
  } else {
    diagram.nodes.forEach((node: DiagramNode, index: number) => {
      const y = bodyTop + index * ROW_PITCH;
      rows.push(renderCell(leftX + 16, y, cardW, CARD_H, node.name, node.before, diagram.lang, "before"));
      rows.push(renderCell(rightX + 16, y, cardW, CARD_H, node.name, node.after, diagram.lang, "after"));
      if (showFlow && index < diagram.nodes.length - 1) {
        rows.push(renderArrow(leftX + colW / 2, y + CARD_H, y + CARD_H + ROW_GAP));
        rows.push(renderArrow(rightX + colW / 2, y + CARD_H, y + CARD_H + ROW_GAP));
      }
    });
  }

  const summary = diagram.summary
    ? `<text x="${PAD}" y="84" font-size="16" fill="${COLORS.muted}">${esc(diagram.summary)}</text>`
    : "";
  const legendY = diagram.summary ? 122 : 94;
  const footerY = panelTop + panelHeight(diagram) + 28;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" role="img" aria-label="${esc(diagram.title)}">
  <rect width="100%" height="100%" fill="${COLORS.bg}"/>
  <text x="${PAD}" y="52" font-size="30" font-weight="700" fill="${COLORS.ink}">${esc(diagram.title)}</text>
  ${summary}
  ${renderLegend(diagram.lang, legendY)}
  <rect x="${leftX}" y="${panelTop}" width="${colW}" height="${panelHeight(diagram)}" rx="20" fill="${COLORS.panel}" stroke="${COLORS.line}"/>
  <rect x="${rightX}" y="${panelTop}" width="${colW}" height="${panelHeight(diagram)}" rx="20" fill="${COLORS.panel}" stroke="${COLORS.line}"/>
  <text x="${leftX + 20}" y="${panelTop + 30}" font-size="15" font-weight="700" fill="${COLORS.muted}">${esc(labels.before)}</text>
  <text x="${rightX + 20}" y="${panelTop + 30}" font-size="15" font-weight="700" fill="${COLORS.muted}">${esc(labels.after)}</text>
  ${rows.join("\n")}
  ${renderFooter(diagram, footerY)}
</svg>`;
  return { svg, width: WIDTH, height };
}

export function renderHtml(diagram: Diagram, svg: string): string {
  const labels = copy(diagram.lang);
  return `<!DOCTYPE html>
<html lang="${diagram.lang}">
<head>
  <meta charset="utf-8"/>
  <title>${esc(diagram.title)}</title>
  <style>
    html, body { margin: 0; background: #0e1116; color: #f4f1ea; font-family: "Hiragino Sans", "Yu Gothic", "Noto Sans CJK JP", "WenQuanYi Micro Hei", "DejaVu Sans", sans-serif; }
    main { padding: 16px; }
    .caption { margin-top: 12px; color: #a8b0bd; font-size: 14px; }
  </style>
</head>
<body>
  <main>
    ${svg.replace(/^<\?xml[^>]*>\s*/, "")}
    <p class="caption">${esc(labels.evidence)}: ${diagram.evidence.map(esc).join(", ")}</p>
  </main>
</body>
</html>`;
}

function fontCandidates(): string[] {
  const home = os.homedir();
  const windir = process.env.WINDIR || process.env.SystemRoot || "";
  return [
    path.join("/usr", "share", "fonts", "truetype", "wqy", "wqy-microhei.ttc"),
    path.join("/usr", "share", "fonts", "truetype", "droid", "DroidSansFallbackFull.ttf"),
    path.join("/usr", "share", "fonts", "opentype", "noto", "NotoSansCJK-Regular.ttc"),
    path.join("/usr", "share", "fonts", "truetype", "noto", "NotoSansCJK-Regular.ttc"),
    path.join("/usr", "share", "fonts", "truetype", "dejavu", "DejaVuSans.ttf"),
    path.join("/System", "Library", "Fonts", "ヒラギノ角ゴシック W3.ttc"),
    path.join("/System", "Library", "Fonts", "Hiragino Sans GB.ttc"),
    path.join("/Library", "Fonts", "Arial Unicode.ttf"),
    path.join(home, "Library", "Fonts", "NotoSansCJKjp-Regular.otf"),
    windir ? path.join(windir, "Fonts", "YuGothM.ttc") : "",
    windir ? path.join(windir, "Fonts", "meiryo.ttc") : "",
    windir ? path.join(windir, "Fonts", "msgothic.ttc") : "",
    windir ? path.join(windir, "Fonts", "arial.ttf") : "",
  ].filter((candidate) => candidate && existsSync(candidate));
}

function renderPngWithResvg(svg: string, width: number): Buffer | null {
  try {
    const { Resvg } = require("@resvg/resvg-js") as {
      Resvg: new (
        svg: string,
        options: Record<string, unknown>,
      ) => { render: () => { asPng: () => Buffer } };
    };
    const fonts = fontCandidates();
    const resvg = new Resvg(svg, {
      fitTo: { mode: "width", value: width },
      font: {
        loadSystemFonts: true,
        fontFiles: fonts,
        defaultFontFamily: "DejaVu Sans",
      },
    });
    return Buffer.from(resvg.render().asPng());
  } catch {
    return null;
  }
}

function chromeBinary(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    "google-chrome",
    "chromium",
    "chromium-browser",
    "chrome",
    path.join("/Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"),
    path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (candidate.includes(path.sep) || candidate.includes("/") || candidate.includes("\\")) {
      if (existsSync(candidate)) return candidate;
      continue;
    }
    const probe = spawnSync(candidate, ["--version"], { encoding: "utf8", windowsHide: true });
    if (probe.status === 0) return candidate;
  }
  return null;
}

function renderPngWithChrome(html: string, width: number, height: number): Buffer | null {
  const chrome = chromeBinary();
  if (!chrome) return null;
  const dir = path.join(os.tmpdir(), `prsides-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  const htmlPath = path.join(dir, "diagram.html");
  const pngPath = path.join(dir, "diagram.png");
  writeFileSync(htmlPath, html, "utf8");
  const fileUrl = pathToFileUrl(htmlPath);
  const result = spawnSync(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      `--window-size=${width},${height}`,
      `--screenshot=${pngPath}`,
      fileUrl,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  if (result.status !== 0 || !existsSync(pngPath)) return null;
  return require("node:fs").readFileSync(pngPath) as Buffer;
}

function pathToFileUrl(filePath: string): string {
  const resolved = path.resolve(filePath).replace(/\\/g, "/");
  if (/^[A-Za-z]:/.test(resolved)) {
    return `file:///${resolved}`;
  }
  return `file://${resolved}`;
}

export function renderDiagram(diagram: Diagram): RenderResult {
  const { svg, width, height } = renderSvg(diagram);
  const html = renderHtml(diagram, svg);
  const png = renderPngWithResvg(svg, width) ?? renderPngWithChrome(html, width, height);
  if (!png) {
    throw new Error("PNG export failed locally. Install @resvg/resvg-js or a local Chrome/Chromium.");
  }
  return { svg, html, png, width, height };
}

export function writeOutputs(outDir: string, basename: string, rendered: RenderResult): {
  png: string;
  svg: string;
  html: string;
} {
  mkdirSync(outDir, { recursive: true });
  const png = path.join(outDir, `${basename}.png`);
  const svg = path.join(outDir, `${basename}.svg`);
  const html = path.join(outDir, `${basename}.html`);
  writeFileSync(png, rendered.png);
  writeFileSync(svg, rendered.svg, "utf8");
  writeFileSync(html, rendered.html, "utf8");
  return { png, svg, html };
}
