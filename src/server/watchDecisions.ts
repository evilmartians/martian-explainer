import { watch, type FSWatcher } from "node:fs";
import path from "node:path";
import { BREADCRUMBS_DIR } from "../hosts/local/store/breadcrumbs.ts";

/**
 * The agent appends to the decision log while its reviews are open, and its
 * first decision creates the log directory. So the watch is on `.mex/`, which
 * holds the reviews and always exists here, and reacts only to changes under
 * `breadcrumbs/`. The fixtures' snapshot never changes.
 */
export function watchDecisions(projectDir: string | null, listener: () => void): { close: () => void } | null {
  if (!projectDir) return null;
  const mexDir = path.join(projectDir, path.dirname(BREADCRUMBS_DIR));
  const prefix = path.basename(BREADCRUMBS_DIR);
  let debounce: NodeJS.Timeout | null = null;
  const watcher: FSWatcher = watch(mexDir, { recursive: true }, (_event, file) => {
    // No file name (some platforms): it may be the log, so refetch anyway.
    if (file && file.toString().split(path.sep)[0] !== prefix) return;
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(listener, 150);
  });
  // On Linux Node looks into every folder itself, and fails on one that is gone by then: a round is made under another
  // name and renamed. Unheard, the error would end the server; the watch of the rest goes on.
  watcher.on("error", () => {});
  return {
    close: () => {
      watcher.close();
      if (debounce) clearTimeout(debounce);
    },
  };
}
