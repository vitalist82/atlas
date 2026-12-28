import { hash } from "./inventory.mjs";
import { extract, span, short } from "./symbols.mjs";
import { featureName } from "./map.mjs";

const words = (s) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_./-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const distinct = (list) => [...new Set(list)];
const labelOf = (s) =>
  words(s)
    .replace(/^(?:handle|on|use) /i, "")
    .replace(/ (?:modal|form|dialog|page)$/i, "");
function literal(ts, n) {
  if (!n) return "";
  if (ts.isJsxExpression(n)) return literal(ts, n.expression);
  if (ts.isStringLiteralLike(n)) return n.text.trim();
  if (ts.isCallExpression(n) && /^(?:t|translate|i18n\.t)$/.test(short(n.expression)))
    return literal(ts, n.arguments[0]);
  return "";
}
const relation = (from, to, kind, site, reason) => ({
  from,
  to,
  kind,
  site,
  name: reason,
  provenance: "Candidate",
  reason,
});
function location(i) {
  const { path, start, end, line, endLine } = i;
  return { path, start, end, line, endLine };
}
function phrases(g) {
  const result = new Map();
  function visit(o, k = "") {
    if (typeof o === "string") result.set(k, o.slice(0, 120));
    else if (o && typeof o === "object")
      for (const [key, v] of Object.entries(o)) visit(v, k ? k + "." + key : key);
  }
  for (const f of g.files)
    if (/(?:i18n|locales?|translations?|messages).*\.json$/i.test(f.path)) {
      try {
        visit(JSON.parse(f.text));
      } catch {}
    }
  return result;
}
const effect = (name) =>
  /invalidate|refetch|refresh/i.test(name)
    ? "refresh"
    : /mutate|save|write|update|delete|post|patch|create[A-Z]|submit|persist|send/i.test(name)
      ? "write"
      : /query|fetch|read/i.test(name)
        ? "read"
        : /(?:^|\.)(?:set[A-Z]|dispatch|emit|publish|reset)/.test(name)
          ? "state"
          : /(?:error|reject|retry|fail)/i.test(name)
            ? "recovery"
            : /(?:close|dismiss|cancel|navigate|focus|success|confirm)/i.test(name)
              ? "outcome"
              : undefined;
