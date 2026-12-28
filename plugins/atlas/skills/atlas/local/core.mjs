import { inventory, save, load, hash, dependencyAllowed, stampTypes } from "./inventory.mjs";
import { dependencyHost } from "./dependencies.mjs";
import { relatedTests } from "./test-links.mjs";
import { applicationMap, liveDiagram } from "./map.mjs";

export function firstView(data) {
  const { files } = data;
  const items = files.map((f) => ({
    id: f.id,
    path: f.path,
    name: f.path,
    kind: "file",
    category: f.category,
    entry: f.entry,
    status: f.status,
    start: 0,
    end: f.text?.length || 0,
    line: 1,
    endLine: f.text?.split("\n").length || 1,
  }));
  const buckets = new Map();
  for (const f of items) {
    const parts = f.path.split("/");
    const name =
      ["Application", "Files"].includes(f.category) && parts.length > 1
        ? parts.slice(0, parts[0] === "src" && parts.length > 2 ? 2 : 1).join("/")
        : f.category;
    if (!buckets.has(name)) buckets.set(name, []);
    buckets.get(name).push(f.id);
  }
  const areas = [...buckets].map(([name, members]) => ({
    id: "g" + hash(data.workspace + name),
    name,
    kind: "area",
    members,
  }));
  return { ...data, items: [...items, ...areas], edges: [], ready: false };
}

export async function analyze(data, types) {
  const graph = { ...firstView(data), ready: true };
  if (data.files.some((f) => /\.[cm]?[jt]sx?$/.test(f.path))) {
    const { discover } = await import("./workflows.mjs");
    discover(graph, types);
  }
  return graph;
}

export async function build(ws, previous, publish = () => {}) {
  const data = inventory(ws, "worktree", previous);
  if (previous?.snapshot === data.snapshot) return previous;
  publish(data);
  const cached = previous ? null : load(ws, "graph");
  if (cached?.snapshot === data.snapshot) return { ...data, ...cached, omitted: data.omitted, warm: true };
  // A non-code-only edit can retain compiler links. Rebuild the file view
  // whenever membership, configuration or a module changed.
  const reuse =
    previous &&
    previous.config === data.config &&
    previous.files.length === data.files.length &&
    data.files.every((f, i) => {
      const old = previous.files[i];
      return (
        old.path === f.path &&
        old.status === f.status &&
        (old.digest === f.digest || !/\.(?:[cm]?[jt]sx?|json)$/.test(f.path))
      );
    });
  const types = ws.trustedProject && !reuse ? dependencyHost(ws.root, dependencyAllowed) : undefined;
  const graph = reuse
    ? { ...structuredClone({ ...previous, files: [] }), ...data, diagnostics: previous.diagnostics }
    : await analyze(data, types);
  if (types) {
    const manifest = types.manifest();
    stampTypes(graph, manifest.stamp);
    if (manifest.limited)
      graph.diagnostics.push("Dependency type lookup limit reached. Some links are incomplete.");
    if (manifest.blocked)
      graph.diagnostics.push("Some dependency paths were linked or unreadable and were skipped.");
    save(ws, "type-probes", manifest);
  }
  if (reuse) {
    const changed = new Map(
      data.files.filter((f, i) => f.digest !== previous.files[i].digest).map((f) => [f.id, f])
    );
    for (const i of graph.items) {
      const file = changed.get(i.id);
      if (file) {
        i.end = file.text?.length || 0;
        i.endLine = file.text?.split("\n").length || 1;
      }
      if (i.kind === "test") {
        i.status = "not_run";
        delete i.run;
      }
    }
    for (const e of graph.edges) for (const loc of [e.site, ...(e.bindings || [])]) delete loc.id;
  }
  if (inventory(ws, "worktree", data).snapshot !== graph.snapshot) return build(ws, undefined, publish);
  const { files, ...facts } = graph;
  save(ws, "graph", facts);
  return graph;
}

