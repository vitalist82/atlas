// Scan the Git index so local notes and generated packages stay out of public releases.
import { execFileSync } from "node:child_process";
import { posix } from "node:path";

const git = (...args) => execFileSync("git", args, { maxBuffer: 32 * 1024 * 1024 });
const files = git("ls-files", "-z").toString().split("\0").filter(Boolean);
const privateName = /^(?:\.env(?:\..*)?|.*\.(?:key|pem|private\.md)|atlas-.*-implementation\.md)$/i;
const localPath = /(?:\b[a-z]:[\\/]+users[\\/]+|\/(?:Users|home)\/)[^/\\\s]+[/\\]/i;
const ticket = /\b(?!UTF-|SHA-|ISO-|RFC-|HTTP-)[A-Z]{2,10}-\d{2,}\b/;
let failed = false;

function check(text, source) {
  // Avoid copying potentially sensitive content into build logs.
  if (localPath.test(text) || ticket.test(text)) {
    console.error("Review a possible local path or issue reference in", source);
    failed = true;
  }
}

for (const file of files) {
  if (privateName.test(posix.basename(file)) || /(^|\/)(?:node_modules|\.atlas|out)(?:\/|$)/.test(file)) {
    throw Error("Remove private files or generated output from the Git index.");
  }
  const bytes = git("show", ":" + file);
  if (!bytes.includes(0)) check(bytes.toString("utf8"), file);
}
check(git("log", "-1", "--format=%B").toString("utf8"), "the latest commit message");
if (failed) process.exitCode = 1;
else console.log("Privacy check passed for", files.length, "tracked files and the latest commit message.");
