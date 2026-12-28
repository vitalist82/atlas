import { createInterface } from "node:readline";
import { acquire, serve } from "./owner.mjs";
import { authorized } from "./access.mjs";

const fields = {
  overview: [],
  search: ["query", "kind", "category"],
  inspect: ["id", "selection"],
  trace: ["id", "selection", "query", "reverse", "branch"],
  compare: ["base", "head", "task", "staged", "unstaged", "comparison", "id", "gaps", "action"],
  evidence: ["comparison", "id"],
};
const descriptions = {
  overview: "Read workspace readiness, snapshot, areas and limitations.",
  search: "Find actions, symbols, tests, routes, operations or files by label or text.",
  inspect: "Inspect a selection or ID with incoming and outgoing evidence.",
  trace: "Trace an action, or set reverse to find affected actions. Candidates are uncertain.",
  compare: "Compare a task pin, commits, index or working tree. Page by comparison and optional file ID.",
  evidence: "Read a bounded source span or diff using an existing ID. Include comparison for old evidence.",
};
const type = (k) =>
  ["limit", "offset"].includes(k)
    ? "integer"
    : ["staged", "unstaged", "reverse", "gaps"].includes(k)
      ? "boolean"
      : "string";
function schema(method, broker) {
  const names = ["workspace", "snapshot", "limit", "offset", ...fields[method]];
  return {
    type: "object",
    properties: Object.fromEntries(names.map((k) => [k, { type: type(k) }])),
    additionalProperties: false,
    required: [...(broker ? ["workspace"] : []), ...(method === "evidence" ? ["id"] : [])],
  };
}
export async function protocol(fixed) {
  const connections = new Map(),
    owned = new Set(),
    pending = new Map();
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  async function connect(ws) {
    const lock = await acquire(ws);
    if (lock.request) return lock;
    await serve(ws, lock);
    const client = await acquire(ws);
    owned.add(client);
    return client;
  }
  async function call({ name, arguments: args = {} }, signal) {
    const method = name?.replace(/^atlas_/, "");
    if (name !== "atlas_" + method || !Object.hasOwn(fields, method)) throw Error("Unknown tool");
    const { properties, required } = schema(method, !fixed);
    if (
      required.some((k) => !args[k]) ||
      Object.keys(args).some(
        (k) =>
          !Object.hasOwn(properties, k) ||
          (type(k) === "integer" ? !Number.isSafeInteger(args[k]) || args[k] < 0 : typeof args[k] !== type(k)) ||
          args[k]?.length > 512
      )
    )
      throw Error("Invalid tool arguments");
    const ws = fixed || authorized(args.workspace);
    if (args.workspace && args.workspace !== ws.key) throw Error("Workspace mismatch");
    if (!connections.has(ws.key)) connections.set(ws.key, connect(ws));
    const client = await connections.get(ws.key);
    if (signal.aborted) return;
    let limit = Math.min(args.limit || 8, method === "evidence" ? 60 : 20);
    const data = await client.request(method, { ...args, limit });
    // Reduce page size at the query layer to preserve complete records.
    let result = data;
    while (JSON.stringify(result).length > 60000 && limit > 1) {
      limit = Math.max(1, Math.floor(limit / 2));
      result = await client.request(method, {
        ...args,
        ...(method === "compare" ? { comparison: data.comparison } : {}),
        limit,
      });
    }
    if (JSON.stringify(result).length > 120000) throw Error("Result too large. Inspect a narrower selection.");
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
  }
  async function handle(message) {
    const { id, method, params } = message;
    if (method === "notifications/cancelled") return pending.get(params?.requestId)?.abort();
    if (id === undefined) return;
    const respond = (result) => send({ id, result });
    if (method === "initialize") {
      const v = params?.protocolVersion;
      return respond({
        protocolVersion: ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(v) ? v : "2025-11-25",
        capabilities: { tools: {} },
        serverInfo: { name: "atlas", version: "1.0.0" },
      });
    }
    if (method === "ping") return respond({});
    if (method === "tools/list")
      return respond({
        tools: Object.keys(fields).map((k) => ({
          name: "atlas_" + k,
          description: descriptions[k],
          inputSchema: schema(k, !fixed),
          annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        })),
      });
    if (method !== "tools/call") return send({ id, error: { code: -32601, message: "Method not found" } });
    const controller = new AbortController();
    pending.set(id, controller);
    try {
      const result = await call(params || {}, controller.signal);
      if (!controller.signal.aborted) respond(result);
    } catch (e) {
      if (!controller.signal.aborted)
        respond({
          isError: true,
          content: [{ type: "text", text: e.code ? "Local workspace unavailable" : e.message }],
        });
    } finally {
      pending.delete(id);
    }
  }
  for await (const line of lines) {
    try {
      const msg = JSON.parse(line);
      if (!msg || msg.jsonrpc !== "2.0" || line.length > 16384) throw Error();
      handle(msg).catch(() => send({ id: msg.id, error: { code: -32603, message: "Request failed" } }));
    } catch {
      send({ id: null, error: { code: -32700, message: "Invalid JSON-RPC request" } });
    }
  }
  for (const controller of pending.values()) controller.abort();
  await Promise.allSettled(connections.values());
  await Promise.allSettled([...owned].map((c) => c.request("stop")));
}
