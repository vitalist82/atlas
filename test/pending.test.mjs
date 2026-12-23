import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";

const builder = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));

function example(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-pending-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  function write(name, text) {
    const file = path.join(repo, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  function git(...args) {
    return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: "pipe" });
  }
  git("init", "-q");
  git("config", "core.autocrlf", "false");
  write(".gitignore", "/.atlas/\nignored.js\n");
  write("src/main.js", 'import "./old.js";\n');
  write("src/old.js", "export const old = 1;\n");
  write("src/new.js", "export const next = 2;\n");
  const model = {
    name: "Example", exclude: ["**/*.test.js"],
    root: { id: "app", name: "Example", children: [{ id: "code", name: "Code", paths: ["src/**"] }] },
  };
  function commit() {
    git("add", ".");
    git("-c", "user.name=Atlas", "-c", "user.email=atlas@example.invalid", "-c", "commit.gpgsign=false",
      "commit", "-qm", "Initial example");
  }
  function build(...args) {
    write(".atlas/model.json", JSON.stringify(model));
    execFileSync(process.execPath, [builder, path.join(repo, ".atlas/model.json"), ...args], { stdio: "pipe" });
    const html = fs.readFileSync(path.join(repo, ".atlas/atlas.html"), "utf8");
    const { history, source } = JSON.parse(html.match(/const DATA=(.*?)<\/script>/s)[1]);
    return { html, history, source, pending: history?.pending };
  }
  return { write, git, model, commit, build };
}

test("pending changes compare HEAD to the working tree once, with import changes and offline patches", t => {
  const { write, git, commit, build } = example(t);
  write("src/removed.js", "export const removed = true;\n");
  write("src/before.js", "export const moved = 1;\n");
  commit();
  write("src/main.js", 'import "./intermediate.js";\n');
  write("src/staged.js", "export const staged = true;\n");
  git("add", "src");
  write("src/main.js", 'import "./new.js";\n');
  git("mv", "src/before.js", "src/after name.js");
  git("rm", "src/removed.js");
  write("src/nový file.js", 'const text = "</script>";\r\nexport { text };\r\n');
  write("src/ignored.js", "ignored\n");
  write("src/skip.test.js", "excluded contents\n");
  write("notes.txt", "unmapped contents\n");
  const index = git("ls-files", "--stage");
  const { html, history, pending } = build();
  assert.equal(git("ls-files", "--stage"), index);
  assert.equal(history.commits.length, 1);
  assert.equal(pending.unborn, false);
  assert.equal(pending.out, 2);
  assert.equal(pending.files.length, 5);
  const files = Object.fromEntries(pending.files.map(f => [f.p, f]));
  assert.deepEqual(Object.fromEntries(pending.files.map(f => [f.p, f.st])), {
    "src/main.js": "M", "src/staged.js": "A", "src/after name.js": "R", "src/removed.js": "D", "src/nový file.js": "?",
  });
  assert.equal(files["src/after name.js"].from, "src/before.js");
  assert.equal(files["src/removed.js"].n, "code");
  assert.equal(files["src/nový file.js"].add, 2);
  assert.equal(files["src/main.js"].add, 1);
  assert.equal(files["src/main.js"].del, 1);
  assert.deepEqual(pending.edges, {
    add: [["f:src/main.js", "f:src/new.js"]], del: [["f:src/main.js", "f:src/old.js"]],
  });
  assert.match(pending.patches["src/main.js"], /\+import "\.\/new\.js"/);
  assert.match(pending.patches["src/removed.js"], /-export const removed/);
  assert.match(pending.patches["src/nový file.js"], /\+const text = "<\/script>";\n\+export/);
  assert.doesNotMatch(JSON.stringify(pending), /intermediate|ignored|excluded contents|unmapped contents|skip\.test|notes\.txt/);
  for (const [, js] of html.matchAll(/<script>(.*?)<\/script>/gs)) new Script(js);
  assert.match(html, /id="pendingToggle"/);
  assert.match(html, /id="pendingFiles"/);
  assert.match(html, /id="showEdges"/);
});

test("a rename across an exclusion shows only the visible side, including in the patch", t => {
  const { write, git, commit, build } = example(t);
  const incoming = "export const incoming = 'visible in the new version';\n".repeat(4);
  const outgoing = "export const outgoing = 'visible in the old version';\n".repeat(4);
  write("src/private.test.js", incoming + "// excluded before\n");
  write("src/outgoing.js", outgoing);
  commit();
  git("mv", "src/private.test.js", "src/incoming.js");
  git("mv", "src/outgoing.js", "src/destination.test.js");
  write("src/incoming.js", incoming);
  write("src/destination.test.js", outgoing + "// excluded after\n");
  const { pending } = build();
  assert.equal(pending.files.length, 2);
  assert.equal(pending.files.find(f => f.p === "src/incoming.js").st, "A");
  assert.equal(pending.files.find(f => f.p === "src/outgoing.js").st, "D");
  assert.match(pending.patches["src/incoming.js"], /\+export const incoming/);
  assert.match(pending.patches["src/outgoing.js"], /-export const outgoing/);
  assert.doesNotMatch(JSON.stringify(pending), /\.test\.js|excluded before|excluded after/);
});

test("pending patches are masked, capped, and optional independently of history", t => {
  const { write, model, commit, build } = example(t);
  commit();
  write("src/main.js", 'const token = "example-test-value";\n');
  write("src/new file.js", 'console.log("working content");\n'.repeat(30));
  const { pending } = build();
  assert.match(pending.patches["src/main.js"], /\[secret removed\]/);
  assert.doesNotMatch(JSON.stringify(pending), /example-test-value/);
  const capped = build("--diff-cap", "80").pending.patches;
  assert.equal(Object.values(capped).join("").length, 80);
  assert.match(Object.values(capped)[0], /… \(cut\)$/);
  for (const option of ["--no-source", "--no-diffs"]) {
    const result = build(option);
    assert.equal(result.pending.files.length, 2);
    assert.equal(result.pending.patches, undefined);
    assert.equal(result.source, option === "--no-source" ? null : "source.json");
    if (option === "--no-diffs") assert.equal(result.history.diffs, null);
    assert.ok(!result.html.includes("working content"));
  }
  model.source = false;
  assert.equal(build().pending.patches, undefined);
  const withoutPending = build("--no-pending");
  assert.equal(withoutPending.pending, undefined);
  assert.equal(withoutPending.history.commits.length, 1);
  model.pending = false;
  assert.equal(build().pending, undefined);
  assert.equal(build("--no-history").history, null);
});

test("a repository before its first commit and a clean checkout both support repeated builds", t => {
  const { git, write, build, commit } = example(t);
  write(".gitignore", "/.atlas/model.json\n");
  git("add", ".gitignore", "src/main.js");
  const { pending } = build();
  assert.equal(pending.unborn, true);
  assert.equal(pending.files.filter(f => f.st === "?").length, 2);
  assert.equal(pending.files.find(f => f.p === "src/main.js").st, "A");
  assert.equal(pending.out, 1);
  assert.deepEqual(build().pending, pending);
  write(".gitignore", "/.atlas/\n");
  commit();
  const clean = build().pending;
  assert.equal(clean.unborn, false);
  assert.deepEqual(clean.files, []);
  assert.equal(clean.out, 0);
  assert.equal(clean.patches, undefined);
});
