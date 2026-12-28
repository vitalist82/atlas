// Compare only admitted bytes. Git sees numeric scratch names, never a target
// pathspec, filter, external diff driver, working index or secret-bearing file.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { inventory, hash, load, save } from "./inventory.mjs";
import { analyze, index, walk, concise, page, evidence } from "./core.mjs";
import { relatedTests } from "./test-links.mjs";

const day = 86400000;
function tasks(ws) {
  return (load(ws, "tasks") || []).filter((t) => t.time > Date.now() - day && t.workspace === ws.key);
}
export function recentTasks(ws) {
  return tasks(ws).map(descriptor);
}
export function capture(ws, args, previous) {
  const prior = tasks(ws);
  const scope = args.session && args.turn ? hash(args.session + "\0" + args.turn) : undefined;
  const found = scope && prior.find((t) => t.scope === scope);
  if (found) {
    if (args.stop && !found.ended) {
      found.ended = Date.now();
      save(ws, "tasks", prior);
    }
    return descriptor(found);
  }
  if (args.stop) throw Error("No matching task baseline");
  const current = inventory(ws);
  const base = current.revision && current.revision !== "unborn" ? inventory(ws, current.revision) : null;
  const clean = new Map(base?.files.map((f) => [f.path, f]));
  const files = current.files.map((f) => {
    const ref = clean.get(f.path);
    clean.delete(f.path);
    return ref && ref.digest === f.digest && f.mode === ref.mode ? { path: f.path, committed: true } : f;
  });
  const task = {
    ...current,
    files,
    scope,
    task: "t" + hash(ws.key + randomUUID()),
    time: Date.now(),
    preexisting: base ? files.filter((f) => !f.committed).length + clean.size : null,
    partial:
      !!args.late ||
      !!(previous && previous.snapshot !== current.snapshot) ||
      inventory(ws).snapshot !== current.snapshot,
  };
  if (files.reduce((n, f) => n + (f.text?.length || 0), 0) > 12000000)
    throw Error("Task baseline exceeds local retention limit");
  save(ws, "tasks", [task, ...prior.slice(0, 4)]);
  return descriptor(task);
}
const descriptor = ({ workspace, task, snapshot, partial, preexisting, time, ended }) => ({
  workspace,
  task,
  snapshot,
  partial,
  preexisting,
  time,
  ended,
});
function restore(ws, id) {
  const task = tasks(ws).find((t) => t.task === id);
  if (!task) throw Error("Task baseline expired or unavailable. Choose a Git comparison explicitly.");
  const clean =
    task.files.some((f) => f.committed) && new Map(inventory(ws, task.revision).files.map((f) => [f.path, f]));
  return { ...task, state: "task", files: task.files.map((f) => (f.committed ? clean.get(f.path) : f)) };
}
function changes(ws, before, after) {
  const old = new Map(before.files.map((f) => [f.path, f])),
    now = new Map(after.files.map((f) => [f.path, f]));
  const names = [...new Set([...old.keys(), ...now.keys()])]
    .filter((p) => {
      const a = old.get(p),
        b = now.get(p);
      return !a || !b || a.digest !== b.digest || a.mode !== b.mode;
    })
    .sort();
  if (!names.length) return [];
  const scratch = fs.mkdtempSync(path.join(ws.dir, "diff-")),
    result = [];
  try {
    for (const dir of ["old", "new"]) fs.mkdirSync(path.join(scratch, dir));
    const key = (i) => String(i).padStart(6, "0");
    for (const [i, p] of names.entries()) {
      const a = old.get(p),
        b = now.get(p);
      if (a?.status || b?.status || a?.digest === b?.digest || !(a?.text || b?.text)) {
        result.push({
          before: a,
          after: b,
          reason: a?.status || b?.status || (a && b ? "mode change" : "empty file"),
        });
        continue;
      }
      if (a) fs.writeFileSync(path.join(scratch, "old", key(i)), a.text, { mode: 0o600 });
      if (b) fs.writeFileSync(path.join(scratch, "new", key(i)), b.text, { mode: 0o600 });
    }
    const diff = spawnSync(
      "git",
      [
        "-c",
        "core.autocrlf=false",
        "diff",
        "--no-index",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-prefix",
        "-U0",
        "-M",
        "--",
        "old",
        "new",
      ],
      {
        cwd: scratch,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_CEILING_DIRECTORIES: ws.dir },
        encoding: "utf8",
        maxBuffer: 128 * 1024 ** 2,
        windowsHide: true,
        timeout: 30000,
      }
    );
    if (diff.status !== 0 && diff.status !== 1) {
      // No Git installation. Whole-file replacement is deliberately explicit.
      for (const p of names) {
        const a = old.get(p),
          b = now.get(p);
        if (result.some((r) => r.before?.path === p || r.after?.path === p)) continue;
        const lines = (f) => (f?.text ? f.text.replace(/\n$/, "").split("\n") : []);
        const left = lines(a),
          right = lines(b);
        result.push({
          before: a,
          after: b,
          partial: true,
          patch: [
            "@@ -1," + left.length + " +1," + right.length + " @@",
            ...left.map((l) => "-" + l),
            ...right.map((l) => "+" + l),
          ].join("\n"),
        });
      }
      return result;
    }
    for (const chunk of diff.stdout.split(/^diff --git /m).filter(Boolean)) {
      const matched = chunk.match(/^(?:old|new)\/(\d+) (?:new|old)\/(\d+)/);
      if (!matched) throw Error("Unrecognized diff header");
      const a = old.get(names[+matched[1]]),
        b = now.get(names[+matched[2]]);
      const patch = chunk
        .slice(chunk.indexOf("\n") + 1)
        .replace(/^(--- |\+\+\+ |rename (?:from|to) )(?:old|new)\/(\d+)$/gm, (_, s, i) => s + names[+i]);
      result.push({ before: a, after: b, patch });
    }
    return result;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
function symbols(ctx, path) {
  return ctx.graph.items
    .filter((i) => i.path === path && !["file", "action", "operation", "decision"].includes(i.kind))
    .sort((a, b) => a.end - a.start - (b.end - b.start));
}
function ranges(change, from, to) {
  const result = [];
  const old = change.before ? symbols(from, change.before.path) : [],
    now = change.after ? symbols(to, change.after.path) : [];
  for (const match of (change.patch || "").matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const [, a, n = 1, b, m = 1] = match;
    const hunk = { oldStart: +a, oldCount: +n, newStart: +b, newCount: +m };
    let prior;
    for (let i = 0; i < Math.max(+n, +m); i++) {
      const left = i < n ? old.find((s) => s.line <= +a + i && s.endLine >= +a + i) : undefined;
      const right = i < m ? now.find((s) => s.line <= +b + i && s.endLine >= +b + i) : undefined;
      if (!prior || prior.left !== left || prior.right !== right) {
        prior = {
          hunk,
          left,
          right,
          oldStart: +a + Math.min(i, +n),
          newStart: +b + Math.min(i, +m),
          oldCount: 0,
          newCount: 0,
        };
        result.push(prior);
      }
      if (i < n) prior.oldCount++;
      if (i < m) prior.newCount++;
    }
  }
  return result;
}
const risks = [
  [
    /permission|authoriz|allow|denied|(?:^|\W)can(?:Be|Edit|Change|Manage|Write|Delete|Access|Create|Move|Submit|Approve)|role\b/i,
    "Could access change for an existing user?",
  ],
  [/amount|price|cost|balance|currency|budget/i, "Could the amount change?"],
  [/pending|disabled|locked|submitting|oneShot/i, "Can the operation run twice?"],
  [/focus|reveal|scroll/i, "Could focus return to a stale selection?"],
  [/invalidat|cache|refresh|await|refetch/i, "What happens if the data arrives late?"],
  [/throw|catch|error|retry|reject/i, "Can the user recover from failure?"],
  [/if\s*\(|\?|&&|\|\|/, "Which path does this condition allow?"],
  [/import |require\(/, "Which dependency changed?"],
];
const lines = (f, start, count) =>
  count
    ? f.text
        .split("\n")
        .slice(start - 1, start - 1 + count)
        .join("\n")
    : "";
function outline(ctx, node, cache) {
  if (!node) return {};
  if (cache.has(node.id)) return cache.get(node.id);
  const parent = node.kind === "value" ? ctx.byId.get(node.owner) : node;
  if (!parent || parent.kind === "file" || ["Tests", "Stories"].includes(node.category)) return {};
  const backward = walk(ctx, parent.id, true, 64);
  const paths = backward.paths.filter((p) => p.item.kind === "action");
  const forward = walk(ctx, parent.id, false, 56);
  const effects = forward.paths.filter(
    (p) => p.item.kind === "decision" || p.path.at(-1).effect || p.path.at(-1).kind === "resource"
  );
  const result = {
    paths: paths.map((p) => ({ ...p, snapshot: ctx.graph.snapshot })),
    effects: effects.map((p) => ({ ...p, snapshot: ctx.graph.snapshot })),
    truncated: backward.truncated || forward.truncated,
  };
  cache.set(node.id, result);
  return result;
}
const pathSummary = (p) => ({
  snapshot: p.snapshot,
  item: p.item,
  evidence: p.path.flatMap((e) => [e.site.id, ...(e.bindings || []).map((b) => b.id)]),
  provenance: p.path.some((e) => e.provenance === "Candidate") ? "Candidate" : "Direct",
});
function describe(change, r, from, to, caches, register) {
  const previous = lines(change.before, r.oldStart, r.oldCount),
    current = lines(change.after, r.newStart, r.newCount);
  const before = outline(from, r.left, caches[0]),
    after = outline(to, r.right, caches[1]);
  const actions = [
    ...new Map([...(before.paths || []), ...(after.paths || [])].map((p) => [p.item.id, pathSummary(p)])).values(),
  ];
  const risk = risks.findIndex(([re]) => re.test(previous + "\n" + current));
  const symbol = r.right || r.left;
  const moved =
    (previous && previous.trim() === current.trim()) ||
    (change.before?.path !== change.after?.path &&
      r.left &&
      r.right &&
      change.before.text.slice(r.left.start, r.left.end) === change.after.text.slice(r.right.start, r.right.end));
  const facts = (ctx, s, start, count) =>
    s && count
      ? (ctx.outgoing.get(s.id) || [])
          .filter(
            (e) =>
              e.site.line >= start &&
              e.site.line < start + count &&
              ["call", "guard", "early return", "rejection", "render", "callback", "resource"].includes(e.kind)
          )
          .map((e) => ({
            id: e.site.id,
            kind: e.effect || e.kind,
            text: e.expression || e.name,
            provenance: e.provenance,
          }))
      : [];
  const removed = facts(from, r.left, r.oldStart, r.oldCount),
    added = facts(to, r.right, r.newStart, r.newCount);
  const linked = !!symbol;
  const explained = actions.length && (removed.length || added.length) && !moved;
  const disposition = explained ? "explained" : linked ? "linked but unexplained" : "unmapped";
  const evidence = (ctx, f, start, count, side) => {
    if (!count) return;
    return register(
      ctx,
      { path: f.path, line: start, endLine: start + count - 1, kind: "range", name: side },
      side
    );
  };
  const oldEvidence = evidence(from, change.before, r.oldStart, r.oldCount, "previous"),
    newEvidence = evidence(to, change.after, r.newStart, r.newCount, "current");
  const refs = [oldEvidence, newEvidence].filter(Boolean);
  return {
    ...r,
    left: r.left && concise(r.left),
    right: r.right && concise(r.right),
    actions,
    disposition,
    previous: previous.slice(0, 240),
    current: current.slice(0, 240),
    oldEvidence,
    newEvidence,
    question: risks[risk]?.[1] || "Which callers depend on this change?",
    priority: (actions.length ? 100 : 0) + (risk < 0 ? 0 : 30 - risk),
    effects: (after.effects || before.effects || [])
      .sort((a, b) => Number(b.item.kind === "decision") - Number(a.item.kind === "decision"))
      .slice(0, 8)
      .map(pathSummary),
    removed,
    added,
    claim: explained
      ? {
          kind: "Direct",
          text: [
            removed.length && "Previous " + removed.map((f) => f.text).join(", "),
            added.length && "Current " + added.map((f) => f.text).join(", "),
          ]
            .filter(Boolean)
            .join(" · ")
            .slice(0, 500),
          evidence: refs,
        }
      : undefined,
    uncertainty: moved
      ? "Possible move. Equivalence unproven."
      : "Static reachability does not establish runtime outcomes.",
    truncated: before.truncated || after.truncated,
  };
}
function matchSymbols(from, to, a, b) {
  if (!a || !b) return [];
  const old = symbols(from, a.path),
    now = symbols(to, b.path);
  function signature(f, i) {
    return f.text.slice(i.start, i.end).split(/=>|\{/)[0].replace(/\s+/g, " ").trim().slice(0, 200);
  }
  function body(f, i) {
    return f.text.slice(i.start, i.end).replace(/\s+/g, " ").replace(i.name.split(".").at(-1), "");
  }
  return old.flatMap((i) => {
    const candidates = now.filter(
      (j) =>
        i.kind === j.kind &&
        (i.name === j.name ||
          (i.name.split(".").slice(0, -1).join() === j.name.split(".").slice(0, -1).join() &&
            body(a, i).length > 20 &&
            body(a, i) === body(b, j)))
    );
    if (candidates.length !== 1) return [];
    const j = candidates[0];
    return [
      {
        old: i.id,
        current: j.id,
        reason: i.name === j.name ? "Qualified declaration" : "Same enclosing name and body",
        sameBody: body(a, i) === body(b, j),
        nameChanged: i.name !== j.name,
        exportChanged: !!i.exported !== !!j.exported,
        signatureChanged: signature(a, i) !== signature(b, j),
      },
    ];
  });
}
const boundary = (g) => ({
  state: g.state,
  dependencyMode: g.dependencyMode,
  revision: g.revision,
  snapshot: g.snapshot,
  config: g.config,
  diagnostics: g.diagnostics,
  omitted: g.omitted,
});
export async function compare(ws, current, args = {}) {
  const base = args.staged ? "HEAD" : args.unstaged ? "index" : args.base || "HEAD";
  const head = args.staged ? "index" : args.head || "worktree";
  const a = args.task ? restore(ws, args.task) : inventory(ws, base);
  const b = head === "worktree" ? current.graph : inventory(ws, head);
  const changeset = changes(ws, a, b);
  const id = hash(a.snapshot + b.snapshot);
  const contexts = new Map(),
    refs = new Map(),
    files = [],
    caches = [new Map(), new Map()];
  function register(ctx, item, side) {
    const id = "v" + hash(ctx.graph.snapshot + item.path + ":" + item.line + ":" + item.endLine + side);
    refs.set(id, { ctx, item: { ...item, id } });
    return id;
  }
  const counts = {
    files: changeset.length,
    insertions: 0,
    deletions: 0,
    explained: 0,
    "linked but unexplained": 0,
    unmapped: 0,
    nonText: 0,
    untracked: 0,
  };
  if (changeset.length) {
    for (const data of [a, b]) {
      const same =
        data.config === current.graph.config &&
        data.files.length === current.files.size &&
        data.files.every((f) => current.files.get(f.path)?.digest === f.digest);
      // Do not attribute today's installed packages to a different revision.
      // A task can reuse the current graph only when both fingerprints match.
      if (ws.trustedProject && !same) {
        data.dependencyMode = "isolated";
        data.diagnostics.push("Historical sources analyzed without installed dependency types.");
      }
      const ctx = same
        ? { ...current, graph: { ...current.graph, ...data, diagnostics: current.graph.diagnostics } }
        : index(await analyze(data));
      if (same && data.snapshot !== current.graph.snapshot) {
        ctx.tests = current.tests.map((t) =>
          t.run && t.run.snapshot !== data.snapshot ? { ...t, status: "stale" } : t
        );
      }
      contexts.set(data.snapshot, ctx);
    }
    const from = contexts.get(a.snapshot),
      to = contexts.get(b.snapshot);
    for (const change of changeset) {
      const { before, after, patch, reason, partial } = change;
      const path = after?.path || before.path,
        fileId = "d" + hash(id + path);
      const spans = ranges(change, from, to).map((r) => describe(change, r, from, to, caches, register));
      const status = !before
        ? after.untracked
          ? "untracked"
          : "added"
        : !after
          ? "deleted"
          : before.path !== after.path
            ? "renamed"
            : "modified";
      if (status === "untracked") counts.untracked++;
      if (!spans.length) counts.nonText++;
      const add = spans.reduce((n, r) => n + r.newCount, 0),
        del = spans.reduce((n, r) => n + r.oldCount, 0);
      counts.insertions += add;
      counts.deletions += del;
      for (const r of spans) counts[r.disposition]++;
      const tests = relatedTests(to, [
        { path, name: path },
        ...spans.flatMap((r) => r.actions.map((p) => p.item)),
      ]).map(concise);
      files.push({
        id: fileId,
        path,
        status,
        original: before?.path,
        oldMode: before?.mode,
        newMode: after?.mode,
        add,
        del,
        partial,
        reason: reason || (!spans.length ? "Path change only" : undefined),
        ranges: spans,
        patch,
        tests,
        correspondence: matchSymbols(from, to, before, after),
      });
    }
  }
  const meta = {
    workspace: ws.key,
    comparison: id,
    snapshot: b.snapshot,
    base: boundary(contexts.get(a.snapshot)?.graph || a),
    head: boundary(contexts.get(b.snapshot)?.graph || b),
    task: args.task ? descriptor(a) : undefined,
    counts,
    clean: !changeset.length,
    partial: files.some((f) => f.partial) || [...contexts.values()].some((c) => c.graph.diagnostics.length > 0),
  };
  const ranked = files
    .flatMap((f) => f.ranges.map((r, i) => ({ file: f.id, path: f.path, index: i, ...r })))
    .sort((a, b) => b.priority - a.priority);
  const decisions = new Map();
  for (const range of ranked) {
    if (!range.actions.length) continue;
    const action = range.actions[0].item;
    const key = action.id + "|" + range.question;
    if (!decisions.has(key))
      decisions.set(key, { action, question: range.question, files: new Set(), count: 0, example: range.file });
    const group = decisions.get(key);
    group.files.add(range.file);
    group.count++;
  }
  const groups = [...decisions.values()].map((g) => ({ ...g, files: [...g.files] }));
  function result(args = {}) {
    if (args.comparison && args.comparison !== id) throw Error("Stale comparison");
    if (args.filesOnly && args.comparison) {
      const batch = page(files, args);
      batch.results = batch.results.map(({ id, path, status }) => ({ id, path, status }));
      return { ...meta, files: batch };
    }
    const file = files.find((f) => f.id === args.id);
    if (args.id && !file) throw Error("Unknown change");
    if (file) {
      const { patch, ranges, tests, correspondence, ...summary } = file;
      return {
        ...meta,
        file: summary,
        ranges: page(ranges, args),
        tests: page(tests, args),
        correspondence: page(correspondence, args),
      };
    }
    const gaps = ranked.filter((r) => r.disposition !== "explained");
    const summaries = files.map(({ patch, ranges, tests, correspondence, ...f }) => ({
      ...f,
      total: ranges.length,
      gaps: ranges.filter((r) => r.disposition !== "explained").length,
    }));
    const selected = (args.gaps ? gaps : ranked).filter(
      (r) => !args.action || r.actions.some((a) => a.item.id === args.action)
    );
    return {
      ...meta,
      groups: page(groups, args),
      files: page(summaries, args),
      ranges: page(selected, { limit: 5, ...args }),
    };
  }
  function read(args) {
    const ref = refs.get(args.id),
      file = files.find((f) => f.id === args.id);
    if (file) return { ...meta, ...page((file.patch || file.reason || "").split("\n"), args) };
    if (ref && args.snapshot && args.snapshot !== ref.ctx.graph.snapshot) throw Error("Stale comparison evidence");
    if (ref) return { ...meta, ...evidence(ref.ctx, ref.item, args), snapshot: ref.ctx.graph.snapshot };
    for (const ctx of contexts.values()) {
      const item = ctx.spans.get(args.id) || ctx.byId.get(args.id);
      if (item && (!args.snapshot || args.snapshot === ctx.graph.snapshot))
        return { ...meta, ...evidence(ctx, item, args), snapshot: ctx.graph.snapshot };
    }
    throw Error("Unknown comparison evidence");
  }
  return { meta, result, read };
}
