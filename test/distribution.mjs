// Run via npm run verify:dist. No personal plugin, skill or npm profile is used.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { distribution, version } from "../distribution/build.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const box = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "atlas distribution ")));
const source = process.argv[2] && path.resolve(process.argv[2]);
const archives = source && fs.existsSync(path.join(source, "SHA256SUMS"));
const dest = archives ? path.join(box, "extracted") : source || distribution(path.join(box, "dist"));
const market = path.join(dest, "marketplace");
const project = path.join(box, "first developer");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const node = process.execPath;
const env = {
  ...process.env,
  CODEX_HOME: path.join(box, "codex"),
  CLAUDE_CONFIG_DIR: path.join(box, "claude"),
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  ATLAS_HOME: path.join(box, "cache"),
  npm_config_cache: path.join(box, "npm"),
  npm_config_update_notifier: "false",
};
const run = (bin, args, input, cwd = box) =>
  execFileSync(bin, args, {
    cwd,
    env,
    encoding: "utf8",
    input: input === undefined ? undefined : JSON.stringify(input),
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 120000,
    maxBuffer: 5 * 1024 * 1024,
  }).trim();
function npm(...args) {
  assert.ok(process.env.npm_execpath, "Use npm run verify:dist");
  return run(node, [process.env.npm_execpath, ...args]);
}
function cli(entry, root, mode = true) {
  return (cmd, args = [], body) =>
    JSON.parse(
      run(node, [entry, cmd, "--root", root, "--json", ...args, ...(mode ? ["--trusted-project"] : [])], body)
    );
}

function extractRelease() {
  const sums = fs.readFileSync(path.join(source, "SHA256SUMS"), "utf8").trim().split(/\r?\n/);
  const names = [
    "atlas-marketplace-" + version + ".zip",
    "atlas-skill-" + version + ".zip",
    "vitalist82-atlas-" + version + ".tgz",
  ];
  assert.equal(sums.length, names.length);
  for (const name of names) {
    const file = path.join(source, name);
    const digest = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    assert.ok(sums.includes(digest + "  " + name), "Checksum mismatch for " + name);
  }
  for (const name of ["skill", "marketplace"]) {
    run(process.platform === "win32" ? "python" : "python3", [
      "-m",
      "zipfile",
      "-e",
      path.join(source, "atlas-" + name + "-" + version + ".zip"),
      path.join(dest, name),
    ]);
  }
  console.log("Release checksums and both ZIPs verified");
}

function installCli() {
  const archive = archives
    ? "vitalist82-atlas-" + version + ".tgz"
    : npm("pack", path.join(dest, "cli"), "--offline", "--silent", "--ignore-scripts", "--pack-destination", box)
        .split(/\r?\n/)
        .at(-1);
  assert.equal(archive, "vitalist82-atlas-" + version + ".tgz");
  const prefix = path.join(box, "cli install");
  fs.mkdirSync(prefix);
  npm(
    "install",
    "--offline",
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
    "--prefix",
    prefix,
    path.join(archives ? source : box, archive)
  );
  const dir = path.join(prefix, "node_modules/@vitalist82/atlas");
  assert.equal(read(path.join(dir, "package.json")).version, version);
  const entry = path.join(dir, "auto.mjs");
  assert.ok(
    fs.existsSync(path.join(prefix, "node_modules/.bin", process.platform === "win32" ? "atlas.cmd" : "atlas"))
  );
  assert.match(npm("exec", "--prefix", prefix, "--offline", "--", "atlas", "--help"), /trusted-project/);
  return entry;
}

