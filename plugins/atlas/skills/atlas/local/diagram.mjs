// Optional, read-only presentation of an existing Atlas export. This adapter
// never participates in discovery, cache keys, model context or evidence.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { sanitize, allowed } from "./inventory.mjs";

const text = (value, max = 500) => (typeof value === "string" ? sanitize(value.slice(0, max)) : "");
const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 1e9) : 0);
const array = (v) => (Array.isArray(v) ? v : []);
function project(d, files) {
  if (
    !Array.isArray(d.nodes) ||
    !Array.isArray(d.edges) ||
    !d.nodes.length ||
    d.nodes.length > 30000 ||
    d.edges.length > 120000
  )
    return;
  // Mint IDs locally. No repository-controlled selectors, CSS or URL fragments.
  const ids = new Map(),
    nodes = [],
    edges = [];
  for (const n of d.nodes) {
    if (typeof n.id !== "string" || !n.id || ids.has(n.id)) return;
    if (n.kind === "file" && (typeof n.path !== "string" || !allowed(n.path))) continue;
    ids.set(n.id, "b" + ids.size);
  }
  const fileIds = new Set(d.nodes.filter((n) => n.kind === "file" && n.id !== d.root).map((n) => n.id));
  const fileId = (id) => (fileIds.has(id) ? ids.get(id) : undefined);
  const root = ids.get(d.root);
  if (!root) return;
  for (const n of d.nodes) {
    if (!ids.has(n.id)) continue;
    const node = {
      id: ids.get(n.id),
      parent: ids.get(n.parent),
      kind: /^[a-z]{1,24}$/.test(n.kind) ? text(n.kind) : "group",
      name: text(n.name, 140),
      summary: text(n.summary),
      files: count(n.files),
      lines: count(n.lines),
      quiet: n.quiet === true,
      entry: fileId(n.entry),
      suggestedEntry: fileId(n.suggestedEntry),
      section: text(n.section, 100),
    };
    if (node.kind === "file") {
      node.path = n.path;
      node.current = files.get(n.path)?.id;
    }
    if (node.kind === "table") {
      node.columns = array(n.columns)
        .slice(0, 200)
        .map((c) => ({ n: text(c.n, 100), t: text(c.t, 100), k: /^(pk|fk|uk)$/i.test(c.k) ? text(c.k, 2) : "" }));
    }
    nodes.push(node);
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    let p = n,
      depth = 0;
    while (p.parent && ++depth < 48) p = byId.get(p.parent);
    if (depth >= 48 || p.id !== root) return;
  }
  for (const e of d.edges) {
    const s = ids.get(e.s),
      t = ids.get(e.t);
    if (s && t && s !== t)
      edges.push({
        s,
        t,
        w: count(e.w) || 1,
        l: array(e.l)
          .slice(0, 8)
          .map((l) => text(l, 96)),
      });
  }
  const workflows = array(d.workflows)
    .slice(0, 100)
    .map((w, i) => ({
      id: "w" + i,
      name: text(w.name, 140),
      summary: text(w.summary),
      steps: array(w.steps)
        .slice(0, 100)
        .map((step) => ({
          name: text(step.name, 140),
          text: text(step.text),
          file: fileId(step.file),
          alternative: fileId(step.alternative),
          symbol: text(step.symbol, 100),
        })),
    }));
  return {
    name: text(d.name, 140),
    generated: /^\d{4}-\d\d-\d\d$/.test(d.generated) ? text(d.generated) : "",
    root,
    home: ids.get(d.home) || root,
    open: array(d.open)
      .map((id) => ids.get(id))
      .filter(Boolean),
    nodes,
    edges,
    workflows,
    excluded: d.nodes.length - nodes.length,
  };
}

export function savedDiagram(ws, files) {
  const dir = path.join(ws.root, ".atlas");
  for (const name of ["atlas.html", "graph.html"]) {
    try {
      const file = path.join(dir, name);
      if (!fs.lstatSync(dir).isDirectory()) break;
      const stat = fs.lstatSync(file);
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.size > 32 * 1024 * 1024 ||
        fs.realpathSync.native(file) !== file
      )
        continue;
      const html = fs.readFileSync(file, "utf8");
      const marker = "<script>const DATA=",
        start = html.indexOf(marker);
      if (start < 0) continue;
      const end = html.indexOf("</script>", start);
      if (end < 0) continue;
      const diagram = project(JSON.parse(html.slice(start + marker.length, end)), files);
      if (diagram) return diagram;
    } catch {
      // An absent, old or malformed export cannot block the live reader.
    }
  }
  return null;
}

export const layoutAsset = () =>
  fs.readFileSync(createRequire(import.meta.url).resolve("elkjs/lib/elk.bundled.js"));

// Only Atlas's shipped viewer runs here, inside an opaque sandbox with a
// separate CSP. Structured data arrives from the paired tab after frame load.
export function diagramShell(nonce) {
  const template = fs.readFileSync(new URL("../viewer.html", import.meta.url), "utf8");
  const reader = fs.readFileSync(new URL("../reader.html", import.meta.url), "utf8");
  const [markup, script] = reader.split("<script>");
  return template
    .replace("/*__TITLE__*/", "Atlas diagram")
    .replace(
      /<script>const DATA=[\s\S]*?const D = DATA;/,
      `<script nonce="${nonce}" src="/elk.js"></script>
    <script nonce="${nonce}">
    addEventListener("message",function init(event){
      if(event.source!==parent||event.origin!==location.origin||!event.data?.diagram)return;
      removeEventListener("message",init);
      const D=event.data.diagram;
      document.documentElement.classList.add("live");
      window.atlasLocalFile=(id,review=false)=>parent.postMessage({file:id,review},event.origin);
      window.atlasLocalAction=id=>parent.postMessage({action:id},event.origin);
      addEventListener("hashchange",()=>parent.postMessage({graph:location.hash==="#graph"},event.origin));
      addEventListener("message",e=>{
        if(e.source===parent&&e.origin===event.origin&&e.data?.theme)setTheme(e.data.theme);
      });
    `
    )
    .replace(
      /function loadGraph\(\) \{[\s\S]*?function startGraph\(\) \{/,
      `
      let started=false;
      function loadGraph() {
        if (started) return;
        if (!window.ELK) {
          document.getElementById("load").textContent="The local layout engine is missing. Reinstall Atlas dependencies to view diagrams.";
          return;
        }
        started=true;
        startGraph();
      }
      function startGraph() {`
    )
    .replace(
      /<\/script>\s*<!--__READER__-->/,
      () => `
      document.getElementById("hint").textContent=D.nodes.some(n=>n.reviewId)
        ? "Δ marks changed files and groups. Double-click a changed file to review its diff."
        : "Select a box for arrows. Double-click to expand or open a current file. Drag to move.";
      document.getElementById("showEdges").value="overview";
      document.getElementById("stage").addEventListener("contextmenu",e=>e.stopImmediatePropagation(),true);
      ${script.split("</script>")[0]}
    });
    </script>
    ${markup}`
    );
}
