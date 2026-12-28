import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { atomic, version } from "./inventory.mjs";
import { build, query, index } from "./core.mjs";
import { selection, validate, attachRun, importRun } from "./access.mjs";
import { live } from "./live.mjs";
import { launchFile } from "./browser.mjs";
import { diagramShell, layoutAsset, savedDiagram } from "./diagram.mjs";
import { guideBrief, guideView, loadGuide, publishGuide } from "./guide.mjs";
import { shareGuide } from "./portable.mjs";
import { capture, compare, recentTasks } from "./review.mjs";

const token = () => randomBytes(24).toString("base64url");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function acquire(ws) {
  const file = path.join(ws.dir, "owner");
  const identity = { pid: process.pid, workspace: ws.key, version, secret: token() };
  const tmp = file + "." + identity.secret;
  atomic(tmp, JSON.stringify(identity));
  try {
    for (let i = 0; i < 1200; i++) {
      try {
        fs.linkSync(tmp, file);
        return {
          identity,
          update: (base) => atomic(file, JSON.stringify({ ...identity, base })),
          close: () => {
            if (read()?.secret === identity.secret) fs.unlinkSync(file);
          },
        };
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
      }
      const info = read();
      if (!info) continue;
      let alive = false;
      try {
        process.kill(info.pid, 0);
        alive = true;
      } catch {}
      if (!alive || info.workspace !== ws.key || info.version !== version) {
        if (read()?.secret === info.secret) fs.rmSync(file, { force: true });
        continue;
      }
      if (info.base && /^http:\/\/127\.0\.0\.1:\d+$/.test(info.base)) {
        const request = async (method, args = {}) => {
          const response = await fetch(info.base + "/api", {
            method: "POST",
            headers: { authorization: "Bearer " + info.secret, "content-type": "application/json" },
            body: JSON.stringify({ method, args }),
          });
          const result = await response.json();
          if (result.error) throw Error(result.error);
          if (result.workspace !== ws.key) throw Error("Workspace mismatch");
          return result;
        };
        const status = await request("status").catch(() => null);
        if (status?.pid === info.pid && status.version === version) return { request, base: info.base };
      }
      await wait(100);
    }
    throw Error("Workspace busy. Retry after the active scan.");
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  function read() {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (err) {
      if (err instanceof SyntaxError) fs.rmSync(file, { force: true });
    }
  }
}

export function engine(ws, publish = () => {}) {
  let ctx,
    guide,
    pending,
    stale = false;
  const comparisons = new Map();
  async function refresh() {
    const next = await build(ws, ctx?.graph, publish);
    if (next !== ctx?.graph) {
      ctx = index(next);
      attachRun(ws, ctx);
      comparisons.clear();
    }
    // Sharing and checkout changes can update .atlas without a source edit.
    guide = loadGuide(ws, ctx, guide);
    stale = false;
  }
  function scan() {
    stale = true;
    return (pending ||= refresh().finally(() => (pending = null)));
  }
  async function request(method, args = {}) {
    if (method === "status")
      return {
        workspace: ws.key,
        version,
        dependencyMode: ws.trustedProject ? "installed" : "isolated",
        pid: process.pid,
        snapshot: ctx?.graph.snapshot,
        guideVersion: guide?.guideVersion,
        sharedState: guide?.sharedState,
        ready: ctx?.graph.ready,
        stale,
      };
    if (method === "tasks") return { workspace: ws.key, tasks: recentTasks(ws) };
    if (method === "snapshot") {
      if (ws.trustedProject && !ctx && !args.stop) await (pending || scan());
      return capture(ws, args, ctx?.graph);
    }
    if (!ctx || (!ctx.graph.ready && method !== "overview" && method !== "evidence" && method !== "inspect"))
      await (pending || scan());
    if (method === "report") return importRun(ws, ctx, args);
    if (["publish", "share", "guide"].includes(method)) guide = loadGuide(ws, ctx, guide);
    if (method === "guide") return guideBrief(ws, ctx, guide, args);
    if (method === "share") {
      const result = shareGuide(ws, ctx, guide, args);
      guide = loadGuide(ws, ctx, guide);
      return result;
    }
    if (method === "publish") {
      guide = publishGuide(ws, ctx, guide, args.guide);
      return {
        workspace: ws.key,
        snapshot: guide.snapshot,
        guideVersion: guide.guideVersion,
        sections: guide.data.sections.length,
        walkthroughs: guide.data.workflows.length,
      };
    }
    // Keep the old method available for previously opened tabs.
    if (method === "guide-view" || method === "codex") {
      if (args.snapshot !== ctx.graph.snapshot) throw Error("Stale guide snapshot");
      return {
        workspace: ws.key,
        snapshot: ctx.graph.snapshot,
        guideVersion: guide?.guideVersion,
        sharedState: guide?.sharedState,
        diagram: guideView(ctx, guide, args.diagram === true),
      };
    }
    if (method === "saved")
      return { workspace: ws.key, snapshot: ctx.graph.snapshot, diagram: savedDiagram(ws, ctx.files) };
    if (method === "select") return selection(ws, ctx, args);
    if (method === "validate") return validate(ctx, args);
    if (args.selection) {
      const ref = selection(ws, ctx, args);
      args = { ...args, id: ref.id, snapshot: ref.snapshot };
    }
    if (args.snapshot && method === "compare" && !args.comparison && args.snapshot !== ctx.graph.snapshot)
      throw Error("Stale snapshot. Review again.");
    if (method === "compare" || args.comparison) {
      let review = comparisons.get(args.comparison);
      if (!review && (!args.comparison || !comparisons.size)) {
        review = await compare(ws, ctx, args);
        comparisons.set(review.meta.comparison, review);
        if (comparisons.size > 2) comparisons.delete(comparisons.keys().next().value);
      }
      if (!review || (args.comparison && review.meta.comparison !== args.comparison))
        throw Error("Comparison expired. Compare again.");
      if (method === "compare") return review.result(args);
      if (method === "evidence") return review.read(args);
    }
    return { ...query(ctx, method, args), stale };
  }
  return { request, scan };
}

export async function serve(ws, lock, options = {}) {
  const active = live(ws),
    codes = new Map(),
    sessions = new Map();
  let idle,
    stopping = false;
  async function discard(code) {
    const invite = codes.get(code);
    if (!invite) return;
    codes.delete(code);
    clearTimeout(invite.timer);
    // Revoke the code before yielding and finish cleanup before replying.
    // A browser on Windows may still have the launch file open briefly.
    if (invite.file) {
      for (let attempt = 0; ; attempt++) {
        try {
          await fs.promises.unlink(invite.file);
          return;
        } catch (error) {
          if (error.code === "ENOENT") return;
          if (attempt === 3 || !["EBUSY", "EACCES", "EPERM"].includes(error.code)) {
            console.error("Could not remove the expired Atlas launch file.");
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
        }
      }
    }
  }
  function invite(browser) {
    const code = token();
    const expires = Date.now() + 120000;
    let file;
    if (browser) {
      try {
        file = launchFile(ws.dir, base, code);
      } catch {
        // A manual code still works when the launch file cannot be created.
      }
    }
    codes.set(code, { expires, file, timer: setTimeout(() => discard(code), 120000).unref() });
    return { workspace: ws.key, base, ...(file ? { file } : { code }) };
  }
  async function redeem(code, browser) {
    const invite = codes.get(code);
    if (!invite || invite.expires <= Date.now() || Boolean(invite.file) !== browser) return;
    await discard(code);
    if (stopping) return;
    const session = token();
    sessions.set(session, Date.now() + 12 * 3600000);
    touch();
    return session;
  }
  const server = http.createServer(async (req, res) => {
    const send = (data, code = 200, mime = "application/json", scriptNonce, policy) => {
      res.writeHead(code, {
        "Content-Type": mime,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy":
          policy ||
          "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'" +
            (scriptNonce ? "; script-src 'nonce-" + scriptNonce + "'" : ""),
        "Referrer-Policy": "no-referrer",
      });
      res.end(mime === "application/json" ? JSON.stringify(data) : data);
    };
    const reject = () => send({ error: "Unauthorized" }, 403);
    if ("http://" + req.headers.host !== base) return reject();
    // File documents have an opaque origin. Accept only the one-use launch
    // form here. The JSON API still requires the exact loopback origin.
    const pairing = req.method === "POST" && req.url === "/pair";
    if (pairing) {
      if (req.headers.origin !== "null" || req.headers["content-type"] !== "application/x-www-form-urlencoded")
        return reject();
    } else if (req.headers.origin && req.headers.origin !== base) return reject();
    if (req.method === "GET" && req.url === "/diagram") {
      const nonce = token();
      return send(
        diagramShell(nonce),
        200,
        "text/html; charset=utf-8",
        null,
        "default-src 'none'; script-src 'nonce-" +
          nonce +
          "'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-scripts"
      );
    }
    if (req.method === "GET" && req.url === "/elk.js") {
      try {
        return send(layoutAsset(), 200, "text/javascript");
      } catch {
        return send({ error: "Layout engine unavailable" }, 503);
      }
    }
    if (req.method === "GET" && ["/", "/reader.js", "/views.js", "/reader.css"].includes(req.url)) {
      const file = req.url === "/" ? "/reader.html" : req.url;
      return send(
        fs.readFileSync(new URL("." + file, import.meta.url)),
        200,
        file.endsWith("html") ? "text/html; charset=utf-8" : file.endsWith("css") ? "text/css" : "text/javascript"
      );
    }
    if (
      !pairing &&
      (req.method !== "POST" || req.url !== "/api" || req.headers["content-type"] !== "application/json")
    )
      return reject();
    const owner = req.headers.authorization === "Bearer " + lock.identity.secret;
    if (!owner && !pairing && req.headers.origin !== base) return reject();
    try {
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > (owner ? 140000 : 16384)) return reject();
      }
      if (pairing) {
        const session = await redeem(new URLSearchParams(body).get("code"), true);
        if (!session) return reject();
        const nonce = token();
        return send(
          `<!doctype html><title>Opening Atlas</title><script nonce="${nonce}">sessionStorage.atlas="${session}";location.replace("/")</script>`,
          200,
          "text/html; charset=utf-8",
          nonce
        );
      }
      const { method, args = {} } = JSON.parse(body);
      if (method === "login") {
        const session = await redeem(args.code, false);
        return session ? send({ session }) : reject();
      }
      if (!owner && !(sessions.get(req.headers["x-atlas"]) > Date.now())) return reject();
      touch();
      if (owner && method === "open") return send(invite(args.browser));
      if (owner && method === "stop") {
        send({ workspace: ws.key, stopped: true });
        return stop();
      }
      if (
        !owner &&
        ![
          "overview",
          "map",
          "diagram",
          "saved",
          "guide-view",
          "codex",
          "status",
          "compare",
          "search",
          "inspect",
          "trace",
          "evidence",
          "select",
          "tasks",
        ].includes(method)
      )
        return reject();
      return send(await active.request(method, args));
    } catch (err) {
      send({ error: err.code ? "Local operation failed" : err.message }, 400);
    }
  });
  const stop = () => {
    stopping = true;
    for (const code of codes.keys()) discard(code);
    clearTimeout(idle);
    const closing = active.close();
    server.close(() => closing.finally(() => lock.close()));
    server.closeIdleConnections();
  };
  function touch() {
    clearTimeout(idle);
    idle = setTimeout(stop, 30 * 60 * 1000);
  }
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  lock.update(base);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  touch();
  active.scan().catch(() => {
    if (!stopping) console.error("Scan failed");
  });
  return invite(options.browser);
}
