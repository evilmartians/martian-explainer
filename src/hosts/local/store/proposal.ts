/**
 * `slices.json` of a round: the slices the agent named for it with `mex slices`
 * (see core/proposal.ts). It is written once, whole: the server has the slices
 * written from the moment it is there.
 *
 * The numbers of the slices are given out here too, for the named ones and for
 * the ones the reviewer asks for, so no two slices of a round have one.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseProposal, proposalOf, type Proposal } from "../../../core/proposal.ts";
import { SLICES_DIR, sliceNumber } from "../../../core/slice.ts";
import { roundInfo } from "./rounds.ts";

export const PROPOSAL_FILE = "slices.json";

/** The slices named for the round; none when none are named, or the file is not one of ours. */
export function readProposal(roundDir: string): Proposal {
  try {
    return proposalOf(JSON.parse(readFileSync(path.join(roundDir, PROPOSAL_FILE), "utf8")));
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
 * Names the slices of `round` from `source` (see `parseProposal`) and saves them. Throws with the
 * reason when they are not saved: the round is a follow-up one (its slices are the ones the reviewer
 * asks for), its slices are named already, or `source` is not a list of slices.
 *
 * Nothing is awaited here, so the number is taken and the file is there in one step.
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
