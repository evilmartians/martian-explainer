// The draft of the final review note: the "Finish review" dialog starts it
// with the changes the reviewer asked for in the conversations (`Thread.changes`).

import type { RequestedChange, Thread } from "../core/types.ts";
import { describeAnchor } from "../core/anchor.ts";

const HEADING = "Changes asked for in the conversations:";

/** A change a thread asks for as a line of the note, with where it was asked for. */
export function changeItem(round: string, thread: Thread, change: RequestedChange): string {
  return `- ${change.text} (${describeAnchor(thread.anchor)}, thread ${round}/${thread.id})`;
}

/**
 * Brings the note up to date with `items`, the changes asked for now, each
 * under a key of its own: a new one is added as a line, one that was reworded or taken back
 * has its line replaced or removed. `drafted` holds the lines put into the
 * note so far and is updated. What the reviewer wrote is theirs: a line they
 * edited is left as it is and a line they removed does not come back, unless
 * its thread asks for something else since.
 */
export function draftNote(note: string, items: Map<string, string>, drafted: Map<string, string>): string {
  const lines = note.split("\n");
  const added: string[] = [];
  for (const [key, old] of drafted) {
    const now = items.get(key);
    if (now === old) continue;
    const at = lines.indexOf(old);
    if (at >= 0) lines.splice(at, 1, ...(now ? [now] : []));
    else if (now) added.push(now);
    if (now) drafted.set(key, now);
    else drafted.delete(key);
  }
  for (const [key, item] of items) {
    if (drafted.has(key)) continue;
    drafted.set(key, item);
    added.push(item);
  }
  let text = lines.join("\n");
  // Every change was taken back: the heading alone says nothing.
  if (text.trim() === HEADING) text = "";
  if (added.length === 0) return text;
  const body = text.trimEnd();
  if (!body) return `${HEADING}\n\n${added.join("\n")}\n`;
  const list = body.split("\n").at(-1)!.startsWith("- ");
  return `${body}${list ? "\n" : "\n\n"}${added.join("\n")}\n`;
}
