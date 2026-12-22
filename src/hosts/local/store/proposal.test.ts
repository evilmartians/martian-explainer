import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PROPOSAL_FILE, nameSlices, nextSliceNumber, readProposal } from "./proposal.ts";
import { parseProposal } from "../../../core/proposal.ts";

test("mex slices takes a title and what to explain for each of at least two slices", () => {
  assert.deepEqual(parseProposal("# The API\nHow orders are cancelled\non the server.\n\n# The UI\n\nThe cancel button.\n", 3).slices, [
    { id: "s03-the-api", title: "The API", question: "How orders are cancelled on the server." },
    { id: "s04-the-ui", title: "The UI", question: "The cancel button." },
  ]);
  assert.throws(() => parseProposal("# Only one\nIt.\n"), /at least two/);
  assert.throws(() => parseProposal("# A\n# B\nIt.\n"), /"A" has no line/);
  assert.throws(() => parseProposal("The API\n# B\nIt.\n"), /first line/);
});

function review(kind = "full") {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mex-proposal-"));
  mkdirSync(path.join(dir, "01", "slices"), { recursive: true });
  writeFileSync(path.join(dir, "01", "review.json"), JSON.stringify({ subject: "A change", createdAt: "2026-01-01T00:00:00Z", kind }));
  return dir;
}
const SOURCE = "# The API\nThe server.\n# The UI\nThe button.\n";

test("named slices are numbered after the written ones and the ones being written", () => {
  const dir = review();
  writeFileSync(path.join(dir, "01", "slices", "s01-how.md"), "# How\n");
  assert.equal(nextSliceNumber(path.join(dir, "01"), ["s02-why"]), 3);
  assert.deepEqual(nameSlices(dir, "01", SOURCE, ["s02-why"]).slices.map((s) => s.id), ["s03-the-api", "s04-the-ui"]);
  assert.deepEqual(readProposal(path.join(dir, "01")).slices.map((s) => s.title), ["The API", "The UI"]);
  // The next one the reviewer asks for comes after them.
  assert.equal(nextSliceNumber(path.join(dir, "01")), 5);
});

test("the slices of a round are named once, also when the file is damaged, and not in a follow-up round", () => {
  const dir = review();
  assert.throws(() => nameSlices(dir, "01", "# Only one\nIt.\n"), /at least two/);
  nameSlices(dir, "01", SOURCE);
  assert.throws(() => nameSlices(dir, "01", SOURCE), /named already/);
  const damaged = review();
  writeFileSync(path.join(damaged, "01", PROPOSAL_FILE), "{");
  assert.deepEqual(readProposal(path.join(damaged, "01")).slices, []);
  assert.throws(() => nameSlices(damaged, "01", SOURCE), /named already/);
  assert.throws(() => nameSlices(review("incremental"), "01", SOURCE), /follow-up round/);
});