function installPlugins() {
  const result = {};
  const modules = process.env.ATLAS_TEST_MODULES && path.join(process.env.ATLAS_TEST_MODULES, "node_modules");
  const platform = process.platform + "-" + process.arch;
  const native =
    modules &&
    path.join(
      modules,
      "@anthropic-ai",
      "claude-code-" + platform,
      process.platform === "win32" ? "claude.exe" : "claude"
    );
  const claude = process.env.ATLAS_CLAUDE_BIN || (native && fs.existsSync(native) ? native : "claude");
  const codexScript = modules && path.join(modules, "@openai/codex/bin/codex.js");
  const codex = (args) =>
    !process.env.ATLAS_CODEX_BIN && codexScript && fs.existsSync(codexScript)
      ? run(node, [codexScript, ...args])
      : run(process.env.ATLAS_CODEX_BIN || "codex", args);
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR);
  fs.mkdirSync(env.CODEX_HOME);
  run(claude, ["plugin", "validate", path.join(market, ".claude-plugin/marketplace.json")]);
  run(claude, ["plugin", "validate", "--profile", "directory", path.join(market, "plugins/atlas-claude")]);
  // Use only a scratch copy to simulate a team replacing a local release.
  const source = path.join(box, "atlas-release");
  fs.cpSync(market, source, { recursive: true });
  const versions = [
    ".claude-plugin/marketplace.json",
    "plugins/atlas-claude/.claude-plugin/plugin.json",
    "plugins/atlas/plugin.json",
  ];
  for (const name of versions) {
    const file = path.join(source, name);
    const manifest = read(file);
    (manifest.plugins?.[0] ?? manifest).version = "0.0.1";
    fs.writeFileSync(file, JSON.stringify(manifest));
  }
  run(claude, ["plugin", "marketplace", "add", "./atlas-release"]);
  run(claude, ["plugin", "install", "atlas@atlas"]);
  assert.equal(
    JSON.parse(run(claude, ["plugin", "list", "--json"])).find((p) => p.id === "atlas@atlas").version,
    "0.0.1"
  );
  codex(["plugin", "marketplace", "add", "./atlas-release"]);
  assert.equal(JSON.parse(codex(["plugin", "add", "atlas@atlas", "--json"])).version, "0.0.1");
  for (const name of versions) fs.copyFileSync(path.join(market, name), path.join(source, name));
  run(claude, ["plugin", "marketplace", "update", "atlas"]);
  run(claude, ["plugin", "update", "atlas@atlas"]);
  const plugin = JSON.parse(run(claude, ["plugin", "list", "--json"])).find((p) => p.id === "atlas@atlas");
  assert.equal(plugin.enabled, true);
  assert.equal(plugin.version, version);
  result.claude = plugin.installPath;
  const installed = JSON.parse(codex(["plugin", "add", "atlas@atlas", "--json"]));
  assert.equal(installed.version, version);
  result.codex = installed.installedPath;
  for (const [name, dir] of Object.entries(result)) {
    assert.ok(!path.relative(box, fs.realpathSync.native(dir)).startsWith(".."));
    assert.ok(fs.existsSync(path.join(dir, "skills/atlas/local/portable.mjs")));
    console.log(name, "installed and updated to", version);
  }
  return result;
}

function smoke(entry) {
  const app = cli(entry, project);
  const scan = app("scan");
  assert.equal(scan.resolution.external, 1);
  assert.equal(scan.counts.discovered, 1);
  assert.equal(scan.dependencyMode, "installed");
  const action = app("search", ["--kind", "action", "--query", "Send"]).results[0];
  assert.ok(app("trace", ["--id", action.id]).results.some((r) => r.item.name === "send"));
  assert.ok(!fs.existsSync(path.join(project, ".atlas")));
}

