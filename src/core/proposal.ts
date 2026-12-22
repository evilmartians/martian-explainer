// The slices the agent names for a round with `mex slices` (see slice.ts).

import { isSliceId, oneLine, sliceId } from "./slice.ts";

export interface ProposedSlice {
  id: string;
  title: string;
  /** What the slice is to explain, in a line: the question its writer gets. */
  question: string;
}

export interface Proposal {
  slices: ProposedSlice[];
}

/** The slices of what was saved; none when it is not one of ours. */
export function proposalOf(saved: unknown): Proposal {
  const slices = (saved as Partial<Proposal> | null)?.slices;
  return { slices: Array.isArray(slices) ? slices.filter((s) => isSliceId(s?.id) && typeof s.title === "string" && typeof s.question === "string") : [] };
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
