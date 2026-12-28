const words = (s) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_./-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const tokens = (s) =>
  new Set(
    words(s)
      .toLowerCase()
      .split(" ")
      .filter(
        (w) =>
          w.length > 2 &&
          !/^(?:use|handle|modal|dialog|button|click|submit|form|open|close|set|get|app|tsx|test|the|and|for|with|from)$/.test(
            w
          )
      )
  );
const distinct = (list) => [...new Set(list)];
export function relatedTests(ctx, items) {
  const paths = distinct(items.map((i) => i.path).filter(Boolean));
  const bases = new Set(paths.map((p) => p.replace(/\.[^.]+$/, "")));
  const focus = tokens(
    items
      .slice(0, 3)
      .map((i) => i.name + " " + i.path?.split("/").at(-1))
      .join(" ")
  );
  const terms = tokens(items.map((i) => i.name).join(" "));
  const ranked = [];
  for (const test of ctx.tests) {
    const base = test.path.replace(/\.(?:test|spec)\.[^.]+$/, "");
    const same = bases.has(base);
    const imports = ctx.testImports.get(test.path);
    const uses = paths.some((p) => imports?.has(p));
    const common = [...tokens(test.name)].filter((w) => terms.has(w));
    const controls = items.filter(
      (i) =>
        i.kind === "action" && i.name.length >= 5 && test.keywords?.toLowerCase().includes(i.name.toLowerCase())
    );
    const main = common.filter((w) => focus.has(w));
    if (!same && !uses && !controls.length && main.length < 2) continue;
    const reason = [
      same && "Same module",
      uses && "Imports implementation",
      controls.length && "Matching control",
      common.length && "Case mentions " + common.slice(0, 5).join(", "),
      ...(test.signals || []),
    ]
      .filter(Boolean)
      .join(" · ");
    ranked.push({
      ...test,
      reason,
      score:
        (controls.length ? 9 : 0) +
        (same ? 4 : 0) +
        (uses ? 3 : 0) +
        main.length * 6 +
        Math.min(3, common.length) * 2,
    });
  }
  return ranked.sort((a, b) => b.score - a.score);
}
