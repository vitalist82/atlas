import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { prepareReader } from "../skills/atlas/reader.mjs";

const builder = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));

function example(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-reader-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const dir = path.join(repo, ".atlas");
  fs.mkdirSync(dir);
  const write = (file, value) => fs.writeFileSync(path.join(dir, file), JSON.stringify(value));
  fs.mkdirSync(path.join(repo, "cli"));
  fs.mkdirSync(path.join(repo, "jobs"));
  fs.writeFileSync(path.join(repo, "cli/main.py"), "from prices import price\n");
  fs.writeFileSync(path.join(repo, "jobs/main.py"), "from prices import price\n");
  fs.writeFileSync(path.join(repo, "prices.py"), "def price(): return 42\n");
  const groups = [
    { id: "graph", name: "Command line", paths: ["cli/**"] },
    { id: "flows", name: "Jobs", paths: ["jobs/**"] },
    { id: "prices", name: "Prices", paths: ["prices.py"] },
  ];
  const model = { name: "Shop", root: { id: "shop", name: "Shop", children: groups } };
  function build() {
    write("model.json", model);
    const out = path.join(dir, "custom.html");
    execFileSync(process.execPath, [builder, path.join(dir, "model.json"), "--out", out, "--no-source", "--no-history"], { stdio: "pipe" });
    const html = fs.readFileSync(out, "utf8");
    for (const [, js] of html.matchAll(/<script>(.*?)<\/script>/gs)) new Script(js);
    return { html, data: JSON.parse(html.match(/const DATA=(.*?)<\/script>/s)[1]) };
  }
  return { write, build, model, groups };
}

test("plain models get the reader and graph in one page with no compiler or workflow file", t => {
  const { build } = example(t);
  const { html, data } = build();
  assert.equal(data.home, "shop");
  assert.deepEqual(data.workflows, []);
  assert.equal(data.nodes.find(n => n.id === "shop").suggestedEntry, undefined);
  assert.equal(data.nodes.find(n => n.id === "graph").suggestedEntry, "f:cli/main.py");
  assert.equal(data.edges.length, 2);
  assert.match(html, /id="reader"/);
  assert.match(html, /href="#graph"/);
  assert.doesNotMatch(html, /<script src=|id="fn-data"|graph\.html/);
  assert.ok(!html.includes(process.cwd()));
});

test("nested entries use branch scope and workflow steps use repo scope", t => {
  const { model, groups, write, build } = example(t);
  groups[0].entry = "main.py";
  groups[1].section = "Background tasks";
  model.root = { id: "outside", name: "Context", kind: "world", children: [
    { id: "staff", kind: "actor", name: "Staff" },
    { ...model.root, kind: "system", entry: "jobs/main.py" },
  ] };
  const flow = { id: "buy & sell", name: "</script> $& <!--__READER__-->", steps: [
    { name: "Start", file: "cli/main.py", alternative: "jobs/main.py" },
    { name: "Calculate", file: "prices.py" }
  ] };
  write("actions.json", [flow]);
  model.workflows = "actions.json";
  const { data } = build();
  assert.equal(data.home, "shop");
  assert.equal(data.nodes.find(n => n.id === "shop").entry, "f:jobs/main.py");
  assert.equal(data.nodes.find(n => n.id === "graph").entry, "f:cli/main.py");
  assert.equal(data.nodes.find(n => n.id === "flows").section, "Background tasks");
  assert.equal(data.workflows[0].name, flow.name);
  assert.deepEqual(data.workflows[0].steps[0], { name: "Start", file: "f:cli/main.py", alternative: "f:jobs/main.py" });
  model.workflows = [flow];
  model.root.children.push({ id: "two", kind: "system", name: "Other" });
  const inline = build().data;
  assert.equal(inline.home, "outside");
  assert.deepEqual(inline.workflows, data.workflows);
});

test("broken entry, workflow, alternative and function links are actionable build errors", () => {
  const root = { id: "demo", name: "Demo", children: [{ id: "app" }, { id: "lib" }] };
  const nodes = new Map([
    [root.id, root], ["app", { parent: root.id, id: "app" }], ["lib", { parent: root.id, id: "lib" }],
    ...["app/run.ts", "lib/run.ts"].map(file => ["f:" + file, { kind: "file", path: file, id: "f:" + file, parent: file.split("/")[0] }]),
  ]);
  const step = { name: "Run", file: "app/run.ts" };
  const flow = { id: "go", name: "Go", steps: [step] };
  const check = (workflows = [flow], symbols) => prepareReader({ root, workflows }, ".", nodes, symbols && { symbols });
  assert.throws(() => check("../other.json"), /beside the model/);
  assert.throws(() => check([flow, flow]), /duplicate workflow id/);
  assert.throws(() => check([{ ...flow, steps: [] }]), /needs steps/);
  root.children[0].entry = "lib/run.ts";
  assert.throws(() => check(), /app.entry.*matched 0/);
  delete root.children[0].entry;
  step.alternative = "run.ts";
  assert.throws(() => check(), /step 1.alternative.*matched 2/);
  delete step.alternative;
  step.symbol = "start";
  assert.throws(() => check(), /enable typescriptSymbols/);
  assert.throws(() => check([flow], []), /start.*matched 0 declarations/);
  const declaration = { file: "app/run.ts", name: "start" };
  assert.throws(() => check([flow], [declaration, declaration]), /start.*matched 2 declarations/);
});
