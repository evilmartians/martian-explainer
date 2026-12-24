import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { REVIEWS_DIR } from "../../../engine/git/git.ts";
import { currentTarget } from "./rounds.ts";
import { startReview } from "./startReview.ts";
import { grillTarget, startGrill } from "./grill.ts";

test("a grill is kept under the slug of its name; a name the slug cannot tell from another gets a hash", () => {
  assert.equal(grillTarget({ subject: "Saved filters", name: "XXX-123" }), "grill-xxx-123");
  assert.equal(grillTarget({ subject: "Saved filters" }), "grill-saved-filters");
  const one = grillTarget({ subject: "Добавить фильтры" });
  const other = grillTarget({ subject: "Переделать авторизацию" });
  assert.match(one, /^grill-idea-[0-9a-f]{6}$/);
  assert.notEqual(one, other);
  assert.equal(one, grillTarget({ subject: "добавить, фильтры!" }), "the same words are the same idea");
  assert.notEqual(grillTarget({ subject: "का" }), grillTarget({ subject: "की" }), "marks are part of a word");
  assert.notEqual(grillTarget({ subject: "🚀" }), grillTarget({ subject: "🌙" }), "a name with no word in it is still a name");
  const long = "Let users save the filters of the list of orders and share them";
  assert.match(grillTarget({ subject: long }), /^grill-let-users-save-[a-z-]+-[0-9a-f]{6}$/);
  assert.notEqual(grillTarget({ subject: long }), grillTarget({ subject: `${long} with the team` }));
});

test("--fresh does not delete a review that has the grill's name, and a review does not start in a grill", async () => {
  const projectDir = await mkdtemp(path.join(tmpdir(), "mex-"));
  const round = path.join(projectDir, REVIEWS_DIR, "grill-auth", "01");
  await mkdir(round, { recursive: true });
  await writeFile(path.join(round, "review.json"), JSON.stringify({ subject: "Grill auth", createdAt: "2026-01-01T00:00:00Z" }));
  await assert.rejects(startGrill({ projectDir, subject: "Auth", name: "auth", fresh: true }), /is a review, not a grill/);
  assert.ok(existsSync(path.join(round, "review.json")));

  const grill = await startGrill({ projectDir, subject: "Saved filters" });
  await assert.rejects(startReview({ projectDir, subject: "Saved filters", target: "grill-saved-filters", patch: "", aspectsFile: "", followupFile: "" }), /is a grill, not a review/);
  assert.equal(currentTarget(projectDir), null, "a grill does not become the current target: a review may be open next to it");
  assert.ok(existsSync(path.join(grill.dir, "idea.md")));
  const again = await startGrill({ projectDir, subject: "Saved filters", fresh: true });
  assert.equal(again.reopened, false);

  // A review whose latest round was never finished is still a review.
  await mkdir(path.join(round, "..", "02"));
  await assert.rejects(startGrill({ projectDir, subject: "Auth", name: "auth", fresh: true }), /is a review, not a grill/);
  // A target no round of which can be read is nobody's yet: it is started over.
  await writeFile(path.join(round, "review.json"), "{");
  assert.equal((await startGrill({ projectDir, subject: "Auth", name: "auth" })).reopened, false);
});
