import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Which mex this is: a command and a server of different builds do not talk to
 * each other. Taken from the files that were built, so it tells apart builds
 * of one version too; the names in `index.html` change with the rest of the UI.
 */
export const BUILD = readBuild();
export const BUILD_HEADER = "x-mex-build";
export const OTHER_BUILD = "mex was updated, restart your agent session";

function readBuild(): string {
  const file = fileURLToPath(import.meta.url);
  if (path.basename(file) !== "cli.js") return "source";
  const hash = createHash("sha256").update(readFileSync(file));
  const ui = path.join(path.dirname(file), "ui/index.html");
  if (existsSync(ui)) hash.update(readFileSync(ui));
  return hash.digest("hex").slice(0, 16);
}
