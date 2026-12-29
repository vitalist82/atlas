import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// Keep exports in the selected project. The developer builder also accepts
// arbitrary models, output locations and compilers, which the skill never needs.
export function exportHtml(args) {
  const options = { root: { type: "string" }, help: { type: "boolean" } };
  for (const key of ["summary", "typescript-symbols", "no-history", "no-pending", "no-source", "no-diffs"])
    options[key] = { type: "boolean" };
  for (const key of ["commits", "since", "turns", "diff-cap", "source-kb"]) options[key] = { type: "string" };
  const { values } = parseArgs({ args, options });
  const { root = process.cwd(), help, ...flags } = values;
  if (help)
    return console.log(
      "atlas export --root FOLDER [--summary] [--typescript-symbols] [--no-history] [--no-pending] [--no-source] [--no-diffs]\n" +
        "  [--commits N] [--since DATE] [--turns N] [--diff-cap BYTES] [--source-kb N]"
    );

  const project = fs.realpathSync.native(root);
  const dir = path.join(project, ".atlas");
  const model = path.join(dir, "model.json");
  if (
    !fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() ||
    !fs.lstatSync(model, { throwIfNoEntry: false })?.isFile()
  )
    throw Error("Export requires a local .atlas/model.json. Use open for the live reader.");
  const { repo = "..", workflows } = JSON.parse(fs.readFileSync(model, "utf8"));
  if (
    typeof repo !== "string" ||
    repo.startsWith("~") ||
    path.relative(project, path.resolve(dir, repo)) !== ""
  )
    throw Error("The export model must describe the selected project");
  if (
    typeof workflows === "string" &&
    (path.basename(workflows) !== workflows || !fs.lstatSync(path.join(dir, workflows))?.isFile())
  )
    throw Error("Use a local workflow file beside the model");
  for (const name of ["atlas.html", "index.json", "source.json", "diffs.json"]) {
    const stat = fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error("Unsafe export destination: " + name);
  }
  const builder = fileURLToPath(new URL("../build.mjs", import.meta.url));
  const params = [builder, model, "--bundled-compiler"];
  for (const [key, value] of Object.entries(flags)) {
    params.push("--" + key);
    if (typeof value === "string") {
      if (!value || value.startsWith("--")) throw Error("Invalid value for --" + key);
      params.push(value);
    }
  }
  execFileSync(process.execPath, params, { stdio: "inherit", windowsHide: true });
}
