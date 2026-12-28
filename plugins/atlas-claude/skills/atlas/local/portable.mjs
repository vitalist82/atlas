// Repository guides are optional presentation data, never compiler input.
// Rebuild every reference from the receiving checkout before rendering it.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { allowed, hash, inventory } from "./inventory.mjs";

const filenames = ["guide.json", "walkthroughs.json"];
const schema = "atlas-guide/1";
const limit = 1024 * 1024;
// The private cache may use filesystem timestamps for unread files. Only
// include reproducible content hashes here. Paths and admission status still
// detect additions, removals and files crossing the scan limits.
function fingerprint(ctx) {
  const files = [...ctx.files.values()].map(({ path, status, digest }) => [
    path,
    status === "size limit" || status === "unavailable" ? null : digest,
    status,
  ]);
  return hash(JSON.stringify(files));
}
const samePath = (left, right) =>
  process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
function check(condition) {
  if (!condition) throw Error("Invalid or incompatible Atlas guide");
}
function checkDirectory(dir) {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) return false;
  check(stat.isDirectory() && !stat.isSymbolicLink() && samePath(fs.realpathSync.native(dir), dir));
  return true;
}
function read(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  check(stat.isFile() && stat.nlink === 1 && stat.size <= limit && samePath(fs.realpathSync.native(file), file));
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const info = fs.fstatSync(fd);
    check(
      info.isFile() && info.nlink === 1 && info.ino === stat.ino && info.dev === stat.dev && info.size === stat.size
    );
    const bytes = Buffer.alloc(stat.size);
    check(fs.readSync(fd, bytes) === bytes.length);
    return bytes.toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}
function pair(dir) {
  if (!checkDirectory(dir)) return;
  const raw = filenames.map((name) => read(path.join(dir, name)));
  if (raw.every((s) => s === null)) return;
  check(raw.every(Boolean));
  const [guide, walks] = raw.map((s) => JSON.parse(s));
  check(
    guide.schema === schema &&
      walks.schema === schema &&
      typeof guide.source === "string" &&
      guide.source === walks.source
  );
  check(typeof guide.generated === "string" && new Date(guide.generated).toISOString() === guide.generated);
  check(guide.generated === walks.generated && Array.isArray(walks.walkthroughs) && Array.isArray(guide.sections));
  return { guide, walks, raw, version: hash(JSON.stringify(raw)) };
}

// Neither a workspace hash nor a Git revision survives cloning reliably.
function areaKey(ctx, item) {
  const paths = (item.primary || item.members).map((id) => ctx.byId.get(id)?.path).sort();
  return { name: item.name, files: hash(JSON.stringify(paths)) };
}
function cite(item) {
  return { path: item.path, kind: item.kind || "span", start: item.start, end: item.end, line: item.line };
}
function serialize(ctx, record) {
  const info = { schema, source: fingerprint(ctx), generated: record.generated };
  function claim({ name, summary, text, citations }) {
    return {
      name,
      summary: summary ?? text,
      evidence: citations.map((c) => cite(ctx.byId.get(c.id) || ctx.spans.get(c.id))),
    };
  }
  const { main, actors, services, sections, workflows, unknowns } = record.data;
  const guide = {
    ...info,
    ...claim(main),
    actors: actors.map(claim),
    services: services.map(claim),
    sections: sections.map((s) => ({ ...claim(s), areas: s.areas.map((id) => areaKey(ctx, ctx.byId.get(id))) })),
    unknowns,
  };
  const walks = {
    ...info,
    walkthroughs: workflows.map(({ name, summary, steps }) => ({ name, summary, steps: steps.map(claim) })),
  };
  return [guide, walks].map((value) => {
    const text = JSON.stringify(value, null, 2) + "\n";
    if (Buffer.byteLength(text) > limit) throw Error("Shared file exceeds 1 MiB");
    return text;
  });
}

