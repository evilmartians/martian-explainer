import { test } from "node:test";
import assert from "node:assert/strict";
import type { Thread } from "../core/types.ts";
import { changeItem, draftNote } from "./finalNote.ts";

const heading = "Changes asked for in the conversations:";

test("a change is a line of the note with where it was asked for", () => {
  const thread: Thread = { id: 3, anchor: { kind: "line", file: "src/a.ts", side: "new", line: 12 }, messages: [] };
  assert.equal(changeItem("02", thread, { id: 1, text: "Rename `foo` to `bar`." }), "- Rename `foo` to `bar`. (src/a.ts:12, thread 02/3)");
});

test("the changes asked for start the note, and later ones join the list", () => {
  const drafted = new Map<string, string>();
  let note = draftNote("", new Map([["01/1", "- one"]]), drafted);
  assert.equal(note, `${heading}\n\n- one\n`);
  note = draftNote(note, new Map([["01/1", "- one"], ["01/2", "- two"]]), drafted);
  assert.equal(note, `${heading}\n\n- one\n- two\n`);
});

test("what the reviewer wrote stays: changes go after it, and a removed line does not come back", () => {
  const drafted = new Map<string, string>();
  let note = draftNote("Looks good overall.", new Map([["01/1", "- one"]]), drafted);
  assert.equal(note, "Looks good overall.\n\n- one\n");
  note = draftNote("Looks good overall.", new Map([["01/1", "- one"], ["01/2", "- two"]]), drafted);
  assert.equal(note, "Looks good overall.\n\n- two\n");
});

test("a reworded change replaces its line, a change taken back loses it", () => {
  const drafted = new Map<string, string>();
  let note = draftNote("", new Map([["01/1", "- one"], ["01/2", "- two"]]), drafted);
  note = draftNote(note, new Map([["01/1", "- one, and more"], ["01/2", "- two"]]), drafted);
  assert.equal(note, `${heading}\n\n- one, and more\n- two\n`);
  note = draftNote(note, new Map([["01/2", "- two"]]), drafted);
  assert.equal(note, `${heading}\n\n- two\n`);
  assert.equal(draftNote(note, new Map(), drafted), "");
});

test("a line the reviewer edited is left alone when its change is reworded: the new wording is added", () => {
  const drafted = new Map<string, string>();
  draftNote("", new Map([["01/1", "- one"]]), drafted);
  const note = draftNote(`${heading}\n\n- one, my way\n`, new Map([["01/1", "- one, and more"]]), drafted);
  assert.equal(note, `${heading}\n\n- one, my way\n- one, and more\n`);
});
