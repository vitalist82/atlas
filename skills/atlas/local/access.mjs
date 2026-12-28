import path from "node:path";
import { randomUUID } from "node:crypto";
import { workspace, cacheRoot, load, save, hash, sanitize } from "./inventory.mjs";

export function authorize(ws) {
  save(ws, "access", { root: ws.root, trustedProject: ws.trustedProject, expires: Date.now() + 12 * 3600000 });
  return { workspace: ws.key };
}
export function authorized(key) {
  if (!/^[0-9a-f]{24}$/.test(key)) throw Error("Provide the workspace ID from Atlas");
  const grant = load({ dir: path.join(cacheRoot(), key) }, "access");
  if (!(grant?.expires > Date.now())) throw Error("Workspace authorization expired. Run authorize again.");
  const ws = workspace(grant.root, { trustedProject: grant.trustedProject === true });
  if (ws.key !== key) throw Error("Workspace moved. Authorize again.");
  return ws;
}
export function selection(ws, ctx, args) {
  const snapshot = ctx.graph.snapshot;
  const now = Date.now();
  const active = (load(ws, "selections") || []).filter((s) => s.expires > now);
  if (args.selection) {
    const found = active.find((s) => s.selection === args.selection);
    if (!found || found.workspace !== ws.key || found.snapshot !== snapshot)
      throw Error("Expired or stale selection. Select again.");
    return found;
  }
  if (args.snapshot !== snapshot || !ctx.byId.has(args.id)) throw Error("Stale selection. Refresh first.");
  const result = {
    workspace: ws.key,
    snapshot,
    id: args.id,
    selection: "q" + hash(randomUUID()),
    expires: now + 15 * 60000,
  };
  save(ws, "selections", [result, ...active.slice(0, 63)]);
  return result;
}
export function validate(ctx, answer) {
  if (!answer || answer.snapshot !== ctx.graph.snapshot) throw Error("Stale explanation");
  for (const claim of answer.claims || []) {
    if (claim.kind !== "interpretation" || !claim.evidence?.length)
      throw Error("Cite the evidence for each interpretation");
    for (const id of claim.evidence) {
      const loc = ctx.spans.get(id) || ctx.byId.get(id);
      const file = ctx.files.get(loc?.path);
      if (!file?.text || loc.start < 0 || loc.end > file.text.length || loc.end <= loc.start)
        throw Error("Invalid evidence");
    }
  }
  for (const test of answer.tests || []) {
    const record = ctx.byId.get(test.id);
    if (record?.kind !== "test" || test.status !== record.status) throw Error("Unverified test result");
  }
  return { workspace: ctx.graph.workspace, snapshot: answer.snapshot, valid: true };
}

// Import only explicit, normalized test records. Unknown cases, arbitrary
// attachments and missing run provenance do not become evidence.
export function importRun(ws, ctx, report) {
  const { snapshot, command, environment, run, tests } = report;
  if (
    snapshot !== ctx.graph.snapshot ||
    ![command, environment, run].every((v) => typeof v === "string" && v.trim() && v.length < 250) ||
    !Array.isArray(tests) ||
    !tests.length ||
    tests.length > 1000
  )
    throw Error("Provide run identity, command, environment and current snapshot");
  const results = tests.map(({ id, status }) => {
    if (ctx.byId.get(id)?.kind !== "test" || !["passed", "failed", "skipped"].includes(status))
      throw Error("Invalid reported test");
    return { id, status };
  });
  const record = {
    run: sanitize(run),
    snapshot,
    environment: sanitize(environment),
    command: sanitize(command),
    tests: results,
  };
  save(ws, "test-run", record);
  attachRun(ws, ctx);
  return { workspace: ws.key, snapshot, run, count: results.length };
}
export function attachRun(ws, ctx) {
  const record = load(ws, "test-run");
  if (!record) return;
  const { tests, ...provenance } = record;
  for (const test of ctx.tests) {
    const found = tests.find((t) => t.id === test.id);
    test.status = found ? (record.snapshot === ctx.graph.snapshot ? found.status : "stale") : "not_run";
    test.run = found ? provenance : undefined;
  }
}
