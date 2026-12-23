// Records the README screenshots and GIFs from a built demo atlas, in headless Chrome.
// Needs: npm i puppeteer-core, ffmpeg. Usage: node demo/capture.mjs <dir with atlas.html> <out dir> [scene,...]

import puppeteer from "puppeteer-core";
import http from "node:http";
import { readFileSync, mkdirSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = process.argv[2], OUT = process.argv[3], ONLY = process.argv[4];
mkdirSync(OUT, { recursive: true });
const server = http.createServer((q, r) => {
  const p = q.url === "/" ? "atlas.html" : decodeURIComponent(q.url.slice(1));
  let b; try { b = readFileSync(join(ROOT, p)); } catch { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": extname(p) === ".json" ? "application/json" : "text/html" }); r.end(b);
  return;
  try {}
  catch { r.writeHead(404); r.end(); }
}).listen(0);
const URL = `http://127.0.0.1:${server.address().port}/`;

const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true, args: ["--force-dark-mode", "--hide-scrollbars"] });
const W = 1280, Hh = 760;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fresh() {
  const page = await browser.newPage();
  await page.setViewport({ width: W, height: Hh, deviceScaleFactor: 2 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await page.goto(URL + "#graph", { waitUntil: "networkidle0" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  await page.select("#showEdges", "overview");
  await sleep(1500);
  return page;
}
const center = async (page, id) => page.evaluate((id) => {
  const el = document.querySelector(`.n[data-id="${CSS.escape(id)}"]`); if (!el) return null;
  const r = el.getBoundingClientRect(); return { x: r.x + Math.min(r.width / 2, 80), y: r.y + Math.min(r.height / 2, 18) };
}, id);
async function dbl(page, id, wait = 1300) {
  const c = await center(page, id); if (!c) throw new Error("no box " + id + " — visible: " + (await page.$$eval(".n", (a) => a.map((e) => e.dataset.id).join(" "))));
  await page.mouse.move(c.x, c.y, { steps: 8 }); await sleep(250);
  await page.mouse.click(c.x, c.y, { count: 2, clickCount: 2 }); await sleep(wait);
}
async function hover(page, id, wait = 1200) { const c = await center(page, id); await page.mouse.move(c.x, c.y, { steps: 10 }); await sleep(wait); }
const click = async (page, sel, wait = 1000) => { await page.click(sel); await sleep(wait); };
const shot = async (page, name) => { await page.mouse.move(W - 5, 120); await sleep(700); return page.screenshot({ path: join(OUT, name + ".png") }); };
const tick = async (page, text) => page.$$eval("#ticks button", (a, t) => +a.find((b) => b.getAttribute("aria-label").startsWith(t)).dataset.i, text);
async function clickTick(page, i, wait = 1200) {
  const r = await page.$eval(`#ticks button[data-i="${i}"]`, (b) => { const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.move(r.x, r.y, { steps: 10 }); await sleep(300); await page.mouse.click(r.x, r.y); await sleep(wait); return r;
}
async function record(page, name, fn) {
  const rec = await page.screencast({ path: join(OUT, name + ".webm") });
  await sleep(400); await fn(); await sleep(600); await rec.stop();
}

const scenes = {
  async overview() {
    const page = await fresh();
    await shot(page, "01-top");
    await record(page, "drill", async () => {
      await hover(page, "shelf", 1400);
      await dbl(page, "shelf", 1600);
      await hover(page, "server", 1200);
      await dbl(page, "server", 1600);
      await hover(page, "srv-loans", 1400);
      await dbl(page, "srv-loans", 1600);
      await page.keyboard.press("f"); await sleep(1400);
    });
    await shot(page, "02-open");
    await page.close();
  },
  async tables() {
    const page = await fresh();
    await dbl(page, "shelf", 1500); await dbl(page, "db", 1500);
    await dbl(page, "t:loans", 1400);
    await page.keyboard.press("f"); await sleep(1300);
    await click(page, ".n[data-id='t:loans']", 900);
    await shot(page, "03-tables");
    await page.close();
  },
  async history() {
    const page = await fresh();
    const i = await tick(page, "Yearly membership");
    await record(page, "history", async () => {
      await clickTick(page, i, 1600);
      await click(page, "#openChg", 2200);
      await dbl(page, "f:app/api/stripe/route.ts", 2600);
      await click(page, "#diffX", 800);
    });
    await shot(page, "04-commit");
    await page.close();
    const p2 = await fresh();
    const a = await tick(p2, "Admin: reports"), b = await tick(p2, "Fix: reminders");
    const ra = await p2.$eval(`#ticks button[data-i="${a}"]`, (x) => { const r = x.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const rb = await p2.$eval(`#ticks button[data-i="${b}"]`, (x) => { const r = x.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await p2.mouse.move(ra.x, ra.y); await p2.mouse.down(); await p2.mouse.move(rb.x, rb.y, { steps: 12 }); await p2.mouse.up(); await sleep(1200);
    await dbl(p2, "shelf", 1800);
    await p2.keyboard.press("f"); await sleep(1300);
    await shot(p2, "05-range");
    await click(p2, "#openChg", 2200);
    await dbl(p2, "f:lib/loans/request.ts", 1800);
    await shot(p2, "06-diff");
    await p2.close();
  },
  async menu() {
    const page = await fresh();
    await dbl(page, "shelf", 1500);
    const c = await center(page, "server");
    await page.mouse.click(c.x, c.y, { button: "right" }); await sleep(800);
    await shot(page, "07-menu");
    await page.close();
  },
};
for (const [k, f] of Object.entries(scenes)) if (!ONLY || ONLY.split(",").includes(k)) { await f(); console.log("done", k); }
await browser.close(); server.close();
