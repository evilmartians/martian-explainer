import { loadRound, type LoadedRound } from "../hosts/local/store/rounds.ts";
import { highlightFile } from "../core/highlight.ts";
import type { Review, Source } from "../core/types.ts";

/** A loaded round and the highlighted new versions of its files shown so far, by diff and path. */
interface CachedRound extends LoadedRound {
  highlighted: Map<string, Promise<Source>>;
}

/**
 * Caches parsed rounds, with the new versions of their files, until the
 * content of one changes (`changed`). Threads, viewed marks and slices are
 * not part of a `Review`.
 */
export class TargetState {
  private cached = new Map<string, Promise<CachedRound>>();
  private dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  changed() {
    this.cached.clear();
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
      loaded.catch(() => this.cached.delete(key));
    }
    return loaded;
  }
}
