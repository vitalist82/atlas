#!/usr/bin/env node
import fs from "node:fs";
import { parseArgs } from "node:util";
import { authorize } from "./local/access.mjs";
import { openBrowser } from "./local/browser.mjs";
import { workspace } from "./local/inventory.mjs";
import { acquire, engine, serve } from "./local/owner.mjs";

const options = Object.fromEntries(
  [
    "root",
    "query",
    "id",
    "kind",
    "category",
    "snapshot",
    "guide-version",
    "shared-version",
    "limit",
    "offset",
    "base",
    "head",
    "task",
    "session",
    "turn",
    "selection",
    "comparison",
    "branch",
    "action",
  ].map((k) => [k, { type: "string" }])
);
for (const k of [
  "json",
  "no-browser",
  "trusted-project",
  "pin",
  "late",
  "staged",
  "unstaged",
  "help",
  "reverse",
  "gaps",
  "broker",
  "stop",
])
  options[k] = { type: "boolean" };
async function main() {
  // Export is a separate, local-only command. Never infer it from project files,
  // live reader requests or a failed launch.
  if (process.argv[2] === "export") {
    const { exportHtml } = await import("./scripts/export.mjs");
    return exportHtml(process.argv.slice(3));
  }
  const {
    values,
    positionals: [cmd = "open", ...extra],
  } = parseArgs({ options, allowPositionals: true });
  if (values.help)
    return console.log(
      "atlas [open|status|scan|guide|guide-view|publish|share|search|inspect|evidence|trace|compare|snapshot|report|authorize|mcp|stop] --root FOLDER [--json] [--query TEXT] [--id ID]\n" +
        "With no command, Atlas opens the live reader. Use atlas export --root FOLDER to build standalone HTML from .atlas/model.json.\n" +
        "share --snapshot ID --guide-version ID writes .atlas/guide.json and walkthroughs.json. Include --shared-version ID to replace a reviewed pair.\n" +
        "guide returns a source brief. publish reads a cited guide as JSON on stdin.\n" +
        "open launches the default browser. Use --no-browser or --json for manual pairing.\n" +
        "Use --trusted-project on each command for installed dependency types in the live workspace."
    );
  if (extra.length) throw Error("Use one Atlas command with --root FOLDER");
  const { root, json, "trusted-project": trustedProject, ...args } = values;
  if (cmd === "mcp") {
    const { protocol } = await import("./local/mcp.mjs");
    return protocol(args.broker ? null : workspace(root || process.cwd(), { trustedProject }));
  }
  const ws = workspace(root || process.cwd(), { trustedProject });
  if (["authorize", "snapshot", "open"].includes(cmd)) {
    const grant = authorize(ws);
    if (cmd === "authorize") return console.log(JSON.stringify(grant));
  }
  for (const k of ["offset", "limit"]) if (args[k]) args[k] = Number(args[k]);
  if (cmd === "report") Object.assign(args, JSON.parse(fs.readFileSync(0, "utf8")));
  if (cmd === "publish") {
    const body = fs.readFileSync(0, "utf8").replace(/^\uFEFF/, "");
    if (Buffer.byteLength(body) > 131072) throw Error("Keep guide JSON under 128 KiB");
    try {
      args.guide = JSON.parse(body);
    } catch {
      throw Error("Provide valid guide JSON on standard input");
    }
  }
  const lock = await acquire(ws);
  let live = false;
  try {
    let result;
    if (cmd === "open") {
      const browser = !json && !args["no-browser"];
      const stop = "Use stop --root FOLDER" + (trustedProject ? " --trusted-project" : "") + " to shut down.";
      result = lock.request ? await lock.request("open", { browser }) : await serve(ws, lock, { browser });
      live = true;
      if (result.file) {
        if (await openBrowser(ws.dir, result.file)) {
          return console.log(
            "Opening Atlas at " + result.base + "\nIf the browser does not open, repeat with --no-browser. " + stop
          );
        }
        result = await (lock.request ? lock : await acquire(ws)).request("open");
      }
      if (!json) {
        if (browser) console.error("Could not launch the browser. Use manual pairing.");
        return console.log("Open " + result.base + "\nOne-time code (2 min) " + result.code + "\n" + stop);
      }
    } else if (cmd === "status") {
      // A one-shot CLI process can answer guide queries even when no reader is running.
      result = lock.request
        ? { ...(await lock.request("status")), running: true, base: lock.base }
        : { workspace: ws.key, running: false };
    } else if (cmd === "stop" && !lock.request) result = { stopped: false };
    else result = await (lock.request || engine(ws).request)(cmd, args);
    console.log(JSON.stringify(result, null, json ? 0 : 2));
  } finally {
    if (!live) lock.close?.();
  }
}
main().catch((err) => {
  const error = err.code ? "Local operation failed (" + err.code + ")" : err.message;
  console.error(process.argv.includes("--json") ? JSON.stringify({ error }) : error);
  process.exitCode = 1;
});
