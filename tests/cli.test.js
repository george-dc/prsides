import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "dist", "cli.js");

function run(args, cwd = root) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
}

test("sample diff with diagram JSON writes a left/right PNG", () => {
  const out = mkdtempSync(path.join(os.tmpdir(), "prsides-sample-"));
  const result = run([
    "--diff",
    path.join("examples", "cache-users", "sample.diff"),
    "--diagram",
    path.join("examples", "cache-users", "diagram.json"),
    "--title",
    "Cache GET /users/:id responses for 30 seconds",
    "--out",
    out,
    "--lang",
    "en",
  ]);
  assert.equal(result.status, 0, result.stderr);
  const png = path.join(out, "before-after.png");
  assert.equal(existsSync(png), true);
  const bytes = readFileSync(png);
  assert.equal(bytes[0], 0x89);
  assert.equal(bytes[1], 0x50);
  assert.equal(bytes[2], 0x4e);
  assert.equal(bytes[3], 0x47);
  assert.match(result.stdout, /api\.ts/);
  const svg = readFileSync(path.join(out, "before-after.svg"), "utf8");
  assert.match(svg, /Before/);
  assert.match(svg, /After/);
  assert.match(svg, /Added/);
  assert.match(svg, /Changed/);
  assert.match(svg, /Unchanged/);
  assert.match(svg, /Removed/);
  assert.match(svg, /Color is not enough\. Each box also says Added, Removed, Changed, or Unchanged\./);
  assert.match(svg, /cache\.get/);
  assert.match(svg, /cache\.set/);
  assert.match(svg, /30 seconds/);
  assert.match(svg, /getUser/);
  assert.match(svg, /#0e1116/);
  assert.doesNotMatch(svg, /なし|追加|削除|変更|そのまま|変更前|変更後/);
  const beforeNames = [...svg.matchAll(/data-name="([^"]+)" data-side="before"/g)].map((match) => match[1]);
  const afterNames = [...svg.matchAll(/data-name="([^"]+)" data-side="after"/g)].map((match) => match[1]);
  assert.deepEqual(beforeNames, afterNames);
});

test("sample diff without JSON still writes a PNG", () => {
  const out = mkdtempSync(path.join(os.tmpdir(), "prsides-auto-"));
  const result = run([
    "--diff",
    path.join("examples", "cache-users", "sample.diff"),
    "--out",
    out,
    "--lang",
    "en",
  ]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(existsSync(path.join(out, "before-after.png")), true);
  const svg = readFileSync(path.join(out, "before-after.svg"), "utf8");
  assert.match(svg, /Color is not enough\. Each box also says Added, Removed, Changed, or Unchanged\./);
  assert.doesNotMatch(svg, />None</);
});

test("lockfile-only diffs are not diagrammed", () => {
  const result = run(["--diff", path.join("tests", "fixtures", "lockfile.diff"), "--lang", "en"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /This change cannot be shown as a one-page diagram/);
  assert.match(result.stdout, /Lockfile-only change/);
});

test("nodes missing from the diff are dropped", () => {
  const out = mkdtempSync(path.join(os.tmpdir(), "prsides-drop-"));
  const result = run([
    "--diff",
    path.join("examples", "cache-users", "sample.diff"),
    "--diagram",
    path.join("tests", "fixtures", "invented-node.json"),
    "--out",
    out,
    "--lang",
    "en",
    "--json",
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /InventedService/);
  assert.match(result.stdout, /getUser/);
});
