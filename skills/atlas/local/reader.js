import { createViews } from "./views.js";
const views = createViews({ el, button, go, api, excerpt, row, switchMap });
function switchMap(mode) {
  if (view === mode) return;
  view = mode;
  main.dataset.view = mode;
  for (const b of document.querySelectorAll("nav button")) b.classList.toggle("active", b.textContent === mode);
}
let loading = 0;
const $ = (selector) => document.querySelector(selector);
const main = $("main"),
  login = $("#login"),
  notice = $("#notice"),
  list = $("#list"),
  detail = $("#detail"),
  find = $("#find");
let meta,
  view = "Explore",
  selected,
  seq = 0,
  timer,
  comparison,
  changeMap,
  settings = {},
  branch = "All",
  reviewSeq = 0;
function el(tag, text, host, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  host?.append(node);
  return node;
}
function button(host, label, fn, cls) {
  const b = el("button", label, host, cls);
  b.onclick = () => Promise.resolve(fn()).catch(fail);
  return b;
}
function fail(err) {
  notice.textContent = err.message;
}
async function api(method, args = {}) {
  const r = await fetch("/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Atlas": sessionStorage.atlas || "" },
    body: JSON.stringify({ method, args }),
  });
  const data = await r.json();
  if (r.status === 403) {
    login.hidden = false;
    main.hidden = true;
    throw Error("Run open to launch a new tab, or open --no-browser for a new code.");
  }
  if (data.error) throw Error(data.error);
  return data;
}
login.onsubmit = async (e) => {
  e.preventDefault();
  try {
    sessionStorage.atlas = (await api("login", { code: login.elements.code.value.trim() })).session;
    login.reset();
    await start();
  } catch (e) {
    fail(e);
  }
};
function theme(value) {
  document.documentElement.dataset.theme = value;
  localStorage.theme = value;
  document.querySelector("iframe")?.contentWindow.postMessage({ theme: value }, "*");
}
if (localStorage.theme) theme(localStorage.theme);
$("#theme").onclick = () =>
  theme(
    (matchMedia("(prefers-color-scheme:dark)").matches && !localStorage.theme) || localStorage.theme === "dark"
      ? "light"
      : "dark"
  );
