---
name: prsides
description: Turn a pull request or git diff into one before/after diagram image. Use when asked to visualize a PR, show what changed, or make a before/after figure for GitHub or X.
---

# prsides

Show a pull request as a before/after diagram on one image. Left is before, right is after. This is not a review dashboard.

## When to use

- The user asks what a PR or diff changed
- The user wants a figure for a PR, GitHub, or X
- A local three-dot diff or a GitHub PR URL is available

## Do not diagram

If the change is only one of these, do not invent a diagram. Reply with `This change cannot be shown as a one-page diagram` and the reason:

- Dependency updates only
- Typos, wording, or comments only
- Lockfile only
- Formatting only
- Small fixes with no structural change

## Steps

1. Collect the change.
   - Local: run the CLI with no URL. It uses the three-dot diff from the merge-base.
   - File: `prsides --diff path/to/change.diff`
   - GitHub: `prsides https://github.com/owner/repo/pull/123` (uses `gh` login or the public API; never store tokens)
2. If the CLI prints the skip sentence, stop.
3. Read the diff and the surrounding files named in it.
4. Choose at most two kinds from the change shape:
   - Control flow changed: `procedure` or `sequence`
   - Component wiring changed: `structure`
   - Data shape changed: `schema`
5. Write intermediate diagram JSON. Use only names that appear in the diff or surrounding code: functions, APIs, tables, files.
6. If a relationship cannot be confirmed, omit it and add a short note.
7. Render with the CLI. Do not ask an image model to draw text.

```bash
npx prsides --diff change.diff --diagram diagram.json --out prsides-out --lang en
```

From this repository:

```bash
npm install
npm run build
node dist/cli.js --diff examples/cache-users/sample.diff --diagram examples/cache-users/diagram.json --title "Cache GET /users/:id responses for 30 seconds" --out examples/cache-users --lang en --basename before-after
```

## Diagram JSON

```json
{
  "version": 1,
  "title": "PR title or one-sentence summary",
  "summary": "One sentence on what changed, using only names from the diff",
  "kind": "procedure",
  "kinds": ["procedure"],
  "evidence": ["api.ts", "cache.ts"],
  "notes": [],
  "nodes": [
    {
      "id": "getUser",
      "name": "getUser",
      "order": 0,
      "evidence": ["api.ts"],
      "before": { "present": true, "status": "unchanged", "detail": "SELECT from users" },
      "after": { "present": true, "status": "changed", "detail": "cache.get first" }
    }
  ],
  "edges": []
}
```

Rules the CLI enforces:

- Drop nodes whose names are not in the diff or surrounding code
- Drop changes with no evidence files
- Keep at most 5 evidence files
- Left/right rows stay aligned by `order`
- Status is `unchanged` | `added` | `removed` | `changed`
- Labels are Unchanged / Added / Removed / Changed

## Colors and labels

The diagram uses a dark background.

- Muted gray + Unchanged
- Green + Added
- Red + Removed
- Yellow + Changed

Do not rely on color alone.

## Output

The CLI writes:

- `before-after.png`
- `before-after.svg`
- `before-after.html`
- Evidence file paths on stdout

Show the PNG. List the evidence files. Do not auto-comment on the PR.
