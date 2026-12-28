// Optional interpretations from the user’s coding assistant. Nothing in a
// guide is an input to discovery, tracing, review or the next authoring brief.
import { randomUUID } from "node:crypto";
import { inventory, load, save, sanitize } from "./inventory.mjs";
import { applicationMap, liveDiagram } from "./map.mjs";
import { validate } from "./access.mjs";
import { sharedGuide } from "./portable.mjs";

const list = (value, key, max, min = 0) => {
  if (value === undefined && !min) return [];
  if (!Array.isArray(value) || value.length < min || value.length > max)
    throw Error(`${key} needs ${min}–${max} items`);
  return value;
};
function prose(value, key, max = 500) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\0-\x08\x0b\x0c\x0e-\x1f]/.test(value))
    throw Error(`${key} needs plain text up to ${max} characters`);
  return sanitize(value.trim());
}
function citation(ctx, id) {
  const item = ctx.byId.get(id) || ctx.spans.get(id);
  const file = ctx.files.get(item?.path);
  if (!file?.text || file.status || !Number.isInteger(item.start) || !Number.isInteger(item.end))
    throw Error("Unknown or unavailable source citation");
  return { id, path: item.path, line: item.line, current: file.id, action: item.kind === "action" };
}
function normalize(ctx, d) {
  const areas = new Map(applicationMap(ctx).groups.map((a) => [a.id, a]));
  const assigned = new Set();
  const claims = [];
  function claim(v, key) {
    const evidence = list(v?.evidence, key + ".evidence", 8, 1);
    const citations = evidence.map((id) => citation(ctx, id));
    claims.push({ kind: "interpretation", evidence });
    return { name: prose(v.name, key + ".name", 100), summary: prose(v.summary, key + ".summary"), citations };
  }
  const main = claim(d, "guide");
  const actors = list(d.actors, "actors", 12).map((v) => claim(v, "actor"));
  const services = list(d.services, "services", 16).map((v) => claim(v, "service"));
  const sections = list(d.sections, "sections", 40, 1).map((s, i) => {
    const section = claim(s, `sections[${i}]`);
    const ids = list(s.areas, "section.areas", 200, 1);
    const paths = new Set();
    for (const id of ids) {
      if (!areas.has(id) || assigned.has(id))
        throw Error("Each mapped area must exist and appear in only one section");
      assigned.add(id);
      const area = ctx.byId.get(id);
      for (const file of area.primary || area.members) paths.add(file);
    }
    const entry = section.citations.find((c) => paths.has(c.current))?.current;
    if (!entry) throw Error(`Section ${i + 1} needs a citation in one of its areas`);
    return { ...section, areas: ids, entry };
  });
  const workflows = list(d.walkthroughs, "walkthroughs", 30).map((w, i) => {
    const steps = list(w?.steps, "walkthrough.steps", 24, 2).map((step, j) => {
      const { name, summary, citations } = claim(step, `walkthroughs[${i}].steps[${j}]`);
      return { name, text: summary, citations, file: citations[0].current };
    });
    return {
      id: "c-w" + i,
      name: prose(w.name, "walkthrough.name", 100),
      summary: prose(w.summary, "walkthrough.summary"),
      steps,
    };
  });
  const unknowns = list(d.unknowns, "unknowns", 20).map((v) => prose(v, "unknown", 300));
  validate(ctx, { snapshot: d.snapshot, claims });
  return { main, actors, services, sections, workflows, unknowns };
}

export function loadGuide(ws, ctx, prior) {
  const record = load(ws, "guide");
  const current = record?.snapshot === ctx.graph.snapshot && record.data;
  const shared = sharedGuide(ws, ctx, normalize, current || prior?.origin === "shared" ? prior : undefined);
  if (!record?.guideVersion) return shared;
  if (current)
    return { ...record, origin: "local", sharedState: shared?.sharedState, sharedVersion: shared?.sharedVersion };
  if (record.data) save(ws, "guide", { guideVersion: record.guideVersion });
  return shared || { guideVersion: record.guideVersion };
}

