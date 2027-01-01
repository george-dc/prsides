# prsides

Show a pull request as a before/after diagram on one image.

![Cache GET /users/:id responses for 30 seconds](examples/cache-users/before-after.png)

```bash
npx skills add george-dc/prsides
```

## Usage

Local diff (three-dot from the merge-base):

```bash
npm install
npm run build
node dist/cli.js
```

Sample diff:

```bash
node dist/cli.js --diff examples/cache-users/sample.diff --diagram examples/cache-users/diagram.json --title "Cache GET /users/:id responses for 30 seconds" --lang ja
```

GitHub PR:

```bash
node dist/cli.js https://github.com/owner/repo/pull/123
```

`--lang ja` or `--lang en` overrides the runtime locale. The CLI writes PNG, SVG, HTML, and the evidence file list.

The agent skill reads the diff, writes diagram JSON, and asks this CLI to render it.

## What is not diagrammed

- Dependency updates only
- Typos, wording, or comments only
- Lockfile only
- Formatting only
- Small fixes with no structural change

Those cases return 「この変更は一枚図にできない」 or the English equivalent, with the reason.