export const concise = ({
  id,
  name,
  kind,
  path,
  line,
  endLine,
  start,
  end,
  category,
  owner,
  status,
  reason,
  run,
  exported,
  role,
}) => ({ id, name, kind, path, line, endLine, start, end, category, owner, status, reason, run, exported, role });
export const page = (list, { offset = 0, limit = 25 } = {}) => {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1)
    throw Error("Invalid page");
  return { total: list.length, offset, results: list.slice(offset, offset + Math.min(100, limit)) };
};
export function index(graph) {
  const byId = new Map(graph.items.map((i) => [i.id, i]));
  const files = new Map(graph.files.map((f) => [f.path, f]));
  const incoming = new Map(),
    outgoing = new Map();
  function append(map, id, item) {
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(item);
  }
  for (const edge of graph.edges) {
    append(outgoing, edge.from, edge);
    if (edge.to) append(incoming, edge.to, edge);
  }
  const spans = new Map();
  for (const e of graph.edges) {
    for (const loc of [e.site, ...(e.bindings || [])]) {
      loc.id ||= "e" + hash(graph.snapshot + loc.path + ":" + loc.start + ":" + loc.end);
      spans.set(loc.id, loc);
    }
  }
  const tests = graph.items.filter((i) => i.kind === "test"),
    testImports = new Map();
  for (const e of graph.edges)
    if (e.kind === "import" && e.to && byId.get(e.from)?.category === "Tests") {
      if (!testImports.has(e.site.path)) testImports.set(e.site.path, new Set());
      testImports.get(e.site.path).add(byId.get(e.to).path);
    }
  return { graph, files, byId, incoming, outgoing, spans, tests, testImports };
}
export function evidence(ctx, item, args = {}) {
  if (args.offset !== undefined && (!Number.isSafeInteger(args.offset) || args.offset < 0))
    throw Error("Invalid evidence offset");
  const file = ctx.files.get(item.path);
  if (!file || file.status) throw Error("Source unavailable for this selection");
  const lines = file.text.split("\n");
  const line = Math.max(1, item.line - 2) + (args.offset || 0);
  const size = Math.min(80, args.limit || 36);
  return {
    item: concise(item),
    line,
    total: lines.length,
    text: lines
      .slice(line - 1, line - 1 + size)
      .join("\n")
      .slice(0, 12000),
  };
}
export function search(ctx, args) {
  const q = (args.query || "").toLowerCase().trim();
  const terms = q.split(/\s+/).filter((w) => !["a", "an", "the", "to"].includes(w));
  const matches = [];
  for (const i of ctx.graph.items) {
    if ((args.kind && args.kind !== i.kind) || (args.category && args.category !== i.category)) continue;
    const label = i.name.toLowerCase();
    const text = label + " " + (i.path || "").toLowerCase() + " " + (i.keywords || "").toLowerCase();
    let score = label === q ? 100 : label.includes(q) ? 70 : text.includes(q) ? 50 : 0;
    if (!score && terms.length && terms.every((w) => text.includes(w))) score = 30;
    if (i.kind === "action" && terms.length && terms.every((w) => text.includes(w))) {
      if (/^(onClick|onSubmit|onDrop|onConfirm)$/.test(i.trigger)) score += 8;
      if (/^on(?:Submit|Confirm)$/.test(i.trigger)) score += 8;
      if (text.includes(terms.join(" "))) score += 8;
      if (terms.every((w) => text.split(/\W+/).includes(w))) score += 6;
      if (i.guard) score += 4;
      if (/cancel|close|remove/i.test(i.name) && !label.startsWith(q)) score -= 15;
    }
    if (!score && i.kind === "file") {
      const src = ctx.files.get(i.path)?.text;
      const offset = src?.toLowerCase().indexOf(q) ?? -1;
      if (offset >= 0) {
        const line = src.slice(0, offset).split("\n").length;
        matches.push({ score: 10, item: { ...i, line, reason: "Text match at line " + line } });
        continue;
      }
    }
    if (!score) continue;
    if (i.kind === "action") {
      score += 20;
      const title = label.replace(/\s+(?:modal|form|dialog)$/, "").split(/\s+/);
      if (terms.length === title.length && terms.every((w) => title.includes(w))) score += 60;
      const stem = i.path
        .split("/")
        .at(-1)
        .split(".")[0]
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .replace(/ (?:modal|form|dialog)$/, "");
      if (
        stem === terms.join(" ") &&
        /^(onClick|onSubmit|onConfirm)$/.test(i.trigger) &&
        !/cancel|close/.test(label)
      )
        score += 55;
    }
    if (i.entry) score += 5;
    matches.push({ score, item: i });
  }
  matches.sort((a, b) => b.score - a.score);
  const result = page(matches, args);
  result.results = result.results.map(({ item }) => concise(item));
  return result;
}
export function overview(ctx) {
  const { graph: g } = ctx;
  const counts = { discovered: g.files.length, parsed: 0, partial: 0, skipped: 0, failed: 0 };
  for (const f of g.files) counts[g.coverage?.[f.path] || (f.status === "unavailable" ? "failed" : "skipped")]++;
  const areas = g.items.filter((i) => i.kind === "area");
  return {
    ready: g.ready,
    project: g.project,
    version: g.version,
    compiler: g.compiler,
    dependencyMode: g.dependencyMode,
    resolution: g.resolution,
    config: g.config,
    counts,
    diagnostics: g.diagnostics,
    omitted: g.omitted,
    areas: areas.slice(0, 40).map((i) => ({ ...concise(i), count: i.members.length })),
    areaCount: areas.length,
    entries: g.items
      .filter((i) => i.entry)
      .slice(0, 15)
      .map(concise),
    actions: g.items.filter((i) => i.kind === "action").length,
  };
}
export function query(ctx, method, args = {}) {
  const { graph: g, byId } = ctx;
  if (args.snapshot && args.snapshot !== g.snapshot) throw Error("Stale snapshot. Refresh and select again.");
  const meta = {
    workspace: g.workspace,
    snapshot: g.snapshot,
    revision: g.revision,
    branch: g.branch,
    state: g.state,
  };
  if (method === "overview" || method === "scan") return { ...meta, ...overview(ctx) };
  if (method === "map") return { ...meta, ...applicationMap(ctx, args.id) };
  if (method === "diagram") return { ...meta, diagram: liveDiagram(ctx) };
  if (method === "search") return { ...meta, ...search(ctx, args) };
  const match =
    method === "trace" && args.query && search(ctx, { ...args, kind: "action", offset: 0, limit: 1 }).results[0];
  const item = byId.get(args.id || match?.id) || ctx.spans.get(args.id);
  if (!item) throw Error("Unknown or expired evidence. Search again.");
  if (method === "evidence") return { ...meta, ...evidence(ctx, item, args) };
  if (method === "trace") return { ...meta, ...trace(ctx, item, args) };
  if (method !== "inspect") throw Error("Unknown method");
  const members =
    item.members?.map((id) => byId.get(id)) ||
    (item.kind === "file" ? g.items.filter((i) => i.path === item.path && i.kind !== "file") : []);
  const list = page(members, args);
  const links = (map, field) => {
    const data = page(map.get(item.id) || [], args);
    return {
      ...data,
      results: data.results.map((e) => ({ ...e, target: e[field] && concise(byId.get(e[field])) })),
    };
  };
  const related = walk(ctx, item.id, true)
    .paths.filter((p) => p.item.kind === "action")
    .map((p) => p.item);
  const connections = [];
  if (item.kind === "area") {
    const owned = new Set(members.map((i) => i.path));
    const seen = new Set();
    for (const edge of g.edges) {
      if (!edge.to || !["call", "render", "import", "resource", "trigger"].includes(edge.kind)) continue;
      const from = byId.get(edge.from),
        to = byId.get(edge.to);
      if (owned.has(from.path) === owned.has(to.path)) continue;
      const target = owned.has(from.path) ? to : from;
      if (seen.has(target.path)) continue;
      seen.add(target.path);
      connections.push({
        ...concise(target),
        reason: (owned.has(from.path) ? "Uses" : "Used by") + " · " + edge.kind,
      });
    }
  }
  const tests = testPage(ctx, [item], args);
  return {
    ...meta,
    item: { ...concise(item), reason: item.reason || item.category },
    connections: page(connections, args),
    tests,
    related: page(related, args),
    incoming: links(ctx.incoming, "from"),
    outgoing: links(ctx.outgoing, "to"),
    members: { ...list, results: list.results.map(concise) },
  };
}