try {
  if (archives) extractRelease();
  const claudeManifest = read(path.join(market, ".claude-plugin/marketplace.json"));
  const codexManifest = read(path.join(market, ".agents/plugins/marketplace.json"));
  assert.equal(claudeManifest.name, "atlas");
  assert.equal(codexManifest.name, "atlas");
  const packages = {
    claude: path.resolve(market, claudeManifest.plugins[0].source),
    codex: path.resolve(market, codexManifest.plugins[0].source.path),
  };
  for (const [host, dir] of Object.entries(packages)) {
    const manifest = read(path.join(dir, host === "claude" ? ".claude-plugin/plugin.json" : "plugin.json"));
    assert.equal(manifest.name, "atlas");
    assert.equal(manifest.version, version);
    const config = read(path.join(dir, host === "claude" ? ".mcp.json" : "mcp.json"));
    assert.deepEqual(config.mcpServers.atlas.args.slice(1), ["mcp", "--broker"]);
    assert.equal(fs.existsSync(path.join(dir, "hooks/hooks.json")), host === "claude");
    assert.ok(fs.existsSync(path.join(dir, "node_modules/elkjs/lib/elk.bundled.js")));
    assert.ok(fs.existsSync(path.join(dir, "node_modules/typescript/lib/typescript.js")));
  }
  fs.mkdirSync(path.join(project, "node_modules/wrapper"), { recursive: true });
  fs.writeFileSync(
    path.join(project, "node_modules/wrapper/index.d.ts"),
    "export declare function wrap<T>(v:T):T;"
  );
  fs.writeFileSync(
    path.join(project, "app.tsx"),
    'import {wrap} from "wrapper"; function send(){} const go=wrap(send); export function App(){return <button onClick={go}>Send</button>}'
  );
  const installed = process.env.ATLAS_NATIVE === "1" ? installPlugins() : packages;
  const binary = installCli();
  const skill = path.join(dest, "skill/atlas/scripts/atlas.mjs");
  for (const entry of [
    skill,
    binary,
    ...Object.values(installed).map((d) => path.join(d, "skills/atlas/scripts/atlas.mjs")),
  ]) {
    // No artifact can pass by hitting a different distribution's cache.
    env.ATLAS_HOME = fs.mkdtempSync(path.join(box, "fresh-"));
    smoke(entry);
  }
  console.log("Bundled CLI installed offline. All four cold scans resolved the typed callback.");
  const left = cli(path.join(installed.claude, "auto.mjs"), project);
  const brief = left("guide");
  const area = brief.areas.find((a) => a.actions.length);
  const claim = { name: "Mail", summary: "Send a message.", evidence: [area.actions[0].id] };
  const saved = left("publish", [], {
    ...claim,
    snapshot: brief.snapshot,
    workspace: brief.workspace,
    guideVersion: brief.guideVersion,
    sections: [{ ...claim, areas: [area.id] }],
    walkthroughs: [{ name: "Send", summary: "Delivery", steps: [claim, { ...claim, name: "Delivery" }] }],
  });
  left("share", ["--snapshot", saved.snapshot, "--guide-version", saved.guideVersion]);
  // A tracked relative model can be rebuilt explicitly from either host without the target compiler.
  const model = {
    name: "Mailroom",
    typescriptSymbols: true,
    root: {
      id: "world",
      kind: "world",
      name: "World",
      children: [{ id: "mail", name: "Mail", paths: ["app.tsx"], entry: "app.tsx" }],
    },
  };
  fs.writeFileSync(path.join(project, ".atlas/model.json"), JSON.stringify(model));
  const clone = path.join(box, "second developer");
  fs.cpSync(project, clone, { recursive: true });
  const right = cli(path.join(installed.codex, "auto.mjs"), clone, false);
  const team = right("guide");
  assert.equal(team.origin, "shared");
  assert.equal(team.state, "current");
  const view = right("guide-view", ["--snapshot", team.snapshot]);
  assert.equal(view.diagram.workflows.length, 1);
  const id = view.diagram.workflows[0].steps[0].citations[0].id;
  assert.match(right("evidence", ["--id", id]).text, /onClick/);
  for (const [dir, root, app] of [
    [installed.claude, project, left],
    [installed.codex, clone, right],
  ]) {
    const skill = path.join(dir, "skills/atlas");
    const entry = path.join(skill, "scripts/atlas.mjs");
    const instructions = fs.readFileSync(path.join(skill, "SKILL.md"), "utf8");
    assert.match(instructions, /start Live Atlas first/);
    assert.match(instructions, /Export only on explicit request/);
    assert.ok(!fs.existsSync(path.join(root, ".atlas/atlas.html")));
    run(node, [
      entry,
      "export",
      "--root",
      root,
      "--no-history",
      "--no-pending",
      "--no-source",
      "--no-diffs",
    ]);
    assert.ok(fs.existsSync(path.join(root, ".atlas/atlas.html")));
    assert.ok(!fs.existsSync(path.join(root, ".atlas/source.json")));
    assert.equal(app("saved").diagram.name, "Mailroom");
    assert.equal(app("guide").sharedState, "current");
  }
  console.log("Both installed builders opened the original diagram alongside the shared guide");
  const task = right("snapshot", ["--pin"]);
  fs.appendFileSync(path.join(clone, "app.tsx"), "\nexport const revision=1;");
  assert.equal(right("guide").sharedState, "stale");
  assert.equal(right("compare", ["--task", task.task]).counts.files, 1);
  assert.equal(left("guide").state, "current");
  console.log("Claude to Codex transfer, live evidence, staleness and task review passed on", process.platform);
  if (process.env.ATLAS_BROWSER === "1") {
    for (const [host, dir] of Object.entries(installed)) {
      run(node, [
        path.join(projectRoot, "test/local-integration.mjs"),
        dir,
        ...(host === "claude" ? ["--trusted-project"] : []),
      ]);
      console.log(host, "browser and MCP integration passed");
    }
  }
} finally {
  fs.rmSync(box, { recursive: true, force: true, maxRetries: 5 });
}
