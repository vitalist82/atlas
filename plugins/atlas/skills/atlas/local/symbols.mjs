import ts from "typescript";
import { definition, symbolResolver } from "../typescript-map.mjs";
import { programs } from "./projects.mjs";
import { hash } from "./inventory.mjs";

export const short = (n) => n?.getText().replace(/\s+/g, " ").slice(0, 160) || "";
// Shared library signatures are type context, never callback providers.
const installed = (file) => file?.includes("/node_modules/");
const key = (n) => {
  const file = n && n.pos >= 0 && n.getSourceFile()?.fileName;
  return file && !installed(file) ? file + ":" + n.getStart() : undefined;
};
export function span(n) {
  const src = n.getSourceFile(),
    start = n.getStart(src);
  return {
    path: src.fileName.slice(5),
    start,
    end: n.end,
    line: src.getLineAndCharacterOfPosition(start).line + 1,
    endLine: src.getLineAndCharacterOfPosition(n.end).line + 1,
  };
}
const fn = (n) => n && ts.isFunctionLike(n) && n.body;
const leaf = (expr) => (ts.isPropertyAccessExpression(expr) ? expr.name : expr);
function conditions(n) {
  const parts = [];
  for (let p = n.parent; p && !fn(p); n = p, p = p.parent) {
    if (ts.isIfStatement(p) || ts.isConditionalExpression(p)) {
      const test = p.expression || p.condition;
      if (test !== n) parts.unshift((p.elseStatement === n || p.whenFalse === n ? "not " : "") + short(test));
    } else if (ts.isCatchClause(p)) parts.unshift("on rejection");
    else if (ts.isCaseClause(p)) parts.unshift("case " + short(p.expression));
    else if (ts.isTryStatement(p) && p.finallyBlock === n) parts.unshift("finally");
    else if (ts.isBinaryExpression(p) && n === p.right && ["&&", "||", "??"].includes(p.operatorToken.getText()))
      parts.unshift(short(p.left) + " " + p.operatorToken.getText());
  }
  return parts.join(" and ") || undefined;
}
function declaration(n, resolver) {
  const named = definition(ts, n, resolver.reactWrapper);
  if (named) return named;
  if (fn(n)) {
    const host = n.parent,
      attr = ts.isJsxExpression(host) && host.parent;
    const label = attr?.name || host.name || host.expression;
    return { name: short(label) || "callback", kind: "handler" };
  }
  if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isEnumDeclaration(n))
    return { name: n.name.text, kind: "type" };
  if (ts.isClassLike(n)) return { name: n.name?.text || "default", kind: "class" };
  if (ts.isFunctionLike(n) && n.name) return { name: short(n.name), kind: "signature" };
  if (
    ts.isVariableDeclaration(n) &&
    n.name &&
    !fn(n.initializer) &&
    !(n.initializer && ts.isCallExpression(n.initializer) && resolver.reactWrapper(n.initializer))
  )
    return { name: short(n.name), kind: "value" };
}
function resolverFor(checker, resolver) {
  const unalias = (s) => (s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s);
  function decl(e) {
    if (!e) return;
    let s = checker.getSymbolAtLocation(leaf(e));
    if (s?.valueDeclaration && ts.isShorthandPropertyAssignment(s.valueDeclaration))
      s = checker.getShorthandAssignmentValueSymbol(s.valueDeclaration);
    s = unalias(s);
    return s?.valueDeclaration || s?.declarations?.[0];
  }
  const signatures = (type) =>
    type
      ? checker
          .getNonNullableType(type)
          .getCallSignatures()
          .map((s) => s.declaration)
          .filter(Boolean)
      : [];
  function target(e) {
    if (!e) return {};
    e = ts.skipOuterExpressions(e);
    const direct = fn(e) ? e : resolver.resolve(e, false);
    if (direct) return { direct: key(direct) };
    const actual = signatures(checker.getTypeAtLocation(e));
    const d = decl(e);
    const bodies = actual.filter(fn).map(key);
    // In a dependency-free tree useCallback may have type any. Recover a
    // returned property through its actual shorthand symbol, never its spelling.
    function returned(prop) {
      if (!prop) return;
      const symbol = ts.isShorthandPropertyAssignment(prop)
        ? checker.getShorthandAssignmentValueSymbol(prop)
        : ts.isPropertyAssignment(prop)
          ? checker.getSymbolAtLocation(prop.initializer)
          : null;
      const init = symbol?.valueDeclaration?.initializer;
      if (init && ts.isCallExpression(init) && resolver.reactWrapper(init) && fn(init.arguments[0]))
        bodies.push(key(init.arguments[0]));
      else if (fn(init)) bodies.push(key(init));
    }
    if (ts.isPropertyAccessExpression(e)) returned(checker.getSymbolAtLocation(e.name)?.valueDeclaration);
    const slots = actual.filter((n) => !fn(n)).map(key);
    if (d && (ts.isParameter(d) || ts.isBindingElement(d) || ts.isPropertySignature(d))) slots.push(key(d));
    if (d && ts.isBindingElement(d) && ts.isObjectBindingPattern(d.parent)) {
      const prop = (d.propertyName || d.name).getText();
      const propDecl = checker.getTypeAtLocation(d.parent).getProperty(prop)?.declarations?.[0];
      if (propDecl) {
        slots.push(key(propDecl));
        returned(propDecl);
      }
      if (ts.isParameter(d.parent.parent)) slots.push(key(d.parent.parent.parent) + "#" + prop);
    }
    if (ts.isPropertyAccessExpression(e)) {
      const parent = decl(e.expression);
      if (parent && ts.isParameter(parent)) slots.push(key(parent.parent) + "#" + e.name.text);
    }
    const propertyName =
      d && ts.isBindingElement(d)
        ? short(d.propertyName || d.name)
        : ts.isPropertyAccessExpression(e)
          ? e.name.text
          : undefined;
    return { bodies: [...new Set(bodies)], slots, propertyName };
  }
  return { decl, signatures, target };
}

