import { renameSync, writeFileSync } from "node:fs";

/** Writes a file whole: a process that is killed here leaves the old one or the new one, never a part. */
export function saveWhole(file: string, text: string) {
  // `current` is written by the server of every review, maybe at the same moment.
  const part = `${file}.${process.pid}.tmp`;
  writeFileSync(part, text);
  renameSync(part, file);
}

export const saveJson = (file: string, value: unknown) => saveWhole(file, JSON.stringify(value, null, 2) + "\n");
