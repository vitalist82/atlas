// The reader keeps navigation and evidence in reader.js. These views render
// the current projection and the optional, separately labelled saved guide.
export function createViews({ el, button, go, api, excerpt, row, switchMap }) {
  const number = (n) => n.toLocaleString("en-US");
  const count = (n, unit) => number(n) + " " + unit + (n === 1 ? "" : "s");
  const label = (i) => (i.kind === "file" ? i.path.split("/").at(-1) : i.name);
  const open = (i) => go(i.id, i.kind === "action" ? "Workflows" : i.kind === "file" ? "Files" : "Explore");
  function link(host, i, subtitle, cls = "item", activate = () => open(i)) {
    const b = button(host, null, activate, cls);
    el("b", label(i), b);
    if (subtitle) el("span", subtitle, b);
    b.title = i.path || i.name;
    return b;
  }
  function heading(host, name, eyebrow) {
    const box = el("div", null, host, "heading");
    const title = el("div", null, box);
    if (eyebrow) el("div", eyebrow, title, "eyebrow");
    el("h1", name, title);
    return box;
  }
  function moreList(host, items, draw, limit = 10) {
    let n = 0;
    function page() {
      items.slice(n, n + limit).forEach((i) => draw(host, i));
      n += limit;
      if (n < items.length) {
        const more = button(
          host,
          "Show more · " + number(items.length - n),
          () => {
            more.remove();
            page();
          },
          "subtle"
        );
      }
    }
    page();
  }
  function side(host, m, active) {
    const jump = (title, id, mode = "Explore") =>
      button(host, title, () => go(id, mode), "jump" + ((!active && id === "") || active === id ? " active" : ""));
    jump("Application overview", "");
    if (m.authored) jump("Atlas guide", m.authored.home, "Guide");
    if (m.saved) jump("Saved Atlas guide", m.saved.home, "Guide");
    for (const role of ["Features", "Supporting code", "Folders", "Routes", "Entry points"]) {
      const items =
        role === "Entry points"
          ? m.map.entries
          : role === "Routes"
            ? m.map.routes
            : m.map.groups.filter((a) => a.role === role);
      if (!items.length) continue;
      const group = el("details", null, host, "sideGroup");
      group.open = role === "Features" || items.some((i) => i.id === active) || (!m.actions && role === "Folders");
      const title = el("summary", role + " · " + number(items.length), group);
      if (items[0].count) el("span", "Files", title, "columnName");
      for (const i of items) {
        const b = button(group, null, () => open(i), "navItem" + (i.id === active ? " active" : ""));
        el("span", i.name, b);
        if (i.count) el("span", number(i.count), b, "count");
        b.title = i.count ? count(i.count, "file") + (i.actions ? " · " + count(i.actions, "action") : "") : i.name;
      }
    }
  }

  // Paths use measured ports so longer names, viewport changes and zoom
  // cannot detach an edge from its node. Narrow layouts use text equivalents.
  const svgNS = "http://www.w3.org/2000/svg";
  function network(host, columns, links, mode) {
    const box = el("div", null, host, "network " + mode);
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("aria-hidden", "true");
    box.append(svg);
    const ports = new Map();
    const lines = links.map((l) => {
      const path = document.createElementNS(svgNS, "path");
      svg.append(path);
      return { ...l, path };
    });
    function highlight(key) {
      const connected = new Set([key]);
      for (const l of lines) {
        const hit = l.from === key || l.to === key;
        if (hit) {
          connected.add(l.from);
          connected.add(l.to);
        }
        l.path.classList.toggle("hot", hit);
      }
      box.classList.toggle("highlight", !!key);
      for (const [id, b] of ports) b.classList.toggle("lit", connected.has(id));
    }
    for (const [c, col] of columns.entries()) {
      const wrap = el("div", null, box, "lane lane" + c);
      el("div", col.name, wrap, "eyebrow");
      const list = el("div", null, wrap, "ports");
      for (const p of col.items) {
        const b = link(list, p.item, p.note, "port", p.activate);
        ports.set(p.key, b);
        if (p.title) b.title = p.title;
        b.onpointerenter = b.onfocus = () => highlight(p.key);
        b.onpointerleave = b.onblur = () => highlight();
      }
      if (!col.items.length) el("p", "No resolved links", list, "muted");
    }
    function layout() {
      const bounds = box.getBoundingClientRect();
      for (const { from, to, path } of lines) {
        const a = ports.get(from).getBoundingClientRect(),
          b = ports.get(to).getBoundingClientRect();
        const x = a.right - bounds.left,
          y = a.top + a.height / 2 - bounds.top;
        const u = b.left - bounds.left,
          v = b.top + b.height / 2 - bounds.top;
        const mid = (x + u) / 2;
        path.setAttribute("d", `M${x},${y} C${mid},${y} ${mid},${v} ${u - 4},${v} M${u - 7},${v - 3} l4,3 -4,3`);
      }
    }
    const observer = new ResizeObserver(() => {
      if (!box.isConnected) observer.disconnect();
      else layout();
    });
    observer.observe(box);
    ports.forEach((p) => observer.observe(p));
  }

  // Show people and external systems only when the chosen guide describes
  // relationships across the application's boundary.
  function systemContext(host, d) {
    if (!d || d.home === d.root) return false;
    const nodes = new Map(d.nodes.map((n) => [n.id, n]));
    const home = nodes.get(d.home);
    const boundary = (id) => {
      let n = nodes.get(id);
      while (n.parent && n.parent !== d.root && n.kind !== "external" && n.id !== d.home) n = nodes.get(n.parent);
      return n;
    };
    const actors = new Map(),
      services = new Map();
    for (const edge of d.edges) {
      const a = boundary(edge.s),
        b = boundary(edge.t);
      if (a.id === home.id && b.id !== home.id) {
        if (!services.has(b.id)) services.set(b.id, { item: b, labels: new Set() });
        for (const name of edge.l) services.get(b.id).labels.add(name);
      }
      if (b.id === home.id && a.kind === "actor") actors.set(a.id, a);
    }
    if (!actors.size && !services.size) return false;
    const panel = el("div", null, host, "panel mapPanel context");
    const head = el("div", null, panel, "panelHead");
    el("h2", "System context", head);
    button(head, "Full diagram ↗", () => go(d.home, "Diagram"), "subtle");
    const port = (item, note) => ({
      key: item.id,
      item,
      note,
      title: item.summary,
      activate: () => go(item.id, "Guide"),
    });
    const people = [...actors.values()].slice(0, 3).map((n) => port(n, n.summary));
    const targets = [...services.values()]
      .slice(0, 3)
      .map(({ item, labels }) => port(item, [...labels].join(" · ") || item.summary));
    network(
      panel,
      [
        ...(people.length ? [{ name: "Users", items: people }] : []),
        {
          name: "Application",
          items: [port(home, d.workflows.length ? count(d.workflows.length, "walkthrough") : "Open guide →")],
        },
        ...(targets.length ? [{ name: "Connects to", items: targets }] : []),
      ],
      [...people.map((p) => ({ from: p.key, to: home.id })), ...targets.map((p) => ({ from: home.id, to: p.key }))],
      "contextNet" + (people.length && targets.length ? "" : " pair")
    );
    return true;
  }
  function featureMap(host, groups, all) {
    const panel = el("div", null, host, "panel mapPanel");
    const head = el("div", null, panel, "panelHead");
    el("h2", "Live feature map", head);
    const pager = el("div", null, head, "pager");
    const scene = el("div", null, panel);
    const foot = el("div", null, panel, "caption");
    const size = 6;
    function show(start = 0) {
      scene.replaceChildren();
      pager.replaceChildren();
      const chunk = groups.slice(start, start + size);
      if (groups.length > size) {
        const prev = button(pager, "‹", () => show(start - size));
        prev.setAttribute("aria-label", "Previous features");
        prev.disabled = !start;
        el("span", `${start + 1}–${start + chunk.length} of ${groups.length}`, pager);
        const next = button(pager, "›", () => show(start + size));
        next.setAttribute("aria-label", "Next features");
        next.disabled = start + size >= groups.length;
      }
      const actions = [],
        areas = [],
        uses = new Map(),
        edges = [];
      for (const a of chunk) {
        const task = a.examples[0];
        actions.push({ key: task.id, item: task, note: task.topic || a.name });
        areas.push({
          key: a.id,
          item: a,
          note: count(a.count, "file") + " · " + count(a.actions, "action"),
          title: a.topics.join(" · "),
        });
        edges.push({ from: task.id, to: a.id });
        for (const target of a.uses) {
          if (!uses.has(target.id)) uses.set(target.id, { item: all.find((i) => i.id === target.id), from: [] });
          uses.get(target.id).from.push(a);
        }
      }
      const dependencies = [...uses.values()]
        .filter((d) => d.item)
        .sort((a, b) => b.from.length - a.from.length)
        .slice(0, 6);
      for (const a of chunk) {
        for (const t of a.uses.filter((u) => dependencies.some((d) => d.item.id === u.id)).slice(0, 2)) {
          edges.push({ from: a.id, to: "d" + t.id });
        }
      }
      const targets = dependencies
        .map((d) => {
          const linked = edges.filter((e) => e.to === "d" + d.item.id);
          const names = chunk.filter((a) => linked.some((e) => e.from === a.id)).map((a) => a.name);
          return {
            key: "d" + d.item.id,
            item: d.item,
            note: d.item.description || d.item.topics.slice(0, 2).join(" · ") || count(d.item.count, "file"),
            title: "Used by " + names.join(", "),
          };
        })
        .filter((t) => edges.some((e) => e.to === t.key));
      const columns = [
        { name: "Example actions", items: actions },
        { name: "Feature areas", items: areas },
      ];
      if (targets.length) columns.push({ name: "Uses", items: targets });
      network(scene, columns, edges, "featureNet" + (targets.length ? "" : " pair"));
      foot.textContent = targets.length
        ? "Action → owning area → selected dependencies. Hover or focus to isolate links."
        : "Action → owning area. Open an action to trace it.";
    }
    show();
  }

  function dependencies(host, item, data) {
    if (!data.incoming?.length && !data.outgoing?.length) return;
    const panel = el("div", null, host, "panel mapPanel");
    el("h2", "Connections", el("div", null, panel, "panelHead"));
    const edges = [];
    function neighbors(items, left) {
      const ancillary = (n) => ["Tests", "Stories"].includes(n.name) || ["Tests", "Stories"].includes(n.category);
      return [...items]
        .sort((a, b) => ancillary(a) - ancillary(b))
        .slice(0, 4)
        .map((n) => {
          const key = (left ? "in" : "out") + n.id;
          edges.push(left ? { from: key, to: "focus" } : { from: "focus", to: key });
          return {
            key,
            item: n,
            note: Object.entries(n.kinds)
              .map(([k, v]) => count(v, k))
              .join(" · "),
          };
        });
    }
    network(
      panel,
      [
        { name: "Used by · " + number(data.incoming.length), items: neighbors(data.incoming, true) },
        {
          name: "Selected",
          items: [{ key: "focus", item, note: data.area ? count(data.area.count, "file") : item.category }],
        },
        { name: "Uses · " + number(data.outgoing.length), items: neighbors(data.outgoing, false) },
      ],
      edges,
      "focusNet"
    );
    const footer = el("details", null, panel, "caption");
    el("summary", "All connections and source locations", footer);
    for (const [title, items] of [
      ["Used by", data.incoming],
      ["Uses", data.outgoing],
    ]) {
      if (!items.length) continue;
      el("h3", title, footer);
      moreList(footer, items, (box, i) => {
        const line = el("div", null, box, "connection");
        button(line, i.name, () => open(i), "subtle");
        button(line, count(i.count, "link") + " · View example", () => excerpt(i.site));
      });
    }
  }

  function entryList(host, m) {
    const box = el("div", null, host, "panel inset");
    const entries = m.map.entries;
    el("h2", entries.length ? "Entry points" : "Project folders", box);
    if (entries.length) {
      moreList(box, entries, (p, i) => link(p, i, i.path === label(i) ? "Project root" : i.path), 5);
    } else {
      moreList(box, m.map.groups, (p, i) => link(p, i, count(i.count, "file")), 6);
    }
    if (m.map.routes.length) {
      el("h3", count(m.map.routes.length, "route"), box);
      moreList(box, m.map.routes, (p, i) => link(p, i), 4);
    }
  }
  function directory(host, groups, workflows = false) {
    if (!groups.length) return;
    el("h2", workflows ? "Actions by area" : "Inside the features", host);
    const grid = el("div", null, host, "directory");
    moreList(
      grid,
      groups,
      (box, a) => {
        const card = el("div", null, box, "panel feature");
        link(card, a, count(a.count, "file") + " · " + count(a.actions, "action"), "titleLink");
        if (a.topics.length && !workflows) el("p", a.topics.join(" · "), card, "topics");
        for (const task of a.examples) button(card, task.name, () => open(task), "task");
      },
      9
    );
  }
  function coverage(host, m) {
    const box = el("details", null, host, "coverage");
    el(
      "summary",
      "Index coverage · " +
        count(m.counts.discovered, "file") +
        (m.diagnostics.length ? " · " + m.diagnostics.join(" ") : ""),
      box
    );
    if (m.resolution) {
      const { declarations, imports, external, unresolved, unresolvedRelative, syntaxFiles } = m.resolution;
      const mode =
        m.dependencyMode === "installed" ? count(declarations, "installed declaration file") : "Isolated compiler";
      el(
        "p",
        mode +
          " · " +
          count(external, "import") +
          " resolved through packages · " +
          number(unresolved) +
          " of " +
          count(imports, "import") +
          " unresolved" +
          (unresolvedRelative ? " (" + number(unresolvedRelative) + " relative)" : "") +
          " · " +
          count(syntaxFiles, "file") +
          " with syntax errors",
        box
      );
    }
    el(
      "small",
      Object.entries({ ...m.counts, ...m.omitted })
        .map(([k, n]) => number(n) + " " + k)
        .join(" · "),
      box
    );
  }
  function home(host, m, mode) {
    const groups = m.map.groups;
    const features = groups.filter((g) => g.role === "Features" && g.actions);
    const tasks = groups.filter((g) => g.actions);
    const guide = m.authored || m.saved;
    const work = mode === "Workflows",
      files = mode === "Files";
    const app = !work && !files && guide?.nodes.find((n) => n.id === guide.home);
    const head = heading(
      host,
      work ? "Workflows" : files ? "Project files" : app?.name || "Application overview",
      app ? "Application overview · " + dated(guide) : ""
    );
    if (!files) {
      const tools = el("div", null, head, "bar");
      if (m.ready) guidePrompt(tools, m);
      button(tools, "Browse structure", () => go(guide?.home, "Structure"));
      button(tools, "Open Atlas diagram ↗", () => go(guide?.home, "Diagram"), "primary");
    }
    const purpose = app?.summary || m.map.description;
    if (!work && !files && purpose) el("p", purpose, host, "purpose");
    el(
      "p",
      [
        ...m.map.stack,
        count(m.counts.discovered, "file"),
        features.length && count(features.length, "feature area"),
        m.map.routes.length && count(m.map.routes.length, "route"),
        m.actions && count(m.actions, "action"),
      ]
        .filter(Boolean)
        .join("  ·  "),
      host,
      "lead"
    );
    if (!m.ready) el("p", "Indexing code and connections… You can browse files now.", host, "muted");
    if (m.sharedState === "invalid")
      el("p", "The shared guide could not be verified. Check both JSON files in .atlas.", host, "muted");
    else if (m.sharedState === "stale")
      el(
        "p",
        m.authored?.origin === "local"
          ? "Your local guide is current. The shared copy refers to different project files."
          : "The shared guide was written for different project files. Refresh the guide to update it locally.",
        host,
        "muted"
      );
    else if (m.guideVersion && !m.authored)
      el("p", "The code changed. Refresh the guide to see updated explanations.", host, "muted");
    if (files) {
      entryList(host, m);
      el("h2", "All areas", host);
      const grid = el("div", null, host, "directory");
      for (const a of groups) link(grid, a, count(a.count, "file"), "panel item");
    } else if (work) {
      if (m.authored?.workflows.length) walkthroughs(host, m.authored);
      if (m.saved?.workflows.length) walkthroughs(host, m.saved);
      directory(host, tasks, true);
      if (!tasks.length) el("p", "No actions detected. Browse files or search for a symbol in Explore.", host);
    } else {
      const top = el("div", null, host, "overviewGrid");
      const left = el("div", null, top);
      const context = systemContext(left, guide);
      if (guide?.workflows.length) walkthroughs(left, guide, 3);
      if (guide) guidePreview(top, guide);
      else entryList(top, m);
      const live = context && guide?.workflows.length ? host : left;
      if (tasks.length) featureMap(live, features.length ? features : tasks, groups);
      else folderTree(live, m);
      directory(host, features);
      if (guide) entryList(host, m);
    }
    coverage(host, m);
  }
  function folderTree(host, m) {
    const box = el("div", null, host, "panel inset folderTree");
    el("h2", "Project structure", box);
    if (!m.map.groups.length) el("p", "No readable files found.", box);
    moreList(box, m.map.groups, (parent, i) => link(parent, i, i.topics.join(" · ") || count(i.count, "file")), 9);
  }
  function area(host, data, authored) {
    const a = data.area;
    const chapter = authored?.nodes.find((n) => n.areas?.includes(a.id));
    if (chapter) {
      const card = el("div", null, host, "panel inset");
      button(card, "Atlas guide · " + chapter.name, () => go(chapter.id, "Guide"), "subtle");
      el("p", chapter.summary, card);
      sources(card, chapter);
    }
    el(
      "p",
      [
        count(a.count, "file"),
        count(a.actions, "action"),
        count(data.tasks.length, "distinct label"),
        a.operations && count(a.operations, "HTTP operation"),
      ]
        .filter(Boolean)
        .join(" · "),
      host,
      "lead"
    );
    if (a.description || a.topics.length) el("p", a.description || a.topics.join("  /  "), host, "topics");
    dependencies(host, a, data);
    const grid = el("div", null, host, "split");
    if (data.tasks.length) {
      const part = el("div", null, grid, "panel inset");
      el("h2", "Distinct actions · " + number(data.tasks.length), part);
      moreList(part, data.tasks, (box, i) => link(box, i, i.trigger + " · " + i.path.split("/").at(-1)), 8);
    }
    if (data.topics.length) {
      const part = el("div", null, grid, "panel inset");
      el("h2", "Subareas and files", part);
      moreList(
        part,
        data.topics,
        (box, t) => {
          const d = el("details", null, box);
          el("summary", t.name + " · " + count(t.count, "file"), d);
          d.ontoggle = () => {
            if (d.open && d.childElementCount === 1) moreList(d, t.files, (p, i) => link(p, i, i.path));
          };
        },
        12
      );
    }
    for (const [name, items] of [
      ["HTTP operations", data.operations],
      ["Area files", data.files],
    ]) {
      if (!items.length) continue;
      const box = el("details", null, host);
      el("summary", name + " · " + number(items.length), box);
      moreList(box, items, (p, i) => row(p, i));
    }
  }

  function paths(host, r) {
    if (!r.preview?.length) return;
    const panel = el("div", null, host, "panel inset paths");
    el("h2", "Action paths", panel);
    el("p", "One static path per effect or check. Select a step to see the source.", panel, "muted");
    for (const path of r.preview) {
      const flow = el("div", null, panel, "flow");
      el("b", r.trigger, flow, "trigger");
      for (const edge of path) {
        const node = button(flow, null, () => excerpt(edge.site), "step");
        el("span", [edge.provenance, edge.effect || edge.kind, "L" + edge.line].filter(Boolean).join(" · "), node);
        const name = edge.name || edge.kind;
        el("b", /^[\w.]+$/.test(name) ? name.split(".").at(-1) : name, node);
        node.title = [name, edge.condition].filter(Boolean).join(" · ");
      }
    }
  }

  const dated = (d) =>
    (d.origin === "shared" ? "Shared guide" : d.authored ? "Atlas guide" : "Saved Atlas") +
    (d.generated ? " · " + d.generated : "");
  function sources(host, item) {
    if (!item.citations?.length) return;
    const bar = el("div", null, host, "bar");
    for (const c of item.citations) {
      const b = button(bar, c.path.split("/").at(-1) + " · L" + c.line, () => excerpt(c.id));
      b.title = c.path + ":" + c.line;
    }
    const action = item.citations.find((c) => c.action);
    if (action && item.text) button(bar, "Trace action →", () => go(action.id, "Workflows"), "subtle");
  }
  function guidePrompt(host, m) {
    const verb = m.guideVersion ? "Refresh" : "Create";
    button(host, verb + " guide", () => {
      const box = el("div", null, null, "card");
      host.closest(".heading").after(box);
      el("h2", "Generate a guide", box);
      el(
        "p",
        "Paste this into your coding assistant in the project. The reader updates when the guide is ready.",
        box
      );
      const prompt = el(
        "textarea",
        "Use the Atlas skill. " +
          (m.dependencyMode === "installed" ? "Use --trusted-project. " : "") +
          verb +
          " the full Atlas guide for this project, including descriptions, a system diagram and walkthroughs. Update the open reader. Workspace " +
          m.workspace +
          ".",
        box
      );
      prompt.readOnly = true;
      const copy = button(box, "Copy prompt", async () => {
        prompt.select();
        await navigator.clipboard.writeText(prompt.value);
        copy.textContent = "Copied";
      });
      button(box, "Dismiss", () => box.remove());
    });
  }
  function guidePreview(host, d) {
    const panel = el("div", null, host, "panel inset guidePreview");
    const home = d.nodes.find((n) => n.id === d.home);
    const start = d.nodes.find((n) => n.id === (home.entry || home.suggestedEntry));
    if (home.citations?.length || start?.current) {
      el("div", "Start here", panel, "eyebrow");
      if (home.citations) sources(panel, { citations: home.citations.slice(0, 1) });
      else button(panel, start.path, () => go(start.current, "Files"), "subtle");
    }
    el("h2", "Application guide", panel);
    const groups = d.nodes.filter((n) => n.parent === d.home && n.kind !== "file");
    for (const n of groups.slice(0, 6)) {
      const b = button(panel, null, () => go(n.id, "Guide"), "guideLink");
      el("b", n.name, b);
      if (n.summary) el("span", n.summary, b);
    }
    button(panel, "Read the full guide →", () => go(d.home, "Guide"), "subtle");
  }
  function walkthroughs(host, d, limit = d.workflows.length) {
    const header = el("div", null, host, "heading");
    el("h2", d.authored ? "Guide walkthroughs" : "Saved walkthroughs", header);
    if (limit < d.workflows.length) button(header, "All walkthroughs →", () => go("", "Workflows"), "subtle");
    const cards = el("div", null, host, "walkthroughs");
    for (const w of d.workflows.slice(0, limit)) {
      const b = button(cards, null, () => go(w.id, "Guide"), "panel item");
      el("span", count(w.steps.length, "step") + " →", b);
      el("b", w.name, b);
      if (w.summary) el("p", w.summary, b);
    }
  }
  function guide(host, d, id) {
    if (!d)
      return el(
        "p",
        id?.startsWith("c-")
          ? "No current guide. Return to Explore to generate one."
          : "This workspace has no readable saved Atlas export.",
        host
      );
    const byId = new Map(d.nodes.map((n) => [n.id, n]));
    function jump(box, n) {
      if (!n) return;
      if (n.kind === "area" && d.authored) return button(box, n.name + " ↗", () => go(n.id, "Explore"), "subtle");
      if (n.kind === "file") {
        if (!n.current) return el("span", n.name + " · unavailable in current files", box, "muted");
        return button(box, n.name + " ↗", () => go(n.current, "Files"), "subtle");
      }
      return button(box, n.name, () => go(n.id, "Guide"), "subtle");
    }
    const walk = d.workflows.find((w) => w.id === id);
    const n = byId.get(id) || byId.get(d.home);
    const head = heading(host, walk?.name || n.name, dated(d) + " · Guide");
    button(head, "View in diagram ↗", () => go(n.id, "Diagram"), "primary");
    el("p", walk ? walk.summary : n.summary, host, "lead");
    el(
      "p",
      d.authored
        ? "This guide interprets the current snapshot. Check the linked source for each claim."
        : "Saved descriptions may predate edits. File links open current code.",
      host,
      "muted"
    );
    if (!walk) sources(host, n);
    if (walk) {
      const steps = el("ol", null, host, "walk");
      for (const step of walk.steps) {
        const li = el("li", null, steps);
        el("h3", step.name, li);
        el("p", step.text, li);
        sources(li, step);
        jump(li, byId.get(step.file));
        if (step.symbol) el("small", step.symbol, li);
        if (step.alternative) jump(li, byId.get(step.alternative));
      }
    } else {
      const parents = [];
      for (let p = byId.get(n.parent); p; p = byId.get(p.parent)) parents.unshift(p);
      const crumbs = el("div", null, host, "bar");
      for (const p of parents) jump(crumbs, p);
      if (n.entry) {
        el("span", "Start with", crumbs);
        jump(crumbs, byId.get(n.entry));
      }
      const grid = el("div", null, host, "directory");
      moreList(
        grid,
        d.nodes.filter((c) => c.parent === n.id),
        (box, c) => {
          const card = el("div", null, box, "panel feature");
          jump(card, c);
          if (c.summary) el("p", c.summary, card);
          sources(card, c);
          if (c.path) el("small", c.path, card);
          else if (c.files) el("span", count(c.files, "file"), card, "muted");
          if (c.entry) jump(card, byId.get(c.entry));
        },
        18
      );
    }
    if (d.unknowns?.length) {
      el("h2", "Open questions", host);
      const items = el("ul", null, host);
      d.unknowns.forEach((q) => el("li", q, items));
    }
    if (d.workflows.length) walkthroughs(host, d);
  }

  let frame, diagramData, mapMode;
  window.addEventListener("message", (event) => {
    if (!frame?.isConnected || event.source !== frame.contentWindow || event.origin !== "null") return;
    if (typeof event.data?.graph === "boolean") {
      mapMode = event.data.graph ? "Diagram" : "Structure";
      switchMap(mapMode);
      return;
    }
    const action = event.data?.action;
    if (
      action &&
      diagramData.workflows?.some((w) => w.steps.some((s) => s.citations?.some((c) => c.action && c.id === action)))
    ) {
      go(action, "Workflows");
      return;
    }
    const file = diagramData.nodes.find((n) => n.id === event.data?.file);
    if (file?.reviewId && event.data.review) go(file.reviewId, "Review");
    else if (file?.current) go(file.current, "Files");
  });
  async function diagram(host, m, id, mode, changes) {
    mapMode = mode;
    const authored = m.authored && (id?.startsWith("c-") || (!id && (!m.saved || mode === "Structure")));
    const saved = m.saved && id !== "live" && !authored;
    const bar = el("div", null, host, "diagramBar");
    if (m.saved) button(bar, "Original Atlas", () => go(m.saved.home, mapMode), saved ? "active" : "");
    if (m.authored) button(bar, "Atlas guide", () => go(m.authored.home, mapMode), authored ? "active" : "");
    button(bar, "Current code", () => go("live", mapMode), saved || authored ? "" : "active");
    const d = saved
      ? m.saved
      : (await api(authored ? "guide-view" : "diagram", { snapshot: m.snapshot, diagram: true })).diagram;
    if (!host.isConnected) return;
    if (!d) return el("p", "Guide expired. Return to Explore.", host);
    el(
      "span",
      (saved || authored ? dated(d) : "Live index") +
        " · " +
        count(d.nodes.length, "node") +
        " · " +
        count(d.edges.length, "link") +
        (d.excluded ? " · " + d.excluded + " excluded files" : ""),
      bar,
      "muted"
    );
    if (saved || authored) button(bar, "Open guide", () => go(d.home, "Guide"), "subtle");
    if (d.nodes.length <= 1) return el("p", "No files to draw yet.", host);
    const byId = new Map(d.nodes.map((n) => [n.id, n]));
    const expanded = new Set(d.open);
    if ((saved || authored) && !id && d.nodes.filter((n) => n.parent === d.home).length <= 16) expanded.add(d.home);
    for (let n = byId.get(id); n; n = byId.get(n.parent)) expanded.add(n.id);
    diagramData = { ...d, initial: [...expanded], theme: document.documentElement.dataset.theme || "auto" };
    if (changes) {
      const toggle = button(bar, changes.enabled ? "Hide changes" : "Show changes", () => {
        changes.enabled = !changes.enabled;
        go(id, mapMode);
      });
      toggle.setAttribute("aria-pressed", String(changes.enabled));
      if (changes.enabled) {
        // Clone before adding counts so toggling never mutates a saved guide.
        const nodes = new Map(d.nodes.map((n) => [n.id, { ...n }]));
        const marked = new Set();
        for (const n of nodes.values()) {
          if (!n.current || !changes.files.has(n.path) || marked.has(n.path)) continue;
          marked.add(n.path);
          n.reviewId = changes.files.get(n.path);
          for (let p = n; p; p = nodes.get(p.parent)) p.reviewCount = (p.reviewCount || 0) + 1;
        }
        diagramData.nodes = [...nodes.values()];
        button(
          bar,
          changes.label + " · " + marked.size + " of " + changes.total + " changed files on map ↗",
          () => go("", "Review"),
          "subtle"
        );
      }
    }
    frame = el("iframe", null, host);
    frame.title = saved ? "Original Atlas diagram" : authored ? "Atlas guide diagram" : "Current Atlas diagram";
    frame.setAttribute("sandbox", "allow-scripts");
    frame.onload = function () {
      if (this === frame) this.contentWindow.postMessage({ diagram: diagramData }, "*");
    };
    frame.src = mode === "Structure" ? "/diagram" : "/diagram#graph";
  }
  function reset() {
    frame = undefined;
    diagramData = undefined;
  }
  return { side, home, area, dependencies, paths, diagram, guide, reset };
}
