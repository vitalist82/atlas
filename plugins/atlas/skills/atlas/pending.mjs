// Read the net result of staged and unstaged edits without touching Git's index.
// A file is counted once even if it has changes on both sides of the index.
export function readPending({ git, owner, src, placeDeleted, generated, patches, warn }) {
  const head = git(["rev-parse", "--verify", "--quiet", "HEAD"]);
  // An unborn branch has no commits. Compare its staged files to the empty tree.
  const base = head ? "HEAD" : git(["hash-object", "-t", "tree", "--stdin"], "")?.toString().trim();
  if (!base) return null;
  const raw = git(["diff", "--relative", "--no-ext-diff", "--no-textconv", "--no-color",
    "--raw", "--no-abbrev", "--numstat", "-z", "-M", ...(patches ? ["--patch"] : []), base, "--", "."]);
  const others = git(["ls-files", "-z", "--others", "--exclude-standard", "--", "."]);
  if (!raw || !others) { warn("Git could not read pending changes"); return null; }

  const pending = { h: "pending", s: "Pending changes", unborn: !head, files: [], out: 0, edges: { add: [], del: [] } };
  const oldBlobs = new Map(), diffs = new Map();
  function record(p, st, add, del, original, patch, from) {
    if (generated.has(p)) return;
    const n = owner.has(p) ? "f:" + p : st === "D" && placeDeleted(p);
    if (!n) { pending.out++; return; }
    const f = { p, n, st, add, del, ...(from && { from }) };
    pending.files.push(f);
    if (original && !/^0+$/.test(original)) oldBlobs.set(f, original);
    if (patch) diffs.set(f, patch);
  }
  function wholeFile(p, st, text, original) {
    const lines = text && !text.includes("\0") ? text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n") : [];
    const removed = st === "D";
    const add = removed ? 0 : lines.length, del = removed ? lines.length : 0;
    const patch = patches && lines.length
      ? "@@ -" + (removed ? 1 : 0) + "," + del + " +" + (removed ? 0 : 1) + "," + add + " @@\n"
        + lines.map(line => (removed ? "-" : "+") + line).join("\n")
      : null;
    record(p, st, add, del, original, patch);
  }

  // Git emits raw records, then numstat records in the same order, then patches.
  // NUL separators keep tabs, spaces and non-ASCII names intact. A rename has two paths.
  const output = raw.toString();
  const boundary = output.indexOf("\0\0");
  const fields = (boundary < 0 ? output : output.slice(0, boundary)).split("\0");
  const chunks = boundary < 0 ? [] : output.slice(boundary + 2).split(/^(?=diff --git )/m);
  let i = 0;
  const tracked = [];
  while (fields[i]?.startsWith(":")) {
    const [, , original, , status] = fields[i++].split(" ");
    const st = status[0];
    const from = st === "R" || st === "C" ? fields[i++] : undefined;
    tracked.push({ original, st, from, p: fields[i++] });
  }
  for (const [index, { original, st, from, p }] of tracked.entries()) {
    const stat = fields[i++] || "";
    const [, plus, minus, name] = stat.match(/^(\d+|-)\t(\d+|-)\t([\s\S]*)$/) || [];
    if (!name) i += 2;
    if ((name || fields[i - 1]) !== p) { warn("Git returned inconsistent pending file metadata"); return null; }
    // A rename patch includes both paths and can contain text from the excluded side.
    // Show only the visible side as a whole-file addition or deletion.
    if (from) {
      const before = !generated.has(from) && placeDeleted(from);
      const after = !generated.has(p) && owner.has(p);
      if (!before && after) { wholeFile(p, "A", src.get(p)); continue; }
      if (before && !after && st === "R") {
        wholeFile(from, "D", git(["cat-file", "blob", original])?.toString(), original);
        continue;
      }
    }
    record(p, st, +plus || 0, +minus || 0, original, chunks.length === tracked.length ? chunks[index] : null, from);
  }
  for (const p of others.toString().split("\0")) {
    if (!p) continue;
    // Use only text already scanned and placed by Atlas. Excluded files contribute a count.
    wholeFile(p, "?", owner.has(p) ? src.get(p) : undefined);
  }
  return { pending, oldBlobs, diffs };
}
