// Files are admitted here, before a compiler, diff, cache or reader sees them.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { serialize, deserialize } from "node:v8";
import { createRequire } from "node:module";
import { dependencyHost } from "./dependencies.mjs";

export const compiler = createRequire(import.meta.url)("typescript/package.json").version;
export const version = "local-1." + compiler + "." + hashVersion();
function hashVersion() {
  const digest = createHash("sha256");
  for (const name of [
    "inventory",
    "symbols",
    "projects",
    "dependencies",
    "core",
    "map",
    "diagram",
    "guide",
    "portable",
    "workflows",
    "test-links",
    "review",
    "../typescript-map",
  ])
    digest.update(fs.readFileSync(new URL("./" + name + ".mjs", import.meta.url)));
  return digest.digest("hex").slice(0, 10);
}
export const hash = (data) => createHash("sha256").update(data).digest("hex").slice(0, 24);
const canonical = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
export function cacheRoot() {
  return path.resolve(
    process.env.ATLAS_HOME ||
      path.join(
        process.env.LOCALAPPDATA || process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"),
        "atlas-local"
      ),
    version
  );
}
export function workspace(folder, { trustedProject = false } = {}) {
  const root = fs.realpathSync.native(path.resolve(folder));
  if (!fs.statSync(root).isDirectory()) throw Error("Select a folder");
  const key = hash(canonical(root) + (trustedProject ? "\0installed-types" : ""));
  const dir = path.join(cacheRoot(), key);
  let ancestor = dir;
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  const target = path.resolve(fs.realpathSync.native(ancestor), path.relative(ancestor, dir));
  const relative = path.relative(root, target);
  if (!relative || (!path.isAbsolute(relative) && !relative.startsWith(".." + path.sep) && relative !== ".."))
    throw Error("Choose ATLAS_HOME outside the selected folder");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { root, key, dir, trustedProject };
}
export function atomic(file, data) {
  const tmp = file + "." + randomUUID();
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
export function save(ws, name, value) {
  const bytes = serialize(value);
  atomic(path.join(ws.dir, name), Buffer.concat([Buffer.from(hash(bytes)), bytes]));
}
export function load(ws, name) {
  try {
    const bytes = fs.readFileSync(path.join(ws.dir, name));
    if (hash(bytes.subarray(24)) === bytes.subarray(0, 24).toString()) return deserialize(bytes.subarray(24));
  } catch {
    /* Missing or truncated cache. */
  }
}

export function git(ws, args, input) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"])
    delete env[k];
  const r = spawnSync(
    "git",
    [
      "--no-pager",
      "--no-replace-objects",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=" + os.devNull,
      "-C",
      ws.root,
      ...args,
    ],
    {
      input,
      env,
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 150 * 1024 ** 2,
    }
  );
  return r.status === 0 ? r.stdout : null;
}
const ignore =
  /(^|\/)(?:\.git|\.atlas|node_modules|\.next|\.nuxt|\.cache|\.turbo|dist|build|target|coverage|out|vendor|\.venv|__pycache__|\.ssh|\.aws|\.vscode|\.idea|\.codex|\.claude|\.cursor|\.kube|\.gnupg|\.docker)(\/|$)|(^|\/)(?:atlas(?:-codex-implementation\.md|\.html)|(?:diffs|source)\.json|AGENTS\.md|CLAUDE\.md)$/i;
const sensitive =
  /(?:^|\/)(?:\.?env(?:[._-]|$)|\.?(?:npmrc|netrc|yarnrc|pypirc|htpasswd)|id_(?:rsa|ed25519)|[^/]*(?:secret|credential|password|private[-_.]?key|\.local\.|(?:session|auth|private|token|keychain|cookie|payload)(?:s)?\.(?:json|txt|xml|ya?ml|csv|conf)|payload\.|\.pem$|\.key$|\.pfx$|\.p12$|\.jks$|\.kdbx$|\.sqlite|\.db$))/i;
export const allowed = (p) =>
  p && !/[:\\\0-\x1f]|(^|\/)\.{1,2}(\/|$)|^\/|[. ](\/|$)/.test(p) && !ignore.test(p) && !sensitive.test(p);
