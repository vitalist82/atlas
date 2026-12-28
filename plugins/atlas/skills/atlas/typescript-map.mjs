// Load the mapped project's compiler only when function maps are requested.
import path from "node:path";
import { createRequire } from "node:module";

function loadTypeScript(repo) {
  const require = createRequire(path.join(repo, "package.json"));
  let entry;
  try { entry = require.resolve("typescript"); } catch {
    throw new Error("TypeScript function maps need the mapped project's typescript package (Compiler API).");
  }
  const ts = require(entry);
  if (typeof ts.createProgram !== "function") throw new Error("The project's typescript package does not expose createProgram.");
  return ts;
}

// Use the project's own paths, JSX and resolution options, including solution-style tsconfigs.
function projectsFor(ts, repo, files) {
  const canonical = (p) => ts.sys.useCaseSensitiveFileNames ? p : p.toLowerCase();
  const configs = new Map(), nearest = new Map(), owners = new Map(), projects = new Map();
  function readConfig(configPath) {
    configPath = path.resolve(configPath);
    if (configs.has(configPath)) return;
    const parsed = ts.getParsedCommandLineOfConfigFile(configPath, {}, {
      ...ts.sys, onUnRecoverableConfigFileDiagnostic(d) { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n")); },
    });
    configs.set(configPath, parsed);
    for (const file of parsed.fileNames) owners.set(canonical(path.resolve(file)), configPath);
    for (const ref of parsed.projectReferences || []) readConfig(ts.resolveProjectReferencePath(ref));
  }
  for (const file of files) {
    const dir = path.dirname(path.resolve(repo, file));
    if (nearest.has(dir)) continue;
    const config = ts.findConfigFile(dir, ts.sys.fileExists);
    nearest.set(dir, config);
    if (config) readConfig(config);
  }
  for (const file of files) {
    const full = path.resolve(repo, file);
    const config = owners.get(canonical(full)) || nearest.get(path.dirname(full));
    if (!projects.has(config)) projects.set(config, []);
    projects.get(config).push(full);
  }
  return [...projects].map(([config, roots]) => ({
    roots, options: configs.get(config)?.options || { jsx: ts.JsxEmit.Preserve, module: ts.ModuleKind.NodeNext },
  }));
}

function simpleName(ts, name) {
  if (!name) return "";
  return ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) ? name.text : "";
}

// Pick declarations with executable bodies. Interfaces and overload signatures have no implementation here.
export function definition(ts, node, wrapper) {
  if (!node.body) return;
  if (ts.isFunctionDeclaration(node)) return { name: node.name?.text || "default", kind: "function" };
  let host = node.parent;
  if (ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
    const member = ts.isConstructorDeclaration(node) ? "constructor" : simpleName(ts, node.name);
    if (!member) return;
    const prefix = ts.isGetAccessorDeclaration(node) ? "get " : ts.isSetAccessorDeclaration(node) ? "set " : "";
    return { name: prefix + member, kind: "method" };
  }
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return;
  // React retains the callback as the callable implementation of these named wrappers.
  for (let value = node; host; value = host, host = host.parent) {
    if (ts.isParenthesizedExpression(host) || ts.isAsExpression(host) || ts.isSatisfiesExpression(host)) continue;
    if (!ts.isCallExpression(host) || host.arguments[0] !== value || !wrapper(host)) break;
  }
  if (ts.isVariableDeclaration(host) || ts.isPropertyDeclaration(host) || ts.isPropertyAssignment(host)) {
    const name = simpleName(ts, host.name);
    if (name) return { name, kind: ts.isVariableDeclaration(host) ? "function" : "method" };
  }
  if (ts.isExportAssignment(host)) return { name: "default", kind: "function" };
  if (node.name) return { name: node.name.text, kind: "function" };
}

function containerName(ts, node) {
  if (ts.isClassLike(node)) return simpleName(ts, node.name) || simpleName(ts, node.parent?.name) || "default";
  if (ts.isObjectLiteralExpression(node)) return simpleName(ts, node.parent?.name);
  if (ts.isModuleDeclaration(node)) return simpleName(ts, node.name);
  return "";
}

