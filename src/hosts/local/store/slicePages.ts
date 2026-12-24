import { readFile, readdir } from "node:fs/promises";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { SLICES_DIR, isSliceId } from "../../../core/slice.ts";
import { SliceRenderer, type ParsedPage } from "../../../core/slicePages.ts";
import type { DiffFile, SlicePage, Thread } from "../../../core/types.ts";
import { ProjectFiles } from "../code/projectFiles.ts";
import { readProposal } from "./proposal.ts";
import { listRounds } from "./rounds.ts";
import { saveWhole } from "./save.ts";
import { readThreadsFile } from "./threads.ts";

/** What renders the pages of a round of the review in `targetDir`. */
export function sliceRenderer(targetDir: string, round: string, diff: DiffFile[], files = new ProjectFiles(targetDir)): SliceRenderer {
  const threads = new Map<string, Thread[]>();
  return new SliceRenderer({
    review: path.basename(path.resolve(targetDir)),
    round,
    latest: round === listRounds(targetDir).at(-1),
    diff,
    files,
    thread: (ref) => {
      if (!threads.has(ref.round)) threads.set(ref.round, readThreadsFile(path.join(targetDir, ref.round)).threads);
      return threads.get(ref.round)!.find((t) => t.id === ref.id) ?? null;
    },
  });
}

/** Saves the text of a slice (see `formatSliceFile`) as a page of the round. */
export function saveSlice(targetDir: string, round: string, id: string, text: string) {
  const dir = path.join(targetDir, round, SLICES_DIR);
  mkdirSync(dir, { recursive: true });
  saveWhole(path.join(dir, `${id}.md`), text);
}

/** The written pages of a round, by number, parsed. */
export async function readSlicePages(targetDir: string, round: string, renderer: SliceRenderer): Promise<ParsedPage[]> {
  const dir = path.join(targetDir, round, SLICES_DIR);
  const names = existsSync(dir) ? (await readdir(dir)).filter((n) => n.endsWith(".md") && isSliceId(n.slice(0, -3))).sort() : [];
  const proposed = readProposal(path.join(targetDir, round)).slices.map((p) => p.id);
  const pages = await Promise.all(
    names.map(async (name) => {
      const id = name.replace(/\.md$/, "");
      // What cannot be read (removed meanwhile, a directory of that name) is not a page: the others still are.
      const source = await readFile(path.join(dir, name), "utf8").catch(() => null);
      return source === null ? null : renderer.parsed(id, source, proposed.includes(id));
    }),
  );
  return pages.filter((p) => p !== null);
}

/** The written pages of a round as they are shown. */
export async function savedSlices(targetDir: string, round: string, renderer: SliceRenderer): Promise<SlicePage[]> {
  return Promise.all((await readSlicePages(targetDir, round, renderer)).map((page) => renderer.shown(page)));
}
