import type { Diagram, DiagramKind, DiagramNode, Lang, SideCell, SkipResult, Status } from "./model.js";
import { skipReason } from "./model.js";
import type { ParsedDiff } from "./diff.js";
import { classifySkip } from "./diff.js";

interface Extracted {
  routes: string[];
  functions: string[];
  calls: string[];
  tables: string[];
  addedCalls: string[];
  removedCalls: string[];
  addedFunctions: string[];
  changedFunctions: string[];
  returns: string[];
}

const CALL_RE = /\b([A-Za-z_][\w]*\.[A-Za-z_][\w]*)\s*\(/g;
const FN_RE = /\b(?:function|def|fn)\s+([A-Za-z_][\w]*)/g;
const METHOD_RE = /\b(?:async\s+)?([A-Za-z_][\w]*)\s*\([^)]*\)\s*\{/g;
const TABLE_RE = /\b(?:FROM|INTO|UPDATE|TABLE)\s+([A-Za-z_][\w]*)/gi;
const ROUTE_RE = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/[^\s"'`]+)/g;
const STATUS_RE = /\bstatus\s*[:=]\s*(200|201|204|400|404|500)\b/g;

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function collect(re: RegExp, text: string, group = 1): string[] {
  const out: string[] = [];
  const copy = new RegExp(re.source, re.flags);
  let match: RegExpExecArray | null;
  while ((match = copy.exec(text))) {
    out.push(match[group]);
  }
  return out;
}

const BUILTIN_RECEIVER = /^(Date|Math|JSON|console|Object|Array|Promise|Map|Set|Number|String)$/;

function localReceivers(text: string): Set<string> {
  const names = new Set<string>();
  const re = /\b(?:const|let|var)\s+([A-Za-z_][\w]*)\s*=/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) names.add(match[1]);
  return names;
}

function exportedReceivers(text: string): Set<string> {
  const names = new Set<string>();
  const re = /\bexport\s+(?:const|let|var|function|class)\s+([A-Za-z_][\w]*)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) names.add(match[1]);
  return names;
}

function keepCall(call: string, locals: Set<string>, exported: Set<string>): boolean {
  const receiver = call.split(".")[0] ?? "";
  if (BUILTIN_RECEIVER.test(receiver)) return false;
  if (locals.has(receiver) && !exported.has(receiver)) return false;
  return true;
}

function fileChunks(diffText: string): Array<{ path: string; added: boolean; body: string }> {
  const chunks: Array<{ path: string; added: boolean; body: string }> = [];
  const parts = diffText.split(/^diff --git /m).filter(Boolean);
  for (const part of parts) {
    const header = part.split("\n", 1)[0] ?? "";
    const match = header.match(/a\/(.+) b\/(.+)$/);
    const filePath = match ? match[2] : "";
    chunks.push({
      path: filePath,
      added: part.includes("\nnew file mode ") || part.includes("\n--- /dev/null"),
      body: part,
    });
  }
  return chunks;
}

function extract(diff: ParsedDiff): Extracted {
  const all = diff.text;
  const added = diff.addedLines.join("\n");
  const removed = diff.removedLines.join("\n");
  const locals = localReceivers(all);
  const exported = exportedReceivers(all);
  const functions = unique([...collect(FN_RE, all), ...collect(METHOD_RE, all)]);
  const addedFunctions = unique([...collect(FN_RE, added), ...collect(METHOD_RE, added)]);
  const removedFunctions = unique([...collect(FN_RE, removed), ...collect(METHOD_RE, removed)]);
  const chunks = fileChunks(diff.text);
  const changedFunctions = functions.filter((name) => {
    const inAdded = added.includes(name);
    const inRemoved = removed.includes(name);
    if ((inAdded && inRemoved) || (removedFunctions.includes(name) && addedFunctions.includes(name))) return true;
    return chunks.some((chunk) => !chunk.added && chunk.body.includes(name) && /^[+-]/m.test(chunk.body));
  });
  return {
    routes: unique([...all.matchAll(ROUTE_RE)].map((match) => `${match[1]} ${match[2]}`)),
    functions,
    calls: unique(collect(CALL_RE, all)),
    tables: unique(collect(TABLE_RE, all).map((name) => name.toLowerCase() === name ? name : name)),
    addedCalls: unique(collect(CALL_RE, added)).filter((call) => keepCall(call, locals, exported)),
    removedCalls: unique(collect(CALL_RE, removed)).filter((call) => keepCall(call, locals, exported)),
    addedFunctions,
    changedFunctions: unique(changedFunctions),
    returns: unique(collect(STATUS_RE, all)),
  };
}

function cell(present: boolean, status: Status, detail?: string): SideCell {
  return detail ? { present, status, detail } : { present, status };
}

function node(
  order: number,
  name: string,
  evidence: string[],
  before: SideCell,
  after: SideCell,
): DiagramNode {
  return { id: name, name, order, evidence, before, after };
}

function pickKind(extracted: Extracted, diff: ParsedDiff): DiagramKind {
  const schemaHint =
    /\b(interface|type|schema|column|field)\b/i.test([...diff.addedLines, ...diff.removedLines].join("\n")) &&
    extracted.addedCalls.length === 0 &&
    extracted.changedFunctions.length === 0;
  if (schemaHint) return "schema";
  if (extracted.addedCalls.length > 0 || extracted.changedFunctions.length > 0 || extracted.routes.length > 0) {
    return "procedure";
  }
  if (diff.files.length > 1) return "structure";
  return "procedure";
}

