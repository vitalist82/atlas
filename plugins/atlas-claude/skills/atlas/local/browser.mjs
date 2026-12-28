import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

// Only the private file contains the credential. Its independent filename
// carries no authority at the HTTP server, even if saved in browser history.
export function launchFile(dir, base, code) {
  const file = path.join(dir, "launch-" + randomUUID() + ".html");
  fs.writeFileSync(
    file,
    `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">
<title>Opening Atlas</title>
<form action="${base}/pair" method="post" autocomplete="off">
  <input type="hidden" name="code" value="${code}">
  <button>Open Atlas</button>
</form>
<script>document.forms[0].submit()</script>`,
    { flag: "wx", mode: 0o600 }
  );
  return file;
}

export async function openBrowser(dir, file) {
  if (path.dirname(file) !== dir || !/^launch-[a-f0-9-]+\.html$/.test(path.basename(file))) return false;
  const url = pathToFileURL(file).href;
  const [command, ...args] =
    process.platform === "win32"
      ? [path.join(process.env.SystemRoot, "System32", "rundll32.exe"), "url.dll,FileProtocolHandler", url]
      : process.platform === "darwin"
        ? ["/usr/bin/open", url]
        : ["xdg-open", url];
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: dir, stdio: "ignore", windowsHide: true });
    child.once("error", () => resolve(false));
    child.once("exit", (status) => resolve(status === 0));
    // Some desktop handlers stay alive for the lifetime of the browser.
    setTimeout(() => {
      child.unref();
      resolve(true);
    }, 2500).unref();
  });
}
