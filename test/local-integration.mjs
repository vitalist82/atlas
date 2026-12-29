// Optional host boundary test. Run with an installed package or the source tree.
import { createRequire } from "node:module";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
const require = createRequire(
  process.env.ATLAS_TEST_MODULES ? path.resolve(process.env.ATLAS_TEST_MODULES, "package.json") : import.meta.url
);
const { chromium } = require("playwright");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-ui-"));
const project = path.join(root, "fixture");
const runtime = path.resolve(
  process.argv.slice(2).find((arg) => !arg.startsWith("--")) ||
    fileURLToPath(new URL("../skills/atlas", import.meta.url))
);
const entry = ["skills/atlas/scripts/atlas.mjs", "scripts/atlas.mjs", "auto.mjs"]
  .map((file) => path.join(runtime, file))
  .find((file) => fs.existsSync(file));
process.env.ATLAS_HOME = path.join(root, "cache");
const mode = process.argv.includes("--trusted-project") ? ["--trusted-project"] : [];
const workspaceArgs = ["--root", project, ...mode];
const cli = (...args) =>
  JSON.parse(execFileSync(process.execPath, [entry, ...args, ...workspaceArgs, "--json"], { encoding: "utf8" }));
fs.mkdirSync(project);
const git = (...args) =>
  execFileSync("git", ["-C", project, "-c", "user.name=Atlas", "-c", "user.email=test@example.invalid", ...args]);
const write = (guard) =>
  fs.writeFileSync(
    path.join(project, "main.tsx"),
    [
      'function persist() { return fetch("/book",{method:"POST"}) }',
      "function Dialog() {",
      "  async function save(){",
      "    if (" + guard + ") return;",
      "    try { await persist(); close(); } catch { retry() }",
      "  }",
      "  return <button onClick={save}>Confirm booking</button>",
      "}",
    ].join("\n")
  );