export function guideBrief(ws, ctx, record, args) {
  if (args.snapshot && args.snapshot !== ctx.graph.snapshot) throw Error("Stale snapshot. Read the brief again.");
  const m = applicationMap(ctx);
  const offset = args.offset ?? 0,
    limit = Math.min(args.limit ?? 20, 60);
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1)
    throw Error("Invalid page");
  const ref = ({ id, name, path, line }) => ({ id, name, path, line });
  return {
    workspace: ws.key,
    snapshot: ctx.graph.snapshot,
    guideVersion: record?.guideVersion || "none",
    origin: record?.origin,
    sharedState: record?.sharedState,
    sharedVersion: record?.sharedVersion,
    state: record?.data ? "current" : record ? "stale" : "missing",
    project: ctx.graph.project,
    dependencyMode: ctx.graph.dependencyMode,
    resolution: ctx.graph.resolution,
    description: m.description,
    stack: m.stack,
    entries: m.entries.slice(0, 8).map(ref),
    totalAreas: m.groups.length,
    offset,
    areas: m.groups.slice(offset, offset + limit).map((a) => {
      const area = ctx.byId.get(a.id);
      const sample = (area.primary || area.members)
        .map((id) => ctx.byId.get(id))
        .find((f) => !f.status && f.end > 0);
      return {
        id: a.id,
        name: a.name,
        role: a.role,
        files: a.count,
        topics: a.topics,
        uses: a.uses.map((u) => u.name),
        sample: sample && { id: sample.id, path: sample.path },
        actions: a.examples.slice(0, 2).map(ref),
      };
    }),
  };
}

export function publishGuide(ws, ctx, prior, d) {
  if (!d || d.workspace !== ws.key || d.snapshot !== ctx.graph.snapshot)
    throw Error("Stale or wrong workspace. Regenerate from a fresh guide brief.");
  if (d.guideVersion !== (prior?.guideVersion || "none"))
    throw Error("A newer guide exists. Review the current brief before publishing.");
  const data = normalize(ctx, d);
  // A file event may still be waiting for the debounce timer in the owner.
  if (inventory(ws, "worktree", ctx.graph).snapshot !== d.snapshot)
    throw Error("Source changed during generation. Read a fresh guide brief.");
  const record = { snapshot: d.snapshot, guideVersion: randomUUID(), generated: new Date().toISOString(), data };
  save(ws, "guide", record);
  return { ...record, origin: "local", sharedState: prior?.sharedState, sharedVersion: prior?.sharedVersion };
}

export function guideView(ctx, record, diagram = false) {
  if (!record?.data || record.snapshot !== ctx.graph.snapshot) return null;
  const { main, actors, services, sections, workflows, unknowns } = record.data;
  const root = "c-world",
    home = "c-app";
  const nodes = [
    { id: root, name: main.name, kind: "world" },
    { ...main, id: home, parent: root, kind: "system", entry: main.citations[0].current },
  ];
  const edges = [],
    placement = new Map();
  for (const [i, actor] of actors.entries()) {
    const id = "c-person" + i;
    nodes.push({ ...actor, id, parent: root, kind: "actor" });
    edges.push({ s: id, t: home, w: 1, l: ["uses"] });
  }
  for (const [i, service] of services.entries()) {
    const id = "c-service" + i;
    nodes.push({ ...service, id, parent: root, kind: "external" });
    edges.push({ s: home, t: id, w: 1, l: [] });
  }
  const groups = new Map(applicationMap(ctx).groups.map((g) => [g.id, g]));
  for (const [i, section] of sections.entries()) {
    const id = "c-section" + i;
    const files = section.areas.reduce((n, a) => n + groups.get(a).count, 0);
    nodes.push({ ...section, id, parent: home, kind: "container", files });
    for (const key of section.areas) {
      placement.set(key, id);
      const group = groups.get(key);
      if (!diagram) nodes.push({ id: key, parent: id, kind: "area", name: group.name, files: group.count });
    }
  }
  if (diagram) {
    const live = liveDiagram(ctx, false);
    if (placement.size < groups.size)
      nodes.push({ id: "c-other", parent: home, name: "Other code", kind: "container", quiet: true });
    for (const n of live.nodes) {
      if (n.id === live.root) continue;
      if (n.parent === live.root) n.parent = placement.get(n.id) || "c-other";
      nodes.push(n);
    }
    for (const e of live.edges) edges.push(e);
  }
  return {
    authored: true,
    origin: record.origin,
    generated: record.generated.slice(0, 10),
    root,
    home,
    name: main.name,
    nodes,
    edges,
    open: [],
    workflows,
    unknowns,
  };
}
