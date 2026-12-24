import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadReview } from "../hosts/local/store/rounds.ts";
import { readThreadsFile } from "../hosts/local/store/threads.ts";
import { apiUrl, pagesUrl, splitReviewUrl } from "./urls.ts";

test("an address says which review it is of, whatever its name", () => {
  for (const name of ["pr-12", "a b", "100%", "ü/x"]) {
    assert.deepEqual(splitReviewUrl("/reviews/", `${pagesUrl(name)}/aspects/01`), { review: name, rest: "/aspects/01" });
    assert.deepEqual(splitReviewUrl("/api/reviews/", `${apiUrl(name)}/threads`), { review: name, rest: "/threads" });
  }
  assert.deepEqual(splitReviewUrl("/reviews/", "/reviews/x"), { review: "x", rest: "/" });
  for (const other of ["/", "/reviews/", "/api/server", "/reviews/%zz/"]) assert.equal(splitReviewUrl("/reviews/", other), null);
});

test("the links and the media of a review are under its own address, in comments too", async () => {
  const dir = path.join(await mkdtemp(path.join(tmpdir(), "mex-")), "pr-12");
  const round = path.join(dir, "01");
  await mkdir(path.join(round, "aspects"), { recursive: true });
  await writeFile(path.join(round, "review.json"), JSON.stringify({ subject: "s", createdAt: "" }));
  await writeFile(path.join(round, "aspects", "01-a.md"), "# Q\n\n[more](#part) ![shot](media/a.png)\n\n---\n\n## Part\n");
  const message = { id: 2, author: "user", text: "![shot](media/a.png)", html: "", createdAt: "" };
  await writeFile(path.join(round, "threads.json"), JSON.stringify({ nextId: 3, threads: [{ id: 1, anchor: { kind: "file", file: "a" }, messages: [message] }] }));
  const { summaryHtml } = (await loadReview(dir, "01")).aspects[0];
  assert.match(summaryHtml, /href="\/reviews\/pr-12\/aspects\/01-a#part"/);
  assert.match(summaryHtml, /src="\/api\/reviews\/pr-12\/media\/01\/a\.png"/);
  assert.match(readThreadsFile(round).threads[0].messages[0].html, /src="\/api\/reviews\/pr-12\/media\/01\/a\.png"/);
});
