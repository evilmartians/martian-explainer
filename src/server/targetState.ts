import { watch, type FSWatcher } from "node:fs";
import path from "node:path";
import { PROPOSAL_FILE } from "../core/proposal.ts";
import { loadRound, type LoadedRound } from "../core/review.ts";
import { SLICES_DIR } from "../core/slice.ts";
import { highlightFile } from "../core/highlight.ts";
import { THREADS_FILE } from "../core/threads.ts";
import { VIEWED_FILE } from "../core/viewed.ts";
import type { Review, Source } from "../core/types.ts";
import { STATE_FILE } from "./reviewState.ts";
import { SERVER_INFO_FILE } from "./serverInfo.ts";

/** A loaded round and the highlighted new versions of its files shown so far, by diff and path. */
interface CachedRound extends LoadedRound {
  highlighted: Map<string, Promise<Source>>;
}

/**
 * Caches parsed rounds, with the new versions of their files, and
 * invalidates them when anything in the target directory changes (a new
 * round included). Thread and viewed files are not content: their changes
 * reach the UI as `threads` and `viewed` events; the slices have listeners
 * of their own.
 */
export class TargetState {
  private cached = new Map<string, Promise<CachedRound>>();
  private listeners: Array<() => void> = [];
  private sliceListeners: Array<() => void> = [];
  private debounce: NodeJS.Timeout | null = null;
  private slicesDebounce: NodeJS.Timeout | null = null;
  private dir: string;
  private watcher: FSWatcher;

  constructor(dir: string) {
    this.dir = dir;
    // Recursive watch is supported on macOS and on Linux since Node 20.
    this.watcher = watch(dir, { recursive: true }, (_event, file) => {
      const name = file ? path.basename(file.toString()) : "";
      if (name === SERVER_INFO_FILE || name.startsWith(STATE_FILE) || name === THREADS_FILE || name === VIEWED_FILE) return;
      // The slices are not part of the `Review`: naming them or writing one loads nothing again.
      if (file?.toString().split(path.sep)[1] === SLICES_DIR || name === PROPOSAL_FILE) {
        if (this.slicesDebounce) clearTimeout(this.slicesDebounce);
        this.slicesDebounce = setTimeout(() => this.sliceListeners.forEach((l) => l()), 150);
        return;
      }
      this.cached.clear();
      if (this.debounce) clearTimeout(this.debounce);
      this.debounce = setTimeout(() => this.listeners.forEach((l) => l()), 150);
    });
  }

  close() {
    this.watcher.close();
    if (this.debounce) clearTimeout(this.debounce);
    if (this.slicesDebounce) clearTimeout(this.slicesDebounce);
  }

  async get(round: string, full: boolean): Promise<Review> {
    return (await this.load(round, full)).review;
  }

  /**
   * The highlighted new version of `file` of the round's diff (`full`: of its
   * whole change), as read while loading the round; null when it was not
   * found (the file has no `lineCount`). Highlighting a whole file is slow,
   * so it is done once per loaded round.
   */
  async source(round: string, full: boolean, file: string): Promise<Source | null | "not in the diff"> {
    const loaded = await this.load(round, full);
    const diff = full ? loaded.review.fullDiff : loaded.review.diff;
    if (!diff?.some((f) => f.path === file)) return "not in the diff";
    const lines = (full ? loaded.newVersions.fullDiff : loaded.newVersions.diff).get(file);
    if (!lines) return null;
    const key = `${full}:${file}`;
    let source = loaded.highlighted.get(key);
    if (!source) {
      source = highlightFile(file, lines).then((html) => ({ lines: lines.map((text, i) => ({ text, html: html[i] })) }));
      loaded.highlighted.set(key, source);
      source.catch(() => loaded.highlighted.delete(key));
    }
    return source;
  }

  private load(round: string, full: boolean): Promise<CachedRound> {
    const key = `${round}:${full}`;
    let loaded = this.cached.get(key);
    if (!loaded) {
      loaded = loadRound(this.dir, round, { full }).then((r) => ({ ...r, highlighted: new Map() }));
      this.cached.set(key, loaded);
    }
    return loaded;
  }

  onChange(listener: () => void) {
    this.listeners.push(listener);
  }

  /** The slices were named, or one was written, edited or removed. */
  onSlices(listener: () => void) {
    this.sliceListeners.push(listener);
  }
}
