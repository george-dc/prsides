export type Lang = "ja" | "en";

export type Status = "unchanged" | "added" | "removed" | "changed";

export type DiagramKind = "procedure" | "sequence" | "structure" | "schema";

export type SkipCode =
  | "deps"
  | "wording"
  | "lockfile"
  | "format"
  | "trivial"
  | "no-evidence"
  | "unconfirmed";

export interface SideCell {
  present: boolean;
  status: Status;
  detail?: string;
}

export interface DiagramNode {
  id: string;
  name: string;
  order: number;
  evidence: string[];
  before: SideCell;
  after: SideCell;
}

export interface DiagramEdge {
  from: string;
  to: string;
  side: "before" | "after" | "both";
  status: Status;
  label?: string;
  evidence: string[];
}

export interface SchemaField {
  name: string;
  type?: string;
  status: Status;
  evidence: string[];
}

export interface Diagram {
  version: 1;
  title: string;
  summary?: string;
  kind: DiagramKind;
  kinds: DiagramKind[];
  lang: Lang;
  evidence: string[];
  notes: string[];
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  schema?: {
    before: SchemaField[];
    after: SchemaField[];
  };
}

export interface SkipResult {
  skip: true;
  code: SkipCode;
  reason: string;
  evidence: string[];
}

export interface GroundingCorpus {
  diffText: string;
  files: Map<string, string>;
}

export interface ValidationIssue {
  level: "drop" | "error";
  message: string;
}

const STATUSES: Status[] = ["unchanged", "added", "removed", "changed"];
const KINDS: DiagramKind[] = ["procedure", "sequence", "structure", "schema"];

export function isStatus(value: unknown): value is Status {
  return typeof value === "string" && STATUSES.includes(value as Status);
}

export function isKind(value: unknown): value is DiagramKind {
  return typeof value === "string" && KINDS.includes(value as DiagramKind);
}

export function detectLang(explicit?: string): Lang {
  if (explicit === "ja") return "ja";
  return "en";
}

export function statusLabel(status: Status, lang: Lang): string {
  if (lang === "ja") {
    if (status === "added") return "追加";
    if (status === "removed") return "削除";
    if (status === "changed") return "変更";
    return "そのまま";
  }
  if (status === "added") return "Added";
  if (status === "removed") return "Removed";
  if (status === "changed") return "Changed";
  return "Unchanged";
}

export function skipMessage(result: SkipResult, lang: Lang): string {
  if (lang === "ja") {
    return `この変更は一枚図にできない: ${result.reason}`;
  }
  return `This change cannot be shown as a one-page diagram: ${result.reason}`;
}

export function skipReason(code: SkipCode, lang: Lang): string {
  const table: Record<SkipCode, { ja: string; en: string }> = {
    deps: {
      ja: "依存関係の更新だけです。",
      en: "Only dependency updates.",
    },
    wording: {
      ja: "誤字・文言・コメントだけの変更です。",
      en: "Only typos, wording, or comments.",
    },
    lockfile: {
      ja: "lockfile だけの変更です。",
      en: "Lockfile-only change.",
    },
    format: {
      ja: "フォーマットだけの変更です。",
      en: "Formatting-only change.",
    },
    trivial: {
      ja: "図にできる構造の変化がありません。",
      en: "No structural change that can be diagrammed.",
    },
    "no-evidence": {
      ja: "根拠ファイルがないため描けません。",
      en: "No evidence files to ground a diagram.",
    },
    unconfirmed: {
      ja: "差分から関係を確認できませんでした。",
      en: "Relationships could not be confirmed from the diff.",
    },
  };
  return table[code][lang];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function parseSide(value: unknown, fallbackPresent: boolean): SideCell {
  if (value == null) {
    return { present: false, status: fallbackPresent ? "unchanged" : "unchanged" };
  }
  const rec = asRecord(value);
  if (!rec) {
    return { present: fallbackPresent, status: "unchanged" };
  }
  const present = rec.present === false ? false : rec.present === true ? true : fallbackPresent;
  const status = isStatus(rec.status) ? rec.status : present ? "unchanged" : "unchanged";
  const detail = asString(rec.detail);
  return detail ? { present, status, detail } : { present, status };
}

function parseNode(value: unknown, index: number): DiagramNode | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const name = asString(rec.name)?.trim();
  if (!name) return null;
  const id = asString(rec.id)?.trim() || name;
  const order = typeof rec.order === "number" && Number.isFinite(rec.order) ? rec.order : index;
  return {
    id,
    name,
    order,
    evidence: asStringArray(rec.evidence),
    before: parseSide(rec.before, true),
    after: parseSide(rec.after, true),
  };
}

