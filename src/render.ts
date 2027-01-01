import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { Diagram, DiagramNode, Lang, SchemaField, SideCell, Status } from "./model.js";
import { statusLabel } from "./model.js";

const require = createRequire(import.meta.url);

const COLORS = {
  bg: "#ffffff",
  ink: "#111827",
  muted: "#4b5563",
  line: "#d1d5db",
  panel: "#f8fafc",
  unchanged: { fill: "#f3f4f6", stroke: "#9ca3af", text: "#374151", chip: "#6b7280" },
  added: { fill: "#dcfce7", stroke: "#16a34a", text: "#14532d", chip: "#15803d" },
  removed: { fill: "#fee2e2", stroke: "#dc2626", text: "#7f1d1d", chip: "#b91c1c" },
  changed: { fill: "#fef9c3", stroke: "#ca8a04", text: "#713f12", chip: "#a16207" },
};

const WIDTH = 1600;
const PAD = 36;
const COL_GAP = 28;
const HEADER_H = 118;
const LEGEND_H = 56;
const COL_TITLE_H = 44;
const ROW_H = 92;
const FOOTER_BASE = 88;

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
        absent: "なし",
        legend: "色だけに頼らず、ラベルでも示します",
      }
    : {
        before: "Before",
        after: "After",
        evidence: "Evidence files",
        notes: "Relationships not drawn",
        absent: "None",
        legend: "Labels are shown in addition to color",
      };
}

function boxHeight(diagram: Diagram): number {
  if (diagram.kind === "schema" && diagram.schema) {
    const rows = Math.max(diagram.schema.before.length, diagram.schema.after.length, 1);
    return HEADER_H + LEGEND_H + COL_TITLE_H + rows * 52 + footerHeight(diagram);
  }
  const rows = Math.max(diagram.nodes.length, 1);
  return HEADER_H + LEGEND_H + COL_TITLE_H + rows * ROW_H + footerHeight(diagram);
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
  absentLabel: string,
): string {
  if (!side.present) {
    return `
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="#fafafa" stroke="#e5e7eb" stroke-dasharray="6 5"/>
      <text x="${x + 18}" y="${y + 36}" font-size="18" fill="#9ca3af">${esc(absentLabel)}</text>
      <text x="${x + 18}" y="${y + 62}" font-size="15" fill="#9ca3af">${esc(name)}</text>
    `;
  }
  const colors = palette(side.status);
  const label = statusLabel(side.status, lang);
  const detail = side.detail ? wrap(side.detail, 42) : [];
  return `
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="2"/>
    <rect x="${x}" y="${y}" width="8" height="${h}" rx="4" fill="${colors.stroke}"/>
    <text x="${x + 22}" y="${y + 32}" font-size="20" font-weight="700" fill="${COLORS.ink}">${esc(name)}</text>
    <rect x="${x + w - 118}" y="${y + 14}" width="102" height="26" rx="13" fill="${colors.chip}"/>
    <text x="${x + w - 67}" y="${y + 32}" font-size="13" font-weight="700" fill="#ffffff" text-anchor="middle">${esc(label)}</text>
    ${detail
      .map(
        (line, index) =>
          `<text x="${x + 22}" y="${y + 58 + index * 18}" font-size="14" fill="${colors.text}">${esc(line)}</text>`,
      )
      .join("")}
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
      <rect x="${x}" y="${y + 12}" width="22" height="22" rx="5" fill="${colors.fill}" stroke="${colors.stroke}"/>
      <text x="${x + 30}" y="${y + 28}" font-size="15" fill="${COLORS.ink}">${esc(label)}</text>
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
  const bodyTop = HEADER_H + LEGEND_H + COL_TITLE_H;

  const rows: string[] = [];
  if (diagram.kind === "schema" && diagram.schema) {
    alignedFields(diagram).forEach((field, index) => {
      const y = bodyTop + index * 52;
      const beforeSide: SideCell = field.before
        ? { present: true, status: field.before.status, detail: field.before.type }
        : { present: false, status: "unchanged" };
      const afterSide: SideCell = field.after
        ? { present: true, status: field.after.status, detail: field.after.type }
        : { present: false, status: "unchanged" };
      rows.push(renderCell(leftX, y, colW, 44, field.name, beforeSide, diagram.lang, labels.absent));
      rows.push(renderCell(rightX, y, colW, 44, field.name, afterSide, diagram.lang, labels.absent));
    });
  } else {
    diagram.nodes.forEach((node: DiagramNode, index: number) => {
      const y = bodyTop + index * ROW_H;
      rows.push(renderCell(leftX, y + 8, colW, ROW_H - 16, node.name, node.before, diagram.lang, labels.absent));
      rows.push(renderCell(rightX, y + 8, colW, ROW_H - 16, node.name, node.after, diagram.lang, labels.absent));
    });
  }

  const footerY = height - footerHeight(diagram) + 28;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" role="img" aria-label="${esc(diagram.title)}">
  <rect width="100%" height="100%" fill="${COLORS.bg}"/>
  <text x="${PAD}" y="46" font-size="28" font-weight="700" fill="${COLORS.ink}">${esc(diagram.title)}</text>
  <text x="${PAD}" y="74" font-size="15" fill="${COLORS.muted}">${esc(diagram.kinds.join(" + "))}</text>
  ${renderLegend(diagram.lang, 96)}
  <rect x="${leftX}" y="${HEADER_H + LEGEND_H}" width="${colW}" height="${COL_TITLE_H - 8}" rx="8" fill="${COLORS.panel}"/>
  <rect x="${rightX}" y="${HEADER_H + LEGEND_H}" width="${colW}" height="${COL_TITLE_H - 8}" rx="8" fill="${COLORS.panel}"/>
  <text x="${leftX + 16}" y="${HEADER_H + LEGEND_H + 26}" font-size="18" font-weight="700" fill="${COLORS.ink}">${esc(labels.before)}</text>
  <text x="${rightX + 16}" y="${HEADER_H + LEGEND_H + 26}" font-size="18" font-weight="700" fill="${COLORS.ink}">${esc(labels.after)}</text>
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
    html, body { margin: 0; background: #fff; color: #111827; font-family: "Hiragino Sans", "Yu Gothic", "Noto Sans CJK JP", "WenQuanYi Micro Hei", "DejaVu Sans", sans-serif; }
    main { padding: 16px; }
    .caption { margin-top: 12px; color: #4b5563; font-size: 14px; }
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
