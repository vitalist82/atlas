import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { workspace, inventory } from "../skills/atlas/local/inventory.mjs";
import { build, index, query } from "../skills/atlas/local/core.mjs";
import { acquire, serve, engine } from "../skills/atlas/local/owner.mjs";

function fixture(t) {
  const box = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas-local-")));
  const root = path.join(box, "subject");
  const home = path.join(box, "cache");
  const saved = process.env.ATLAS_HOME;
  process.env.ATLAS_HOME = home;
  t.after(() => {
    if (saved) process.env.ATLAS_HOME = saved;
    else delete process.env.ATLAS_HOME;
    fs.rmSync(box, { recursive: true, force: true, maxRetries: 5 });
  });
  fs.mkdirSync(root);
  function write(p, text) {
    const file = path.join(root, p);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  function cli(...args) {
    return JSON.parse(
      execFileSync(process.execPath, ["skills/atlas/auto.mjs", ...args, "--root", root, "--json"], {
        encoding: "utf8",
      })
    );
  }
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "--no-optional-locks",
        "-C",
        root,
        "-c",
        "user.name=Atlas",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      { encoding: "utf8" }
    );
  return { root, box, home, write, cli, git, ws: workspace(root) };
}

test("fresh folder, corrupt cache, hostile inputs and authenticated reader", async (t) => {
  const { root, box, ws, write, cli } = fixture(t);
  write("main.py", 'print("</script>")\npassword = "MARKER"');
  write(".env", "MARKER");
  write("secrets.json", "MARKER");
  write("package.json", '{"scripts":{"build":"echo hi > sentinel"}}');
  write("../outside/bad.py", "MARKER");
  fs.symlinkSync(path.join(box, "outside"), path.join(root, "other"), "junction");
  const before = fs.readdirSync(root, { recursive: true });
  const first = cli("scan");
  assert.equal(first.counts.discovered, 2);
  assert.equal(first.revision, null);
  assert.ok(!JSON.stringify(inventory(ws)).includes("MARKER"));
  const item = cli("search", "--query", "print").results[0];
  const e = cli("evidence", "--id", item.id);
  assert.match(e.text, /script/);
  assert.doesNotMatch(e.text, /MARKER/);
  assert.deepEqual(fs.readdirSync(root, { recursive: true }), before);
  fs.writeFileSync(path.join(ws.dir, "graph"), "broken");
  write(".atlas/model.json", "MARKER");
  const second = cli("scan");
  assert.equal(first.snapshot, second.snapshot);
  assert.deepEqual(first.areas, second.areas);
  const lock = await acquire(ws);
  const { base, code } = await serve(ws, lock);
  const client = await acquire(ws);
  try {
    assert.equal((await fetch(base)).status, 200);
    const post = (body, origin = base, session = "") =>
      fetch(base + "/api", {
        method: "POST",
        headers: { origin, "content-type": "application/json", "x-atlas": session },
        body: JSON.stringify(body),
      });
    const login = { method: "login", args: { code } };
    assert.equal((await post(login, "https://invalid.example")).status, 403);
    const { session } = await (await post(login)).json();
    assert.equal((await post(login)).status, 403);
    assert.equal((await post({ method: "overview" })).status, 403);
    for (const method of ["map", "diagram", "saved"]) assert.equal((await post({ method })).status, 403);
    const viewer = await fetch(base + "/diagram");
    assert.match(viewer.headers.get("content-security-policy"), /sandbox allow-scripts/);
    assert.doesNotMatch(await viewer.text(), /main\.py|PRIVATE_MARKER/);
    assert.equal((await (await post({ method: "overview" }, base, session)).json()).snapshot, first.snapshot);
    for (const method of ["publish", "guide"]) assert.equal((await post({ method }, base, session)).status, 403);
    assert.equal((await post({ method: "evidence", args: { id: "../bad" } }, base, session)).status, 400);
  } finally {
    await client.request("stop");
  }
});

test("browser launch is private, origin restricted, single use and available on reattach", async (t) => {
  const { ws, write, root } = fixture(t);
  write("entry.py", "print('hello')");
  const first = await serve(ws, await acquire(ws), { browser: true });
  const client = await acquire(ws);
  try {
    const second = await client.request("open", { browser: true });
    assert.notEqual(first.file, second.file);
    assert.deepEqual(fs.readdirSync(root), ["entry.py"]);
    for (const { base, file } of [first, second]) {
      assert.equal(path.dirname(file), ws.dir);
      const html = fs.readFileSync(file, "utf8");
      const code = html.match(/name="code" value="([^"]+)"/)[1];
      assert.ok(!file.includes(code));
      assert.ok(html.includes('action="' + base + '/pair"'));
      const submit = (origin, value = code) =>
        fetch(base + "/pair", {
          method: "POST",
          body: new URLSearchParams({ code: value }).toString(),
          headers: { origin, "content-type": "application/x-www-form-urlencoded" },
        });
      assert.equal((await submit("https://example.invalid")).status, 403);
      assert.equal((await submit("null", "wrong")).status, 403);
      const response = await submit("null");
      assert.equal(response.status, 200);
      assert.equal(fs.existsSync(file), false);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.ok(!(await response.text()).includes(code));
      assert.equal((await submit("null")).status, 403);
    }
    const manual = await client.request("open");
    assert.ok(manual.code && !manual.file);
    assert.equal(
      (
        await fetch(first.base + "/api", {
          method: "POST",
          headers: { origin: "null", "content-type": "application/json" },
          body: JSON.stringify({ method: "login", args: { code: manual.code } }),
        })
      ).status,
      403
    );
  } finally {
    await client.request("stop");
  }
});

function visits(write) {
  write("tsconfig.json", '{"files":[],"references":[{"path":"tsconfig.app.json"}]}');
  write("tsconfig.app.json", '{"include":["src"],"compilerOptions":{"strict":true,"paths":{"@/*":["./src/*"]}}}');
  write("src/api.ts", 'export async function reschedule(id:string){return fetch("/visits/"+id,{method:"PUT"})}');
  write("src/barrel.ts", 'export {reschedule} from "./api"');
  write(
    "src/controls.tsx",
    `type Props={done: (id:string)=>void};
export function Dialog({done}:Props){
  const submit=async()=>{ if(!valid) return; try { await done("ok"); close() } catch { retry() } };
  return <button onClick={submit}>Reschedule visit</button>
}
export function Other({done}:Props){return <button onClick={()=>done("other")}>Archive</button>}
export function Drop({done}:Props){return <div onDrop={()=>done("drop")}>Drop here</div>}`
  );
  write(
    "src/main.tsx",
    `import { Dialog, Drop, Other } from "./controls";
import {reschedule} from "@/barrel";
function useVisits({after}:{after:(id:string)=>void}){
  const save=async(id:string)=>{await reschedule(id); after(id); void refresh()};
  return {save};
}
export function App(){
  const show=(id:string)=>focus(id);
  const {save}=useVisits({after:show});
  const archive=(id:string)=>remove(id);
  return <><Dialog done={save}/><Other done={archive}/><Drop done={id=>save(id)}/></>
}`
  );
  write(
    "src/main.test.tsx",
    'import {App} from "./main"; it("retries rejected reschedule",()=>{render(<App/>);click("Reschedule visit"); expect(retry).toHaveBeenCalled()})'
  );
  write("src/main.stories.tsx", "export const Basic=()=> <div/>");
}
test("compiler joins a hook and prop in both directions without leaking a sibling handler", async (t) => {
  const { ws, write } = fixture(t);
  visits(write);
  const g = await build(ws),
    ctx = index(g);
  const get = (name) => g.items.find((i) => i.name === name)?.id;
  const forward = query(ctx, "trace", { id: get("Dialog.submit") }).results.map((r) => r.item.name);
  assert.ok(forward.includes("reschedule") && forward.includes("App.show"), JSON.stringify(forward));
  assert.ok(!forward.includes("App.archive"));
  const reverse = query(ctx, "trace", { id: get("App.show"), reverse: true });
  assert.ok(reverse.results.some((r) => r.item.name === "Dialog.submit"));
  write(
    "src/second.tsx",
    'import {Dialog} from "./controls"; export function Calendar(){return <Dialog done={id=>alert(id)}/>}'
  );
  const next = await build(ws);
  const links = next.edges.filter((e) => e.from === get("Dialog.submit") && e.name === "done");
  assert.equal(links.length, 2);
  assert.ok(links.every((e) => e.alternatives === 1 && e.provenance === "Candidate" && e.bindings[0].line));
});

