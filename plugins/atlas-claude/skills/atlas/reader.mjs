// Resolve authored reading paths against the finished map, including any schema regrouping.
import fs from "node:fs";
import path from "node:path";

function required(value, where) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${where} needs a non-empty string`);
  return value;
}

function readWorkflows(spec, dir) {
  if (spec === undefined) return [];
  if (typeof spec === "string") {
    if (path.basename(spec) !== spec || !spec.endsWith(".json")) {
      throw new Error("workflows must name a JSON file beside the model");
    }
    spec = JSON.parse(fs.readFileSync(path.join(dir, spec), "utf8"));
  }
  if (!Array.isArray(spec)) throw new Error("workflows must be an array or the name of a JSON file containing one");
  return spec;
}

export function prepareReader(model, dir, nodes, functionMap) {
  const files = new Map();
  for (const file of nodes.values()) {
    if (file.kind !== "file") continue;
    for (let group = nodes.get(file.parent); group; group = nodes.get(group.parent)) {
      if (!files.has(group.id)) files.set(group.id, []);
      files.get(group.id).push(file);
    }
  }
  const root = model.root.id;
  function resolveFile(suffix, where, group = root) {
    required(suffix, where);
    const candidates = files.get(group) || [];
    const exact = candidates.find(f => f.path === suffix);
    if (exact) return exact;
    const matches = candidates.filter(f => f.path.endsWith("/" + suffix));
    if (matches.length !== 1) {
      throw new Error(`${where}: "${suffix}" matched ${matches.length} mapped files in "${group}". Use a unique repo-relative path.`);
    }
    return matches[0];
  }

  (function visit(group) {
    const node = nodes.get(group.id);
    if (group.section !== undefined) node.section = required(group.section, `${group.id}.section`);
    if (group.entry !== undefined) {
      node.entry = resolveFile(group.entry, `${group.id}.entry`, group.id).id;
    } else {
      // Only suggest a conventional entry when it identifies a single file in this branch.
      const branch = files.get(group.id) || [];
      const starts = branch.length === 1 ? branch : branch.filter(f => /(?:^|\/)(?:main|__main__|index)\.\w+$/i.test(f.path));
      if (starts.length === 1) node.suggestedEntry = starts[0].id;
    }
    for (const child of group.children || []) visit(child);
  })(model.root);

  const ids = new Set();
  const workflows = readWorkflows(model.workflows, dir).map((flow, index) => {
    const id = required(flow?.id, `workflows[${index}].id`);
    if (ids.has(id)) throw new Error(`duplicate workflow id "${id}"`);
    ids.add(id);
    const name = required(flow.name, `${id}.name`);
    if (!Array.isArray(flow.steps) || !flow.steps.length) throw new Error(`workflow "${id}" needs steps`);
    const steps = flow.steps.map((step, i) => {
      const where = `workflow "${id}" step ${i + 1}`;
      const file = resolveFile(step?.file, where);
      const result = { file: file.id, name: required(step.name, where + ".name") };
      if (step.text !== undefined) result.text = required(step.text, where + ".text");
      if (step.alternative !== undefined) result.alternative = resolveFile(step.alternative, where + ".alternative").id;
      if (step.symbol !== undefined) {
        const symbol = required(step.symbol, where + ".symbol");
        if (!functionMap) throw new Error(`${where}: enable typescriptSymbols to link "${symbol}"`);
        const matches = functionMap.symbols.filter(s => s.file === file.path && s.name === symbol);
        if (matches.length !== 1) throw new Error(`${where}: "${symbol}" matched ${matches.length} declarations in ${file.path}`);
        result.symbol = symbol;
      }
      return result;
    });
    return { id, name, summary: flow.summary === undefined ? "" : required(flow.summary, id + ".summary"), steps };
  });
  const systems = (model.root.children || []).filter(n => n.kind === "system");
  const home = model.root.kind === "world" && systems.length === 1 && !model.root.entry ? systems[0].id : root;
  return { home, workflows };
}
