import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const builder = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));

test("current TypeScript declarations, typed calls, JSX and exclusions survive the full build", t => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-symbols-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  function write(name, text) {
    const file = path.join(repo, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  write("tsconfig.json", JSON.stringify({ files: [], references: [{ path: "./tsconfig.app.json" }] }));
  write("tsconfig.app.json", JSON.stringify({ include: ["src"], compilerOptions: {
    paths: { "@app/*": ["./src/*"] }, jsx: "preserve", moduleResolution: "bundler", module: "ESNext"
  } }));
  write("src/store.ts", [
    "export const total = (n: number) => n + 1;",
    "export class Ledger {",
    "  constructor(readonly n: number) {}",
    "  read(): number;",
    "  read() { return total(this.n); }",
    "}",
    "export const formatter = { show(n: number) { return total(n); } };",
  ].join("\n"));
  write("src/index.ts", 'export { Ledger, formatter, total as sum } from "./store";');
  write("src/react.d.ts", 'declare module "react" { export function memo<T>(value: T): T; }');
  write("src/screen.tsx", [
    'import { Ledger, sum, formatter } from "@app/index";',
    'import { memo as wrap } from "react";',
    'const save = () => sum(2);',
    'const Button = wrap(() => <button onClick={save}/>);',
    'export function Screen(after: () => void) {',
    '  const run = () => formatter.show(new Ledger(2).read());',
    '  run(); after();',
    '  return <Button/>;',
    '}',
  ].join("\n"));
  write("src/screen.test.ts", 'export const exercise = () => true;');
  write("src/screen.stories.tsx", 'export const Sample = () => null;');
  write(".atlas/model.json", JSON.stringify({
    name: "Example", typescriptSymbols: true, exclude: ["**/*.test.*","**/*.stories.*"],
    workflows: [{ id: "read", name: "Read a balance", steps: [
      { file: "store.ts", name: "Read the ledger", symbol: "Ledger.read" }
    ] }],
    root: { id: "w", name: "Example", children: [{ id: "app", name: "App", paths: ["src/**"] }] },
  }));
  function git(...args) { execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" }); }
  git("init", "-q"); git("add", "src");
  git("-c","user.name=Atlas","-c","user.email=atlas@example.invalid","commit","-qm","Add example");
  git("mv","src/screen.test.ts","src/example.ts");
  git("-c","user.name=Atlas","-c","user.email=atlas@example.invalid","commit","-qm","Promote an example");
  // Exercise compiler discovery as if the example project had installed TypeScript itself.
  fs.mkdirSync(path.join(repo,"node_modules"));
  fs.symlinkSync(path.dirname(require.resolve("typescript/package.json")), path.join(repo,"node_modules/typescript"), "junction");
  execFileSync(process.execPath,[builder,path.join(repo,".atlas/model.json")],{ stdio:"pipe" });
  const result = name => fs.readFileSync(path.join(repo,".atlas",name),"utf8");
  const html = result("atlas.html");
  const detail = JSON.parse(html.match(/id="fn-data">(.*?)<\/script>/s)[1]);
  const data = JSON.parse(html.match(/const DATA=(.*?)<\/script>/s)[1]);
  assert.equal(data.workflows[0].steps[0].file, "f:src/store.ts");
  assert.equal(data.workflows[0].steps[0].symbol, "Ledger.read");
  assert.equal(detail.symbols.find(s => s.name === "Ledger.read").line,5);
  assert.equal(detail.symbols.find(s => s.name === "formatter.show").kind,"method");
  const relations = detail.edges.map(([a,b,label,line]) => [detail.symbols[a].name,detail.symbols[b].name,label,line]);
  for (const edge of [
    ["Ledger.read","total","calls",5], ["save","total","calls",3],
    ["Button","save","onClick",4], ["Screen","Button","renders",8],
    ["Screen","Screen.run","calls",7], ["Screen.run","Ledger.constructor","calls",6],
    ["Screen.run","Ledger.read","calls",6], ["Screen.run","formatter.show","calls",6],
  ]) assert.ok(relations.some(r => JSON.stringify(r) === JSON.stringify(edge)), "missing " + edge);
  assert.ok(detail.unresolved.some(([i,name,,line]) => detail.symbols[i].name === "Screen" && name === "after" && line === 7));
  assert.equal(data.nodes.find(n => n.path === "src/screen.tsx").symbolCount,4);
  const files = Object.keys(JSON.parse(result("index.json")));
  const diffs = Object.values(JSON.parse(result("diffs.json"))).flatMap(Object.keys);
  assert.ok(diffs.includes("src/store.ts"));
  const changed = data.history.commits.flatMap(c => c.files.map(f => f.p));
  assert.equal(data.history.commits[0].out,2);
  assert.ok(data.history.commits[1].files.some(f => f.p === "src/example.ts" && f.st === "A" && !f.from));
  assert.ok(!JSON.stringify(Object.values(JSON.parse(result("diffs.json")))).includes("screen.test.ts"));
  assert.deepEqual([...files, ...diffs, ...changed, ...Object.keys(JSON.parse(result("source.json"))),
    ...detail.symbols.map(s => s.file)].filter(p => /\.(test|stories)\./.test(p)),[]);
});
