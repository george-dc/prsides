import { spawnSync } from "node:child_process";

export interface PullRef {
  owner: string;
  repo: string;
  number: number;
  url: string;
}

export function parsePullUrl(input: string): PullRef | null {
  const trimmed = input.trim();
  const match = trimmed.match(
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:[/?#].*)?$/i,
  );
  if (!match) return null;
  return {
    owner: match[1],
    repo: match[2].replace(/\.git$/, ""),
    number: Number(match[3]),
    url: `https://github.com/${match[1]}/${match[2]}/pull/${match[3]}`,
  };
}

function run(command: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true });
  return {
    ok: result.status === 0,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function ghAvailable(): boolean {
  const result = run("gh", ["--version"]);
  return result.ok;
}

async function fetchText(url: string, accept: string): Promise<string> {
  const headers: Record<string, string> = {
    Accept: accept,
    "User-Agent": "prsides",
  };
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, { headers });
  if (!response.ok) {
    throw new Error(`GitHub request failed (${response.status}) for ${url}`);
  }
  return response.text();
}

export async function fetchPullRequest(ref: PullRef): Promise<{ title: string; diff: string; files: string[] }> {
  if (ghAvailable()) {
    const view = run("gh", ["pr", "view", ref.url, "--json", "title,files"]);
    const diff = run("gh", ["pr", "diff", ref.url]);
    if (view.ok && diff.ok) {
      const parsed = JSON.parse(view.stdout) as { title?: string; files?: Array<{ path: string }> };
      return {
        title: parsed.title || `PR #${ref.number}`,
        diff: diff.stdout,
        files: (parsed.files ?? []).map((file) => file.path),
      };
    }
  }

  const metaText = await fetchText(
    `https://api.github.com/repos/${ref.owner}/${ref.repo}/pulls/${ref.number}`,
    "application/vnd.github+json",
  );
  const meta = JSON.parse(metaText) as { title?: string };
  const diff = await fetchText(
    `https://api.github.com/repos/${ref.owner}/${ref.repo}/pulls/${ref.number}`,
    "application/vnd.github.diff",
  );
  const filesText = await fetchText(
    `https://api.github.com/repos/${ref.owner}/${ref.repo}/pulls/${ref.number}/files?per_page=100`,
    "application/vnd.github+json",
  );
  const files = (JSON.parse(filesText) as Array<{ filename: string }>).map((file) => file.filename);
  return {
    title: meta.title || `PR #${ref.number}`,
    diff,
    files,
  };
}