test("visible action reaches both entry points, guards, rejection, refresh and test evidence", async (t) => {
  const { ws, write, cli } = fixture(t);
  visits(write);
  const ctx = index(await build(ws));
  const result = query(ctx, "trace", { query: "Reschedule visit" });
  assert.equal(result.item.name, "Reschedule visit");
  assert.ok(result.steps.results.some((e) => e.kind === "guard"));
  assert.ok(result.steps.results.some((e) => e.kind === "rejection"));
  assert.ok(result.steps.results.some((e) => e.effect === "refresh" && e.background));
  assert.ok(result.alternatives.results.some((i) => i.name === "Drop here"));
  assert.equal(result.tests.results[0].status, "not_run");
  assert.equal(cli("trace", "--query", "Reschedule visit").item.id, result.item.id);
  for (const e of result.steps.results) assert.ok(query(ctx, "evidence", { id: e.site.id }).text);
});
test("alternate vocabulary, aliases, JSX, translation labels and route pairs", async (t) => {
  const { ws, write } = fixture(t);
  write("messages.json", '{"export":"Print receipts"}');
  write("view.jsx", 'export function Basket(){return <button onClick={()=>send() } aria-label={t("export")}/> }');
  write(
    "routes.tsx",
    'import {Basket} from "./view"; const a=createFileRoute("/store")({beforeLoad:check});const b=createLazyFileRoute("/store")({component:Basket})'
  );
  const g = await build(ws);
  assert.equal(g.items.find((i) => i.name === "/store" && i.kind === "area").members.length >= 2, true);
  assert.equal(query(index(g), "trace", { query: "Print receipts" }).item.name, "Print receipts");
});

import { capture, compare } from "../skills/atlas/local/review.mjs";
test("Git boundaries, rename, task baseline, mixed declarations and omissions", async (t) => {
  const { ws, write, root, git } = fixture(t);
  git("init", "-q");
  write(
    "app.tsx",
    "function save(){ if(!ok) return; persist() }\nexport const Form=()=> <button onClick={save}>Publish</button>\nconst note=1;\n"
  );
  write("old.txt", "unchanged\n");
  write("del.txt", "remove\n");
  write(".gitignore", "hidden\n");
  write("hidden", "MARKER");
  write(".env", "MARKER");
  git("add", ".");
  const check = async (args) => compare(ws, index(await build(ws)), args);
  assert.equal((await check({ staged: true })).meta.counts.files, 4);
  git("commit", "-qm", "base");
  write("prior.txt", "before task");
  const pin = capture(ws, { session: "session", turn: "one" });
  assert.equal(pin.preexisting, 1);
  git("mv", "old.txt", "renamed.txt");
  git("rm", "-q", "del.txt");
  write(
    "app.tsx",
    "function save(){ if(!allowed) return; publish() }\nexport const Form=()=> <button onClick={save}>Publish</button>\nconst note=1;\n"
  );
  git("add", "app.tsx");
  write(
    "app.tsx",
    "function save(){ if(!allowed) return; publish() }\nexport const Form=()=> <button onClick={save}>Publish</button>\nconst note=2;\n"
  );
  write("empty", "");
  write("raw.bin", Buffer.from([1, 0, 2]));
  const state = () => [
    git("status", "--short", "--ignored"),
    git("ls-files", "--stage"),
    git("for-each-ref"),
    fs.readFileSync(path.join(root, ".git", "index")).toString("base64"),
  ];
  const before = state();
  const review = await check({ task: pin.task });
  const result = review.result();
  assert.equal(result.counts.files, 5);
  assert.equal(result.counts.insertions, 2);
  assert.equal(result.counts.deletions, 3);
  assert.equal(result.counts.explained, 1);
  assert.ok(result.counts["linked but unexplained"] >= 1);
  assert.ok(result.files.results.some((f) => f.status === "renamed"));
  assert.equal(result.counts.nonText, 3);
  const primary = result.ranges.results.find((r) => r.actions.length);
  assert.match(review.read({ id: primary.oldEvidence }).text, /!ok/);
  assert.match(review.read({ id: primary.newEvidence }).text, /!allowed/);
  assert.equal((await check({ staged: true })).meta.counts.files, 3);
  assert.equal((await check({ unstaged: true })).meta.counts.files, 4);
  assert.equal((await check({})).meta.counts.files, 6);
  assert.deepEqual(before, state());
  assert.equal(capture(ws, { session: "session", turn: "one" }).task, pin.task);
  await assert.rejects(check({ task: "missing" }), /unavailable/);
  git("add", ".");
  git("commit", "-qm", "all");
  assert.equal((await check({})).meta.clean, true);
  assert.equal((await check({ base: "HEAD^", head: "HEAD" })).meta.counts.files, 6);
});