function allowedPath(edge, path, reverse = false) {
  const prior = path.at(-1);
  if (!prior) return true;
  const call = reverse ? edge : prior,
    slot = reverse ? prior : edge;
  const binding = slot.bindings?.[0];
  return !binding?.argument || call.kind !== "call" || binding.provider === call.from;
}
export function walk(ctx, id, reverse = false, budget = 160) {
  const edges = reverse ? ctx.incoming : ctx.outgoing,
    queue = [[id, []]],
    seen = new Set(),
    paths = [];
  while (queue.length && seen.size < budget) {
    const [current, path] = queue.shift();
    if (seen.has(current)) continue;
    seen.add(current);
    if (path.length) paths.push({ item: concise(ctx.byId.get(current)), path });
    if (path.length >= 12) continue;
    for (const edge of edges.get(current) || []) {
      const next = reverse ? edge.from : edge.to;
      if (
        !allowedPath(edge, path, reverse) ||
        !next ||
        seen.has(next) ||
        ["import", "type", "binding", "state"].includes(edge.kind)
      )
        continue;
      if (path.length > 1 && (ctx.incoming.get(next)?.length || 0) > 65) continue;
      if (["Tests", "Stories"].includes(ctx.byId.get(next).category)) continue;
      queue.push([next, [...path, edge]]);
    }
  }
  return { paths, truncated: queue.length > 0 || paths.some((p) => p.path.length === 12) };
}
function trace(ctx, item, args) {
  const { paths, truncated } = walk(ctx, item.id, args.reverse);
  const items = [item, ...paths.map((p) => p.item)];
  const steps = [];
  for (const [i, node] of items.entries()) {
    for (const edge of ctx.outgoing.get(node.id) || []) {
      if (!args.reverse && i && !allowedPath(edge, paths[i - 1].path)) continue;
      if (["binding", "type", "import"].includes(edge.kind)) continue;
      steps.push({ ...edge, target: edge.to && concise(ctx.byId.get(edge.to)) });
    }
  }
  const peers = new Map();
  if (item.kind === "action")
    for (const node of items.slice(1, 16)) {
      if ((ctx.incoming.get(node.id)?.length || 0) > 25) continue;
      for (const p of walk(ctx, node.id, true, 45).paths) {
        if (p.item.kind === "action" && p.item.id !== item.id && !peers.has(p.item.id))
          peers.set(p.item.id, { ...p.item, reason: "Also reaches " + node.name });
      }
    }
  const filtered = steps.filter((e) => {
    const text = [e.name, e.condition, e.expression, e.effect].join(" ");
    switch (args.branch) {
      case "Guards":
        return ["guard", "early return"].includes(e.kind);
      case "Operations":
        return e.awaited || e.background || ["write", "refresh", "read", "state"].includes(e.effect);
      case "Rejection":
        return /rejection|catch|error|throw|fail|reject/i.test(text);
      case "Recovery":
        return /finally|cleanup|retry|reset|release|cancel/i.test(text);
      case "Outcome":
        return /close|success|focus|navigate|confirm|result|outcome/i.test(text);
      case "Unknown":
        return e.provenance === "Unknown";
      default:
        return true;
    }
  });
  return {
    item: concise(item),
    ...(args.preview && !args.reverse ? { preview: previewPaths(ctx, paths, filtered) } : {}),
    trigger: item.trigger,
    guard: item.guard,
    ...page(paths, args),
    steps: page(filtered, args),
    alternatives: page([...peers.values()], args),
    tests: testPage(ctx, items.slice(0, 25), args),
    truncated,
  };
}

// The evidence list is breadth-first. Derive a connected path to each kind
// of effect, or the last reachable step if no effects were identified.
function previewPaths(ctx, paths, steps) {
  const prefixes = new Map(paths.map((p) => [p.item.id, p.path]));
  const ends = new Map();
  for (const edge of steps) {
    if (!edge.effect && !["guard", "http", "early return"].includes(edge.kind)) continue;
    const key = edge.effect || edge.kind;
    if (!ends.has(key)) ends.set(key, edge);
  }
  if (!ends.size && steps.length) ends.set("step", steps.at(-1));
  return [...ends.values()].map((edge) =>
    [...(prefixes.get(edge.from) || []), edge].map((e) => ({
      site: e.site.id,
      line: e.site.line,
      kind: e.kind,
      effect: e.effect,
      provenance: e.provenance,
      name: e.to ? ctx.byId.get(e.to).name : e.name || e.expression,
      condition: e.condition,
    }))
  );
}
function testPage(ctx, items, args) {
  const tests = page(relatedTests(ctx, items), args);
  return { ...tests, results: tests.results.map(concise) };
}
