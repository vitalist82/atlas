import { Worker } from "node:worker_threads";
import fs from "node:fs";
import path from "node:path";
import { allowed, version } from "./inventory.mjs";
import { index, firstView, query } from "./core.mjs";
import { savedDiagram } from "./diagram.mjs";

// A worker owns the compiler and serializes analysis. The HTTP event loop
// continues to serve status and the first, navigable file inventory.
export function live(ws) {
  const worker = new Worker(new URL("./worker.mjs", import.meta.url), { workerData: ws });
  const pending = new Map(),
    watchers = new Map();
  let first,
    number = 0,
    epoch = 0,
    stale = true,
    timer,
    scanning,
    closed = false,
    failure,
    ready;
  let notify;
  const inventoryReady = new Promise((resolve) => {
    notify = resolve;
  });
  const status = () => ({
    pid: process.pid,
    workspace: ws.key,
    version,
    dependencyMode: ws.trustedProject ? "installed" : "isolated",
    snapshot: ready?.snapshot || first?.graph.snapshot,
    guideVersion: ready?.guideVersion,
    sharedState: ready?.sharedState,
    ready: !!ready,
    stale,
    error: failure,
  });
  function send(method, args) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(Error("Workspace closed"));
      pending.set(++number, { resolve, reject });
      worker.postMessage({ id: number, method, args });
    });
  }
  function change(sourceChanged = true) {
    // Guide updates affect the presentation only. They must not invalidate
    // a source query in flight, including initial browser pairing.
    if (sourceChanged) {
      stale = true;
      epoch++;
    }
    clearTimeout(timer);
    timer = setTimeout(() => scan().catch(() => {}), 180);
  }
  function watch(dir) {
    if (watchers.has(dir) || watchers.size >= 3000) return;
    try {
      if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
      const w = fs.watch(dir, (_, name) => {
        const absolute = path.join(dir, String(name || ""));
        const rel = path.relative(ws.root, absolute).split(path.sep).join("/");
        if (/^\.atlas(?:\/(?:guide|walkthroughs)\.json)?$/.test(rel)) change(false);
        else if (!name || allowed(rel) || /^\.git\/(?:HEAD|index|packed-refs)$/.test(rel)) change();
      });
      w.on("error", () => {
        watchers.delete(dir);
        w.close();
      });
      watchers.set(dir, w);
    } catch {
      /* Reconciled by polling. */
    }
  }
  watch(ws.root);
  watch(path.join(ws.root, ".git"));
  worker.on("message", ({ id, result, error, type, data }) => {
    if (type === "inventory") {
      if (!ready) {
        first = index(firstView(data));
        notify();
      }
      const dirs = new Set(data.files.map((f) => path.dirname(path.join(ws.root, f.path))));
      for (const dir of dirs) watch(dir);
      return;
    }
    const p = pending.get(id);
    pending.delete(id);
    if (error) p?.reject(Error(error));
    else p?.resolve(result);
  });
  worker.on("error", () => {
    failure = "Analysis worker stopped";
  });
  worker.on("exit", () => {
    for (const p of pending.values()) p.reject(Error("Workspace stopped"));
    pending.clear();
    if (!closed) close();
  });
  function scan() {
    if (scanning) return scanning;
    watch(path.join(ws.root, ".atlas"));
    const generation = epoch;
    scanning = send("refresh")
      .then((result) => {
        failure = undefined;
        if (generation === epoch) {
          ready = result;
          first = null;
          stale = false;
        }
      })
      .catch((err) => {
        failure = err.message;
        throw err;
      })
      .finally(() => {
        scanning = null;
        if (!closed && generation !== epoch) scan().catch(() => {});
      });
    return scanning;
  }
  const poll = setInterval(() => scan().catch(() => {}), 12000);
  async function request(method, args = {}) {
    if (method === "status") return status();
    if (!ready && method === "overview") await Promise.race([inventoryReady, scan()]);
    if (first && !ready && method === "saved")
      return { workspace: ws.key, snapshot: first.graph.snapshot, diagram: savedDiagram(ws, first.files) };
    if (
      first &&
      !ready &&
      ["overview", "map", "diagram", "inspect", "search", "evidence"].includes(method) &&
      !args.selection &&
      (!args.id || first.byId.has(args.id))
    )
      return { ...query(first, method, args), stale };
    if (stale) {
      await scan();
      if (stale) throw Error("Refreshing this workspace. Try again shortly.");
    }
    const generation = epoch;
    const result = await send(method, args);
    if (method === "publish" && ready?.snapshot === result.snapshot) ready.guideVersion = result.guideVersion;
    if (method === "share" && ready?.snapshot === result.snapshot) ready.sharedState = "current";
    if (epoch !== generation && method !== "share") throw Error("Workspace changed. Refresh and retry.");
    return { ...result, stale };
  }
  function close() {
    closed = true;
    clearTimeout(timer);
    clearInterval(poll);
    for (const w of watchers.values()) w.close();
    return worker.terminate();
  }
  return { request, scan, close };
}