function resource(n) {
  const key = n.getText().match(/(?:queryKey|mutationKey)\s*:\s*([^}\n]+)/)?.[1] || short(n.arguments?.[0]);
  return key
    ?.replace(/["'`\s]/g, "")
    .replace(/[,}]$/, "")
    .slice(0, 100);
}
export function discover(g, types) {
  const labels = phrases(g),
    resources = [],
    routes = new Map(),
    actions = [],
    subscriptions = [],
    states = new Map(),
    readers = new Map(),
    decisions = new Set();
  const providers = new Map(),
    consumers = [],
    operations = [];
  const sourceKey = (node) => node && node.getSourceFile()?.fileName + ":" + node.pos;
  function observe({ ts, n, owner, file, item, site, target, edge, decl }) {
    const test = file.category === "Tests";
    const text = (n) => {
      const key = literal(ts, n);
      return labels.get(key) || key;
    };
    if (test) {
      if (
        ts.isCallExpression(n) &&
        /^(?:it|test)(?:\.(?:skip|only|todo|concurrent))?$/.test(short(n.expression)) &&
        n.arguments[0]
      ) {
        const name = text(n.arguments[0]) || short(n.arguments[0]);
        const t = item(n, owner, name, "test", { name, status: "not_run" });
        const body = short(n);
        t.keywords = words(body);
        t.signals = [
          /render\(|screen\./.test(body) && "render",
          /fireEvent|click|userEvent/.test(body) && "event",
          /mock|spyOn/.test(body) && "mock",
          /expect\(|assert/.test(body) && "assertion",
        ].filter(Boolean);
      }
      return;
    }
    if (file.category === "Stories") return;
    function action(trigger, name, guard, expr, labelled = false) {
      const fallback = labelOf(owner.name.split(".").at(-1));
      const a = item(n, owner, trigger + " " + name, "action", {
        name: name || fallback || labelOf(trigger),
        trigger,
        labelled,
        guard,
        keywords: words([owner.name, trigger, short(expr), file.path.split("/").at(-1)].join(" ")),
      });
      actions.push(a);
      if (edge) edge.action = a.id;
      else if (expr) site(n, a, "trigger", expr, target(expr));
      return a;
    }
    if (
      ts.isFunctionLike(n) &&
      n.body &&
      /(?:^|\.)(?:on[A-Z]|handle[A-Z]|complete[A-Z]|confirm[A-Z]|retry[A-Z])/.test(owner.name.split(".").at(-1)) &&
      n.name
    ) {
      const entry = action("handler", labelOf(n.name.text));
      site(n, entry, "trigger", n, { direct: n.getSourceFile().fileName + ":" + n.getStart() });
    }
    if (ts.isIdentifier(n) && readers.has(decl(n)) && n.parent !== decl(n)) {
      const state = readers.get(decl(n));
      const host = ts.findAncestor(n, (p) => ts.isIfStatement(p) || ts.isVariableDeclaration(p));
      if (
        host &&
        ts.isVariableDeclaration(host) &&
        host.initializer &&
        ts.isConditionalExpression(host.initializer)
      ) {
        if (decisions.has(host)) return;
        decisions.add(host);
        const rule = item(host, owner, short(host.name) + " rule", "decision");
        site(host.initializer, rule, "guard", host.initializer.condition, {
          expression: short(host.initializer.condition),
          fact: true,
        });
        state.reads.add(rule.id);
      } else if (state.owner !== owner.id) state.reads.add(owner.id);
    }
    if (
      ts.isJsxOpeningElement(n) &&
      ts.isPropertyAccessExpression(n.tagName) &&
      n.tagName.name.text === "Provider"
    ) {
      const key = sourceKey(decl(n.tagName.expression));
      if (key) {
        if (!providers.has(key)) providers.set(key, []);
        providers.get(key).push({ from: owner.id, site: span(n) });
      }
    }
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(n.left)
    ) {
      site(n, owner, "assignment", n.left, { expression: short(n), effect: "state", fact: true });
    }
    if (ts.isJsxAttribute(n)) {
      const prop = short(n.name);
      if (!/^(?:on[A-Z]|href$|to$|action$|command$)/.test(prop)) return;
      const element = n.parent.parent;
      const attrs = n.parent.properties;
      const label = attrs.find((p) => /^(?:aria-label|label|title|tooltip|name|text|caption)$/.test(short(p.name)));
      const guard = attrs.find((p) =>
        /^(?:disabled|isDisabled|aria-disabled|loading|hidden|readOnly)$/.test(short(p.name))
      );
      const children = element.parent.children || [];
      const visible = children
        .map((c) => (ts.isJsxText(c) ? c.text.trim() : text(c)))
        .filter(Boolean)
        .join(" ")
        .slice(0, 100);
      const component = labelOf(owner.name.split(".")[0]);
      const literalLabel = text(label?.initializer) || visible || text(n.initializer);
      const implicit =
        /^(onClick|onSubmit|onConfirm|onDrop)$/.test(prop) &&
        (!literalLabel || component.toLowerCase().includes(literalLabel.toLowerCase()));
      const name =
        implicit && component ? component : literalLabel || labelOf(short(element.tagName)) + " · " + labelOf(prop);
      const expr = n.initializer && ts.isJsxExpression(n.initializer) ? n.initializer.expression : undefined;
      action(prop, name, guard && short(guard), expr, !!literalLabel);
    } else if (
      ts.isPropertyAssignment(n) &&
      /^(?:onClick|action|command|handler|onSelect|execute)$/.test(short(n.name))
    ) {
      const name = n.parent.properties.find((p) => /^(?:name|label|title|text)$/.test(short(p.name)));
      if (name) action(short(n.name), text(name.initializer), undefined, n.initializer, true);
    }
    if (
      ts.isIfStatement(n) ||
      ts.isCatchClause(n) ||
      ts.isThrowStatement(n) ||
      (ts.isReturnStatement(n) && (!n.expression || n.expression.kind === ts.SyntaxKind.FalseKeyword)) ||
      ts.isCaseClause(n)
    ) {
      const branch =
        ts.isCatchClause(n) || ts.isThrowStatement(n)
          ? "rejection"
          : ts.isReturnStatement(n)
            ? "early return"
            : "guard";
      const expression = ts.isIfStatement(n) ? short(n.expression) : short(n);
      site(n, owner, branch, n, { expression, fact: true });
    }
    if (!ts.isCallExpression(n)) return;
    const name = short(n.expression),
      arg = n.arguments[0],
      value = text(arg);
    edge.effect = effect(name);
    if (/useContext$/.test(name) && arg) consumers.push({ to: owner.id, key: sourceKey(decl(arg)), site: span(n) });
    // Follow mutations to the hook declaration that produced the receiver.
    const d = decl(ts.isPropertyAccessExpression(n.expression) ? n.expression.expression : n.expression);
    const binding = d && ts.isBindingElement(d) ? d.parent.parent : d;
    const init = binding?.initializer;
    const member = d && ts.isBindingElement(d) ? short(d.propertyName || d.name) : name.split(".").at(-1);
    if (
      init &&
      ts.isCallExpression(init) &&
      /^(mutate|mutateAsync|refetch)$/.test(member) &&
      /^use[A-Z]/.test(short(init.expression))
    ) {
      site(n, owner, "operation", init.expression, {
        ...target(init.expression),
        expression: short(init),
        inferred: true,
        effect: member === "refetch" ? "refresh" : "write",
        bindings: [span(init)],
      });
    }
    if (/create(?:Lazy)?(?:File|Root)?Route$/.test(name) && value) {
      const route = item(n.parent, owner, value, "route", {
        name: value,
        entry: true,
        role: /Lazy/.test(name) ? "lazy" : "eager",
      });
      if (!routes.has(value)) routes.set(value, []);
      routes.get(value).push(route);
      for (const p of n.parent.arguments?.[0]?.properties || []) {
        const key = short(p.name);
        if (/^(component|beforeLoad|loader|errorComponent|pendingComponent)$/.test(key))
          site(p, route, key, p.initializer || p, target(p.initializer || p));
      }
    }
    if (/(?:^|\.)(?:addEventListener|subscribe|on|schedule|cron|setInterval|registerCommand)$/.test(name)) {
      const handler = n.arguments.find((a) => ts.isFunctionLike(a)) || n.arguments.at(-1);
      const a = action(name, value || short(handler), undefined, handler);
      subscriptions.push({ id: a.id, key: value, site: location(a) });
      delete edge.action;
    }
    if (/use(?:Effect|LayoutEffect|Memo)$|(?:\.then|\.catch|\.finally)$|handleSubmit$/.test(name) && arg) {
      site(arg, owner, "callback", arg, {
        ...target(arg),
        expression: name,
        condition: name + " callback",
        inferred: true,
      });
    }
    if (
      /^(?:.*\.)?use(?:State|Reducer)$/.test(name) &&
      ts.isVariableDeclaration(n.parent) &&
      ts.isArrayBindingPattern(n.parent.name)
    ) {
      const [reader, writer] = n.parent.name.elements;
      if (reader && writer) {
        const state = { reader: short(reader), owner: owner.id, reads: new Set() };
        states.set(writer, state);
        readers.set(reader, state);
      }
    }
    if (ts.isIdentifier(n.expression)) {
      const state = states.get(decl(n.expression));
      if (state)
        resources.push({
          from: owner.id,
          to: state.owner,
          reads: state.reads,
          site: span(n),
          reason: "State setter for " + state.reader,
        });
    }
    if (/emit$|dispatch$|publish$|Query|Queries|queryKey/.test(name)) {
      const key = value || resource(n);
      if (key && (value || /(?:\[\s*["'`]|[\w]+QueryKey\()/.test(short(n))))
        resources.push({
          from: owner.id,
          key,
          site: span(n),
          write: /invalidate|setQuery|publish|emit|dispatch/i.test(name),
        });
    }
    const method =
      short(n).match(/\bmethod\s*:\s*["'](GET|PUT|POST|DELETE|PATCH)/i)?.[1] ||
      name.match(/\.(get|put|post|delete|patch)$/i)?.[1];
    if ((method || name === "fetch") && (value || /url:|\/|`/.test(short(n)))) {
      const operation = (method || "GET").toUpperCase() + " " + (value || short(arg));
      const endpoint = item(n, owner, operation, "operation", { name: operation });
      operations.push({
        from: owner.id,
        to: endpoint.id,
        kind: "http",
        site: span(n),
        name: operation,
        reason: "HTTP call syntax",
        provenance: "Direct",
      });
      edge.effect = operation.startsWith("GET ") ? "read" : "write";
    }
  }
  extract(g, observe, types);
  const items = new Map(g.items.map((i) => [i.id, i]));
  const extras = operations;
  for (const consumer of consumers)
    for (const provider of providers.get(consumer.key) || [])
      extras.push({
        ...relation(provider.from, consumer.to, "context", provider.site, "Shared context declaration"),
        bindings: [consumer.site],
      });
  for (const e of g.edges) {
    if (e.action) extras.push({ ...e, from: e.action, kind: "trigger" });
    if (e.fact) {
      e.provenance = "Direct";
      e.reason = "Syntax";
    }
    if (e.inferred && e.to) {
      e.provenance = "Candidate";
      e.reason = "Callback registration";
    }
    if (
      e.kind === "binding" &&
      /^(?:onSuccess|onError|onSettled|mutationFn|queryFn|onSubmit|validate)$/.test(e.prop) &&
      e.to
    )
      extras.push({
        ...e,
        kind: "callback",
        condition: e.prop,
        provenance: "Candidate",
        reason: "Callback registration",
      });
  }
  const reads = resources.filter((r) => r.key && !r.write);
  for (const r of resources) {
    if (r.to && r.from !== r.to) extras.push(relation(r.from, r.to, "state", r.site, r.reason));
    for (const id of r.reads || [])
      if (id !== r.from && items.get(id)?.kind === "decision")
        extras.push(relation(r.from, id, "resource", r.site, r.reason));
    if (!r.write) continue;
    const matches = [...reads, ...subscriptions.map((s) => ({ ...s, from: s.id }))].filter(
      (b) =>
        b.from !== r.from &&
        b.key &&
        !/^(?:query\.|queryKey$|\{|\[?$)/.test(r.key) &&
        (r.key === b.key || (r.key.length > 4 && b.key.startsWith(r.key.replace(/\]$/, ""))))
    );
    for (const b of matches.slice(0, 20))
      extras.push({
        ...relation(
          r.from,
          b.from,
          "resource",
          r.site,
          (r.key === b.key ? "Exact" : "Partial") + " resource match · " + r.key
        ),
        bindings: [b.site],
        truncated: matches.length > 20,
      });
  }
  g.edges.push(...extras);
  const areas = g.items.filter((i) => i.kind === "area");
  for (const [name, nodes] of routes) {
    const a = {
      id: "r" + hash(g.workspace + name),
      kind: "area",
      name,
      members: nodes.map((n) => n.id),
      entry: true,
      reason: "Route declarations",
    };
    areas.unshift(a);
    g.items.unshift(a);
  }
  const buckets = new Map(),
    files = new Map(g.items.filter((i) => i.kind === "file").map((i) => [i.path, i]));
  for (const a of actions) {
    const file = files.get(a.path);
    if (!["Application", "Shared"].includes(file.category)) continue;
    const area = featureName(a.path);
    if (!area || areas.some((i) => i.name === area)) continue;
    if (!buckets.has(area)) buckets.set(area, new Set());
    buckets.get(area).add(file.id);
  }
  const adj = new Map(),
    fan = new Map();
  for (const e of g.edges)
    if (e.to && ["call", "render", "component", "loader", "beforeLoad"].includes(e.kind)) {
      const from = items.get(e.from),
        to = items.get(e.to);
      const source = from.kind === "route" ? from.id : files.get(from.path)?.id;
      const dest = files.get(to.path)?.id;
      if (!dest || dest === source || ["Generated", "Tests", "Stories", "Shared"].includes(to.category)) continue;
      if (!adj.has(source)) adj.set(source, new Set());
      adj.get(source).add(dest);
      fan.set(dest, (fan.get(dest) || 0) + 1);
    }
  const grown = [];
  for (const [name, set] of buckets)
    grown.push({
      id: "a" + hash(g.workspace + name),
      name,
      kind: "area",
      members: [...set],
      feature: true,
      reason: "Feature files and their direct calls and renders",
    });
  for (const area of [...grown, ...areas.filter((i) => i.entry)]) {
    const seeds = area.members;
    area.members = distinct([
      ...seeds,
      ...seeds.flatMap((id) => [...(adj.get(id) || [])].filter((d) => fan.get(d) < 35)),
    ]);
  }
  // Keep the overview's single owner separate from cross-feature links.
  // Include action-free sibling files in the area available for inspection.
  const featureByName = new Map(grown.map((area) => [area.name, area]));
  for (const area of grown) area.primary = [];
  for (const area of areas) {
    if (area.entry) continue;
    area.members = area.members.filter((id) => {
      const file = items.get(id);
      if (!["Application", "Shared"].includes(file.category)) return true;
      const target = featureByName.get(featureName(file.path));
      if (!target) return true;
      target.primary.push(id);
      return false;
    });
  }
  for (const area of grown) area.members = distinct([...area.primary, ...area.members]);
  g.items = g.items.filter((i) => i.kind !== "area" || i.members.length);
  g.items.unshift(...grown.sort((a, b) => b.members.length - a.members.length));
}
