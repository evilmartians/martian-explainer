import { renameSync, writeFileSync } from "node:fs";

/** Writes a file whole: a process that is killed here leaves the old one or the new one, never a part. */
export function saveWhole(file: string, text: string) {
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

export const saveJson = (file: string, value: unknown) => saveWhole(file, JSON.stringify(value, null, 2) + "\n");
