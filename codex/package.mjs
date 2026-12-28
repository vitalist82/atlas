// Compatibility entry point for the original private Codex distribution.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCodex, buildSkill } from "../distribution/build.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const destination = process.argv.slice(2).find((a) => !a.startsWith("--"));
const standalone = process.argv.includes("--skill");
if (standalone && process.argv.includes("--hooks")) throw Error("Hooks require the plugin package");
const defaultRoot = path.join(here, standalone ? "../out/atlas-skill" : "../out/atlas-marketplace");
const root = destination
  ? path.resolve(destination)
  : fs.existsSync(defaultRoot)
    ? fs.mkdtempSync(defaultRoot + "-")
    : defaultRoot;
console.log(
  standalone ? buildSkill(root) : buildCodex(root, { legacy: true, hooks: process.argv.includes("--hooks") })
);