// The dependency reader has its own file allowlist. Package build folders
// can contain declarations, but sensitive paths are still excluded.
export const dependencyAllowed = (prefix, relative) => (!prefix || allowed(prefix)) && !sensitive.test(relative);
export function sanitize(text, substitutions) {
  return text
    .replace(
      /(\b[\w-]*(?:password|passwd|secret|token|api[_-]?key|authorization|access[_-]?key)["']?\s*[:=]\s*)(["'`])([^"'\r\n`]+)\2/gi,
      (_, prefix, quote, value) => prefix + quote + "*".repeat(value.length) + quote
    )
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)|(?:\b(?:[a-z0-9_]*(?:password|passwd|token|secret|api_?key|authorization|access_?key))["']?\s*[:=]\s*[^\s"',;`}]+|(?:bearer +|gh[opusr]_|github_pat_|sk-(?:proj-)?|AKIA)[a-z0-9._/-]{8,}|:\/\/[^/\s:]+:[^/\s@]+@)/gi,
      (value, offset) => {
        // A run of stars in place of a property, parameter or assignment can
        // terminate the enclosing function in the parser. Keep only the shape
        // of simple expressions for the compiler, never the original operands.
        if (Array.isArray(substitutions) && /^\w+\s*(?:[:=])/.test(value)) {
          const shape = value.replace(/\?\./g, "__").replace(/[^\s:=><()[\]?!]/g, "_");
          substitutions.push([offset, shape]);
        }
        return value.replace(/[^\r\n]/g, "*");
      }
    );
}
export const code = /\.[cm]?[jt]sx?$/i;
export function category(p) {
  if (/(?:^|\/)(__tests__|tests?|specs?|e2e|__mocks__)(\/|$)|\.(test|spec)\./i.test(p)) return "Tests";
  if (/\.stor(y|ies)\.|(^|\/)\.?storybook\//i.test(p)) return "Stories";
  if (/(?:^|[/.])(?:generated|__generated__|gen|autogen|openapi)(?:[/.]|$)/i.test(p)) return "Generated";
  if (/\.d\.ts$|(?:^|[/.])(?:schemas?|types?)(?:[/.]|$)/i.test(p)) return "Schemas";
  if (/(^|\/)(shared|utils?|helpers?|common)\//i.test(p)) return "Shared";
  return code.test(p) ? "Application" : "Files";
}
function walk(root, omit) {
  const entries = [];
  let budget = 50000;
  function visit(folder, depth) {
    if (depth > 35 || budget < 1) {
      omit.limit++;
      return;
    }
    let listing;
    try {
      listing = fs.readdirSync(path.join(root, folder), { withFileTypes: true });
    } catch {
      omit.unavailable++;
      return;
    }
    for (const d of listing) {
      if (--budget < 0) {
        omit.limit++;
        break;
      }
      const p = folder + d.name;
      if (!allowed(p) || d.isSymbolicLink()) {
        omit.excluded++;
        continue;
      }
      if (d.isDirectory()) visit(p + "/", depth + 1);
      else if (d.isFile()) entries.push({ path: p });
    }
  }
  visit("", 0);
  return entries;
}
const limit = 2 * 1024 ** 2;
function entriesFor(ws, state, omit) {
  const prefix = git(ws, ["rev-parse", "--show-prefix"])?.toString().trimEnd();
  if (prefix == null) {
    if (state !== "worktree") throw Error("Git history unavailable");
    return { entries: walk(ws.root, omit), revision: null };
  }
  const revision = git(ws, [
    "rev-parse",
    "--verify",
    "--end-of-options",
    (["index", "worktree"].includes(state) ? "HEAD" : state) + "^{commit}",
  ])
    ?.toString()
    .trim();
  const tree = !["index", "worktree"].includes(state);
  if (tree && !revision) {
    if (state !== "HEAD" || git(ws, ["rev-parse", "--verify", "HEAD"])) throw Error("Unknown revision");
    return { entries: [], revision: "unborn" };
  }
  const list = git(ws, tree ? ["ls-tree", "-rzl", revision, "--", "."] : ["ls-files", "--stage", "-z", "--", "."]);
  if (!list) throw Error("Git inventory unavailable");
  const entries = [];
  for (const record of list.toString().split("\0")) {
    if (!record) continue;
    const i = record.indexOf("\t"),
      p = record.slice(i + 1);
    const [mode, kind, oid, size] = record.slice(0, i).split(/\s+/);
    if (!allowed(p) || !/^100/.test(mode) || (!tree && oid !== "0")) {
      omit.excluded++;
      continue;
    }
    entries.push({ path: p, mode, oid: tree ? oid : kind, size: +size });
  }
  if (state === "worktree") {
    const others = git(ws, ["ls-files", "--others", "--exclude-standard", "-z", "--", "."]);
    if (!others) throw Error("Untracked inventory unavailable");
    for (const p of others.toString().split("\0").filter(Boolean)) {
      if (!allowed(p)) omit.excluded++;
      else entries.push({ path: p, untracked: true });
    }
  }
  return { entries, revision: revision || "unborn" };
}

function readBlobs(ws, entries) {
  const objects = new Map(),
    need = entries.filter((e) => !Number.isFinite(e.size));
  if (need.length) {
    const sizes = git(ws, ["cat-file", "--batch-check=%(objectsize)"], need.map((e) => e.oid).join("\n") + "\n")
      ?.toString()
      .split("\n");
    need.forEach((e, i) => (e.size = Number(sizes?.[i])));
  }
  let batch = [],
    size = 0;
  function flush() {
    if (!batch.length) return;
    const buf = git(ws, ["cat-file", "--batch"], batch.join("\n") + "\n");
    let offset = 0;
    for (const id of batch) {
      if (!buf) break;
      const end = buf.indexOf(10, offset);
      const [oid, type, len] = buf.toString("utf8", offset, end).split(" ");
      if (id !== oid || type !== "blob") break;
      objects.set(id, buf.subarray(end + 1, end + 1 + Number(len)));
      offset = end + 2 + Number(len);
    }
    batch = [];
    size = 0;
  }
  let total = 0;
  for (const e of entries)
    if (e.size <= limit && (total += e.size) <= 110 * 1024 ** 2) {
      if (size > 32 * 1024 ** 2) flush();
      batch.push(e.oid);
      size += e.size;
    }
  flush();
  return objects;
}
// A dependency fingerprint is separate from application files. The first
// compiler pass discovers its read set, including unsuccessful lookups.
export function stampTypes(data, stamp) {
  data.sourceSnapshot ??= data.snapshot;
  data.sourceConfig ??= data.config;
  data.typeStamp = stamp;
  data.snapshot = hash(data.sourceSnapshot + stamp);
  data.config = hash(data.sourceConfig + stamp);
}

export function inventory(ws, state = "worktree", previous) {
  if (!/^[\w./~^-]{1,160}$/.test(state) || state.startsWith("-")) throw Error("Invalid revision");
  const omitted = { excluded: 0, limit: 0, unavailable: 0 };
  let { entries, revision } = entriesFor(ws, state, omitted);
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (entries.length > 50000) {
    omitted.limit += entries.length - 50000;
    entries.length = 50000;
  }
  const working = state === "worktree";
  const objects = working ? null : readBlobs(ws, entries);
  const files = [],
    dirs = new Set(),
    prior = new Map(previous?.files.map((f) => [f.path, f]));
  const diagnostics = revision ? [] : ["No Git inventory. Using a bounded folder scan."];
  let total = 0;
  for (const e of entries) {
    const p = e.path;
    let mode = e.mode || "100644",
      bytes,
      stamp,
      size = e.size,
      status;
    try {
      if (working) {
        let dir = ws.root;
        for (const part of p.split("/").slice(0, -1)) {
          dir = path.join(dir, part);
          if (!dirs.has(dir)) {
            if (!fs.lstatSync(dir).isDirectory()) throw Error();
            dirs.add(dir);
          }
        }
        const file = path.join(ws.root, p);
        const info = fs.lstatSync(file);
        if (!info.isFile() || info.nlink > 1) {
          omitted.excluded++;
          continue;
        }
        size = info.size;
        if (process.platform !== "win32") mode = info.mode & 0o111 ? "100755" : "100644";
        stamp = [size, info.mtimeMs, info.ctimeMs, info.ino].join("/");
        const old = prior.get(p);
        if (old?.stamp === stamp && old.mode === mode && old.untracked === e.untracked) {
          files.push(old);
          total += size;
          continue;
        }
        if (size <= limit && total < 110 * 1024 ** 2) bytes = fs.readFileSync(file);
      } else bytes = objects.get(e.oid);
      if (!bytes) status = size > limit || total >= 110 * 1024 ** 2 ? "size limit" : "unavailable";
    } catch (err) {
      if (err.code !== "ENOENT") omitted.unavailable++;
      continue;
    }
    total += bytes?.length || 0;
    if (bytes?.includes(0)) status = "binary";
    const substitutions = code.test(p) ? [] : undefined;
    const text = status ? undefined : sanitize(bytes.toString("utf8").replace(/\r\n/g, "\n"), substitutions);
    const masks = substitutions?.length ? substitutions : undefined;
    files.push({
      id: "f" + hash(ws.key + p),
      path: p,
      category:
        category(p) === "Application" && /(?:@generated|generated by|auto-generated)/i.test(text?.slice(0, 500))
          ? "Generated"
          : category(p),
      mode,
      stamp,
      untracked: e.untracked,
      digest: hash(masks ? JSON.stringify([text, masks]) : (text ?? bytes ?? (e.oid || stamp))),
      masks,
      text,
      status,
      entry: /(^|\/)(?:index|main|app|page|server|__root)\.\w+$/i.test(p),
    });
  }
  if (omitted.limit) diagnostics.push("Folder scan limit reached");
  if (omitted.unavailable) diagnostics.push("Some paths could not be read safely");
  const manifest = files.map((f) => [f.path, f.digest, f.mode, f.untracked, f.status]);
  const config = hash(JSON.stringify(manifest.filter(([p]) => /(?:config[^/]*|package)\.json$|lock\b/i.test(p))));
  const branch =
    working && revision ? git(ws, ["symbolic-ref", "-q", "--short", "HEAD"])?.toString().trim() : undefined;
  const snapshot = hash(JSON.stringify([ws.key, version, state, revision, branch, manifest]));
  const data = {
    workspace: ws.key,
    project: path.basename(ws.root),
    dependencyMode: ws.trustedProject && working ? "installed" : "isolated",
    version,
    compiler,
    config,
    state,
    branch,
    revision,
    snapshot,
    files,
    diagnostics,
    omitted,
  };
  if (ws.trustedProject && working) {
    const prior = load(ws, "type-probes");
    const stamp = prior ? dependencyHost(ws.root, dependencyAllowed).replay(prior.requests) : "pending";
    stampTypes(data, stamp);
  }
  return data;
}