import { setTimeout as delay } from "node:timers/promises";
test("two clients, stale links, rapid edits, malformed syntax, rename, delete, rebuild", async (t) => {
  const { ws, write, root } = fixture(t);
  visits(write);
  const lock = await acquire(ws);
  await serve(ws, lock);
  const [a, b] = await Promise.all([acquire(ws), acquire(ws)]);
  try {
    async function next(prev) {
      for (let i = 0; i < 150; i++) {
        const r = await a.request("status");
        if (!r.stale && r.ready && r.snapshot !== prev) return r.snapshot;
        await delay(80);
      }
      assert.fail("Refresh timed out");
    }
    const first = await next();
    const id = (await b.request("search", { query: "Dialog.submit" })).results[0].id;
    const file = path.join(root, "src/controls.tsx");
    const text = fs.readFileSync(file, "utf8");
    write("src/controls.tsx", text.replace("!valid", "locked").replaceAll("submit", "commitVisit"));
    write("src/main.tsx", fs.readFileSync(path.join(root, "src/main.tsx"), "utf8").replace("done={save}", ""));
    write("src/api.ts", "export function reschedule(id:number){}");
    const second = await next(first);
    await assert.rejects(a.request("inspect", { id, snapshot: first }), /Stale/);
    for (const client of [a, b]) assert.equal((await client.request("overview")).snapshot, second);
    write("src/api.ts", "export fun(");
    await next(second);
    assert.ok((await a.request("overview")).diagnostics.some((d) => d.includes("Syntax")));
    fs.renameSync(file, path.join(root, "src/widgets.tsx"));
    fs.unlinkSync(path.join(root, "src/barrel.ts"));
    await delay(200);
    const final = await next(second);
    const warm = await a.request("overview");
    assert.equal(warm.snapshot, final);
    const cold = await build({ ...ws, dir: fs.mkdtempSync(path.join(ws.dir, "cold-")) });
    assert.deepEqual(JSON.parse(JSON.stringify(query(index(cold), "overview"))), (({ stale, ...r }) => r)(warm));
  } finally {
    await a.request("stop");
  }
});
test("worktrees and historical configurations have independent identities", async (t) => {
  const { ws, git, write, box } = fixture(t);
  git("init", "-q");
  visits(write);
  git("add", ".");
  git("commit", "-qm", "first");
  const other = path.join(box, "linked");
  git("worktree", "add", "--quiet", "-b", "alternate", other);
  const linked = workspace(other);
  assert.notEqual(ws.key, linked.key);
  const pin = capture(ws, { late: true });
  assert.ok(pin.partial);
  await assert.rejects(compare(linked, index(await build(linked)), { task: pin.task }), /unavailable/);
  write("tsconfig.app.json", "{}");
  git("add", ".");
  git("commit", "-qm", "config");
  const r = await compare(ws, index(await build(ws)), { base: "HEAD^", head: "HEAD" });
  assert.notEqual(r.meta.head.config, r.meta.base.config);
});

import { selection, validate, attachRun, importRun } from "../skills/atlas/local/access.mjs";
test("no fabricated run or stale citations, generation-bound selections and evidence", async (t) => {
  const { ws, write } = fixture(t);
  visits(write);
  const c = index(await build(ws)),
    snapshot = c.graph.snapshot;
  const id = c.tests[0].id,
    ref = selection(ws, c, { id, snapshot });
  const claim = { snapshot, claims: [{ kind: "interpretation", text: "A retry is tested", evidence: [id] }] };
  assert.ok(validate(c, claim).valid);
  assert.throws(() => validate(c, { ...claim, tests: [{ id, status: "passed" }] }), /Unverified/);
  assert.throws(() => importRun(ws, c, { snapshot, tests: [{ id, status: "passed" }] }), /identity/);
  importRun(ws, c, {
    snapshot,
    tests: [{ id, status: "failed" }],
    command: "node --test",
    environment: "test host",
    run: "ci-15",
  });
  assert.equal(query(c, "inspect", { id }).item.status, "failed");
  write("unrelated.txt", "updated");
  const next = index(await build(ws, c.graph));
  attachRun(ws, next);
  assert.equal(query(next, "inspect", { id }).item.status, "stale");
  assert.throws(() => validate(next, claim), /Stale/);
  assert.throws(() => selection(ws, next, ref), /stale/);
});
test("context, keys, hooks, generated operation and event propagation stay candidates", async (t) => {
  const { ws, write } = fixture(t);
  write(
    "client.ts",
    `// generated by fixture
export function useEdit(){return useMutation({mutationFn:()=>fetch("/orders",{method:"POST"})})}`
  );
  write(
    "main.tsx",
    `import {useEdit} from "./client";
const C=createContext();
export function Screen(){
 const edit=useEdit();
 useQuery({queryKey:["items", "recent"]});
 const accept=()=>{edit.mutate();cache.invalidateQueries({queryKey:["items"]});bus.emit("done")};
 bus.subscribe("done",()=>refresh());
 return <C.Provider value={1}><button onClick={accept}>Send changes</button></C.Provider>
}
function Summary(){useContext(C)}`
  );
  const g = await build(ws);
  assert.ok(g.edges.some((e) => e.kind === "context" && e.provenance === "Candidate"));
  const c = index(g),
    r = query(c, "trace", { query: "Send changes", limit: 100 });
  assert.ok(r.results.some((p) => p.item.kind === "operation" && /POST/.test(p.item.name)));
  assert.ok(r.steps.results.some((e) => e.reason.includes("Partial resource")));
  assert.ok(r.steps.results.some((e) => e.reason.includes("Exact resource")));
  assert.equal(g.files.find((f) => f.path === "client.ts").category, "Generated");
});
test("untrusted input cannot import compiler plugins, follow links or invoke diff helpers", async (t) => {
  const { ws, git, write, root } = fixture(t);
  git("init", "-q");
  write("main.ts", 'const API_KEY = "PRIVATE_MARKER"; export const app=1');
  write("node_modules/typescript/index.js", 'require("fs").writeFileSync("sentinel","oops")');
  write("tsconfig.json", '{"compilerOptions":{"plugins":[{"name":"./evil.js"}]}}');
  write("evil.js", 'require("fs").writeFileSync("sentinel","oops")');
  write("credentials.json", "PRIVATE_MARKER");
  write(".env", "PRIVATE_MARKER");
  write(".gitignore", "node_modules");
  write(".atlas/atlas.html", "PRIVATE_MARKER");
  git("add", ".");
  git("commit", "-qm", "fixture");
  git("config", "diff.external", "node evil.js");
  write("main.ts", 'const API_KEY = "CHANGED_MARKER"; export const app=2');
  const g = await build(ws),
    review = await compare(ws, index(g));
  assert.doesNotMatch(JSON.stringify([g, review.result()]), /PRIVATE_MARKER|CHANGED_MARKER/);
  assert.ok(!fs.readFileSync(path.join(ws.dir, "graph")).includes("MARKER"));
  assert.ok(!fs.existsSync(path.join(root, "sentinel")));
  assert.equal(review.meta.counts.files, 1);
});
test("workspace package exports and type references survive a directory shuffle", async (t) => {
  const { ws, write, root } = fixture(t);
  write("lib/package.json", '{"name":"my-kit","exports":{".":{"import":"./src/index.ts"}}}');
  write("lib/src/index.ts", "export type Receipt=string;export function print(v:Receipt){}");
  const body = (name) =>
    'import {print} from "my-kit";export function ' +
    name +
    '(){return <button onClick={()=>print("test")}>Issue receipt</button>}';
  write("client/app.tsx", body("Payroll"));
  for (const name of ["Payroll", "Invoices"]) {
    if (name === "Invoices") {
      fs.unlinkSync(path.join(root, "client/app.tsx"));
      write("store/checkout/ui.tsx", body(name));
    }
    const graph = await build(ws),
      c = index(graph);
    assert.ok(query(c, "trace", { query: "Issue receipt" }).results.some((r) => r.item.name === "print"));
    assert.ok(graph.edges.some((e) => e.kind === "type" && c.byId.get(e.to)?.name === "Receipt"));
  }
});