function parseEdge(value: unknown): DiagramEdge | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const from = asString(rec.from)?.trim();
  const to = asString(rec.to)?.trim();
  if (!from || !to) return null;
  const side = rec.side === "before" || rec.side === "after" || rec.side === "both" ? rec.side : "both";
  const status = isStatus(rec.status) ? rec.status : "unchanged";
  const label = asString(rec.label);
  const edge: DiagramEdge = { from, to, side, status, evidence: asStringArray(rec.evidence) };
  if (label) edge.label = label;
  return edge;
}

function parseField(value: unknown): SchemaField | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const name = asString(rec.name)?.trim();
  if (!name) return null;
  const field: SchemaField = {
    name,
    status: isStatus(rec.status) ? rec.status : "unchanged",
    evidence: asStringArray(rec.evidence),
  };
  const type = asString(rec.type);
  if (type) field.type = type;
  return field;
}

export function parseDiagram(input: unknown, lang: Lang): Diagram {
  const rec = asRecord(input);
  if (!rec) {
    throw new Error(lang === "ja" ? "図 JSON がオブジェクトではありません。" : "Diagram JSON is not an object.");
  }
  const title = asString(rec.title)?.trim() || (lang === "ja" ? "変更の前後" : "Before and after");
  const summary = asString(rec.summary)?.trim();
  const kind = isKind(rec.kind) ? rec.kind : "procedure";
  const kindsRaw = Array.isArray(rec.kinds) ? rec.kinds.filter(isKind) : [kind];
  const kinds = (kindsRaw.length > 0 ? kindsRaw : [kind]).slice(0, 2);
  const nodes = Array.isArray(rec.nodes)
    ? rec.nodes.map(parseNode).filter((node): node is DiagramNode => node !== null)
    : [];
  const edges = Array.isArray(rec.edges)
    ? rec.edges.map(parseEdge).filter((edge): edge is DiagramEdge => edge !== null)
    : [];
  const notes = asStringArray(rec.notes);
  const evidence = asStringArray(rec.evidence).slice(0, 5);
  const diagram: Diagram = {
    version: 1,
    title,
    summary: summary || undefined,
    kind: kinds[0] ?? kind,
    kinds,
    lang: rec.lang === "ja" || rec.lang === "en" ? rec.lang : lang,
    evidence,
    notes,
    nodes: nodes.sort((a, b) => a.order - b.order),
    edges,
  };
  const schemaRec = asRecord(rec.schema);
  if (schemaRec) {
    diagram.schema = {
      before: Array.isArray(schemaRec.before)
        ? schemaRec.before.map(parseField).filter((field): field is SchemaField => field !== null)
        : [],
      after: Array.isArray(schemaRec.after)
        ? schemaRec.after.map(parseField).filter((field): field is SchemaField => field !== null)
        : [],
    };
  }
  return diagram;
}

export function corpusText(corpus: GroundingCorpus): string {
  const parts = [corpus.diffText];
  for (const [file, content] of corpus.files) {
    parts.push(file, content);
  }
  return parts.join("\n");
}

export function nameAppears(name: string, text: string): boolean {
  if (!name) return false;
  if (text.includes(name)) return true;
  const compact = name.replace(/\s+/g, "");
  if (compact !== name && text.includes(compact)) return true;
  return false;
}

function fileListed(file: string, files: Iterable<string>): boolean {
  const normalized = file.replace(/\\/g, "/");
  for (const candidate of files) {
    const other = candidate.replace(/\\/g, "/");
    if (other === normalized || other.endsWith(`/${normalized}`) || normalized.endsWith(`/${other}`)) {
      return true;
    }
  }
  return false;
}