function rebind(ctx, guide, walks) {
  const areas = new Map(),
    locations = new Map();
  const key = ({ path, kind, start, end, line }) => JSON.stringify([path, kind, start, end, line]);
  const refs = new Set();
  // Look up only the cited paths. Never open a path from guide JSON.
  const claims = [
    guide,
    ...guide.actors,
    ...guide.services,
    ...guide.sections,
    ...walks.walkthroughs.flatMap((w) => w.steps),
  ];
  for (const claim of claims)
    for (const loc of claim.evidence) {
      check(typeof loc.path === "string" && allowed(loc.path) && ctx.files.has(loc.path));
      refs.add(loc.path);
    }
  function remember(item) {
    if (refs.has(item.path)) locations.set(key(cite(item)), item.id);
  }
  for (const item of ctx.byId.values()) {
    if (item.kind === "area") areas.set(JSON.stringify(areaKey(ctx, item)), item.id);
    else remember(item);
  }
  for (const item of ctx.spans.values()) remember(item);
  const claim = (v) => ({
    name: v.name,
    summary: v.summary,
    evidence: v.evidence.map((r) => locations.get(key(r))),
  });
  return {
    ...claim(guide),
    snapshot: ctx.graph.snapshot,
    actors: guide.actors.map(claim),
    services: guide.services.map(claim),
    sections: guide.sections.map((s) => ({
      ...claim(s),
      areas: s.areas.map(({ name, files }) => areas.get(JSON.stringify({ name, files }))),
    })),
    walkthroughs: walks.walkthroughs.map((w) => ({ name: w.name, summary: w.summary, steps: w.steps.map(claim) })),
    unknowns: guide.unknowns,
  };
}

export function sharedGuide(ws, ctx, normalize, prior) {
  try {
    const files = pair(path.join(ws.root, ".atlas"));
    if (!files) return;
    const { guide, walks, version } = files;
    const meta = { origin: "shared", guideVersion: "shared-" + version, sharedVersion: version };
    if (prior?.snapshot === ctx.graph.snapshot && prior.sharedVersion === version) return prior;
    if (guide.source !== fingerprint(ctx)) return { ...meta, sharedState: "stale" };
    const data = normalize(ctx, rebind(ctx, guide, walks));
    return { ...meta, sharedState: "current", snapshot: ctx.graph.snapshot, generated: guide.generated, data };
  } catch {
    return { origin: "shared", guideVersion: "shared-invalid", sharedState: "invalid" };
  }
}

// Only the explicit owner command writes to the project. Stage both files
// before replacing an existing, version-checked pair. Restore on failure.
export function shareGuide(ws, ctx, record, args) {
  if (
    !record?.data ||
    record.snapshot !== ctx.graph.snapshot ||
    args.snapshot !== record.snapshot ||
    args["guide-version"] !== record.guideVersion
  )
    throw Error("Use a current guide snapshot and --guide-version from guide");
  const dir = path.join(ws.root, ".atlas");
  const previous = pair(dir);
  const contents = serialize(ctx, record);
  if (inventory(ws, "worktree", ctx.graph).snapshot !== record.snapshot)
    throw Error("Source changed before sharing");
  const result = { workspace: ws.key, snapshot: record.snapshot, files: filenames.map((f) => ".atlas/" + f) };
  const version = hash(JSON.stringify(contents));
  if (previous?.version === version) return { ...result, sharedVersion: version, changed: false };
  if ((previous || args["shared-version"]) && (!previous || args["shared-version"] !== previous.version))
    throw Error("Shared guide changed or exists. Review it and pass its current --shared-version to replace it.");
  if (!checkDirectory(dir)) fs.mkdirSync(dir);
  check(checkDirectory(dir));
  const targets = filenames.map((name) => path.join(dir, name));
  const lock = path.join(dir, ".atlas-guide.lock");
  const fd = fs.openSync(lock, "wx", 0o600);
  const temp = targets.map((f) => f + "." + randomUUID());
  const changed = [];
  try {
    for (let i = 0; i < 2; i++) fs.writeFileSync(temp[i], contents[i], { flag: "wx", mode: 0o600 });
    check(checkDirectory(dir) && pair(dir)?.version === previous?.version);
    for (const i of [1, 0]) {
      if (previous) fs.renameSync(temp[i], targets[i]);
      else fs.copyFileSync(temp[i], targets[i], fs.constants.COPYFILE_EXCL);
      changed.push(i);
    }
  } catch (err) {
    for (const i of changed) {
      if (previous) {
        check(checkDirectory(dir) && read(targets[i]) === contents[i]);
        fs.writeFileSync(temp[i], previous.raw[i], { flag: "wx", mode: 0o600 });
        fs.renameSync(temp[i], targets[i]);
      } else fs.unlinkSync(targets[i]);
    }
    throw err;
  } finally {
    fs.closeSync(fd);
    for (const file of [...temp, lock]) fs.rmSync(file, { force: true });
  }
  return { ...result, sharedVersion: version, changed: true };
}