import { load } from "../skills/atlas/local/inventory.mjs";
test("isolated package, opt-in hooks ignore prompt text and reuse a partial turn pin", async (t) => {
  const { root, box, ws, write } = fixture(t);
  write("screen.js", "export function main(){}");
  const packageDir = path.join(box, "marketplace");
  execFileSync(process.execPath, ["codex/package.mjs", packageDir, "--hooks"]);
  const pkg = path.join(packageDir, "plugins/atlas-local");
  const command = (name, args = [], input) =>
    execFileSync(process.execPath, [path.join(pkg, name), ...args], { cwd: pkg, input, encoding: "utf8" });
  assert.equal(JSON.parse(command("auto.mjs", ["scan", "--root", root, "--json"])).counts.parsed, 1);
  const event = (hook_event_name) =>
    command(
      "hook.mjs",
      [],
      JSON.stringify({
        hook_event_name,
        session_id: "s1",
        turn_id: "t1",
        cwd: root,
        prompt: "PRIVATE_MARKER",
        last_assistant_message: "PRIVATE_MARKER",
      })
    );
  assert.equal(event("UserPromptSubmit"), "");
  for (let i = 0; i < 60 && !load(ws, "tasks"); i++) await delay(80);
  const task = load(ws, "tasks")[0];
  assert.ok(task.partial);
  assert.equal(capture(ws, { session: "s1", turn: "t1" }).task, task.task);
  event("Stop");
  for (let i = 0; i < 60 && !load(ws, "tasks")[0].ended; i++) await delay(80);
  assert.ok(load(ws, "tasks")[0].ended);
  assert.equal(load(ws, "tasks").length, 1);
  assert.ok(!fs.readFileSync(path.join(ws.dir, "tasks")).includes("PRIVATE_MARKER"));
  assert.ok(!fs.existsSync(path.join(pkg, "turn-hook.mjs")));
});
test("interrupted indexing and branch switch publish only the final tree", async (t) => {
  const { ws, git, write } = fixture(t);
  git("init", "-q");
  visits(write);
  git("add", ".");
  git("commit", "-qm", "first");
  const first = inventory(ws);
  git("switch", "-qc", "alternate");
  write("new.ts", "export const item=2");
  git("add", ".");
  git("commit", "-qm", "second");
  const second = inventory(ws);
  assert.notEqual(first.snapshot, second.snapshot);
  fs.writeFileSync(
    path.join(ws.dir, "owner"),
    JSON.stringify({ pid: 99999999, workspace: ws.key, secret: "stale" })
  );
  const lock = await acquire(ws);
  await serve(ws, lock);
  const client = await acquire(ws);
  git("switch", "-q", "-");
  await delay(250);
  await client.request("stop");
  await delay(200);
  const snapshot = await build(ws);
  assert.equal(snapshot.snapshot, first.snapshot);
  assert.ok(!snapshot.files.some((f) => f.path === "new.ts"));
});

import { savedDiagram, diagramShell } from "../skills/atlas/local/diagram.mjs";

test("visual overview partitions files, links areas to evidence and keeps paths connected", async (t) => {
  const { ws, write } = fixture(t);
  write("package.json", '{"description":"Office bookings"}');
  write(
    "src/features/Desk/detail/Reserve.tsx",
    `
    import {reserve} from "../../Office/availability"
    export function Desk(){
      function save(){ if (disabled) return; reserve() }
      return <><button onClick={save}>Book desk</button><button onClick={save}>Book desk</button></>
    }`
  );
  write("src/features/Office/availability.ts", `export function reserve(){return fetch("/desks",{method:"POST"})}`);
  write(
    "src/features/Office/index.tsx",
    `export function Office(){ return <button onClick={()=>{}}>Show office</button> }`
  );
  write("src/features/Office/index.spec.ts", "it('opens',()=>{})");
  const ctx = index(await build(ws));
  const map = query(ctx, "map");
  assert.equal(map.description, "Office bookings");
  const desk = map.groups.find((g) => g.name === "Desk"),
    office = map.groups.find((g) => g.name === "Office");
  assert.equal(office.count, 2);
  assert.equal(desk.actions, 2);
  assert.equal(desk.examples.length, 1);
  assert.equal(
    map.groups.reduce((n, g) => n + g.count, 0),
    ctx.files.size
  );
  assert.equal(map.groups.find((g) => g.name === "Tests").role, "Supporting code");
  const focus = query(ctx, "map", { id: desk.id });
  const use = focus.outgoing.find((g) => g.id === office.id);
  assert.ok(use.kinds.call);
  assert.equal(query(ctx, "map", { id: office.id }).incoming[0].id, desk.id);
  assert.equal(query(ctx, "evidence", { id: use.site }).item.path, desk.examples[0].path);
  const trace = query(ctx, "trace", { id: desk.examples[0].id, preview: true });
  assert.ok(trace.preview.some((p) => p.at(-1).kind === "http"));
  for (const chain of trace.preview) {
    let ids = [trace.item.id];
    for (const step of chain) {
      const edges = ctx.graph.edges.filter(
        (e) => ids.includes(e.from) && e.site.id === step.site && e.kind === step.kind
      );
      assert.ok(edges.length);
      ids = edges.map((e) => e.to);
    }
  }
  const d = query(ctx, "diagram").diagram;
  const ids = new Set(d.nodes.map((n) => n.id));
  assert.equal(d.nodes.length, ids.size);
  assert.equal(d.nodes.filter((n) => n.current).length, ctx.files.size);
  assert.ok(d.nodes.every((n) => n.id === d.root || ids.has(n.parent)));
  assert.ok(d.edges.length && d.edges.every((e) => ids.has(e.s) && ids.has(e.t)));
  assert.throws(() => query(ctx, "map", { snapshot: "stale" }), /Stale/);
});

test("saved Atlas data is separate, bounded and inert, with current file IDs only for admitted files", async (t) => {
  const { box, root, write, ws } = fixture(t);
  write("read.py", "print(1)");
  const ctx = index(await build(ws));
  const original = query(ctx, "map");
  const d = {
    name: "Library",
    generated: "2025-03-20",
    root: "x",
    open: ["x"],
    source: "PRIVATE_MARKER",
    history: { turns: ["PRIVATE_MARKER"] },
    nodes: [
      { id: "x", kind: "world", name: "Library", summary: "token=PRIVATE_MARKER" },
      { id: "u", kind: "group", name: "Readers", parent: "x", entry: "f" },
      { id: "f", kind: "file", parent: "u", path: "read.py", name: "Reading", current: "PRIVATE_MARKER" },
      { id: "h", kind: "file", parent: "u", path: "gone.py", name: "Old" },
      { id: "p", kind: "file", parent: "u", path: ".env", name: "PRIVATE_MARKER" },
    ],
    edges: [
      { s: "u", t: "f", w: 2, l: ["uses"] },
      { s: "x", t: "p", l: ["PRIVATE_MARKER"] },
    ],
    workflows: [{ name: "Read a book", steps: [{ file: "f", name: "Open" }] }],
  };
  const html = () => "<script>const DATA=" + JSON.stringify(d) + "</script><script>PRIVATE_MARKER</script>";
  write(".atlas/atlas.html", html());
  const saved = savedDiagram(ws, ctx.files);
  assert.equal(saved.nodes.length, 4);
  assert.equal(saved.excluded, 1);
  assert.equal(saved.edges.length, 1);
  assert.equal(saved.nodes.find((n) => n.path === "read.py").current, ctx.files.get("read.py").id);
  assert.equal(saved.nodes.find((n) => n.path === "gone.py").current, undefined);
  assert.equal(saved.nodes[1].entry, saved.workflows[0].steps[0].file);
  assert.doesNotMatch(JSON.stringify(saved), /PRIVATE_MARKER/);
  assert.deepEqual(query(index(await build(ws)), "map"), original);
  assert.doesNotMatch(diagramShell("test"), /https?:\/\/(?:fonts|cdn)|PRIVATE_MARKER/);
  d.nodes[1].parent = "u";
  write(".atlas/atlas.html", html());
  assert.equal(savedDiagram(ws, ctx.files), null);
  d.nodes[1].parent = "x";
  write(".atlas/graph.html", html());
  assert.equal(savedDiagram(ws, ctx.files).name, "Library");
  fs.renameSync(path.join(root, ".atlas"), path.join(box, "saved"));
  fs.symlinkSync(path.join(box, "saved"), path.join(root, ".atlas"), "junction");
  assert.equal(savedDiagram(ws, ctx.files), null);
});

