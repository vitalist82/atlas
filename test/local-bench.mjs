// Read-only benchmark against an existing folder. Only the synthetic subject
// receives an edit. Run a second process to measure warm startup independently.
import { mkdtempSync, writeFileSync, rmSync, statSync } from "node:fs";
import { tmpdir, cpus, totalmem } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { workspace } from "../skills/atlas/local/inventory.mjs";
import { build, firstView, index, query } from "../skills/atlas/local/core.mjs";
import { serve, acquire } from "../skills/atlas/local/owner.mjs";
import { setTimeout as delay } from "node:timers/promises";
const temp = mkdtempSync(join(tmpdir(), "atlas-bench-"));
const [root, term] = process.argv.slice(2);
const synthetic = !root;
const target = root || join(temp, "subject");
const round = (x) => Math.round(x * 10) / 10;
const elapsed = (start) => round(performance.now() - start);
const edit = (guard) =>
  writeFileSync(
    join(target, "screen.tsx"),
    "export function Orders(){function place(){ if (" +
      guard +
      ") return; send() } return <button onClick={place}>Place order</button>}"
  );
if (synthetic) {
  const { mkdirSync } = await import("node:fs");
  mkdirSync(target);
  edit("busy");
  writeFileSync(join(target, "screen.test.tsx"), 'it("submits an order",()=>expect(send).toHaveBeenCalled())');
}
process.env.ATLAS_HOME = join(temp, "private");
try {
  const t = performance.now(),
    ws = workspace(target);
  const g = await build(ws, undefined, (d) => {
    const count = query(index(firstView(d)), "overview").counts.discovered;
    console.log("First view ms", elapsed(t), "files", count);
  });
  const ctx = index(g);
  console.log(
    "Semantic ms",
    elapsed(t),
    "peak MiB",
    round(process.resourceUsage().maxRSS / 1024),
    "graph MiB",
    round(statSync(join(ws.dir, "graph")).size / 2 ** 20)
  );
  const q = performance.now(),
    result = query(ctx, "trace", { query: term || "Place order" });
  const traceMs = elapsed(q),
    inspect = performance.now();
  query(ctx, "inspect", { id: result.item.id });
  console.log(
    "Trace ms",
    traceMs,
    "inspect ms",
    elapsed(inspect),
    "CPU",
    cpus()[0].model,
    "RAM GiB",
    round(totalmem() / 2 ** 30)
  );
  const start = performance.now();
  const result2 = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("../skills/atlas/auto.mjs", import.meta.url)), "scan", "--root", target, "--json"],
    { encoding: "utf8", windowsHide: true }
  );
  if (result2.status !== 0 || JSON.parse(result2.stdout).snapshot !== g.snapshot) throw Error("Warm scan failed");
  console.log("Warm process ms", elapsed(start));
  if (synthetic) {
    await serve(ws, await acquire(ws));
    const client = await acquire(ws);
    try {
      await client.request("scan");
      const time = performance.now();
      edit("locked");
      for (let i = 0; i < 200; i++) {
        await delay(30);
        const status = await client.request("status");
        if (!status.stale && status.snapshot !== g.snapshot) {
          console.log("Edit to publication ms", elapsed(time));
          break;
        }
      }
    } finally {
      await client.request("stop");
      await delay(200);
    }
  }
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