export function extract(g, observe = () => {}, types) {
  const nodes = new Map(),
    sites = [],
    providers = new Map(),
    coverage = {},
    entries = new Map();
  const byPath = new Map(g.items.filter((i) => i.kind === "file").map((i) => [i.path, i]));
  const diagnostics = new Set();
  const declarations = new Set();
  const resolution = {
    declarations: 0,
    imports: 0,
    external: 0,
    unresolved: 0,
    unresolvedRelative: 0,
    syntaxFiles: 0,
  };
  for (const { roots, checker, program } of programs(g, types)) {
    if (types)
      for (const file of program.getSourceFiles()) {
        if (file.isDeclarationFile && installed(file.fileName)) declarations.add(file.fileName);
      }
    const resolver = symbolResolver(ts, checker);
    const { decl, signatures, target } = resolverFor(checker, resolver);
    function projectDeclaration(expr) {
      const node = decl(expr);
      return installed(node?.getSourceFile()?.fileName) ? undefined : node;
    }
    for (const full of roots) {
      const source = program.getSourceFile(full),
        file = byPath.get(full.slice(5));
      if (!file || !source) continue;
      coverage[file.path] = source.parseDiagnostics.length ? "partial" : "parsed";
      nodes.set(key(source), file.id);
      if (source.parseDiagnostics.length) {
        resolution.syntaxFiles++;
        diagnostics.add("Syntax errors. Some links are incomplete.");
      }
      const ordinals = new Map();
      function item(n, parent, name, kind, extra) {
        const scope = parent.kind === "file" ? "" : parent.name + ".";
        const base = parent.id + "|" + kind + "|" + name;
        const order = (ordinals.get(base) || 0) + 1;
        ordinals.set(base, order);
        const id = "s" + hash(base + order);
        const value = {
          id,
          owner: parent.id,
          name: scope + name + (order === 1 ? "" : " #" + order),
          kind,
          category: file.category,
          ...span(n),
          ...extra,
        };
        g.items.push(value);
        return value;
      }
      function site(n, owner, kind, expr, extra = {}) {
        const loc = span(n);
        const record = { from: owner.id, kind, site: loc, name: short(expr), condition: conditions(n), ...extra };
        sites.push(record);
        return record;
      }
      function call(n, owner, expr, kind) {
        const resolved = target(expr);
        const signature = checker.getResolvedSignature(n)?.declaration;
        if (signature && !fn(signature)) (resolved.slots ||= []).push(key(signature));
        if (ts.isNewExpression(n)) resolved.direct = key(resolver.resolve(expr, true));
        const args = n.arguments;
        const record = site(n, owner, kind, expr, {
          ...resolved,
          signature: key(signature),
          receiver: key(ts.findAncestor(n, fn)),
          expression: short(n),
          awaited: ts.isAwaitExpression(n.parent),
          background: ts.isVoidExpression(n.parent),
        });
        if (args)
          args.forEach((value, i) => {
            if (
              fn(value) &&
              !resolver.reactWrapper(n) &&
              !/(?:useEffect|useLayoutEffect|useMemo|\.then|\.catch|\.finally|handleSubmit)$/.test(record.name)
            )
              site(value, owner, "callback", value, {
                ...target(value),
                expression: record.name,
                inferred: true,
                condition: "Callback passed to " + record.name,
              });
            if (!signature) return;
            const param = signature.parameters?.[i];
            if (
              param &&
              (fn(value) || ts.isIdentifier(value)) &&
              signatures(checker.getTypeAtLocation(param)).length
            )
              bind(value, owner, value, [key(param)], key(signature));
          });
        return record;
      }
      function bind(n, owner, value, slots, receiver) {
        const resolved = target(value);
        if (!resolved.direct && !resolved.slots?.length && !resolved.bodies?.length) return;
        const binding = {
          ...resolved,
          site: span(n),
          from: owner.id,
          receiver,
          instance: key(n.parent),
          argument: ts.isCallExpression(n.parent),
          name: short(n),
        };
        for (const slot of new Set(slots.filter((s) => s?.startsWith("/src/")))) {
          if (!providers.has(slot)) providers.set(slot, []);
          providers.get(slot).push(binding);
        }
        return binding;
      }
      function property(n, owner) {
        const jsx = ts.isJsxAttribute(n);
        const value = jsx
          ? n.initializer && ts.isJsxExpression(n.initializer) && n.initializer.expression
          : ts.isShorthandPropertyAssignment(n)
            ? n.name
            : n.initializer;
        if (
          !value ||
          !(
            fn(value) ||
            ts.isIdentifier(value) ||
            ts.isPropertyAccessExpression(value) ||
            ts.isConditionalExpression(value) ||
            ts.isCallExpression(value)
          )
        )
          return;
        const prop = short(n.name);
        const parent = n.parent.parent;
        const expr = jsx ? parent.tagName : ts.isCallExpression(parent) ? parent.expression : null;
        const receiver = expr ? target(expr).direct || key(decl(expr)) : undefined;
        const expected = checker.getContextualType(value);
        const slots = signatures(expected).map(key);
        const container = checker.getContextualType(n.parent);
        if (container) slots.push(key(container.getProperty(prop)?.declarations?.[0]));
        if (receiver) slots.push(receiver + "#" + prop);
        const binding = bind(n, owner, value, slots, receiver);
        if (binding) binding.property = prop;
        if (binding || /^on[A-Z]/.test(prop)) {
          const record = site(n, owner, "binding", value, {
            ...target(value),
            prop,
            expression: short(n),
            receiver: key(ts.findAncestor(n, fn)),
          });
          return record;
        }
      }
      function walk(n, owner) {
        const d = declaration(n, resolver);
        let edge;
        if (d) {
          const child = item(n, owner, d.name, d.kind);
          const statement = ts.findAncestor(n, (p) => ts.isStatement(p));
          if ((n.modifiers || statement?.modifiers)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
            child.exported = true;
          if (d.kind === "function" && /^[A-Z]/.test(d.name) && /[jt]sx$/.test(file.path)) child.entry = true;
          nodes.set(key(n), child.id);
          if (fn(n)) {
            entries.set(child.id, key(n));
            if (ts.isCallExpression(n.parent) && resolver.reactWrapper(n.parent))
              nodes.set(key(n.parent.parent), child.id);
            if (ts.isVariableDeclaration(n.parent)) nodes.set(key(n.parent), child.id);
          }
          if (d.kind !== "value") owner = child;
        }
        if (file.category === "Tests" && !ts.isImportDeclaration(n) && !ts.isCallExpression(n)) {
          ts.forEachChild(n, (child) => walk(child, owner));
          return;
        }
        if (file.category === "Tests" && ts.isCallExpression(n)) {
          observe({ ts, n, owner, file, item });
        } else if (ts.isCallExpression(n) || ts.isNewExpression(n)) edge = call(n, owner, n.expression, "call");
        else if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
          if (!/^[a-z]/.test(short(n.tagName))) edge = call(n, owner, n.tagName, "render");
        } else if (ts.isJsxAttribute(n) || ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n))
          edge = property(n, owner);
        else if (ts.isTypeReferenceNode(n)) {
          const direct = key(decl(n.typeName));
          if (direct?.startsWith("/src/")) site(n, owner, "type", n.typeName, { direct });
        } else if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) {
          resolution.imports++;
          let module = decl(n.moduleSpecifier);
          // A side-effect import can load global declarations without a module
          // symbol. Check the compiler's own resolution for that exact import.
          if (!module && ts.isImportDeclaration(n) && !n.importClause && ts.isStringLiteral(n.moduleSpecifier)) {
            const resolved = program.getResolvedModuleFromModuleSpecifier?.(
              n.moduleSpecifier,
              source
            )?.resolvedModule;
            if (resolved) module = program.getSourceFile(resolved.resolvedFileName);
          }
          if (installed(module?.getSourceFile()?.fileName)) resolution.external++;
          else if (key(module)) site(n, owner, "import", n.moduleSpecifier, { direct: key(module) });
          else {
            resolution.unresolved++;
            if (/^\.{1,2}(?:\/|$)/.test(n.moduleSpecifier.text)) resolution.unresolvedRelative++;
            coverage[file.path] = "partial";
          }
        }
        if (file.category !== "Tests")
          observe({ ts, n, owner, file, item, site, target, edge, decl: projectDeclaration, checker });
        ts.forEachChild(n, (child) => walk(child, owner));
      }
      try {
        walk(source, file);
      } catch (err) {
        if (process.env.ATLAS_DEBUG) throw err;
        coverage[file.path] = "partial";
        diagnostics.add("Compiler could not resolve some declarations.");
      }
    }
  }
  // Match normalized declarations only. A compatible signature or the same
  // property spelling in a different component cannot establish a direct edge.
  const parents = new Map(g.items.map((i) => [i.id, i.owner]));
  const categories = new Map(g.items.map((i) => [i.id, i.category]));
  for (const s of sites) {
    const { direct, bodies, slots, receiver, signature, ...edge } = s;
    const directId = nodes.get(direct);
    const candidates = new Map();
    let truncated = false,
      remaining = 100;
    function follow(info, context, chain, seen) {
      for (const body of info.direct ? [info.direct] : info.bodies || []) {
        const id = nodes.get(body);
        if (id) candidates.set(id + "@" + chain.map((c) => c.start).join(","), { id, chain });
      }
      if (chain.length >= 6 || candidates.size >= 24) {
        truncated = true;
        return;
      }
      const matched = new Set();
      for (const slot of info.slots || []) {
        for (const b of providers.get(slot) || []) {
          if (--remaining < 0) {
            truncated = true;
            return;
          }
          if (seen.has(b) || matched.has(b)) continue;
          if (b.property && info.propertyName && info.propertyName !== b.property) continue;
          if (
            ["Tests", "Stories"].includes(categories.get(b.from)) &&
            categories.get(s.from) !== categories.get(b.from)
          )
            continue;
          if (b.receiver && nodes.has(b.receiver) && context.size && !context.has(b.receiver)) continue;
          matched.add(b);
          follow(
            b,
            new Set([entries.get(b.from)]),
            [...chain, { ...b.site, provider: b.from, instance: b.instance, argument: b.argument, name: b.name }],
            new Set([...seen, b])
          );
          if (candidates.size >= 24) {
            truncated = true;
            return;
          }
        }
      }
    }
    if (!directId) {
      const context = new Set([receiver]);
      let parent = s.from;
      let depth = 0;
      while (parent && ++depth < 50) {
        if (entries.has(parent)) context.add(entries.get(parent));
        parent = parents.get(parent);
      }
      follow(s, context, [], new Set());
    }
    const choices = directId ? [{ id: directId }] : candidates.size ? [...candidates.values()] : [{}];
    for (const { id, chain } of choices) {
      const kind = directId ? "Direct" : id ? "Candidate" : "Unknown";
      g.edges.push({
        ...edge,
        to: id,
        provenance: kind,
        signature,
        bindings: chain?.length ? chain : edge.bindings,
        reason: directId
          ? "Compiler binding"
          : chain?.length
            ? "Contextual callback binding"
            : id
              ? "Inferred callable type"
              : "No bound implementation",
        alternatives: choices.length - 1,
        truncated: truncated || undefined,
      });
    }
  }
  resolution.declarations = declarations.size;
  g.resolution = resolution;
  if (types && resolution.unresolved && !declarations.size)
    diagnostics.add("No installed dependency declarations loaded. Using local sources.");
  if (Object.values(coverage).includes("partial"))
    diagnostics.add(
      types
        ? "Partial resolution. Unbound calls remain unknown."
        : "Partial resolution. External packages are not loaded. Unbound calls remain unknown."
    );
  g.diagnostics.push(...diagnostics);
  g.coverage = coverage;
  return nodes;
}