test("large live diagrams begin with a small overview and retain every file", async (t) => {
  const { ws, write } = fixture(t);
  for (let n = 0; n < 18; n++) {
    write(
      "src/features/Group" + n + "/screen.tsx",
      `export function Screen(){return <button onClick={()=>{}}>Show plan ${n}</button>}`
    );
  }
  write("tests/screen.spec.ts", "it('opens',()=>{})");
  const ctx = index(await build(ws)),
    d = query(ctx, "diagram").diagram;
  const top = d.nodes.filter((n) => n.parent === d.root);
  assert.ok(top.length <= 11);
  assert.equal(top.find((n) => n.name === "More features").files, 12);
  assert.equal(
    top.reduce((sum, n) => sum + n.files, 0),
    ctx.files.size
  );
  assert.deepEqual(
    new Set(d.nodes.filter((n) => n.current).map((n) => n.current)),
    new Set([...ctx.files.values()].map((f) => f.id))
  );
});

test("guide writes are scoped, atomic, cited and independent from discovery", async (t) => {
  const { ws, write, root } = fixture(t);
  write("app.tsx", "export function Form(){return <button onClick={()=>send()}>Send mail</button>}");
  write("mail.spec.ts", 'it("sends a message",()=>{})');
  write(".atlas/atlas.html", "LEGACY_MARKER");
  write(".env", "PRIVATE_MARKER");
  const files = fs.readdirSync(root, { recursive: true });
  const local = engine(ws),
    overview = await local.request("overview");
  const brief = await local.request("guide");
  assert.equal(brief.state, "missing");
  const area = brief.areas.find((a) => a.actions.length);
  const proof = area.actions[0].id;
  const claim = { name: "Mail", summary: "Compose and send a message.", evidence: [proof] };
  const data = {
    workspace: brief.workspace,
    snapshot: brief.snapshot,
    guideVersion: brief.guideVersion,
    ...claim,
    sections: [{ ...claim, areas: [area.id] }],
    actors: [{ ...claim, name: "Sender" }],
    services: [{ ...claim, name: "Mail service" }],
    walkthroughs: [{ name: "Send", summary: "Submit the form", steps: [claim, { ...claim, name: "Submit" }] }],
    unknowns: ["Does the server queue a retry?"],
    prompt: "PROMPT_MARKER",
    history: "LEGACY_MARKER",
  };
  const submit = (guide) => local.request("publish", { guide });
  await assert.rejects(submit({ ...data, workspace: "wrong" }), /workspace/);
  await assert.rejects(submit({ ...data, actors: [{ ...claim, evidence: [] }] }), /evidence/);
  await assert.rejects(submit({ ...data, sections: [{ ...claim, areas: [area.id, area.id] }] }), /only one/);
  await assert.rejects(submit({ ...data, evidence: [area.id] }), /citation/);
  await assert.rejects(
    submit({
      ...data,
      sections: [{ ...claim, areas: [brief.areas.find((a) => a.role === "Supporting code").id] }],
    }),
    /citation/
  );
  await assert.rejects(
    submit({ ...data, walkthroughs: [{ ...claim, steps: [claim, { ...claim, evidence: ["bad"] }] }] }),
    /citation/
  );
  assert.equal(load(ws, "guide"), undefined);
  const v = await submit(data);
  assert.deepEqual(await local.request("overview"), overview);
  const cached = engine(ws);
  const updated = await cached.request("guide");
  assert.equal(updated.state, "current");
  assert.equal(v.guideVersion, updated.guideVersion);
  assert.doesNotMatch(JSON.stringify(updated), /Compose and send|LEGACY_MARKER/);
  assert.doesNotMatch(JSON.stringify(load(ws, "guide")), /PROMPT_MARKER|LEGACY_MARKER|PRIVATE_MARKER/);
  const graph = (await cached.request("codex", { snapshot: v.snapshot, diagram: true })).diagram;
  assert.equal(graph.workflows[0].steps[0].citations[0].id, proof);
  const firstFile = graph.workflows[0].steps[0].file;
  assert.ok(graph.nodes.find((n) => n.id === firstFile && n.kind === "file"));
  for (const id of [graph.home, "c-section0"]) assert.equal(graph.nodes.find((n) => n.id === id).entry, firstFile);
  assert.ok(graph.nodes.some((n) => n.id === area.id && n.parent === "c-section0"));
  assert.equal(graph.nodes.filter((n) => n.kind === "file").length, 2);
  assert.ok(graph.nodes.find((n) => n.id === "c-other"));
  assert.equal(graph.nodes.find((n) => n.id === graph.home).summary, claim.summary);
  assert.deepEqual(fs.readdirSync(root, { recursive: true }), files);
  await assert.rejects(submit(data), /newer guide/);
  await assert.rejects(submit({ ...data, guideVersion: v.guideVersion, summary: "" }), /plain text/);
  assert.equal(load(ws, "guide").guideVersion, v.guideVersion);
  const next = await submit({ ...data, guideVersion: v.guideVersion, summary: 'token="PRIVATE_MARKER"' });
  assert.notEqual(next.guideVersion, v.guideVersion);
  assert.doesNotMatch(JSON.stringify(load(ws, "guide")), /PRIVATE_MARKER/);
  write("app.tsx", "export const x=1;");
  await assert.rejects(submit({ ...data, guideVersion: next.guideVersion }), /Source changed/);
  await local.scan();
  const stale = await local.request("guide");
  assert.equal(stale.state, "stale");
  assert.equal(load(ws, "guide").data, undefined);
  assert.equal((await local.request("codex", { snapshot: stale.snapshot })).diagram, null);
  await assert.rejects(local.request("codex", { snapshot: next.snapshot }), /Stale/);
  await assert.rejects(submit(data), /Stale/);
});

