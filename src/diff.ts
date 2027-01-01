import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { GroundingCorpus, Lang, SkipCode, SkipResult } from "./model.js";
import { skipReason } from "./model.js";

export interface DiffFile {
  path: string;
  oldPath?: string;
  status: "added" | "removed" | "modified" | "renamed";
}

export interface ParsedDiff {
  text: string;
  files: DiffFile[];
  addedLines: string[];
  removedLines: string[];
  contextLines: string[];
}

export interface CollectedChange {
  title: string;
  diff: ParsedDiff;
  corpus: GroundingCorpus;
  source: "local" | "file" | "github";
}

const LOCKFILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "bun.lock",
  "cargo.lock",
  "poetry.lock",
  "pipfile.lock",
  "composer.lock",
  "gemfile.lock",
  "go.sum",
  "flake.lock",
]);

const DEP_FILES = new Set([
  "package.json",
  "go.mod",
  "cargo.toml",
  "requirements.txt",
  "requirements-dev.txt",
  "pyproject.toml",
  "pipfile",
  "gemfile",
  "composer.json",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
]);

export function toPosix(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

export function parseDiff(text: string): ParsedDiff {
  const files: DiffFile[] = [];
  const addedLines: string[] = [];
  const removedLines: string[] = [];
  const contextLines: string[] = [];
  let current: DiffFile | null = null;

  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith("diff --git ")) {
      const match = raw.match(/^diff --git a\/(.+) b\/(.+)$/);
      if (match) {
        current = { path: toPosix(match[2]), oldPath: toPosix(match[1]), status: "modified" };
        files.push(current);
      }
      continue;
    }
    if (raw.startsWith("+++ ")) {
      const next = raw.slice(4).replace(/^b\//, "").trim();
      if (next !== "/dev/null" && current) current.path = toPosix(next);
      if (next === "/dev/null" && current) current.status = "removed";
      continue;
    }
    if (raw.startsWith("--- ")) {
      const prev = raw.slice(4).replace(/^a\//, "").trim();
      if (prev === "/dev/null" && current) current.status = "added";
      continue;
    }
    if (raw.startsWith("rename from ") && current) {
      current.oldPath = toPosix(raw.slice("rename from ".length));
      current.status = "renamed";
      continue;
    }
    if (raw.startsWith("rename to ") && current) {
      current.path = toPosix(raw.slice("rename to ".length));
      current.status = "renamed";
      continue;
    }
    if (raw.startsWith("+") && !raw.startsWith("+++")) {
      addedLines.push(raw.slice(1));
      continue;
    }
    if (raw.startsWith("-") && !raw.startsWith("---")) {
      removedLines.push(raw.slice(1));
      continue;
    }
    if (raw.startsWith(" ")) {
      contextLines.push(raw.slice(1));
    }
  }

  if (files.length === 0) {
    for (const line of text.split(/\r?\n/)) {
      const plus = line.match(/^\+\+\+ [ab]\/(.+)$/);
      if (plus) files.push({ path: toPosix(plus[1]), status: "modified" });
    }
  }

  return { text, files: uniqueFiles(files), addedLines, removedLines, contextLines };
}

function uniqueFiles(files: DiffFile[]): DiffFile[] {
  const seen = new Set<string>();
  const out: DiffFile[] = [];
  for (const file of files) {
    if (seen.has(file.path)) continue;
    seen.add(file.path);
    out.push(file);
  }
  return out;
}

export function readDiffFile(filePath: string): string {
  return readFileSync(filePath, "utf8");
}

function runGit(args: string[], cwd: string): { ok: boolean; stdout: string; stderr: string } {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  return {
    ok: result.status === 0,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

export function findRepoRoot(cwd: string): string | null {
  const result = runGit(["rev-parse", "--show-toplevel"], cwd);
  if (!result.ok) return null;
  return result.stdout.trim();
}

function detectBaseRef(cwd: string, explicit?: string): string | null {
  if (explicit) return explicit;
  const candidates = ["origin/main", "origin/master", "main", "master"];
  for (const ref of candidates) {
    const result = runGit(["rev-parse", "--verify", ref], cwd);
    if (result.ok) return ref;
  }
  return null;
}

export function collectLocalDiff(options: {
  cwd: string;
  base?: string;
  head?: string;
}): { text: string; title: string; root: string } {
  const root = findRepoRoot(options.cwd);
  if (!root) {
    throw new Error("Not a git repository.");
  }
  const head = options.head ?? "HEAD";
  const base = detectBaseRef(root, options.base);
  let text = "";
  if (base) {
    const merge = runGit(["merge-base", base, head], root);
    const from = merge.ok ? merge.stdout.trim() : base;
    const diff = runGit(["diff", "--no-color", `${from}...${head}`], root);
    if (!diff.ok) {
      throw new Error(diff.stderr || "git diff failed");
    }
    text = diff.stdout;
  }
  if (!text.trim()) {
    const unstaged = runGit(["diff", "--no-color", "HEAD"], root);
    const staged = runGit(["diff", "--no-color", "--cached"], root);
    text = `${staged.stdout}${unstaged.stdout}`;
  }
  const titleResult = runGit(["log", "-1", "--pretty=%s", head], root);
  const title = titleResult.ok && titleResult.stdout.trim() ? titleResult.stdout.trim() : "Local diff";
  return { text, title, root };
}

export function loadSurroundingFiles(root: string | null, files: DiffFile[], extraDirs: string[] = []): Map<string, string> {
  const loaded = new Map<string, string>();
  const tryRead = (abs: string, key: string) => {
    if (!existsSync(abs)) return;
    try {
      loaded.set(toPosix(key), readFileSync(abs, "utf8"));
    } catch {
      // Ignore unreadable files; grounding stays conservative.
    }
  };

  for (const file of files) {
    if (root) tryRead(path.join(root, file.path), file.path);
    for (const dir of extraDirs) {
      tryRead(path.join(dir, file.path), file.path);
      tryRead(path.join(dir, path.basename(file.path)), file.path);
    }
  }

  if (root) {
    for (const file of files) {
      const dir = path.dirname(file.path);
      if (dir === ".") continue;
      // Keep surrounding reads bounded: only the changed files themselves.
    }
  }
  return loaded;
}

export function loadExampleTrees(exampleDir: string, files: DiffFile[]): Map<string, string> {
  const loaded = new Map<string, string>();
  for (const side of ["before", "after"]) {
    const sideDir = path.join(exampleDir, side);
    if (!existsSync(sideDir)) continue;
    for (const file of files) {
      const abs = path.join(sideDir, file.path);
      if (!existsSync(abs)) continue;
      const key = `${side}/${file.path}`;
      loaded.set(toPosix(key), readFileSync(abs, "utf8"));
      loaded.set(toPosix(file.path), readFileSync(abs, "utf8"));
    }
  }
  return loaded;
}

function basenameLower(filePath: string): string {
  return path.posix.basename(toPosix(filePath)).toLowerCase();
}

function isLockfile(filePath: string): boolean {
  return LOCKFILES.has(basenameLower(filePath));
}

function isDepFile(filePath: string): boolean {
  return DEP_FILES.has(basenameLower(filePath));
}

function stripComment(line: string): string {
  return line
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/, "")
    .replace(/#.*$/, "")
    .trim();
}

function normalizeFormat(line: string): string {
  return stripComment(line).replace(/\s+/g, "");
}

function isCommentOrBlank(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("*/") ||
    trimmed.startsWith("<!--")
  );
}

function looksLikeDependencyLine(line: string): boolean {
  const trimmed = stripComment(line);
  if (!trimmed) return true;
  return (
    /^["']?[\w@./-]+["']?\s*[:=]\s*["']?[\^~>=<*\d]/.test(trimmed) ||
    /^(require|require-dev|dependencies|devDependencies|peerDependencies)\b/.test(trimmed) ||
    /^[\w.-]+\s*[><=~!]+\s*[\d.]/.test(trimmed)
  );
}

export function classifySkip(diff: ParsedDiff, lang: Lang): SkipResult | null {
  if (diff.files.length === 0 && !diff.text.trim()) {
    return { skip: true, code: "trivial", reason: skipReason("trivial", lang), evidence: [] };
  }

  const paths = diff.files.map((file) => file.path);
  if (paths.length > 0 && paths.every(isLockfile)) {
    return { skip: true, code: "lockfile", reason: skipReason("lockfile", lang), evidence: paths.slice(0, 5) };
  }

  const meaningfulAdded = diff.addedLines.filter((line) => !isCommentOrBlank(line));
  const meaningfulRemoved = diff.removedLines.filter((line) => !isCommentOrBlank(line));

  if (meaningfulAdded.length === 0 && meaningfulRemoved.length === 0) {
    const onlyComments =
      diff.addedLines.some((line) => isCommentOrBlank(line) && line.trim()) ||
      diff.removedLines.some((line) => isCommentOrBlank(line) && line.trim());
    const code: SkipCode = onlyComments ? "wording" : "format";
    return { skip: true, code, reason: skipReason(code, lang), evidence: paths.slice(0, 5) };
  }

  const formatOnly =
    meaningfulAdded.map(normalizeFormat).sort().join("\n") === meaningfulRemoved.map(normalizeFormat).sort().join("\n") &&
    meaningfulAdded.length > 0;
  if (formatOnly) {
    return { skip: true, code: "format", reason: skipReason("format", lang), evidence: paths.slice(0, 5) };
  }

  const nonMeta = paths.filter((file) => !isLockfile(file) && !isDepFile(file));
  if (nonMeta.length === 0 && paths.some(isDepFile)) {
    const depLines = [...meaningfulAdded, ...meaningfulRemoved];
    if (depLines.every(looksLikeDependencyLine)) {
      return { skip: true, code: "deps", reason: skipReason("deps", lang), evidence: paths.slice(0, 5) };
    }
  }

  const structural = hasStructuralSignal(diff);
  if (!structural) {
    const wordingOnly = [...meaningfulAdded, ...meaningfulRemoved].every(isWordingLine);
    const code: SkipCode = wordingOnly ? "wording" : "trivial";
    return { skip: true, code, reason: skipReason(code, lang), evidence: paths.slice(0, 5) };
  }

  return null;
}

function isWordingLine(line: string): boolean {
  const trimmed = stripComment(line);
  if (!trimmed) return true;
  if (/[{}();=]/.test(trimmed) && /[A-Za-z_][\w]*\s*\(/.test(trimmed)) return false;
  if (/\b(function|class|interface|type|struct|SELECT|FROM|cache\.|import|export)\b/.test(trimmed)) return false;
  return /['"`]/.test(trimmed) || /^[\w\s.,!?'"-]+$/.test(trimmed);
}

export function hasStructuralSignal(diff: ParsedDiff): boolean {
  const blob = [...diff.addedLines, ...diff.removedLines].join("\n");
  return (
    /\b(function|def|class|interface|struct|fn)\b/.test(blob) ||
    /\b[A-Za-z_][\w]*\.[A-Za-z_][\w]*\s*\(/.test(blob) ||
    /\b(GET|POST|PUT|PATCH|DELETE)\s+\//.test(blob) ||
    /\b(SELECT|INSERT|UPDATE|DELETE|FROM)\b/i.test(blob) ||
    /\b(cache|redis|ttl)\b/i.test(blob) ||
    diff.files.some((file) => file.status === "added" || file.status === "removed")
  );
}

export function summarizeTitle(diff: ParsedDiff, fallback: string): string {
  if (fallback && fallback !== "Local diff") return fallback;
  const file = diff.files[0]?.path;
  if (!file) return fallback;
  if (diff.files.length === 1) return `Change ${file}`;
  return `Change ${diff.files.length} files including ${file}`;
}
