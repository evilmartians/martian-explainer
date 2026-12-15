/**
 * `slices.json` of a round: the slices the agent named for it with `mex slices`
 * (see core/slice.ts). Its name, what is in it, how it is read and how it is
 * written are all here. It is written once, whole: the server has the slices
 * written from the moment it is there.
 *
 * The numbers of the slices are given out here too, for the named ones and for
 * the ones the reviewer asks for, so no two slices of a round have one.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { roundInfo } from "./review.ts";
import { SLICES_DIR, isSliceId, oneLine, sliceId, sliceNumber } from "./slice.ts";

export const PROPOSAL_FILE = "slices.json";

export interface ProposedSlice {
  id: string;
  title: string;
  /** What the slice is to explain, in a line: the question its writer gets. */
  question: string;
}

export interface Proposal {
  slices: ProposedSlice[];
}

/** The slices named for the round; none when none are named, or the file is not one of ours. */
export function readProposal(roundDir: string): Proposal {
  try {
    const { slices } = JSON.parse(readFileSync(path.join(roundDir, PROPOSAL_FILE), "utf8")) as Proposal;
    return { slices: Array.isArray(slices) ? slices.filter((s) => isSliceId(s?.id) && typeof s.title === "string" && typeof s.question === "string") : [] };
  } catch {
    return { slices: [] };
  }
}

/**
 * The number of the next slice of the round: after the written ones, the named ones and
 * `pending`, the ids of the ones being written, which only the server that writes them knows.
 */
export function nextSliceNumber(roundDir: string, pending: string[] = []): number {
  const dir = path.join(roundDir, SLICES_DIR);
  const written = existsSync(dir) ? readdirSync(dir) : [];
  return Math.max(0, ...[...written, ...readProposal(roundDir).slices.map((s) => s.id), ...pending].map(sliceNumber)) + 1;
}

/**
 * What `mex slices` reads: a `# title` line for each slice and under it what the slice
 * is to explain. Throws with what is wrong when it is not at least two such slices.
 */
export function parseProposal(source: string, firstNumber = 1): Proposal {
  const slices: ProposedSlice[] = [];
  let current: { title: string; lines: string[] } | null = null;
  const close = () => {
    if (!current) return;
    const question = oneLine(current.lines.join(" "));
    if (!question) throw new Error(`The slice "${current.title}" has no line under its title saying what it is to explain.`);
    slices.push({ id: sliceId(firstNumber + slices.length, current.title), title: current.title, question });
  };
  for (const line of source.split("\n")) {
    const heading = line.match(/^#\s+(.+?)\s*$/);
    if (heading) {
      close();
      current = { title: heading[1], lines: [] };
    } else if (current) current.lines.push(line);
    else if (line.trim()) throw new Error('The first line must be the "# <title>" of a slice.');
  }
  close();
  if (slices.length < 2) throw new Error("Name at least two slices: a change that does not split into parts has none.");
  return { slices };
}

/**
 * Names the slices of `round` from `source` (see `parseProposal`) and saves them. Throws with the
 * reason when they are not saved: the round is a follow-up one (its slices are the ones the reviewer
 * asks for), its slices are named already, or `source` is not a list of slices.
 *
 * Nothing is awaited here, so within one process the number is taken and the file is there in one
 * step; between processes the file is created only if there is none (a second `mex slices` fails).
 * While a server runs for the review it is the one to call this: it knows `pending`.
 */
export function nameSlices(reviewDir: string, round: string, source: string, pending: string[] = []): Proposal {
  const roundDir = path.join(reviewDir, round);
  const named = new Error(`The slices of round ${round} are named already.`);
  if (roundInfo(reviewDir, round).kind === "incremental") throw new Error('A follow-up round has no named slices; the reviewer asks for one with "+".');
  // Also when the file is damaged: slices that were in it may be written by now.
  if (existsSync(path.join(roundDir, PROPOSAL_FILE))) throw named;
  const proposal = parseProposal(source, nextSliceNumber(roundDir, pending));
  try {
    writeFileSync(path.join(roundDir, PROPOSAL_FILE), JSON.stringify(proposal, null, 2) + "\n", { flag: "wx" });
  } catch (err) {
    throw (err as NodeJS.ErrnoException).code === "EEXIST" ? named : err;
  }
  return proposal;
}