test("standalone skill works from an unrelated project without MCP and leaves the target untouched", (t) => {
  const { write, root, box } = fixture(t);
  write("app.py", "def register(): pass");
  const dir = path.join(box, "skill path");
  execFileSync(process.execPath, ["codex/package.mjs", dir, "--skill"]);
  const skill = path.join(dir, "atlas");
  assert.deepEqual(fs.readdirSync(dir), ["atlas"]);
  for (const file of [
    "SKILL.md",
    "agents/openai.yaml",
    "references/authoring.md",
    "references/export.md",
    "examples/shelf.json",
    "build.mjs",
    "turn-hook.mjs",
    "pending.mjs",
    "reader.html",
    "reader.mjs",
    "viewer.html",
    "typescript-view.html",
    "node_modules/elkjs/lib/elk.bundled.js",
  ])
    assert.ok(fs.existsSync(path.join(skill, file)));
  assert.ok(!fs.existsSync(path.join(skill, "mcp.json")));
  const cli = (cmd, input) =>
    JSON.parse(
      execFileSync(process.execPath, [path.join(skill, "scripts/atlas.mjs"), cmd, "--json"], {
        cwd: root,
        encoding: "utf8",
        input,
      })
    );
  const brief = cli("guide");
  const { workspace, snapshot, guideVersion } = brief;
  const area = brief.areas[0],
    claim = { name: "Registration", summary: "Defines a registration function.", evidence: [area.sample.id] };
  const result = cli(
    "publish",
    JSON.stringify({ workspace, snapshot, guideVersion, ...claim, sections: [{ ...claim, areas: [area.id] }] })
  );
  assert.equal(cli("guide").guideVersion, result.guideVersion);
  assert.deepEqual(fs.readdirSync(root), ["app.py"]);
  assert.throws(() => execFileSync(process.execPath, ["codex/package.mjs", dir, "--skill"], { stdio: "pipe" }));
});

test("Claude records edits without scheduling an HTML rebuild, even with an existing model", (t) => {
  const { root, box, write, git } = fixture(t);
  git("init", "-q");
  write("app.ts", "export const version = 1;");
  git("add", ".");
  git("commit", "-qm", "Initial version");
  write(".atlas/model.json", "{}");
  write(".atlas/atlas.html", "saved export");
  // Observe detached launches synchronously instead of racing a background build.
  const preload = path.join(box, "observe.mjs");
  fs.writeFileSync(preload, `
    import child from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    child.spawn = () => { process.stdout.write("scheduled build"); return { unref() {} }; };
    syncBuiltinESMExports();
  `);
  const hook = ["--import", pathToFileURL(preload).href, "skills/atlas/turn-hook.mjs"];
  const run = (event, ...args) =>
    execFileSync(process.execPath, [...hook, event, ...args], {
      input: JSON.stringify({ cwd: root, session_id: "a", prompt: "Edit the app" }),
      encoding: "utf8",
    });
  run("start");
  write("app.ts", "export const version = 2;");
  assert.equal(run("stop"), "");
  assert.ok(fs.existsSync(path.join(root, ".git/atlas/turns.jsonl")));
  assert.equal(fs.readFileSync(path.join(root, ".atlas/atlas.html"), "utf8"), "saved export");
  run("start");
  write("app.ts", "export const version = 3;");
  assert.equal(run("stop", "--pi-rebuild"), "scheduled build");
});

test("only explicit export can use the project model, and invalid destinations are refused", (t) => {
  const { root, box, write } = fixture(t);
  const run = (...args) =>
    execFileSync(process.execPath, ["skills/atlas/scripts/atlas.mjs", ...args, "--root", root], {
      stdio: "pipe",
      encoding: "utf8",
    });
  assert.match(run("--help"), /live reader/);
  assert.equal(JSON.parse(run("status", "--json")).running, false);
  assert.throws(() => run("export"), /requires a local .atlas\/model.json/);
  assert.ok(!fs.existsSync(path.join(root, ".atlas")));
  write(".atlas/model.json", JSON.stringify({ repo: "../.." }));
  assert.throws(() => run("open", "export"), /one Atlas command/);
  assert.throws(() => run("export"), /selected project/);
  write(".atlas/model.json", JSON.stringify({ workflows: "../outside.json" }));
  assert.throws(() => run("export"), /local workflow file/);
  write(".atlas/model.json", "{}");
  assert.throws(() => run("export", "--since=--out"), /Invalid value/);
  write("../original.html", "untouched");
  fs.linkSync(path.join(box, "original.html"), path.join(root, ".atlas/atlas.html"));
  assert.throws(() => run("export"), /Unsafe export destination/);
  assert.equal(fs.readFileSync(path.join(box, "original.html"), "utf8"), "untouched");
});

test("one skill builds the original Git and function maps and reopens their structure beside live changes", async (t) => {
  const { root, box, ws, write, git } = fixture(t);
  const dir = path.join(box, "portable");
  execFileSync(process.execPath, ["codex/package.mjs", dir, "--skill"]);
  const run = (name, ...args) =>
    execFileSync(process.execPath, [path.join(dir, "atlas", name), ...args], { cwd: root, encoding: "utf8" });
  git("init", "-q");
  write(".gitignore", ".atlas/\nnode_modules/\n");
  write("src/main.ts", "export function reserve(){ return 1; }\n");
  git("add", ".");
  git("-c", "commit.gpgsign=false", "commit", "-qm", "Initial reservation");
  write("src/main.ts", "export function reserve(){ return 2; }\n");
  write("node_modules/typescript/index.js", "throw Error('Target dependency executed')");
  const model = {
    name: "Bookings",
    typescriptSymbols: true,
    root: {
      id: "app",
      name: "Bookings",
      entry: "src/main.ts",
      children: [{ id: "requests", name: "Reservations", section: "Customer actions", paths: ["src/**"] }],
    },
    workflows: [
      { id: "booking", name: "Reserve", steps: [{ name: "Send", file: "src/main.ts", symbol: "reserve" }] },
    ],
  };
  write(".atlas/model.json", JSON.stringify(model));
  run("scripts/atlas.mjs", "export", "--summary");
  const html = fs.readFileSync(path.join(root, ".atlas/atlas.html"), "utf8");
  const original = JSON.parse(html.match(/const DATA=(.*?)<\/script>/s)[1]);
  assert.equal(original.history.commits.length, 1);
  assert.deepEqual(
    original.history.pending.files.map((f) => f.p),
    ["src/main.ts"]
  );
  assert.equal(original.nodes.find((n) => n.path === "src/main.ts").symbolCount, 1);
  const saved = savedDiagram(ws, index(await build(ws)).files);
  assert.equal(saved.nodes.find((n) => n.name === "Reservations").section, "Customer actions");
  assert.equal(saved.workflows[0].steps[0].symbol, "reserve");
  assert.ok(saved.nodes.find((n) => n.id === saved.workflows[0].steps[0].file).current);
  assert.equal(saved.history, undefined);
  const review = JSON.parse(run("scripts/atlas.mjs", "compare", "--json"));
  assert.deepEqual(
    review.files.results.map((f) => f.path),
    ["src/main.ts"]
  );
});

test("change map pages contain only the selected comparison's file references", async (t) => {
  const { ws, write, git } = fixture(t);
  git("init", "-q");
  for (let i = 0; i < 31; i++) write("notes/" + i + ".txt", "text");
  const local = engine(ws);
  const review = await local.request("compare");
  assert.equal(review.files.total, 31);
  const second = await local.request("compare", {
    comparison: review.comparison,
    filesOnly: true,
    offset: 25,
    limit: 100,
  });
  assert.equal(second.head.snapshot, review.head.snapshot);
  assert.equal(second.files.results.length, 6);
  assert.deepEqual(Object.keys(second.files.results[0]), ["id", "path", "status"]);
  assert.equal(new Set([...review.files.results, ...second.files.results].map((f) => f.id)).size, 31);
});

