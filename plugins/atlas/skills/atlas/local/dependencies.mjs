// Read-only extension to the virtual compiler host. Never pass a resolution
// request to Node's module loader, the project compiler or a package script.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const maxProbes = 60000;
const maxBytes = 80 * 1024 ** 2;
const digest = (value) => createHash("sha256").update(value).digest("hex");
const declaration = /\.d\.[cm]?ts$/i;
const metadata = /\/(?:package|tsconfig(?:\.[\w-]+)?)\.json$/i;
const same = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

// Only package files below a node_modules directory inside this checkout.
// The inventory's ignore rules still apply to the project-side prefix.
// Dependencies frequently put declarations in dist/ and build/.
function relative(name, allowed) {
  if (!name.startsWith("/src/") || name.length > 1024 || /[\\:\0-\x1f]|[. ](?:\/|$)/.test(name)) return;
  const rel = name.slice(5);
  const parts = rel.split("/");
  const idx = parts.indexOf("node_modules");
  if (
    idx < 0 ||
    parts.length > 60 ||
    parts.some((p) => !p || p.startsWith(".") || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(p))
  )
    return;
  if (!allowed(parts.slice(0, idx).join("/"), rel)) return;
  return rel;
}

export function dependencyHost(root, allowed) {
  const values = new Map(),
    directories = new Map([["", true]]),
    probes = [];
  let bytes = 0,
    limited = false,
    blocked = false;
  function directory(rel) {
    if (directories.has(rel)) return directories.get(rel);
    let ok = false;
    if (directory(rel.slice(0, Math.max(0, rel.lastIndexOf("/"))))) {
      const file = path.join(root, rel);
      const info = fs.lstatSync(file, { throwIfNoEntry: false });
      if (info?.isSymbolicLink()) blocked = true;
      ok = !!info?.isDirectory() && same(fs.realpathSync.native(file), file);
    }
    directories.set(rel, ok);
    return ok;
  }
  function read(rel) {
    if (!directory(rel.slice(0, rel.lastIndexOf("/")))) return;
    const file = path.join(root, rel);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isFile() || stat.nlink !== 1 || !same(fs.realpathSync.native(file), file)) {
      blocked = true;
      return;
    }
    if (stat.size > 4 * 1024 ** 2 || bytes + stat.size > maxBytes) {
      limited = true;
      return;
    }
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const info = fs.fstatSync(fd);
      if (
        info.ino !== stat.ino ||
        info.dev !== stat.dev ||
        info.nlink !== 1 ||
        info.size !== stat.size ||
        !info.isFile()
      ) {
        blocked = true;
        return;
      }
      bytes += info.size;
      const data = Buffer.alloc(info.size);
      if (fs.readSync(fd, data) !== info.size || data.includes(0)) {
        blocked = true;
        return;
      }
      return data.toString("utf8").replace(/^\uFEFF/, "");
    } finally {
      fs.closeSync(fd);
    }
  }
  function lookup(kind, name) {
    const rel = relative(name, allowed);
    if (!rel || (kind === "file" && !declaration.test(rel) && !metadata.test(rel))) return;
    const key = kind + ":" + name;
    if (values.has(key)) return values.get(key);
    if (probes.length >= maxProbes) {
      limited = true;
      return;
    }
    let value;
    try {
      if (kind === "file") value = read(rel);
      else if (kind === "directory") value = directory(rel);
      else if (kind === "types" && name.endsWith("/node_modules/@types") && directory(rel)) {
        const handle = fs.opendirSync(path.join(root, rel));
        try {
          value = [];
          for (let entry; (entry = handle.readSync());) {
            if (value.length >= 1024) {
              limited = true;
              break;
            }
            if (entry.isSymbolicLink()) blocked = true;
            if (entry.isDirectory() && relative(name + "/" + entry.name, allowed)) value.push(entry.name);
          }
          value.sort();
        } finally {
          handle.closeSync();
        }
      }
    } catch {
      blocked = true;
    }
    values.set(key, value);
    probes.push([kind, name, kind === "file" && value !== undefined ? digest(value) : value]);
    return value;
  }
  return {
    readFile: (p) => lookup("file", p),
    directoryExists: (p) => !!lookup("directory", p),
    getDirectories: (p) => lookup("types", p) || [],
    // Keep probes, including misses, for the next scan. Only paths and a
    // fingerprint leave this host. Never serialize package declarations.
    manifest() {
      return {
        requests: probes.map(([kind, name]) => [kind, name]),
        stamp: digest(JSON.stringify(probes)),
        limited,
        blocked,
      };
    },
    replay(requests) {
      for (const [kind, name] of requests) lookup(kind, name);
      return this.manifest().stamp;
    },
  };
}
