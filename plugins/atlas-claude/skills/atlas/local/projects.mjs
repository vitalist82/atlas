// An immutable compiler host. Never delegate a path from the target to ts.sys.
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";
import { code } from "./inventory.mjs";

const { posix } = path,
  norm = (p) => posix.resolve("/", p.replaceAll("\\", "/"));
const lib = path.dirname(ts.getDefaultLibFilePath({}));
const libFiles = fs.readdirSync(lib).filter((n) => /^lib[\w.]*\.d\.ts$/.test(n));
const libraries = new Map();
function compilerText({ text, masks }) {
  if (!masks) return text;
  let result = "",
    start = 0;
  for (const [offset, shape] of masks) {
    result += text.slice(start, offset) + shape;
    start = offset + shape.length;
  }
  return result + text.slice(start);
}
export function* programs(data, types) {
  const virtual = new Map(),
    directories = new Map(),
    paths = Object.create(null),
    configs = new Map();
  function add(name, text) {
    virtual.set(name, text);
    for (let child = name; child !== "/"; child = posix.dirname(child)) {
      const parent = posix.dirname(child);
      if (!directories.has(parent)) directories.set(parent, { files: [], directories: [] });
      const entry = directories.get(parent);
      if (child === name) entry.files.push(posix.basename(child));
      else if (!entry.directories.includes(posix.basename(child))) entry.directories.push(posix.basename(child));
      else break;
    }
  }
  for (const name of libFiles) add("/lib/" + name, null);
  for (const f of data.files) {
    if (f.status || (!code.test(f.path) && !f.path.endsWith(".json"))) continue;
    const full = "/src/" + f.path;
    add(full, compilerText(f));
    if (posix.basename(full) === "package.json") {
      try {
        const json = JSON.parse(f.text);
        if (!json.name) continue;
        const dir = posix.dirname(full);
        const first = (entry) =>
          typeof entry === "string"
            ? entry
            : entry && typeof entry === "object"
              ? Object.values(entry).flatMap(first).filter(Boolean)
              : [];
        const entries =
          json.exports && Object.keys(json.exports).some((k) => k.startsWith("."))
            ? json.exports
            : { ".": json.exports };
        for (const [k, v] of Object.entries(entries))
          paths[json.name + k.slice(1)] = [first(v), json.types, json.module, json.main, "src/index", "index"]
            .flat()
            .filter((s) => typeof s === "string")
            .map((s) => posix.resolve(dir, s));
        paths[json.name + "/*"] ||= [dir + "/src/*", dir + "/*"];
      } catch {
        data.diagnostics.push("Invalid package metadata");
      }
    }
  }
  const caseSensitive = process.platform !== "win32";
  const names = new Map([...virtual.keys(), ...directories.keys()].map((p) => [p.toLowerCase(), p]));
  const filename = (p) => (caseSensitive ? norm(p) : names.get(norm(p).toLowerCase()) || norm(p));
  function readFile(p) {
    const key = filename(p);
    if (virtual.get(key) === null) {
      if (!libraries.has(key)) libraries.set(key, fs.readFileSync(path.join(lib, posix.basename(key)), "utf8"));
      return libraries.get(key);
    }
    return virtual.get(key) ?? types?.readFile(key);
  }
  const vfs = {
    getCurrentDirectory: () => "/src",
    useCaseSensitiveFileNames: caseSensitive,
    fileExists: (p) => virtual.has(filename(p)) || types?.readFile(filename(p)) !== undefined,
    readFile,
    directoryExists: (p) => directories.has(filename(p)) || !!types?.directoryExists(filename(p)),
    getDirectories: (p) => directories.get(filename(p))?.directories || types?.getDirectories(filename(p)) || [],
    readDirectory: (p, ext, exc, inc, depth) =>
      ts.matchFiles(
        p,
        ext,
        exc,
        inc,
        caseSensitive,
        "/src",
        depth,
        (x) => directories.get(filename(x)) || { files: [], directories: [] },
        filename
      ),
    onUnRecoverableConfigFileDiagnostic: () => data.diagnostics.push("Unusable compiler configuration"),
  };
  const owners = new Map();
  function config(file) {
    if (configs.has(file)) return;
    configs.set(file, null);
    const parsed = ts.getParsedCommandLineOfConfigFile(file, {}, vfs);
    if (!parsed) return;
    if (parsed.errors.length)
      data.diagnostics.push("Partial TypeScript configuration (" + parsed.errors.length + " diagnostics)");
    configs.set(file, parsed.options);
    for (const p of parsed.fileNames) owners.set(p, file);
    for (const ref of parsed.projectReferences || []) config(ts.resolveProjectReferencePath(ref));
  }
  for (const key of virtual.keys()) if (/\/(?:ts|js)config\.json$/.test(key)) config(key);
  if (!configs.size) data.diagnostics.push("No compiler config. Using default JSX and module resolution.");
  const groups = new Map();
  for (const full of virtual.keys()) {
    if (!full.startsWith("/src/") || !code.test(full)) continue;
    let project = owners.get(full);
    for (let dir = posix.dirname(full); !project && dir !== "/"; dir = posix.dirname(dir))
      project = ["tsconfig.json", "jsconfig.json"].map((f) => dir + "/" + f).find((f) => configs.has(f));
    if (!groups.has(project)) groups.set(project, []);
    groups.get(project).push(full);
  }
  for (const [project, roots] of groups) {
    const config = configs.get(project) || {};
    const options = {
      target: ts.ScriptTarget.ESNext,
      jsx: ts.JsxEmit.Preserve,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      ...config,
      paths: { ...paths, ...config.paths },
      pathsBasePath: config.pathsBasePath || "/src",
      noEmit: true,
      allowJs: true,
      types: types ? config.types : [],
      plugins: [],
      typeRoots: types ? config.typeRoots : [],
      noLib: false,
      traceResolution: false,
    };
    const host = {
      ...vfs,
      useCaseSensitiveFileNames: () => caseSensitive,
      getCanonicalFileName: filename,
      getNewLine: () => "\n",
      getDefaultLibFileName: () => "/lib/lib.es2022.d.ts",
      getDefaultLibLocation: () => "/lib",
      writeFile: () => {
        throw Error("Read-only compiler");
      },
      getSourceFile: (p, lang) => {
        const text = readFile(p);
        return text == null ? undefined : ts.createSourceFile(filename(p), text, lang, true);
      },
    };
    const program = ts.createProgram(roots, options, host);
    yield { program, roots, checker: program.getTypeChecker() };
  }
}