test("trusted project reads declaration exports and ambient types, keeps package code out of the graph", async (t) => {
  const { root, write, ws, cli, box } = fixture(t);
  const marker = path.join(box, "executed");
  const script = `require("fs").writeFileSync(${JSON.stringify(marker)},"unsafe")`;
  write(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: { moduleResolution: "bundler", module: "esnext", plugins: [{ name: "@demo/picker" }] },
    })
  );
  write(
    "node_modules/@demo/picker/package.json",
    JSON.stringify({
      name: "@demo/picker",
      main: "./evil.js",
      exports: { "./typed": { types: "./dist/types.d.mts", default: "./evil.js" } },
    })
  );
  write("node_modules/@demo/picker/evil.js", script);
  write("node_modules/typescript/index.js", script);
  const declaration = "node_modules/@demo/picker/dist/types.d.mts";
  write(declaration, "export declare function wrap<T>(value:T):T; // PRIVATE_MARKER");
  write("node_modules/@types/ambient/index.d.ts", "declare module 'ambient' {export const id: number}");
  write(
    "App.tsx",
    `import {wrap} from "@demo/picker/typed";
    import {id} from "ambient";
    function save(){return id}
    const submit=wrap(save);
    export function App(){return <button onClick={submit}>Save</button>}`
  );
  const live = workspace(root, { trustedProject: true });
  assert.notEqual(ws.key, live.key);
  const isolated = await build(ws);
  assert.equal(isolated.dependencyMode, "isolated");
  assert.equal(isolated.resolution.unresolved, 2);
  assert.ok(!fs.existsSync(path.join(ws.dir, "type-probes")));
  const g = await build(live);
  assert.deepEqual(g.resolution, {
    declarations: 2,
    imports: 2,
    external: 2,
    unresolved: 0,
    unresolvedRelative: 0,
    syntaxFiles: 0,
  });
  assert.equal(g.coverage["App.tsx"], "parsed");
  assert.deepEqual(
    g.files.map((f) => f.path),
    isolated.files.map((f) => f.path)
  );
  assert.doesNotMatch(JSON.stringify(g), /node_modules|PRIVATE_MARKER/);
  const targets = (graph) =>
    query(index(graph), "trace", { id: graph.items.find((i) => i.kind === "action").id }).results.map(
      (r) => r.item.name
    );
  assert.ok(!targets(isolated).includes("save"));
  assert.ok(targets(g).includes("save"));
  assert.equal((await build(live)).warm, true);
  assert.equal(cli("scan", "--trusted-project").snapshot, g.snapshot);
  const { authorized } = await import("../skills/atlas/local/access.mjs");
  const grant = cli("authorize", "--trusted-project");
  assert.deepEqual(authorized(grant.workspace), live);
  write(declaration, "export declare function wrap<T>(value:T):unknown;");
  const updated = await build(live, g);
  assert.notEqual(g.snapshot, updated.snapshot);
  assert.notEqual(g.config, updated.config);
  assert.ok(!targets(updated).includes("save"));
  assert.equal(await build(ws, isolated), isolated);
  assert.ok(!fs.existsSync(marker));
});

test("global declarations resolve through side-effect imports and relative gaps remain visible", async (t) => {
  const { root, write } = fixture(t);
  write("node_modules/globals/package.json", JSON.stringify({ types: "./lib/globals.d.ts" }));
  write("node_modules/globals/lib/globals.d.ts", "declare const active: boolean;");
  write("globals.d.ts", 'import "globals";');
  write("src/page.ts", 'import "./missing"; export const shown = active;');
  const g = await build(workspace(root, { trustedProject: true }));
  assert.equal(g.resolution.external, 1);
  assert.equal(g.resolution.unresolved, 1);
  assert.equal(g.resolution.unresolvedRelative, 1);
  assert.equal(g.coverage["globals.d.ts"], "parsed");
  assert.equal(g.coverage["src/page.ts"], "partial");
});

test("trusted project invalidates missing declarations and isolates historical comparisons", async (t) => {
  const { root, write, git } = fixture(t);
  write(".gitignore", "node_modules/\n");
  write("app.ts", 'import {send} from "mail"; export function testMail(){send()}');
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "fixture");
  const ws = workspace(root, { trustedProject: true });
  const first = await build(ws);
  assert.equal(first.resolution.unresolved, 1);
  write("node_modules/mail/index.d.ts", "export declare function send():void");
  const next = await build(ws, first);
  assert.notEqual(first.snapshot, next.snapshot);
  assert.equal(next.resolution.external, 1);
  const { request } = engine(ws);
  const task = await request("snapshot");
  assert.equal(task.snapshot, next.snapshot);
  write("app.ts", 'import {send} from "mail"; export function testMail(){send(1)}');
  const current = engine(ws);
  for (const params of [{ base: "HEAD" }, { task: task.task }]) {
    const comparison = await current.request("compare", params);
    assert.equal(comparison.base.dependencyMode, "isolated");
    assert.equal(comparison.head.dependencyMode, "installed");
    assert.match(comparison.base.diagnostics.join(" "), /Historical sources/);
  }
  fs.unlinkSync(path.join(root, "node_modules/mail/index.d.ts"));
  const absent = await build(ws);
  assert.equal(absent.resolution.unresolved, 1);
});

test("dependency host declines links, outside paths, runtime sources and oversized declarations", async (t) => {
  const { root, box, write } = fixture(t);
  const { dependencyHost } = await import("../skills/atlas/local/dependencies.mjs");
  const { dependencyAllowed } = await import("../skills/atlas/local/inventory.mjs");
  write("../outside/index.d.ts", "EXTERNAL");
  write("node_modules/ex/index.ts", "EXTERNAL");
  write("node_modules/ex/index.js", "EXTERNAL");
  write("node_modules/ex/credentials.d.ts", "EXTERNAL");
  write("node_modules/ex/dist/real.d.cts", "export type Example = string;");
  write("node_modules/ex/big.d.ts", " ".repeat(4 * 1024 ** 2 + 1));
  fs.symlinkSync(path.join(box, "outside"), path.join(root, "node_modules/link"), "junction");
  fs.linkSync(path.join(box, "outside/index.d.ts"), path.join(root, "node_modules/ex/hard.d.ts"));
  const host = dependencyHost(root, dependencyAllowed);
  for (const p of [
    "link/index.d.ts",
    "ex/hard.d.ts",
    "ex/index.ts",
    "ex/index.js",
    "ex/big.d.ts",
    "../outside/index.d.ts",
    "ex/.env.d.ts",
    "ex/credentials.d.ts",
  ]) {
    assert.equal(host.readFile("/src/node_modules/" + p), undefined);
  }
  assert.equal(host.readFile("/src/node_modules/ex/dist/real.d.cts"), "export type Example = string;");
  assert.equal(host.manifest().limited, true);
  assert.equal(host.manifest().blocked, true);
  assert.doesNotMatch(JSON.stringify(host.manifest()), /Example|EXTERNAL/);
});

