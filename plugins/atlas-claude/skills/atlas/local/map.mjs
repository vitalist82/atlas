// A presentation index over immutable facts. Each file has one place on the
// overview, even if it participates in several workflows or route areas.
const words = (s) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_./-]/g, " ")
    .trim()
    .replace(/\s+/g, " ");
const stem = (p) => p.split("/").at(-1).split(".")[0];
export function featureName(path) {
  const part = path
    .split("/")
    .slice(0, -1)
    .find((p) => !/^(?:src|app|components|pages|features|routes|views|packages)$/.test(p));
  return words(
    part ||
      words(stem(path))
        .replace(/^(?:handle|on|use) /i, "")
        .replace(/ (?:modal|form|dialog|page)$/i, "")
  );
}
const ref = ({ id, name, kind, path, line, trigger, category }) => ({
  id,
  name,
  kind,
  path,
  line,
  trigger,
  category,
});
const rank = (a, b) => b.count - a.count || a.name.localeCompare(b.name);
const human = (s) => (/^api$/i.test(s) ? "API" : s.charAt(0).toUpperCase() + s.slice(1));
const responsibilities = {
  Schemas: "Types, schemas and declarations",
  Generated: "Generated clients and modules",
  Tests: "Tests and test helpers",
  Stories: "Component examples",
};
function actionScore(a) {
  return (
    (/^on(?:Submit|Confirm|Click|Drop)$/.test(a.trigger) ? 6 : 0) +
    (/^(?:add|assign|approve|apply|book|change|choose|confirm|copy|create|delete|download|edit|export|import|manage|move|open|pay|print|record|remove|reschedule|save|select|send|show|sign|start|submit|update|upload|view)\b/i.test(
      a.name
    )
      ? 9
      : 0) +
    (a.labelled ? 4 : 0) +
    (a.guard ? 1 : 0) +
    (a.name.includes(" ") ? 2 : 0) -
    (/·|content|handler|editor|dialog|modal|button|^(?:close|cancel|submit|save|delete|add|form|input|change|click|value)$/i.test(
      a.name
    )
      ? 8
      : 0) -
    (a.name.length > 42 ? 5 : 0)
  );
}
function topics(files) {
  // Skip the shared directory prefix, then count the first meaningful split.
  const parts = files.map((f) => f.path.split("/"));
  let n = 0;
  while (parts.length && parts.every((p) => n < p.length - 1 && p[n] === parts[0][n])) n++;
  const groups = new Map();
  for (const [i, p] of parts.entries()) {
    const name = human(words(n === p.length - 1 ? stem(p[n]) : p[n]));
    if (!name) continue;
    if (!groups.has(name)) groups.set(name, { name, count: 0, files: [] });
    const group = groups.get(name);
    group.count++;
    group.files.push(ref(files[i]));
  }
  return [...groups.values()].sort(rank);
}
function connect(map, target, e) {
  let link = map.get(target.id);
  if (!link) {
    link = { ...ref(target), count: 0, kinds: {}, site: e.site.id };
    map.set(target.id, link);
  }
  link.count++;
  link.kinds[e.kind] = (link.kinds[e.kind] || 0) + 1;
}
function prepare(ctx) {
  if (ctx.mapIndex) return ctx.mapIndex;
  const { graph, byId } = ctx;
  const areas = new Map(),
    owners = new Map(),
    files = new Map();
  const routes = [];
  for (const item of graph.items) {
    if (item.kind === "file") files.set(item.path, { item, incoming: new Map(), outgoing: new Map() });
    if (item.kind !== "area") continue;
    if (item.entry) {
      routes.push(ref(item));
      continue;
    }
    const area = { item, files: [], actions: [], operations: [], incoming: new Map(), outgoing: new Map() };
    areas.set(item.id, area);
    for (const id of item.primary || item.members) owners.set(id, area);
  }
  for (const file of files.values()) {
    const f = file.item;
    const area = owners.get(f.id);
    file.area = area;
    area.files.push(f);
  }
  for (const item of graph.items) {
    if (item.kind === "action") files.get(item.path).area.actions.push(item);
    if (item.kind === "operation") files.get(item.path).area.operations.push(item);
  }
  const linkKinds = new Set([
    "call",
    "render",
    "import",
    "component",
    "loader",
    "beforeLoad",
    "operation",
    "trigger",
  ]);
  for (const edge of graph.edges) {
    if (!edge.to || !linkKinds.has(edge.kind)) continue;
    const a = files.get(byId.get(edge.from)?.path),
      b = files.get(byId.get(edge.to)?.path);
    if (!a || !b || a === b) continue;
    connect(a.outgoing, b.item, edge);
    connect(b.incoming, a.item, edge);
    if (a.area === b.area) continue;
    connect(a.area.outgoing, b.area.item, edge);
    connect(b.area.incoming, a.area.item, edge);
  }
  const groups = [];
  for (const a of areas.values()) {
    if (!a.files.length) continue;
    const sorted = a.actions.sort((x, y) => actionScore(y) - actionScore(x) || x.name.localeCompare(y.name));
    const unique = new Map();
    for (const action of sorted) {
      const key = action.name.toLowerCase().trim();
      if (!unique.has(key)) unique.set(key, ref(action));
    }
    a.tasks = [...unique.values()];
    a.topics = topics(a.files);
    const subjects = a.topics.filter(
      (t) =>
        !/^(?:index|lib|src|components|shared|types|utils|common|hooks|forms|modals|helpers|ui|tests)$/i.test(
          t.name
        )
    );
    const topicByPath = new Map();
    for (const t of subjects) for (const f of t.files) topicByPath.set(f.path, t.name);
    for (const task of a.tasks.slice(0, 3)) task.topic = topicByPath.get(task.path);
    const category = a.files[0].category;
    const support =
      ["Generated", "Schemas", "Shared", "Tests", "Stories"].includes(category) ||
      /^(shared|utils|common|hooks)$/i.test(a.item.name);
    const role = a.actions.length && !support ? "Features" : support ? "Supporting code" : "Folders";
    a.summary = {
      ...ref(a.item),
      description: Object.hasOwn(responsibilities, a.item.name) ? responsibilities[a.item.name] : undefined,
      role,
      count: a.files.length,
      actions: a.actions.length,
      operations: a.operations.length,
      examples: a.tasks.slice(0, 3),
      topics: subjects.slice(0, 3).map((t) => t.name),
      uses: [...a.outgoing.values()].sort(rank).slice(0, 6),
    };
    groups.push(a.summary);
  }
  groups.sort((a, b) => b.actions - a.actions || rank(a, b));
  const entries = [...files.values()]
    .filter((f) => f.item.entry && !["Generated", "Stories", "Tests"].includes(f.item.category))
    .sort(
      (a, b) => a.item.path.split("/").length - b.item.path.split("/").length || b.outgoing.size - a.outgoing.size
    );
  const stack = new Set();
  for (const f of files.values()) {
    if (/\.[cm]?tsx?$/.test(f.item.path)) stack.add("TypeScript");
    if (/\.[cm]?jsx?$/.test(f.item.path)) stack.add("JavaScript");
    if (/\.[jt]sx$/.test(f.item.path)) stack.add("JSX");
  }
  let description;
  try {
    const manifest = JSON.parse(ctx.files.get("package.json")?.text || "{}");
    if (typeof manifest.description === "string") description = manifest.description.slice(0, 300);
  } catch {}
  ctx.mapIndex = {
    areas,
    files,
    overview: {
      description,
      groups,
      routes: routes.sort((a, b) => a.name.localeCompare(b.name)),
      entries: entries.map((f) => ref(f.item)),
      stack: [...stack],
    },
  };
  return ctx.mapIndex;
}
export function applicationMap(ctx, id) {
  const { areas, overview, files } = prepare(ctx);
  if (!id) return overview;
  const item = ctx.byId.get(id);
  const focus = areas.get(id) || files.get(item?.path);
  if (!focus) return {};
  const links = {
    incoming: [...focus.incoming.values()].sort(rank),
    outgoing: [...focus.outgoing.values()].sort(rank),
  };
  if (!focus.summary) return links;
  return {
    ...links,
    area: focus.summary,
    tasks: focus.tasks,
    topics: focus.topics,
    operations: focus.operations.map(ref),
    files: focus.files.map(ref),
  };
}
export function liveDiagram(ctx, collapse = true) {
  const { files, overview } = prepare(ctx);
  const root = "root",
    name = ctx.graph.project || "Workspace";
  const nodes = [{ id: root, name, kind: "system", files: files.size, lines: 0 }],
    edges = [];
  const branches = new Map();
  // Large workspaces start with the busiest features and a few collapsible
  // groups. Keep every file-to-file edge underneath for selection and zoom.
  const grouped = collapse && overview.groups.length > 12;
  const containers = new Map(),
    parents = new Map();
  if (grouped) {
    let featured = 0;
    for (const a of overview.groups) {
      let section;
      if (a.role === "Features") {
        if (featured++ < 6) continue;
        section = "More features";
      } else if (["Tests", "Stories"].includes(a.name)) section = "Tests and stories";
      else if (["Schemas", "Generated"].includes(a.name)) section = "Types and generated code";
      else section = a.role === "Supporting code" ? "Shared code" : "Project folders";
      if (!containers.has(section)) {
        const n = {
          id: "section" + containers.size,
          name: section,
          kind: "container",
          parent: root,
          files: 0,
          lines: 0,
          quiet: true,
          summary: "",
        };
        containers.set(section, n);
        nodes.push(n);
      }
      const n = containers.get(section);
      n.files += a.count;
      if (n.summary.length < 34 && !n.summary.toLowerCase().split(" · ").includes(a.name.toLowerCase()))
        n.summary += (n.summary ? " · " : "") + a.name;
      parents.set(a.id, n);
    }
  }
  for (const f of files.values()) {
    const { item, area } = f;
    const container = parents.get(area.item.id);
    let parent = container?.id || root;
    if (container) container.lines += item.endLine;
    const folders = item.path.split("/").slice(0, -1);
    const labels = [area.item.name];
    const start = folders.findIndex((p) => words(p) === area.item.name);
    if (start >= 0) labels.push(...folders.slice(start + 1));
    else labels.push(...folders.slice(area.item.name.includes("/") ? 2 : 0));
    for (const [i, label] of labels.entries()) {
      const key = parent + "/" + label;
      if (!branches.has(key)) {
        const box = {
          id: i ? "dir" + branches.size : area.item.id,
          name: label,
          parent,
          kind: i ? "group" : "container",
          summary: i ? "" : area.summary.description || area.summary.topics.join(" · "),
          files: 0,
          lines: 0,
        };
        branches.set(key, box);
        nodes.push(box);
      }
      const box = branches.get(key);
      box.files++;
      box.lines += item.endLine;
      parent = box.id;
    }
    nodes[0].lines += item.endLine;
    nodes.push({
      id: item.id,
      current: item.id,
      parent,
      kind: "file",
      name: item.path.split("/").at(-1),
      path: item.path,
      lines: item.endLine,
      files: 1,
    });
    for (const link of f.outgoing.values())
      edges.push({ s: item.id, t: link.id, w: link.count, l: grouped || !collapse ? [] : Object.keys(link.kinds) });
  }
  const top = nodes.filter((n) => n.parent === root);
  nodes[0].summary = overview.description;
  nodes[0].suggestedEntry = overview.entries[0]?.id;
  return {
    root,
    home: root,
    name,
    nodes,
    edges,
    workflows: [],
    open: top.length === 1 && top[0].files <= 60 ? [top[0].id] : [],
  };
}
