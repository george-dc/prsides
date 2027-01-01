#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { analyzeDiff } from "./analyze.js";
import {
  collectLocalDiff,
  loadExampleTrees,
  loadSurroundingFiles,
  parseDiff,
  readDiffFile,
  summarizeTitle,
} from "./diff.js";
import { fetchPullRequest, parsePullUrl } from "./github.js";
import {
  assertDrawable,
  detectLang,
  groundDiagram,
  parseDiagram,
  skipMessage,
  type Diagram,
  type Lang,
  type SkipResult,
} from "./model.js";
import { renderDiagram, writeOutputs } from "./render.js";

interface Args {
  help: boolean;
  lang?: string;
  diff?: string;
  diagram?: string;
  out: string;
  title?: string;
  base?: string;
  head?: string;
  basename: string;
  collect: boolean;
  json: boolean;
  target?: string;
}

function printHelp(lang: Lang): void {
  if (lang === "ja") {
    console.log(`prsides — PR を1枚の前後図にする

使い方:
  prsides
  prsides --diff examples/cache-users/sample.diff --diagram examples/cache-users/diagram.json
  prsides https://github.com/owner/repo/pull/123

オプション:
  --diff <path>       差分ファイル
  --diagram <path>    エージェントが書いた図 JSON
  --out <dir>         出力先 (既定: prsides-out)
  --basename <name>   出力ファイル名 (既定: before-after)
  --title <text>      図のタイトル
  --base <ref>        比較元
  --head <ref>        比較先
  --lang ja|en        表示言語
  --collect           差分だけ出す
  --json              図 JSON を出す
  --help              この説明
`);
    return;
  }
  console.log(`prsides — Show a pull request as a before/after diagram on one image.

Usage:
  prsides
  prsides --diff examples/cache-users/sample.diff --diagram examples/cache-users/diagram.json
  prsides https://github.com/owner/repo/pull/123

Options:
  --diff <path>       Diff file
  --diagram <path>    Diagram JSON produced by the agent
  --out <dir>         Output directory (default: prsides-out)
  --basename <name>   Output basename (default: before-after)
  --title <text>      Diagram title
  --base <ref>        Base ref
  --head <ref>        Head ref
  --lang ja|en        Output language
  --collect           Print the collected diff
  --json              Print diagram JSON
  --help              Show this help
`);
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    help: false,
    out: "prsides-out",
    basename: "before-after",
    collect: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const next = () => argv[++i];
    if (token === "--help" || token === "-h") args.help = true;
    else if (token === "--lang") args.lang = next();
    else if (token === "--diff") args.diff = next();
    else if (token === "--diagram") args.diagram = next();
    else if (token === "--out") args.out = next();
    else if (token === "--title") args.title = next();
    else if (token === "--base") args.base = next();
    else if (token === "--head") args.head = next();
    else if (token === "--basename") args.basename = next();
    else if (token === "--collect") args.collect = true;
    else if (token === "--json") args.json = true;
    else if (!token.startsWith("-")) args.target = token;
  }
  return args;
}

function isSkip(value: Diagram | SkipResult): value is SkipResult {
  return "skip" in value && value.skip === true;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const lang = detectLang(args.lang);
  if (args.help) {
    printHelp(lang);
    return 0;
  }

  const cwd = process.cwd();
  let title = args.title ?? "";
  let diffText = "";
  let repoRoot: string | null = null;
  const extraDirs: string[] = [];

  if (args.target && parsePullUrl(args.target)) {
    const pull = parsePullUrl(args.target)!;
    const fetched = await fetchPullRequest(pull);
    title = args.title || fetched.title;
    diffText = fetched.diff;
  } else if (args.diff) {
    const diffPath = path.resolve(cwd, args.diff);
    diffText = readDiffFile(diffPath);
    extraDirs.push(path.dirname(diffPath));
    title = args.title || path.basename(path.dirname(diffPath));
  } else {
    const local = collectLocalDiff({ cwd, base: args.base, head: args.head });
    diffText = local.text;
    repoRoot = local.root;
    title = args.title || local.title;
  }

  const parsed = parseDiff(diffText);
  title = args.title || summarizeTitle(parsed, title || (lang === "ja" ? "変更の前後" : "Before and after"));

  if (args.collect) {
    process.stdout.write(diffText);
    return 0;
  }

  const files = loadSurroundingFiles(repoRoot, parsed.files, extraDirs);
  if (args.diff) {
    const exampleFiles = loadExampleTrees(path.dirname(path.resolve(cwd, args.diff)), parsed.files);
    for (const [key, value] of exampleFiles) files.set(key, value);
  }
  const corpus = { diffText, files };

  let diagram: Diagram;
  if (args.diagram) {
    const raw = JSON.parse(readFileSync(path.resolve(cwd, args.diagram), "utf8")) as unknown;
    diagram = parseDiagram(raw, lang);
    diagram.lang = lang;
    if (args.title) diagram.title = args.title;
    else if (!diagram.title) diagram.title = title;
  } else {
    const analyzed = analyzeDiff({ diff: parsed, title, lang });
    if (isSkip(analyzed)) {
      console.log(skipMessage(analyzed, lang));
      return 0;
    }
    diagram = analyzed;
  }

  const grounded = groundDiagram(diagram, corpus, parsed.files.map((file) => file.path));
  diagram = grounded.diagram;
  diagram.lang = lang;
  if (args.title) diagram.title = args.title;

  const undrawable = assertDrawable(diagram);
  if (undrawable) {
    console.log(skipMessage(undrawable, lang));
    return 0;
  }

  if (args.json) {
    console.log(JSON.stringify(diagram, null, 2));
    return 0;
  }

  const rendered = renderDiagram(diagram);
  const written = writeOutputs(path.resolve(cwd, args.out), args.basename, rendered);
  console.log(written.png);
  console.log(written.svg);
  console.log(written.html);
  for (const file of diagram.evidence) console.log(file);
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exitCode = 1;
  });