function go(id = "", mode = view) {
  const link = "#" + [mode, meta.snapshot, id, mode === "Review" ? comparison?.comparison || "" : ""].join("/");
  if (location.hash === link) render().catch(fail);
  else location.hash = link;
}
function row(host, i, fn = () => go(i.id + (i.kind === "file" && i.line > 1 ? "~" + i.line : ""))) {
  if (view === "Guide") fn = () => go(i.id, "Explore");
  const b = button(host, i.name, fn, "row" + (selected === i.id ? " active" : ""));
  el(
    "small",
    [
      i.kind,
      i.path && i.path !== i.name ? i.path + ":" + i.line : i.category,
      i.count,
      i.status,
      i.reason,
      i.run && [i.run.run, i.run.command, i.run.environment, i.run.snapshot.slice(0, 8)].join(" · "),
    ]
      .filter(Boolean)
      .join(" · "),
    b
  );
  return b;
}
async function results(offset = 0) {
  const ticket = ++seq;
  if (view === "Review" || view === "Diagram" || view === "Structure") return;
  const args = {
    query: find.value,
    offset,
    kind: view === "Files" ? "file" : view === "Workflows" ? "action" : undefined,
  };
  if (!args.query && !args.kind) {
    list.replaceChildren();
    views.side(list, meta, selected);
    return;
  }
  await resultsByKind(args.kind, args, ticket);
}
async function resultsByKind(kind, args = {}, ticket = seq) {
  const r = await api("search", { ...args, kind });
  if (ticket !== seq) return;
  if (!r.offset) {
    list.replaceChildren();
    el("h2", r.total + (r.total === 1 ? " match" : " matches"), list);
  }
  r.results.forEach((i) => row(list, i));
  if (r.total > r.offset + r.results.length) {
    const more = button(list, "Show more", () => {
      more.remove();
      return resultsByKind(kind, { ...args, offset: r.offset + r.results.length });
    });
  }
}
async function source(host, id, offset = 0, context = { snapshot: meta.snapshot }) {
  const r = await api("evidence", { id, ...context, offset, limit: 48 });
  el("small", r.item.path + " · " + r.snapshot.slice(0, 8), host);
  const pre = el("pre", null, host);
  r.text.split("\n").forEach((line, i) => {
    const n = i + r.line;
    el(n >= r.item.line && n <= r.item.endLine ? "mark" : "span", String(n).padStart(4) + "  " + line + "\n", pre);
  });
  if (r.line + 48 <= r.total) {
    const more = button(host, "Continue reading", () => {
      more.remove();
      return source(host, id, offset + 48, context);
    });
  }
}
async function inspect(host, ref) {
  const [id, line] = ref.split("~");
  if (meta.map.groups.some((a) => a.id === id)) {
    const map = await api("map", { id, snapshot: meta.snapshot });
    if (map.area) {
      el("h1", map.area.name, host);
      views.area(host, map, meta.authored);
      button(host, "Ask about this", () => ask(host, id));
      return;
    }
  }
  const r = await api("inspect", { id, snapshot: meta.snapshot });
  el("h1", r.item.name, host);
  if (r.item.kind === "file") views.dependencies(host, r.item, await api("map", { id, snapshot: meta.snapshot }));
  if (r.item.kind === "area") {
    el("p", r.item.reason || "Related project files", host);
    await section(
      host,
      "Connections",
      r.connections,
      async (offset) => (await api("inspect", { id, offset })).connections,
      row
    );
  }
  if (r.item.path) el("small", r.item.path + ":" + r.item.line + "–" + r.item.endLine + " · " + r.item.kind, host);
  if (r.item.status) el("p", r.item.status, host);
  if (r.item.run) el("small", JSON.stringify(r.item.run), host);
  const bar = el("div", null, host, "bar");
  if (r.item.path && r.item.kind !== "file") {
    const file = await api("search", { query: r.item.path, kind: "file", limit: 1 });
    if (file.results[0]) button(bar, "↑ File", () => go(file.results[0].id, "Files"));
  }
  if (r.item.owner) button(bar, "Enclosing declaration", () => go(r.item.owner));
  button(bar, "Ask about this", () => ask(host, id));
  if (r.item.path && r.item.status !== "binary") button(bar, "View source", () => excerpt(id));
  if (r.item.kind === "action") await workflow(host, id);
  if (r.item.kind !== "area" && r.item.kind !== "file") {
    for (const [key, title] of [
      ["incoming", "Callers and references"],
      ["outgoing", "Calls, effects and references"],
      ["related", "Related actions"],
      ["tests", "Candidate tests"],
    ]) {
      if (key === "tests" && r.item.kind === "action") continue;
      await section(
        host,
        title,
        r[key],
        async (offset) => (await api("inspect", { id, offset, snapshot: meta.snapshot }))[key],
        (box, e) => (e.site ? edgeRow(box, e) : row(box, e)),
        false
      );
    }
  }
  if (r.members.total) {
    el("h2", "Contents · " + r.members.total, host);
    function show(m) {
      m.results.forEach((i) => row(host, i));
      if (m.total > m.offset + m.results.length) {
        const more = button(host, "More", async () => {
          more.remove();
          show((await api("inspect", { id, offset: m.offset + m.results.length })).members);
        });
      }
    }
    show(r.members);
  }
  if (r.item.path && (!r.item.status || r.item.kind === "test"))
    await source(host, id, Math.max(0, Number(line || 1) - 3));
}
async function render() {
  const [mode, snapshot, id] = location.hash.slice(1).split("/");
  view = mode || "Explore";
  views.reset();
  main.dataset.view = view;
  if (selected !== id) branch = "All";
  selected = id;
  const nav = $("nav"),
    crumb = $("#crumb");
  nav.replaceChildren();
  crumb.replaceChildren();
  detail.replaceChildren();
  for (const name of ["Explore", "Structure", "Diagram", "Workflows", "Review", "Files"])
    button(
      nav,
      name,
      () => {
        find.value = "";
        go("", name);
      },
      name === (view === "Guide" ? "Explore" : view) ? "active" : ""
    );
  const mapView = view === "Diagram" || view === "Structure";
  if (id && !mapView) {
    button(crumb, "← Back", () => history.back());
    if (view !== "Explore")
      button(crumb, view === "Guide" ? (id.startsWith("c-") ? "Atlas guide" : "Saved guide") : view, () =>
        go(view === "Guide" ? (id.startsWith("c-") ? "c-app" : meta.saved?.home) : "")
      );
    button(crumb, "Application overview", () => go("", "Explore"));
  }
  const host = el("div", null, detail);
  $("article").scrollTop = 0;
  if (snapshot && snapshot !== meta.snapshot) el("p", "Snapshot changed. Previous evidence is stale.", host);
  find.hidden = view === "Review" || mapView;
  if (mapView) return views.diagram(host, meta, id, view, changeMap);
  if (view === "Review") return review(host, id);
  results().catch(fail);
  if (view === "Guide") return views.guide(host, id?.startsWith("c-") ? meta.authored : meta.saved, id);
  if (id) {
    try {
      await inspect(host, id);
    } catch (e) {
      el("p", e.message, host);
    }
    if (innerWidth <= 670) $("article").scrollIntoView();
  } else views.home(host, meta, view);
}
async function start(refreshGuide = false) {
  for (let attempt = 0; ; attempt++) {
    const ticket = ++loading;
    try {
      return await renderSnapshot(refreshGuide, ticket);
    } catch (error) {
      if (ticket !== loading) return;
      if (
        attempt >= 3 ||
        !/^(Workspace changed|Refreshing this workspace|Stale snapshot|Stale guide snapshot)/.test(error.message)
      )
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (ticket !== loading) return;
    }
  }
}
async function renderSnapshot(refreshGuide, ticket) {
  const next = await api("overview");
  if (ticket !== loading) return;
  if (meta?.snapshot !== next.snapshot) {
    comparison = null;
    changeMap = null;
    if (dialog.open) dialog.close();
  }
  const same = meta?.snapshot === next.snapshot && meta.ready === next.ready;
  if (same) {
    next.map = meta.map;
    next.saved = meta.saved;
  } else {
    const [map, saved] = await Promise.all([
      api("map", { snapshot: next.snapshot }),
      meta?.snapshot === next.snapshot ? { diagram: meta.saved } : api("saved"),
    ]);
    if (ticket !== loading) return;
    next.map = map;
    next.saved = saved?.diagram;
  }
  if (next.ready) {
    if (same && !refreshGuide) {
      next.authored = meta.authored;
      next.sharedState = meta.sharedState;
      next.guideVersion = meta.guideVersion;
    } else {
      const guide = await api("guide-view", { snapshot: next.snapshot });
      if (ticket !== loading) return;
      next.authored = guide.diagram;
      next.sharedState = guide.sharedState;
      next.guideVersion = guide.guideVersion;
    }
  }
  meta = next;
  login.hidden = true;
  main.hidden = false;
  $("#project").textContent = meta.project;
  document.title = meta.project + " · Atlas";
  notice.textContent = [
    meta.branch,
    meta.revision?.slice(0, 10) || "Folder",
    meta.dependencyMode === "installed" ? "Project types" : "",
    meta.ready ? "" : "Indexing…",
  ]
    .filter(Boolean)
    .join("  ·  ");
  notice.title = "Snapshot " + meta.snapshot;
  await render();
}
find.oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(() => results().catch(fail), 120);
};
window.onhashchange = () => start().catch(fail);
document.onkeydown = (e) => {
  if (e.key === "/" && !/INPUT|TEXTAREA/.test(e.target.tagName)) {
    e.preventDefault();
    find.focus();
  }
  if (e.key === "Escape") {
    find.value = "";
    results().catch(fail);
    find.focus();
  }
  if (e.key === "Enter" && e.target === find) list.querySelector("button")?.click();
  if (["ArrowDown", "ArrowUp"].includes(e.key) && $("aside").contains(e.target)) {
    e.preventDefault();
    const nodes = [find, ...[...list.querySelectorAll("summary,button")].filter((n) => n.getClientRects().length)];
    nodes[nodes.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
  }
};
if (sessionStorage.atlas) start().catch(fail);
else login.hidden = false;

setInterval(async () => {
  if (!meta || !login.hidden) return;
  try {
    const status = await api("status");
    if (status.stale && meta.ready) notice.textContent = "Updating · Previous evidence may be stale";
    else if (
      status.snapshot !== meta.snapshot ||
      status.guideVersion !== meta.guideVersion ||
      status.sharedState !== meta.sharedState ||
      status.ready !== meta.ready ||
      notice.textContent.startsWith("Updating")
    )
      await start(true);
  } catch (e) {
    fail(e);
  }
}, 800);

const dialog = $("#inspector"),
  excerptBox = $("#excerpt");
$("#dismiss").onclick = () => dialog.close();
async function excerpt(id, context) {
  excerptBox.replaceChildren();
  const host = el("div", null, excerptBox);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  try {
    await source(host, id, 0, context);
  } catch (e) {
    el("p", e.message, host);
  }
}
async function ask(host, id) {
  const ref = await api("select", { id, snapshot: meta.snapshot });
  const prompt =
    "Use the Atlas skill. " +
    (meta.dependencyMode === "installed" ? "Use --trusted-project. " : "") +
    "Explain the selected Atlas item. Inspect and trace it, cite evidence IDs, include tests and state what remains uncertain. Workspace " +
    ref.workspace +
    ", selection " +
    ref.selection +
    ", snapshot " +
    ref.snapshot +
    ".";
  const box = el("div", null, host, "card");
  host.prepend(box);
  el("h2", "Ask your coding assistant", box);
  el("p", "This reference expires in 15 minutes or after an edit.", box);
  const area = el("textarea", prompt, box);
  area.rows = 5;
  area.readOnly = true;
  const copy = button(box, "Copy prompt", async () => {
    area.select();
    await navigator.clipboard.writeText(prompt);
    copy.textContent = "Copied";
  });
  button(box, "Dismiss", () => box.remove());
}
async function section(host, title, data, fetchNext, draw, open = false) {
  if (!data?.total) return;
  const box = el("details", null, host);
  box.open = open;
  el("summary", title + " · " + data.total, box);
  function show(p) {
    for (const entry of p.results) draw(box, entry);
    const offset = p.offset + p.results.length;
    if (offset < p.total && p.results.length) {
      const more = button(box, "Show more · " + (p.total - offset), async () => {
        const r = await fetchNext(offset);
        more.remove();
        show(r);
      });
    }
  }
  show(data);
}
function edgeRow(host, e) {
  const box = el("div", null, host, "card");
  el(
    "small",
    [
      e.provenance,
      e.effect || e.kind,
      e.awaited ? "awaited" : e.background ? "background" : "",
      e.alternatives ? e.alternatives + " alternatives" : "",
      e.truncated ? "limit reached" : "",
    ]
      .filter(Boolean)
      .join(" · "),
    box
  );
  if (e.condition) el("p", "When " + e.condition, box);
  button(box, (e.expression || e.name || e.kind) + " · L" + e.site.line, () => excerpt(e.site.id), "row");
  for (const b of e.bindings || [])
    button(box, "Binding · " + (b.name || b.path) + " · L" + b.line, () => excerpt(b.id), "row");
  if (e.target) row(box, e.target);
  el("small", e.reason, box);
}
async function workflow(host, id) {
  const load = (offset = 0) =>
    api("trace", { id, snapshot: meta.snapshot, offset, limit: 18, branch, preview: !offset });
  let r = await load();
  el("p", "Trigger · " + r.trigger + (r.guard ? " · " + r.guard : ""), host);
  const options = el("div", null, host, "bar");
  const steps = el("div", null, host);
  function show() {
    steps.replaceChildren();
    options.replaceChildren();
    for (const mode of ["All", "Guards", "Operations", "Rejection", "Recovery", "Outcome", "Unknown"]) {
      button(
        options,
        mode,
        async () => {
          branch = mode;
          r = await load();
          show();
        },
        mode === branch ? "active" : ""
      );
    }
    views.paths(steps, r);
    if (!r.steps.total) el("p", "No supported steps in this branch.", steps);
    section(steps, "Reachable evidence", r.steps, async (off) => (await load(off)).steps, edgeRow, true);
  }
  await section(
    host,
    "Other entry paths",
    r.alternatives,
    async (off) => (await load(off)).alternatives,
    (box, i) =>
      row(box, i, () => {
        branch = "All";
        go(i.id, "Workflows");
      })
  );
  await section(
    host,
    "Candidate tests",
    r.tests,
    async (off) => (await load(off)).tests,
    (box, i) => row(box, i)
  );
  if (r.truncated) el("small", "Traversal limit reached. Inspect a step for more links.", host);
  el("small", "Static paths can branch. A candidate may never run.", host);
  host.append(options, steps);
  show();
}
function compareArgs() {
  const mode = $("#mode")?.value || "pending";
  if (mode === "staged" || mode === "unstaged") return { [mode]: true };
  if (mode === "task") return { task: $("#base").value };
  if (mode === "commits") return { base: $("#base").value, head: $("#head").value };
  return {};
}
async function review(host, id) {
  const serial = ++reviewSeq;
  list.replaceChildren();
  el("h2", "Compare states", list);
  const mode = el("select", null, list);
  mode.id = "mode";
  mode.setAttribute("aria-label", "Comparison");
  for (const [k, v] of Object.entries({
    pending: "HEAD → worktree",
    staged: "HEAD → index",
    unstaged: "Index → worktree",
    commits: "Two Git revisions",
    task: "Task → worktree",
  }))
    el("option", v, mode).value = k;
  mode.value = settings.task
    ? "task"
    : settings.base
      ? "commits"
      : settings.staged
        ? "staged"
        : settings.unstaged
          ? "unstaged"
          : "pending";
  const fields = el("div", null, list);
  function inputs() {
    fields.replaceChildren();
    if (mode.value === "commits" || mode.value === "task") {
      const base = el(
        "input",
        null,
        el("label", mode.value === "task" ? "Task reference" : "Previous revision", fields)
      );
      base.id = "base";
      base.value = settings.task || settings.base || "";
    }
    if (mode.value === "commits") {
      const head = el("input", null, el("label", "Current revision", fields));
      head.id = "head";
      head.value = settings.head || "HEAD";
    }
  }
  const history = el("details", null, list);
  el("summary", "Task baselines", history);
  const recent = await api("tasks");
  if (!recent.tasks.length) el("p", "No captured baseline available.", history);
  for (const t of recent.tasks) {
    const name =
      new Date(t.time).toLocaleString() + (t.partial ? " · partial" : "") + (t.ended ? " · ended" : " · pinned");
    button(
      history,
      name,
      () => {
        settings = { task: t.task };
        comparison = null;
        changeMap = null;
        go("", "Review");
      },
      "row"
    );
  }
  mode.onchange = inputs;
  inputs();
  button(list, "Compare", () => {
    if ($("#base") && !$("#base").value.trim()) return fail(Error("Enter a baseline first."));
    settings = compareArgs();
    comparison = null;
    changeMap = null;
    go("", "Review");
  });
  const busy = el("p", "Comparing snapshots…", host);
  try {
    comparison ||= await api("compare", settings);
  } catch (e) {
    busy.textContent = e.message;
    return;
  }
  if (serial !== reviewSeq || view !== "Review") return;
  busy.remove();
  const r = comparison,
    c = r.counts;
  const boundary = (i) => i.state + " · " + (i.revision || "folder").slice(0, 9) + " · " + i.snapshot.slice(0, 8);
  el("small", boundary(r.base) + " → " + boundary(r.head), host);
  el("p", c.files + " files · +" + c.insertions + " −" + c.deletions + " · " + c.untracked + " untracked", host);
  el(
    "p",
    c.explained +
      " explained · " +
      c["linked but unexplained"] +
      " linked but unexplained · " +
      c.unmapped +
      " unmapped · " +
      c.nonText +
      " without text changes",
    host
  );
  if (r.partial)
    el(
      "small",
      "Partial analysis · " + [...new Set([...r.base.diagnostics, ...r.head.diagnostics])].join(" "),
      host
    );
  if (r.task)
    el(
      "p",
      (r.task.partial ? "Partial baseline · " : "") +
        r.task.preexisting +
        " pre-existing changes. Authorship unknown.",
      host
    );
  const more = (args) => api("compare", { comparison: r.comparison, ...args });
  const context = { comparison: r.comparison };
  if (r.clean) {
    el("h1", "No permitted changes", host);
    return;
  }
  const nav = el("div", null, host, "bar");
  const body = el("div", null, host);
  function drawRange(box, a) {
    const card = el("div", null, box, "card");
    el(
      "small",
      a.disposition + " · −" + a.oldStart + "," + a.oldCount + " +" + a.newStart + "," + a.newCount,
      card
    );
    el("h2", (a.actions[0]?.item.name || a.right?.name || a.left?.name || "Module") + " · " + a.question, card);
    if (a.file) button(card, a.path, () => go(a.file));
    if (a.previous) el("p", "Previous · " + a.previous, card);
    if (a.current) el("p", "Current · " + a.current, card);
    const bar = el("div", null, card, "bar");
    if (a.oldEvidence) button(bar, "Previous source", () => excerpt(a.oldEvidence, context));
    if (a.newEvidence) button(bar, "Current source", () => excerpt(a.newEvidence, context));
    if (a.right && r.head.snapshot === meta.snapshot) button(bar, "Ask about this", () => ask(host, a.right.id));
    if (a.claim) el("small", a.claim.text, card);
    if (a.actions.length || a.effects.length) {
      const links = el("details", null, card);
      el("summary", "Affected actions and effects · " + (a.actions.length + a.effects.length), links);
      for (const path of [...a.actions, ...a.effects]) {
        const part = el("div", null, links, "bar");
        button(part, path.provenance + " · " + path.item.name, () =>
          excerpt(path.item.id, { ...context, snapshot: path.snapshot })
        );
        path.evidence.forEach((v, i) => button(part, "↗ " + (i + 1), () => excerpt(v, context)));
      }
    }
    el("small", a.uncertainty + (a.truncated ? " Traversal limited." : ""), card);
  }
  const drawFile = (box, f) =>
    row(
      box,
      { ...f, name: f.path, kind: f.status, reason: "+" + f.add + " −" + f.del + " · " + f.gaps + " gaps" },
      () => go(f.id)
    );
  const showRanked = async (gaps, action) => {
    body.replaceChildren();
    const res = gaps || action ? await more({ gaps, action, limit: 8 }) : r;
    if (!gaps && !action)
      await section(
        body,
        "By action and decision",
        r.groups,
        async (offset) => (await more({ offset })).groups,
        (box, group) =>
          button(
            box,
            group.action.name + " · " + group.question + " (" + group.count + ")",
            () => showRanked(false, group.action.id),
            "row"
          )
      );
    if (!res.ranges.total) el("p", "No ranges in this view.", body);
    await section(
      body,
      gaps ? "Unexplained ranges" : "Review questions",
      res.ranges,
      async (offset) => (await more({ offset, gaps, action, limit: 8 })).ranges,
      drawRange,
      true
    );
  };
  button(nav, "Questions", () => showRanked(false));
  // Only draw changes against the exact worktree being browsed. A deleted
  // file or a file missing from a saved map stays available in Review.
  if (r.head.snapshot === meta.snapshot) {
    const show = button(nav, "Show on diagram", async () => {
      show.disabled = true;
      try {
        const files = new Map();
        let part = r.files;
        for (;;) {
          for (const f of part.results) if (f.status !== "deleted") files.set(f.path, f.id);
          const offset = part.offset + part.results.length;
          if (offset >= part.total) break;
          part = (await more({ offset, limit: 100, filesOnly: true })).files;
        }
        if (serial !== reviewSeq || view !== "Review" || comparison !== r || r.head.snapshot !== meta.snapshot)
          return;
        const label = (r.task ? "Task" : r.base.state) + " → " + r.head.state;
        changeMap = { files, total: r.files.total, label, enabled: true };
        go(meta.authored?.home || "live", "Diagram");
      } finally {
        show.disabled = false;
      }
    });
  }
  button(nav, "Unexplained", () => showRanked(true));
  button(nav, "All files", () => {
    body.replaceChildren();
    return section(body, "Changes", r.files, async (offset) => (await more({ offset })).files, drawFile, true);
  });
  await section(list, "Changed files", r.files, async (offset) => (await more({ offset })).files, drawFile, true);
  if (!id) return showRanked(false);
  const f = await more({ id });
  el("h1", f.file.path, body);
  if (f.file.reason) el("p", f.file.reason, body);
  if (f.file.original && f.file.path !== f.file.original) el("small", "Previously " + f.file.original, body);
  if (f.file.oldMode && f.file.newMode && f.file.oldMode !== f.file.newMode)
    el("small", f.file.oldMode + " → " + f.file.newMode, body);
  const controls = el("div", null, body, "bar"),
    content = el("div", null, body);
  const tab = (label, fn) =>
    button(controls, label, () => {
      content.replaceChildren();
      return fn();
    });
  const show = () =>
    section(content, "Ranges", f.ranges, async (offset) => (await more({ offset, id })).ranges, drawRange, true);
  tab("Ranges", show);
  tab("Diff", async () => {
    async function chunk(offset = 0) {
      const patch = await api("evidence", { ...context, id, offset, limit: 100 });
      el("pre", patch.results.join("\n"), content);
      if (offset + patch.results.length < patch.total) {
        const next = button(content, "Continue diff", () => {
          next.remove();
          return chunk(offset + patch.results.length);
        });
      }
    }
    await chunk();
  });
  tab("Tests", () => {
    if (!f.tests.total) el("p", "No matching test cases.", content);
    return section(
      content,
      "Candidate tests",
      f.tests,
      async (offset) => (await more({ offset, id })).tests,
      (box, t) => row(box, t, () => excerpt(t.id, { ...context, snapshot: r.head.snapshot })),
      true
    );
  });
  await show();
}
