import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { distribution, version } from "./build.mjs";

const parent = fileURLToPath(new URL("../out/", import.meta.url));
fs.mkdirSync(parent, { recursive: true });
let root = process.argv[2] ? path.resolve(process.argv[2]) : path.join(parent, "atlas-" + version);
if (!process.argv[2] && fs.existsSync(root)) {
  root = path.join(fs.mkdtempSync(root + "-"), "dist");
}
console.log(distribution(root));