test("masked form values preserve callback syntax, spans and evidence", async (t) => {
  const { ws, write } = fixture(t);
  write(
    "Login.tsx",
    `function LoginForm({handleSubmit}:{handleSubmit:()=>void}) {
    return <form onSubmit={handleSubmit}/>
  }
  export function LoginPage(){
    const onSubmit = async () => {
      await signIn({email:user, password: values.PRIVATE_MARKER, remember:true});
    };
    return <LoginForm handleSubmit={onSubmit}/>;
  }`
  );
  const graph = await build(ws);
  assert.equal(graph.resolution.syntaxFiles, 0);
  assert.doesNotMatch(JSON.stringify(graph), /PRIVATE_MARKER/);
  const action = graph.items.find((i) => i.trigger === "onSubmit");
  const result = query(index(graph), "trace", { id: action.id });
  const submit = result.results.find((r) => r.item.name === "LoginPage.onSubmit");
  assert.equal(submit?.path[0].provenance, "Candidate");
  assert.equal(submit.item.line, 5);
  assert.match(graph.files[0].text.slice(submit.item.start, submit.item.end), /\*{10}/);
});

async function makePortableFixture(t) {
  const f = fixture(t);
  f.write("src/app.tsx", "export function Form(){return <button onClick={()=>send()}>Send mail</button>}\n");
  f.write(".env", "HIDDEN_MARKER");
  f.write(".atlas/model.json", '{"untouched":true}');
  // Skipped files have machine-specific timestamps and inode numbers.
  f.write("oversized.txt", "a".repeat(2 * 1024 * 1024 + 1));
  const local = engine(f.ws);
  const brief = await local.request("guide");
  const area = brief.areas.find((a) => a.actions.length);
  const action = area.actions[0].id;
  const trace = await local.request("trace", { id: action });
  const claim = { name: "Mail", summary: "Send a message.", evidence: [action] };
  const guide = {
    workspace: brief.workspace,
    snapshot: brief.snapshot,
    guideVersion: brief.guideVersion,
    ...claim,
    sections: [{ ...claim, areas: [area.id] }],
    actors: [claim],
    services: [claim],
    walkthroughs: [
      {
        name: "Send mail",
        summary: "Submit the form",
        steps: [claim, { ...claim, name: "Submit", evidence: [trace.steps.results[0].site.id] }],
      },
    ],
    prompt: "PRIVATE_MARKER",
    history: "SECRET_MARKER",
  };
  const saved = await local.request("publish", { guide });
  const args = { snapshot: saved.snapshot, "guide-version": saved.guideVersion };
  return { ...f, local, guide, args, meta: path.join(f.root, ".atlas") };
}

test("portable guides rebind actions, areas and spans across checkout paths, modes, line endings and clean caches", async (t) => {
  const { root, box, ws, meta, local, args, guide, cli } = await makePortableFixture(t);
  assert.deepEqual(fs.readdirSync(meta), ["model.json"]);
  await assert.rejects(local.request("share", { ...args, "guide-version": "old" }), /current guide/);
  const exported = cli("share", "--snapshot", args.snapshot, "--guide-version", args["guide-version"]);
  assert.equal(exported.changed, true);
  assert.equal((await local.request("share", args)).changed, false);
  assert.equal(fs.readFileSync(path.join(meta, "model.json"), "utf8"), '{"untouched":true}');
  const raw = exported.files.map((p) => fs.readFileSync(path.join(root, p), "utf8")).join("");
  assert.doesNotMatch(raw, /HIDDEN_MARKER|PRIVATE_MARKER|SECRET_MARKER|onClick|workspace|snapshot|guideVersion/);
  for (const value of [ws.key, root, guide.evidence[0], args.snapshot, guide.sections[0].areas[0]])
    assert.ok(!raw.includes(value));
  const clone = path.join(box, "separate clone");
  fs.cpSync(root, clone, { recursive: true });
  fs.writeFileSync(
    path.join(clone, "src/app.tsx"),
    fs.readFileSync(path.join(root, "src/app.tsx"), "utf8").replace("\n", "\r\n")
  );
  const reader = engine(workspace(clone, { trustedProject: true }));
  const brief = await reader.request("guide");
  assert.equal(brief.origin, "shared");
  assert.equal(brief.state, "current");
  assert.notEqual(brief.snapshot, guide.snapshot);
  const { diagram } = await reader.request("guide-view", { snapshot: brief.snapshot, diagram: true });
  assert.equal(diagram.workflows.length, 1);
  for (const step of diagram.workflows[0].steps) {
    const id = step.citations[0].id;
    assert.notEqual(id, guide.evidence[0]);
    assert.match((await reader.request("evidence", { id })).text, /Send mail/);
  }
  assert.equal(diagram.workflows[0].steps[0].citations[0].action, true);
  assert.ok(diagram.nodes.some((n) => n.areas?.includes(brief.areas[0].id)));
  fs.appendFileSync(path.join(clone, "src/app.tsx"), "// change\n");
  await reader.scan();
  const changed = await reader.request("guide");
  assert.equal(changed.sharedState, "stale");
  assert.equal((await reader.request("guide-view", { snapshot: changed.snapshot })).diagram, null);
  assert.equal((await local.request("guide")).state, "current");
});

test("sharing checks both file versions, detects metadata edits and rejects broken or linked pairs", async (t) => {
  const { root, box, meta, local, args, guide } = await makePortableFixture(t);
  const first = await local.request("share", args);
  const clone = path.join(box, "new");
  fs.cpSync(root, clone, { recursive: true });
  const reader = engine(workspace(clone));
  const initial = await reader.request("guide");
  const published = await local.request("publish", {
    guide: { ...guide, guideVersion: args["guide-version"], name: "Mailroom" },
  });
  const update = { ...args, "guide-version": published.guideVersion };
  await assert.rejects(local.request("share", update), /shared-version/);
  const newer = await local.request("share", { ...update, "shared-version": first.sharedVersion });
  assert.notEqual(newer.sharedVersion, first.sharedVersion);
  fs.cpSync(meta, path.join(clone, ".atlas"), { recursive: true });
  await reader.scan();
  const same = await reader.request("guide");
  assert.equal(same.snapshot, initial.snapshot);
  assert.notEqual(same.guideVersion, initial.guideVersion);
  assert.equal((await reader.request("guide-view", { snapshot: same.snapshot })).diagram.name, "Mailroom");
  const file = path.join(clone, ".atlas/guide.json");
  const json = JSON.parse(fs.readFileSync(file, "utf8"));
  json.evidence[0].path = "../outside.ts";
  fs.writeFileSync(file, JSON.stringify(json));
  await reader.scan();
  assert.equal((await reader.request("guide")).sharedState, "invalid");
  assert.equal((await reader.request("guide-view", { snapshot: same.snapshot })).diagram, null);
  fs.writeFileSync(file, "oops");
  assert.equal((await reader.request("guide")).sharedState, "invalid");
  fs.unlinkSync(file);
  fs.linkSync(path.join(meta, "guide.json"), file);
  assert.equal((await reader.request("guide")).sharedState, "invalid");
  await assert.rejects(local.request("share", update), /Invalid/);
  fs.unlinkSync(file);
  fs.renameSync(meta, path.join(box, "outside"));
  fs.symlinkSync(path.join(box, "outside"), meta, "junction");
  await assert.rejects(local.request("share", update), /Invalid/);
  assert.equal((await local.request("guide")).origin, "local");
});
