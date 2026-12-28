// Packages are assembled from a fixed set of runtime files. Keep the
// checkout, caches, demo projects and developer profiles out of every build.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const read = (name) => JSON.parse(fs.readFileSync(path.join(repo, name), "utf8"));
const pkg = read("package.json");
const codex = read("codex/plugin.json");
const claude = read(".claude-plugin/plugin.json");
export const version = pkg.version;
if (claude.version !== version || codex.version !== version) throw Error("Keep the three release versions in sync");

function write(root, name, value) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
}

function copy(source, name, dest) {
  fs.cpSync(path.join(source, name), path.join(dest, name), { recursive: true, force: false, errorOnExist: true });
}
function bundle(dest, plugin = false) {
  if (fs.existsSync(dest)) throw Error("Choose a fresh output directory to avoid overwriting an installation.");
  const skill = plugin ? path.join(dest, "skills/atlas") : dest;
  fs.mkdirSync(skill, { recursive: true });
  for (const name of [
    "SKILL.md",
    "agents",
    "references",
    "scripts",
    "examples",
    "auto.mjs",
    "local",
    "build.mjs",
    "pending.mjs",
    "reader.mjs",
    "reader.html",
    "viewer.html",
    "typescript-map.mjs",
    "typescript-view.html",
    "turn-hook.mjs",
  ])
    copy(path.join(repo, "skills/atlas"), name, skill);
  copy(repo, "LICENSE", dest);
  if (plugin) {
    write(dest, "auto.mjs", '#!/usr/bin/env node\nimport "./skills/atlas/auto.mjs";\n');
    write(dest, "README.md", fs.readFileSync(path.join(repo, "distribution/plugin.md"), "utf8"));
  }
  fs.chmodSync(path.join(dest, "auto.mjs"), 0o755);
  for (const name of ["typescript", "elkjs"]) {
    const source = path.dirname(require.resolve(name + "/package.json"));
    if (require(name + "/package.json").version !== pkg.devDependencies[name])
      throw Error("Run npm ci to restore locked dependencies");
    const target = path.join(dest, "node_modules", name);
    if (name === "typescript") fs.cpSync(source, target, { recursive: true });
    else for (const file of ["package.json", "LICENSE.md", "lib/elk.bundled.js"]) copy(source, file, target);
  }
}

const base = { name: "atlas", version, private: true, type: "module", engines: pkg.engines };
export function buildSkill(root) {
  const dest = path.join(root, "atlas");
  bundle(dest);
  write(dest, "package.json", base);
  return dest;
}

function buildCli(dest) {
  bundle(dest);
  write(dest, "package.json", {
    ...base,
    private: false,
    name: "@vitalist82/atlas",
    description: pkg.description,
    license: pkg.license,
    repository: pkg.repository,
    bin: { atlas: "auto.mjs" },
    dependencies: pkg.devDependencies,
    bundledDependencies: ["typescript", "elkjs"],
  });
  write(dest, "README.md", fs.readFileSync(path.join(repo, "distribution/cli.md"), "utf8"));
}

export function buildCodex(root, { legacy = false, hooks = false } = {}) {
  const name = legacy ? "atlas-local" : "atlas";
  const catalog = legacy ? "atlas-private" : "atlas";
  const dir = "plugins/" + name;
  const target = path.join(root, dir);
  if (fs.existsSync(path.join(root, ".agents/plugins/marketplace.json")))
    throw Error("Choose a fresh marketplace directory");
  bundle(target, true);
  write(target, "plugin.json", { ...codex, name });
  write(target, "mcp.json", read("codex/mcp.json"));
  write(target, "package.json", { ...base, name, bin: { [name]: "auto.mjs" } });
  if (hooks) {
    copy(path.join(repo, "codex"), "hook.mjs", target);
    const actions = {};
    for (const event of ["UserPromptSubmit", "Stop"])
      actions[event] = [{ hooks: [{ type: "command", command: 'node "${PLUGIN_ROOT}/hook.mjs"', timeout: 3 }] }];
    write(target, "hooks/hooks.json", { hooks: actions });
  }
  write(root, ".agents/plugins/marketplace.json", {
    name: catalog,
    interface: { displayName: "Atlas" },
    plugins: [
      {
        name,
        source: { source: "local", path: "./" + dir },
        policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
        category: "Developer Tools",
      },
    ],
  });
  return root;
}

function buildClaude(root) {
  const dir = "plugins/atlas-claude";
  const target = path.join(root, dir);
  bundle(target, true);
  write(target, "package.json", base);
  write(target, ".claude-plugin/plugin.json", claude);
  // The original turn recorder runs only in projects with an explicit model.
  copy(repo, "hooks/hooks.json", target);
  write(target, ".mcp.json", {
    mcpServers: { atlas: { command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/auto.mjs", "mcp", "--broker"] } },
  });
  const market = read(".claude-plugin/marketplace.json");
  market.plugins[0].source = "./" + dir;
  market.plugins[0].version = version;
  write(root, ".claude-plugin/marketplace.json", market);
}

export function distribution(root) {
  if (fs.existsSync(root)) throw Error("Choose a new build destination");
  const market = path.join(root, "marketplace");
  buildCodex(market);
  buildClaude(market);
  buildSkill(path.join(root, "skill"));
  buildCli(path.join(root, "cli"));
  write(market, "VERSION", version + "\n");
  copy(repo, "LICENSE", market);
  write(market, "README.md", fs.readFileSync(path.join(repo, "distribution/plugin.md"), "utf8"));
  return root;
}