export function groundDiagram(diagram: Diagram, corpus: GroundingCorpus, diffFiles: string[]): {
  diagram: Diagram;
  issues: ValidationIssue[];
} {
  const issues: ValidationIssue[] = [];
  const text = corpusText(corpus);
  const knownFiles = [...corpus.files.keys(), ...diffFiles];

  const evidence = diagram.evidence.filter((file) => {
    const ok = fileListed(file, knownFiles) || corpus.diffText.includes(file);
    if (!ok) {
      issues.push({ level: "drop", message: `Dropped unknown evidence file: ${file}` });
    }
    return ok;
  }).slice(0, 5);

  if (evidence.length === 0) {
    issues.push({ level: "error", message: "No grounded evidence files." });
  }

  const nodes = diagram.nodes.filter((node) => {
    if (!nameAppears(node.name, text)) {
      issues.push({ level: "drop", message: `Dropped node not found in diff or surrounding code: ${node.name}` });
      return false;
    }
    const nodeEvidence = node.evidence.length > 0 ? node.evidence : evidence;
    const grounded = nodeEvidence.filter((file) => fileListed(file, knownFiles) || corpus.diffText.includes(file));
    const changed = node.before.status !== "unchanged" || node.after.status !== "unchanged" || !node.before.present || !node.after.present;
    if (changed && grounded.length === 0 && evidence.length === 0) {
      issues.push({ level: "drop", message: `Dropped change with no evidence files: ${node.name}` });
      return false;
    }
    node.evidence = grounded.slice(0, 5);
    if (node.before.detail && !nameAppears(node.before.detail, text) && !detailLooksDescriptive(node.before.detail, text)) {
      node.before.detail = undefined;
    }
    if (node.after.detail && !nameAppears(node.after.detail, text) && !detailLooksDescriptive(node.after.detail, text)) {
      node.after.detail = undefined;
    }
    return true;
  });

  const nodeIds = new Set(nodes.map((node) => node.id));
  const nodeNames = new Set(nodes.map((node) => node.name));
  const edges = diagram.edges.filter((edge) => {
    const fromOk = nodeIds.has(edge.from) || nodeNames.has(edge.from);
    const toOk = nodeIds.has(edge.to) || nodeNames.has(edge.to);
    if (!fromOk || !toOk) {
      issues.push({
        level: "drop",
        message: `Dropped unconfirmed relationship: ${edge.from} -> ${edge.to}`,
      });
      return false;
    }
    return true;
  });

  let schema = diagram.schema;
  if (schema) {
    schema = {
      before: schema.before.filter((field) => keepField(field, text, knownFiles, issues)),
      after: schema.after.filter((field) => keepField(field, text, knownFiles, issues)),
    };
  }

  const notes = [...diagram.notes];
  for (const issue of issues) {
    if (issue.level === "drop" && issue.message.startsWith("Dropped unconfirmed")) {
      notes.push(issue.message);
    }
  }

  let summary = diagram.summary;
  if (summary && !nameAppears(summary, text) && !detailLooksDescriptive(summary, text)) {
    issues.push({ level: "drop", message: "Dropped summary not found in the diff or surrounding code." });
    summary = undefined;
  }

  return {
    diagram: {
      ...diagram,
      summary,
      evidence,
      nodes,
      edges,
      schema,
      notes: unique(notes).slice(0, 6),
    },
    issues,
  };
}

function keepField(field: SchemaField, text: string, knownFiles: string[], issues: ValidationIssue[]): boolean {
  if (!nameAppears(field.name, text)) {
    issues.push({ level: "drop", message: `Dropped schema field not in diff: ${field.name}` });
    return false;
  }
  if (field.status !== "unchanged" && field.evidence.length === 0) {
    issues.push({ level: "drop", message: `Dropped schema change with no evidence: ${field.name}` });
    return false;
  }
  if (field.evidence.some((file) => !fileListed(file, knownFiles) && !text.includes(file))) {
    field.evidence = field.evidence.filter((file) => fileListed(file, knownFiles) || text.includes(file));
  }
  return true;
}

function detailLooksDescriptive(detail: string, text: string): boolean {
  const tokens = detail
    .split(/[^A-Za-z0-9_./:-]+/)
    .map((token) => token.replace(/^[.:/-]+|[.:/-]+$/g, ""))
    .filter((token) => token.length >= 3);
  if (tokens.length === 0) return true;
  return tokens.every((token) => text.includes(token) || isCommonWord(token));
}

function isCommonWord(token: string): boolean {
  return /^(the|and|for|from|with|hit|miss|skip|return|returns|always|first|only|json|http|seconds|table|row|read|cached|store)$/i.test(token);
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

export function assertDrawable(diagram: Diagram): SkipResult | null {
  if (diagram.evidence.length === 0) {
    return {
      skip: true,
      code: "no-evidence",
      reason: skipReason("no-evidence", diagram.lang),
      evidence: [],
    };
  }
  if (diagram.kind === "schema") {
    const fields = (diagram.schema?.before.length ?? 0) + (diagram.schema?.after.length ?? 0);
    if (fields === 0) {
      return {
        skip: true,
        code: "unconfirmed",
        reason: skipReason("unconfirmed", diagram.lang),
        evidence: diagram.evidence,
      };
    }
    return null;
  }
  if (diagram.nodes.length === 0) {
    return {
      skip: true,
      code: "unconfirmed",
      reason: skipReason("unconfirmed", diagram.lang),
      evidence: diagram.evidence,
    };
  }
  return null;
}
