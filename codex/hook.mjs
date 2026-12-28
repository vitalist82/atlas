// Optional trusted lifecycle adapter. Do not copy prompts or responses to disk,
// the child environment, its arguments or stdout.
import fs from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
try {
  const { cwd, session_id, turn_id, hook_event_name } = JSON.parse(fs.readFileSync(0, "utf8"));
  if (cwd && session_id && turn_id && ["UserPromptSubmit", "Stop"].includes(hook_event_name)) {
    const args = [
      fileURLToPath(new URL("./auto.mjs", import.meta.url)),
      "snapshot",
      "--root",
      cwd,
      "--session",
      session_id,
      "--turn",
      turn_id,
      hook_event_name === "Stop" ? "--stop" : "--late",
    ];
    const child = spawn(process.execPath, args, { stdio: "ignore", detached: true, windowsHide: true });
    child.on("error", () => {});
    child.unref();
  }
} catch {
  /* Optional, never block the turn. */
}