export function symbolResolver(ts, checker) {
  function unalias(symbol) {
    return symbol && (symbol.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(symbol) : symbol;
  }
  function reactWrapper(call) {
    const expr = call.expression;
    const member = ts.isPropertyAccessExpression(expr);
    const imported = checker.getSymbolAtLocation(member ? expr.expression : expr)?.declarations?.[0];
    if (!imported) return false;
    const statement = ts.findAncestor(imported, ts.isImportDeclaration);
    if (statement?.moduleSpecifier.text !== "react") return false;
    const name = member ? expr.name.text : ts.isImportSpecifier(imported) && (imported.propertyName || imported.name).text;
    return name === "memo" || name === "forwardRef" || name === "useCallback";
  }
  // A type signature alone cannot establish the runtime target of a callback or interface method.
  function resolve(expr, constructing) {
    const identifier = ts.isPropertyAccessExpression(expr) ? expr.name : expr;
    let symbol = unalias(checker.getSymbolAtLocation(identifier));
    const visited = new Set();
    while (symbol && !visited.has(symbol)) {
      visited.add(symbol);
      const decl = symbol.valueDeclaration || symbol.declarations?.[0];
      if (!decl) break;
      if (constructing && ts.isClassLike(decl)) return decl.members.find(n => ts.isConstructorDeclaration(n) && n.body);
      const implementations = symbol.declarations?.filter(n => n.body &&
        (ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n))) || [];
      if (implementations.length) return implementations.length === 1 ? implementations[0] : undefined;
      if ((symbol.declarations?.length || 0) > 1) break;
      if (ts.isVariableDeclaration(decl) && !(decl.parent.flags & ts.NodeFlags.Const)) break;
      if (ts.isParameter(decl) || ts.isBindingElement(decl)) break; // Defaults can be replaced by the caller.
      let initializer = decl.initializer && ts.skipOuterExpressions(decl.initializer);
      while (initializer && ts.isCallExpression(initializer) && initializer.arguments[0] && reactWrapper(initializer)) {
        initializer = ts.skipOuterExpressions(initializer.arguments[0]);
      }
      if (!initializer) break;
      if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) return initializer;
      if (ts.isVariableDeclaration(decl) && (decl.parent.flags & ts.NodeFlags.Const) && ts.isIdentifier(initializer)) {
        symbol = unalias(checker.getSymbolAtLocation(initializer));
      } else break;
    }
  }
  return { reactWrapper, resolve };
}

function scanFile(ts, checker, resolver, source, file, map) {
  const { symbols, sites, unresolved, declarationIds, keyOf } = map;
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  function record(expr, owner, relation, constructing = false) {
    const target = resolver.resolve(ts.skipOuterExpressions(expr), constructing);
    if (target) {
      if (!target.getSourceFile().isDeclarationFile) sites.push([owner, keyOf(target), relation, lineOf(expr)]);
      return;
    }
    // Only report names from application parameters and declared properties; library APIs are off the map.
    const name = ts.isPropertyAccessExpression(expr) ? expr.name : expr;
    const decl = checker.getSymbolAtLocation(name)?.declarations?.[0];
    if (decl && !decl.getSourceFile().isDeclarationFile && (ts.isParameter(decl) || ts.isMethodSignature(decl) || ts.isPropertySignature(decl)) && ts.isIdentifier(name)) {
      unresolved.push([owner, name.text, relation, lineOf(expr)]);
    }
  }
  function walk(node, scope, owner) {
    const decl = definition(ts, node, resolver.reactWrapper);
    if (decl) {
      scope = scope ? scope + "." + decl.name : decl.name;
      owner = symbols.length;
      symbols.push({ file, name: scope, kind: decl.kind, line: lineOf(node) });
      declarationIds.set(keyOf(node), owner);
    } else {
      const container = containerName(ts, node);
      if (container) scope = scope ? scope + "." + container : container;
    }
    if (owner !== undefined) {
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) record(node.expression, owner, "calls", ts.isNewExpression(node));
      else if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
        if (!ts.isIdentifier(node.tagName) || /^[A-Z]/.test(node.tagName.text)) record(node.tagName, owner, "renders");
      } else if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && /^on[A-Z]/.test(node.name.text) &&
                 node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
        record(node.initializer.expression, owner, node.name.text);
      }
    }
    ts.forEachChild(node, child => walk(child, scope, owner));
  }
  walk(source, "", undefined);
}

export function buildTypeScriptMap(repo, paths, { bundled = false } = {}) {
  const ts = bundled ? createRequire(import.meta.url)("typescript") : loadTypeScript(repo);
  const files = [...paths].filter(p => /\.(?:tsx?|[mc]ts)$/i.test(p) && !/\.d\.[mc]?ts$/i.test(p));
  const symbols = [], sites = [], unresolved = [], declarationIds = new Map();
  const relative = (file) => path.relative(repo, file).split(path.sep).join("/");
  const keyOf = (node) => {
    const source = node.getSourceFile();
    return relative(source.fileName) + ":" + node.getStart(source);
  };

  for (const { roots, options } of projectsFor(ts, repo, files)) {
    const program = ts.createProgram(roots, { ...options, noEmit: true });
    const checker = program.getTypeChecker();
    const resolver = symbolResolver(ts, checker);
    for (const full of roots) {
      const source = program.getSourceFile(full);
      if (source) scanFile(ts, checker, resolver, source, relative(full), { symbols, sites, unresolved, declarationIds, keyOf });
    }
  }
  // Projects can import declarations collected later, so join sites to mapped definitions after scanning.
  const edges = [];
  for (const [from, declaration, relation, line] of sites) {
    const to = declarationIds.get(declaration);
    if (to !== undefined) edges.push([from, to, relation, line]);
  }
  return { symbols, edges, unresolved };
}