git("init", "-q");
write("blocked");
fs.writeFileSync(
  path.join(project, "main.test.tsx"),
  'it("retries rejected booking",()=>expect(retry).toHaveBeenCalled())'
);
git("add", ".");
git("commit", "-qm", "fixture");
if (mode.length) {
  const ambient = path.join(project, "node_modules/@types/booking");
  fs.mkdirSync(ambient, { recursive: true });
  fs.writeFileSync(path.join(ambient, "index.d.ts"), "declare const blocked: boolean;");
}
const task = cli("snapshot", "--pin");
assert.equal(cli("status").running, false);
const server = spawn(process.execPath, [entry, ...workspaceArgs, "--json"], {
  stdio: ["ignore", "pipe", "inherit"],
  windowsHide: true,
});
let browser, client;
try {
  const [line] = await once(createInterface({ input: server.stdout }), "line");
  const { base, code } = JSON.parse(line);
  const status = cli("status");
  assert.equal(status.running, true);
  assert.equal(status.workspace, task.workspace);
  assert.equal(status.base, base);
  assert.ok(!("code" in status));
  const manifest = path.join(runtime, fs.existsSync(path.join(runtime, ".mcp.json")) ? ".mcp.json" : "mcp.json");
  const settings = fs.existsSync(manifest)
    ? JSON.parse(fs.readFileSync(manifest, "utf8")).mcpServers.atlas
    : { args: [entry, "mcp", "--broker"], cwd: runtime };
  const resolve = (s) => s.replace("${PLUGIN_ROOT}", runtime).replace("${CLAUDE_PLUGIN_ROOT}", runtime);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: settings.args.map(resolve),
    cwd: settings.cwd ? resolve(settings.cwd) : runtime,
    env: { ...process.env },
    stderr: "inherit",
  });
  const { version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  client = new Client({ name: "atlas-integration", version });
  await client.connect(transport);
  assert.equal(client.getServerVersion().version, version);
  assert.equal((await client.listTools()).tools.length, 6);
  const call = async (name, args = {}, fail = false) => {
    const r = await client.callTool({ name: "atlas_" + name, arguments: { workspace: task.workspace, ...args } });
    assert.equal(!!r.isError, fail, r.content[0].text.slice(0, 200));
    return r.structuredContent;
  };
  await call("inspect", { workspace: "wrong", id: "missing" }, true);
  await call("evidence", { id: "missing" }, true);
  const search = await call("search", { query: "Confirm booking" });
  assert.equal(search.results[0].kind, "action");
  const clean = await call("compare", { task: task.task });
  assert.ok(clean.clean);
  const abort = new AbortController();
  const cancelled = client.callTool(
    { name: "atlas_search", arguments: { workspace: task.workspace, query: "test" } },
    undefined,
    { signal: abort.signal }
  );
  abort.abort();
  await assert.rejects(cancelled);
  const overview = await call("overview");
  assert.equal(overview.snapshot, task.snapshot);
  assert.equal(overview.dependencyMode, mode.length ? "installed" : "isolated");
  assert.equal(overview.resolution.declarations, mode.length);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(7500);
  await page.goto(base);
  await page.locator("input[name=code]").fill(code);
  await page.getByText("Connect", { exact: true }).click();
  const button = (name, host = page) => host.getByRole("button", { name, exact: true }).first();
  await button("Explore").waitFor();
  const liveTabs = ["Explore", "Structure", "Diagram", "Workflows", "Review", "Files"];
  assert.deepEqual(await page.locator("nav button").allTextContents(), liveTabs);
  assert.ok(!fs.existsSync(path.join(project, ".atlas")));
  // Capture the system launcher argument, then have the test browser follow
  // it. No test should open a tab in the developer's personal browser.
  const stub = path.join(root, "browser.mjs");
  fs.writeFileSync(
    stub,
    `
    import child from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    import { EventEmitter } from "node:events";
    import fs from "node:fs";
    child.spawn = (cmd, args) => {
      fs.writeFileSync(process.env.TEST_LAUNCH, args.at(-1));
      const handle = new EventEmitter();
      queueMicrotask(() => handle.emit("exit", 0));
      return handle;
    };
    syncBuiltinESMExports();
  `
  );
  const launch = path.join(root, "launch.txt");
  const open = (...args) =>
    execFileSync(
      process.execPath,
      ["--import", pathToFileURL(stub).href, entry, ...args, ...workspaceArgs],
      {
        env: { ...process.env, TEST_LAUNCH: launch },
        encoding: "utf8",
      }
    );
  assert.match(open("open", "--no-browser"), /One-time code/);
  assert.ok(!fs.existsSync(launch));
  assert.doesNotMatch(open(), /One-time code|launch-.*\.html/);
  const file = fileURLToPath(fs.readFileSync(launch, "utf8"));
  const tab = await browser.newPage();
  tab.setDefaultTimeout(7500);
  const urls = [];
  tab.on("request", (req) => urls.push(req.url()));
  await tab.goto(pathToFileURL(file).href, { waitUntil: "commit" });
  await button("Explore", tab).waitFor();
  assert.equal(tab.url(), base + "/");
  assert.deepEqual(await tab.locator("nav button").allTextContents(), liveTabs);
  assert.ok(urls.includes(base + "/pair"));
  assert.ok(urls.every((url) => !new URL(url).search && !new URL(url).hash));
  assert.ok(!fs.existsSync(file));
  await tab.reload();
  await button("Explore", tab).waitFor();
  await tab.close();
  console.log("Automatic browser pairing and reload passed");
  await page.locator(".featureNet .port").first().waitFor();
  const coverage = page.locator("details").filter({ hasText: "Index coverage" }).last();
  assert.match(await coverage.textContent(), mode.length ? /1 installed declaration file/ : /Isolated compiler/);
  assert.ok(await page.locator(".featureNet svg path[d]").count());
  const graph = page.frameLocator("iframe");
  function publishGuide(title) {
    const { snapshot, workspace, guideVersion, areas } = cli("guide");
    const area = areas.find((a) => a.actions.length);
    const evidence = [area.actions[0].id];
    const op = cli("search", "--kind", "operation").results[0];
    const data = {
      snapshot,
      workspace,
      guideVersion,
      name: title,
      summary: "Confirm a booking.",
      evidence,
      actors: [{ name: "Visitor", summary: "Requests a booking.", evidence }],
      services: [{ name: "Bookings API", summary: "Receives a POST request.", evidence: [op.id] }],
      sections: [{ name: "Reservations", summary: "Submit a booking request.", areas: [area.id], evidence }],
      walkthroughs: [
        {
          name: "Confirm a visit",
          summary: "Follow the request.",
          steps: [
            { name: "Press confirm", summary: "Starts the save handler.", evidence },
            { name: "Send the booking", summary: "Send the request to /book.", evidence: [op.id] },
          ],
        },
      ],
      unknowns: ["Does the server deduplicate requests?"],
    };
    return JSON.parse(
      execFileSync(process.execPath, [entry, "publish", ...workspaceArgs, "--json"], {
        input: JSON.stringify(data),
        encoding: "utf8",
      })
    );
  }
  await button("Structure").click();
  await graph.locator("#main h1").waitFor();
  await graph.locator("#graph-link").click();
  await graph.locator(".n.can").first().waitFor();
  assert.equal(await page.locator("iframe").getAttribute("sandbox"), "allow-scripts");
  await graph.getByRole("button", { name: "Main", exact: false }).first().press("Enter");
  await graph.getByRole("button", { name: "main.tsx", exact: true }).press("Enter");
  await page.getByRole("heading", { name: "main.tsx", exact: true }).waitFor();
  await button("Explore", page.locator("nav")).click();
  await page.locator(".featureNet .lane1 button").first().click();
  await page.locator(".split .item").filter({ hasText: "Confirm booking" }).first().waitFor();
  console.log("Live feature map, nested diagram and source navigation passed");
  await button("Explore", page.locator("nav")).click();
  await button("Create guide").click();
  assert.match(await page.locator("textarea").inputValue(), /^Use the Atlas skill\./);
  await button("Dismiss").click();
  const firstGuide = publishGuide("Visit planning");
  assert.equal(firstGuide.walkthroughs, 1);
  const shared = cli("share", "--snapshot", firstGuide.snapshot, "--guide-version", firstGuide.guideVersion);
  assert.equal(shared.changed, true);
  assert.equal(cli("guide").sharedState, "current");
  assert.equal(cli("status").sharedState, "current");
  await page.locator(".contextNet").getByText("Visit planning").waitFor();
  publishGuide("Visit scheduling");
  await page.locator(".contextNet").getByText("Visit scheduling").waitFor();
  await button("Browse structure").click();
  await graph.getByRole("heading", { name: "Visit scheduling" }).waitFor();
  await graph.locator("#search").fill("Reservations");
  await graph.locator("#main").getByText("Reservations", { exact: true }).click();
  await graph.locator(".start a").click();
  await graph.getByRole("button", { name: "Open current source ↗" }).click();
  await page.getByRole("heading", { name: "main.tsx", exact: true }).waitFor();
  await button("Structure").click();
  await graph.locator("#flows").click();
  await graph.locator(".flow-link").first().click();
  await graph.getByText("Send the booking", { exact: true }).waitFor();
  await graph.getByRole("button", { name: "Trace action →" }).first().click();
  await page.getByRole("heading", { name: "Confirm booking", exact: true }).waitFor();
  await button("Explore", page.locator("nav")).click();
  console.log("Structure, entry files, workflow and direct action trace passed");
  await page.locator(".walkthroughs button").first().click();
  await page.getByText("Send the booking", { exact: true }).waitFor();
  await page.locator(".walk li button").last().click();
  await page.locator("dialog pre").getByText(/fetch/).first().waitFor();
  await button("× Close").click();
  await button("Diagram").click();
  await page.locator('iframe[title="Atlas guide diagram"]').waitFor();
  await graph.getByRole("button", { name: "Reservations", exact: true }).waitFor();
  await button("Current code").click();
  await page.locator('iframe[title="Current Atlas diagram"]').waitFor();
  console.log("Atlas guide publication, live refresh, cited steps and diagram passed");
  await button("Review").click();
  await page.getByText("No permitted changes", { exact: true }).waitFor();
  await button("Workflows").click();
  await page.keyboard.press("/");
  await page.keyboard.type("Confirm booking");
  await page.locator("#list button").filter({ hasText: "Confirm booking" }).first().waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await button("Rejection").click();
  await page
    .locator("article")
    .getByText(/catch.*retry/)
    .first()
    .waitFor();
  await button("All").click();
  await page.locator(".flow .step").first().click();
  await page.locator("dialog pre").waitFor();
  await button("× Close").click();
  await button("Ask about this").click();
  const prompt = await page.locator("textarea").inputValue();
  assert.equal(prompt.includes("--trusted-project"), !!mode.length);
  const selection = prompt.match(/selection (q\w+)/)[1];
  const info = await call("inspect", { selection });
  const trace = await call("trace", { selection });
  assert.equal(info.item.name, "Confirm booking");
  const guard = trace.steps.results.find((e) => e.kind === "guard").site.id;
  assert.match((await call("evidence", { id: guard, snapshot: info.snapshot })).text, /blocked/);
  console.log("MCP selection verified", info.item.name, guard);
  for (const width of [360, 720, 1280]) {
    await page.setViewportSize({ width, height: 840 });
    for (let i = 0; i < 2; i++) {
      await button("◐ Theme").click();
      assert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll("nav button,#detail .bar button")].every(
              (e) => e.getBoundingClientRect().right <= innerWidth + 1
            )
        )
      );
      await page.screenshot({ path: path.join(process.env.ATLAS_SHOTS || root, width + "-" + i + ".png") });
    }
  }
  await button("Dismiss").click();
  await page.locator("article button").filter({ hasText: "Dialog.save" }).first().click();
  await page
    .getByText(/Callers and references/)
    .first()
    .click();
  await page.locator("article details[open] button").filter({ hasText: "Confirm booking" }).first().click();
  await page.getByRole("heading", { name: "Confirm booking", exact: true }).waitFor();
  write("locked");
  await page.getByText(/Snapshot changed/).waitFor();
  await call("inspect", { selection }, true);
  const review = await call("compare", { task: task.task });
  const r = review.ranges.results[0];
  assert.ok(r.claim);
  assert.match((await call("evidence", { comparison: review.comparison, id: r.oldEvidence })).text, /blocked/);
  assert.match((await call("evidence", { comparison: review.comparison, id: r.newEvidence })).text, /locked/);
  console.log("Cited review", r.question, r.claim);
  await button("Review", page.locator("nav")).click();
  await button("Previous source").click();
  await page
    .locator("dialog")
    .getByText(/blocked/)
    .first()
    .waitFor();
  await button("× Close").click();
  await button("Current source").click();
  await page
    .locator("dialog")
    .getByText(/locked/)
    .first()
    .waitFor();
  await button("× Close").click();
  await button("Show on diagram").click();
  await graph.locator(".n.reviewed").first().waitFor();
  await button("Hide changes").click();
  await button("Show changes").waitFor();
  await graph.locator(".n.can").first().waitFor();
  assert.equal(await graph.locator(".n.reviewed").count(), 0);
  await button("Show changes").click();
  await graph.locator(".n.reviewed").first().waitFor();
  await graph.locator("#back-reader").click();
  await graph.locator("#main .pending-count").first().waitFor();
  await graph.locator("#graph-link").click();
  await graph.locator(".n.reviewed").first().waitFor();
  await graph.getByRole("button", { name: "Main", exact: false }).first().press("Enter");
  await graph.getByRole("button", { name: "main.tsx", exact: true }).press("Enter");
  console.log("Review highlights groups and opens the changed file in the same comparison");
  await button("Diff").click();
  await page.locator("article pre").filter({ hasText: "-    if (blocked)" }).waitFor();
  await button("Tests").click();
  await page
    .getByText(/retries rejected booking/)
    .first()
    .waitFor();
  await button("Explore", page.locator("nav")).click();
  await page.getByText(/shared guide was written for different project files/).waitFor();
  assert.equal(await page.locator(".contextNet").count(), 0);
  fs.writeFileSync(path.join(project, "bad.ts"), "function () {");
  await page.getByText(/Syntax errors/).waitFor();
  const legacy = {
    name: "Booking app",
    root: "app",
    home: "book",
    open: [],
    generated: "2025-01-03",
    nodes: [
      { id: "app", kind: "world", name: "Application" },
      { id: "book", parent: "app", kind: "system", name: "Bookings", summary: "Manage reservations." },
      { id: "ui", parent: "book", kind: "group", name: "Booking form", summary: "Review dates and attendees." },
      { id: "file", parent: "ui", kind: "file", name: "main.tsx", path: "main.tsx" },
    ],
    workflows: [{ name: "Make a reservation", steps: [{ name: "Pick dates", file: "file" }] }],
    edges: [],
  };
  fs.mkdirSync(path.join(project, ".atlas"), { recursive: true });
  const exported = path.join(project, ".atlas", "atlas.html");
  const original = "<script>throw Error('untrusted script')</script><script>const DATA=" + JSON.stringify(legacy) + "</script>";
  fs.writeFileSync(exported, original);
  const model = { name: "Do not rebuild", root: { id: "app", name: "App", paths: ["**"] } };
  fs.writeFileSync(path.join(project, ".atlas", "model.json"), JSON.stringify(model));
  assert.match(open(), /Opening Atlas at http:\/\/127\.0\.0\.1:/);
  const reopened = await browser.newPage();
  await reopened.goto(fs.readFileSync(launch, "utf8"), { waitUntil: "commit" });
  await button("Explore", reopened).waitFor();
  assert.equal(reopened.url(), base + "/");
  assert.deepEqual(await reopened.locator("nav button").allTextContents(), liveTabs);
  await reopened.close();
  assert.equal(fs.readFileSync(exported, "utf8"), original);
  assert.ok(!fs.existsSync(path.join(project, ".atlas", "index.json")));
  await page.reload();
  await page
    .locator(".guideLink")
    .first()
    .click()
    .catch(async (error) => {
      console.error(
        "Guide render failed",
        page.url(),
        (await page.locator("body").innerText()).slice(0, 420),
        errors
      );
      throw error;
    });
  await page.getByRole("heading", { name: "Booking form", exact: true }).waitFor();
  await page.locator(".walkthroughs button").first().click();
  await page.getByText("Pick dates", { exact: true }).waitFor();
  await button("Diagram").click();
  await button("Original Atlas").waitFor();
  await graph.getByRole("button", { name: "Booking form", exact: true }).press("Enter");
  await graph.getByRole("button", { name: "main.tsx", exact: true }).waitFor();
  await button("Current code").click();
  await graph.locator(".n.can").first().waitFor();
  await page.locator('iframe[title="Current Atlas diagram"]').waitFor();
  publishGuide("Updated app");
  await button("Atlas guide", page.locator(".diagramBar")).waitFor();
  await button("Original Atlas").click();
  await graph.getByRole("button", { name: "Booking form", exact: true }).waitFor();
  await graph.locator("#back-reader").click();
  await graph.locator("#main").getByText("Make a reservation", { exact: true }).click();
  await graph.getByText("Pick dates", { exact: true }).waitFor();
  await graph.locator(".step a").first().click();
  await graph.getByRole("button", { name: "Open current source ↗" }).click();
  await page.getByRole("heading", { name: "main.tsx", exact: true }).waitFor();
  console.log("Saved guide, walkthrough, original Atlas viewer and live switch passed");
  assert.deepEqual(errors, []);
  console.log("Offline reader checks passed at 360, 720 and 1280 pixels");
} finally {
  await browser?.close();
  await client?.close();
  if (server.exitCode === null) {
    try {
      cli("stop");
    } catch {
      server.kill();
    }
    await Promise.race([once(server, "exit"), delay(1500)]);
  }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