function evidenceFor(name: string, diff: ParsedDiff): string[] {
  const hits = diff.files
    .filter((file) => diff.text.includes(file.path) && (diff.text.includes(name) || file.path.includes(name)))
    .map((file) => file.path);
  if (hits.length > 0) return hits.slice(0, 5);
  return diff.files.map((file) => file.path).slice(0, 5);
}

export function analyzeDiff(options: {
  diff: ParsedDiff;
  title: string;
  lang: Lang;
}): Diagram | SkipResult {
  const skip = classifySkip(options.diff, options.lang);
  if (skip) return skip;

  const extracted = extract(options.diff);
  const evidence = options.diff.files.map((file) => file.path).slice(0, 5);
  if (evidence.length === 0) {
    return { skip: true, code: "no-evidence", reason: skipReason("no-evidence", options.lang), evidence: [] };
  }

  const kind = pickKind(extracted, options.diff);
  const nodes: DiagramNode[] = [];
  let order = 0;

  for (const route of extracted.routes) {
    nodes.push(
      node(order++, route, evidenceFor(route, options.diff), cell(true, "unchanged"), cell(true, "unchanged")),
    );
  }

  const primary =
    extracted.changedFunctions[0] ||
    extracted.functions.find((name) => options.diff.text.includes(name)) ||
    extracted.addedFunctions[0];
  if (primary) {
    const changed = extracted.changedFunctions.includes(primary) || options.diff.removedLines.some((line) => line.includes(primary));
    const beforeDetail = extracted.tables[0] ? `SELECT ${extracted.tables[0]}` : undefined;
    const afterDetail = extracted.addedCalls[0] ? extracted.addedCalls[0] : beforeDetail;
    nodes.push(
      node(
        order++,
        primary,
        evidenceFor(primary, options.diff),
        cell(true, "unchanged", beforeDetail && options.diff.text.includes(extracted.tables[0] ?? "") ? `SELECT ${extracted.tables[0]}` : undefined),
        cell(true, changed ? "changed" : extracted.addedFunctions.includes(primary) ? "added" : "unchanged", afterDetail),
      ),
    );
  }

  for (const call of extracted.addedCalls) {
    if (nodes.some((item) => item.name === call)) continue;
    nodes.push(
      node(
        order++,
        call,
        evidenceFor(call, options.diff),
        cell(false, "unchanged"),
        cell(true, "added"),
      ),
    );
  }

  for (const call of extracted.removedCalls) {
    if (extracted.addedCalls.includes(call)) continue;
    if (nodes.some((item) => item.name === call)) continue;
    nodes.push(
      node(
        order++,
        call,
        evidenceFor(call, options.diff),
        cell(true, "removed"),
        cell(false, "unchanged"),
      ),
    );
  }

  for (const table of extracted.tables) {
    if (nodes.some((item) => item.name === table)) continue;
    const stillUsed = options.diff.addedLines.some((line) => line.includes(table)) || options.diff.contextLines.some((line) => line.includes(table));
    const wasUsed = options.diff.removedLines.some((line) => line.includes(table)) || options.diff.contextLines.some((line) => line.includes(table));
    const afterStatus: Status = stillUsed && wasUsed && extracted.addedCalls.length > 0 ? "changed" : stillUsed ? "unchanged" : "removed";
    nodes.push(
      node(
        order++,
        table,
        evidenceFor(table, options.diff),
        cell(wasUsed || !stillUsed, "unchanged", wasUsed ? `SELECT ${table}` : undefined),
        cell(stillUsed, afterStatus, stillUsed ? `SELECT ${table}` : undefined),
      ),
    );
  }

  if (extracted.returns.includes("200") || options.diff.text.includes("200")) {
    const label = options.diff.text.includes("JSON") || options.diff.text.includes("json") ? "200 JSON" : "200";
    if (options.diff.text.includes(label) || label === "200") {
      nodes.push(node(order++, label === "200 JSON" && options.diff.text.includes("200") ? (options.diff.text.includes("JSON") ? "200 JSON" : "200") : "200", evidence, cell(true, "unchanged"), cell(true, "unchanged")));
    }
  }

  if (kind === "structure" && nodes.length === 0) {
    for (const file of options.diff.files.slice(0, 8)) {
      const status: Status = file.status === "added" ? "added" : file.status === "removed" ? "removed" : "changed";
      nodes.push(
        node(
          order++,
          file.path,
          [file.path],
          cell(file.status !== "added", file.status === "removed" ? "removed" : "unchanged"),
          cell(file.status !== "removed", status),
        ),
      );
    }
  }

  if (nodes.length === 0) {
    return { skip: true, code: "trivial", reason: skipReason("trivial", options.lang), evidence };
  }

  const notes: string[] = [];
  if (extracted.addedCalls.length === 0 && extracted.changedFunctions.length === 0 && kind !== "structure") {
    notes.push(
      options.lang === "ja"
        ? "呼び出し関係を差分から確定できなかったため、確認できた名前だけを並べています。"
        : "Call relationships could not be confirmed; only names found in the diff are shown.",
    );
  }

  const diagram: Diagram = {
    version: 1,
    title: options.title,
    kind,
    kinds: [kind],
    lang: options.lang,
    evidence,
    notes,
    nodes,
    edges: [],
  };

  if (kind === "schema") {
    diagram.schema = {
      before: extracted.functions.map((name) => ({ name, status: "unchanged" as const, evidence })),
      after: extracted.functions.map((name) => ({ name, status: "unchanged" as const, evidence })),
    };
  }

  return diagram;
}
