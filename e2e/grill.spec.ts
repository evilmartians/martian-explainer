import { test as base, expect } from "@playwright/test";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AgentEvent, Thread } from "../src/core/types.ts";
import { ROOT, serveFixture, type Served } from "./serve.ts";

// A grill (`/mex:grill`): the page is the list of open questions of fixtures/grill,
// which is a saved grill with one answered question, one skipped and three open.
// No answerer runs here: the test answers as the agent's `mex answer` would.

const test = base.extend<{ grill: Served }>({
  grill: async ({}, use) => {
    const served = await serveFixture(path.join(ROOT, "fixtures/grill"), { keepThreads: true });
    await use(served);
    await served.stop();
  },
});

const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const saved = async (dir: string): Promise<Thread[]> => JSON.parse(await readFile(path.join(dir, "01", "threads.json"), "utf8")).threads;

test("a question is discussed in its chat until the agent notes the answer, which may open another question", async ({ page, grill }) => {
  await page.goto(grill.url);
  await expect(page.getByRole("link", { name: /^Questions/ })).toContainText("2/5");
  await expect(page.getByRole("link", { name: "Code" })).toHaveCount(0);
  await expect(page.locator(".grill-question")).toHaveCount(5);

  const question = page.locator(".grill-question", { hasText: "Do admins see other users' filters?" });
  await question.getByRole("button", { name: "Answer" }).click();
  await question.getByPlaceholder("Your answer, or what you want to discuss first…").fill("No, never.");
  await question.getByRole("button", { name: "Send" }).click();
  await expect(question.locator(".message.user")).toContainText("No, never.");

  const id = (await saved(grill.dir)).find((t) => t.anchor.kind === "grill" && t.anchor.title.startsWith("Do admins"))!.id;
  await post(`${grill.api}threads/${id}/answer`, {
    text: "Noted: admins do not see them.\n\n@answer: Admins never see other users' filters.\n@question: Should support be able to impersonate a user? | It is how they would see a user's filters now.",
  });
  await expect(question.locator(".message.agent")).toHaveText(/Noted: admins do not see them\.\s*$/);
  await expect(question.locator(".grill-question-answer")).toContainText("Admins never see other users' filters.");
  await expect(question).toContainClass("answered");
  await expect(page.locator(".grill-question")).toHaveCount(6);
  await expect(page.locator(".grill-question").last()).toContainText("Should support be able to impersonate a user?");
  await expect(page.getByRole("link", { name: /^Questions/ })).toContainText("3/6");

  // The answer is changed by going on with the chat.
  await question.getByPlaceholder("Reply…").fill("Actually, read-only for admins.");
  await question.getByRole("button", { name: "Send" }).click();
  await post(`${grill.api}threads/${id}/answer`, { text: "Changed.\n\n@answer: Admins see other users' filters read-only." });
  await expect(question.locator(".grill-question-answer")).toContainText("Admins see other users' filters read-only.");

  // A decision that costs a lot says so under the answer, until it changes.
  await post(`${grill.api}threads/${id}/answer`, { text: "Editable, then.\n\n@answer: Admins edit other users' filters.\n@complexity: [high: Needs roles and an audit log; read-only would not.]" });
  await expect(question.locator(".grill-question-answer .grill-complexity")).toHaveText("High complexity. Needs roles and an audit log; read-only would not.");
  await expect(question.locator(".message.agent").last()).toHaveText(/Editable, then\.\s*$/);
  await post(`${grill.api}threads/${id}/answer`, { text: "Names only, then.\n\n@answer: Admins edit the names.\n@complexity: [medium: Needs a second form; read-only would not.]" });
  await expect(question.locator(".grill-question-answer .grill-complexity")).toHaveText("Medium complexity. Needs a second form; read-only would not.");
  await post(`${grill.api}threads/${id}/answer`, { text: "Back to read-only.\n\n@answer: Admins see other users' filters read-only." });
  await expect(question.locator(".grill-question-answer .grill-complexity")).toHaveCount(0);
});

test("a question saved with no decision can be taken up again, and the user can add their own", async ({ page, grill }) => {
  await page.goto(grill.url);
  await expect(page.getByRole("button", { name: "No decision" })).toHaveCount(0);
  const skipped = page.locator(".grill-question.skipped");
  await expect(skipped.locator(".grill-question-status")).toHaveText("no decision");
  await skipped.getByRole("button", { name: "Take up again" }).click();
  await expect(skipped).toHaveCount(0);

  await page.getByRole("button", { name: "Add a question" }).click();
  await page.getByLabel("Your question").fill("Who can rename a filter?");
  await page.getByLabel("More about it").fill("Only its **owner**?");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const mine = page.locator(".grill-question").last();
  await expect(mine.locator("h2")).toHaveText("Who can rename a filter?");
  await expect(mine.locator(".grill-question-description strong")).toHaveText("owner");
});

test("\"Accept recommendation\" takes the recommendation as the answer, and says so in the chat", async ({ page, grill }) => {
  await page.goto(grill.url);
  const admins = page.locator(".grill-question", { hasText: "Do admins see other users' filters?" });
  await expect(admins.locator("li", { hasText: "Recommended" })).toHaveText("No Recommended Nothing to show until sharing exists.");
  await admins.getByRole("button", { name: "Accept recommendation" }).click();
  await expect(admins).toContainClass("answered");
  await expect(admins.locator(".grill-question-answer")).toHaveText("AnswerNo. Nothing to show until sharing exists.");
  await expect(admins.locator(".grill-question-said")).toHaveText("1 message");
  await expect(admins.getByRole("button", { name: "Accept recommendation" })).toHaveCount(0);
  // A question without a recommendation has nothing to agree with.
  await page.getByRole("button", { name: "Add a question" }).click();
  await page.getByLabel("Your question").fill("Who owns this?");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.locator(".grill-question", { hasText: "Who owns this?" }).getByRole("button", { name: "Accept recommendation" })).toHaveCount(0);
});

test("finishing shows every question with its answer to edit, and the agent gets them with the note", async ({ page, grill }) => {
  await page.goto(grill.url);
  await page.getByRole("button", { name: "Finish" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".grill-answers li")).toHaveCount(5);
  await expect(dialog.getByLabel("Are saved filters private or shared with the team?")).toHaveValue(/private to the user/);
  await dialog.getByLabel("Are saved filters private or shared with the team?").fill("Private, with sharing as a follow-up task.");
  await dialog.getByLabel("Is there a limit on saved filters per user?").fill("50 per user.");
  await dialog.getByLabel("What next?").fill("Write a plan first.");
  await dialog.getByRole("button", { name: "Finish" }).click();
  await expect(page.locator(".banner.finished")).toContainText("Grill finished");

  // The fixture has a message of the user without an answer, which is handed out first.
  let event: AgentEvent;
  do event = await (await fetch(`${grill.api}wait?timeout=2000`)).json();
  while (event.type === "comment");
  expect(event).toMatchObject({ type: "finished", note: "Write a plan first." });
  const questions = (event as Extract<AgentEvent, { type: "finished" }>).questions!;
  expect(questions.map((q) => q.status)).toEqual(["answered", "skipped", "answered", "open", "open"]);
  expect(questions[0].answer).toBe("Private, with sharing as a follow-up task.");
  expect(questions[2].answer).toBe("50 per user.");
});

test("\"Find more questions\" asks the agent to look again, and the page shows it until the agent is back", async ({ page, grill }) => {
  await page.goto(grill.url);
  // The fixture's unanswered message is handed out first.
  await fetch(`${grill.api}wait?timeout=2000`);
  const more = page.getByRole("button", { name: "Find more questions" });
  await more.click();
  await expect(page.getByRole("status")).toContainText("The agent is looking for more questions.");
  await expect(more).toBeDisabled();

  const event: AgentEvent = await (await fetch(`${grill.api}wait?timeout=2000`)).json();
  expect(event.type).toBe("more");
  expect((event as Extract<AgentEvent, { type: "more" }>).questions).toHaveLength(5);
  await post(`${grill.api}grill/questions`, { title: "What about filters on archived orders?", by: "agent" });
  await expect(page.locator(".grill-question")).toHaveCount(6);
  // The agent's next `mex wait` says it is done looking.
  await fetch(`${grill.api}wait?timeout=100`);
  await expect(more).toBeEnabled();
  await expect(page.getByRole("status")).toHaveCount(0);
});

test("an answer can make another question irrelevant: it is labelled, says why and moves to the end", async ({ page, grill }) => {
  await page.goto(grill.url);
  const threads = await saved(grill.dir);
  const id = (title: string) => threads.find((t) => t.anchor.kind === "grill" && t.anchor.title.startsWith(title))!.id;
  // The options of a question are a list.
  await expect(page.locator(".grill-question").first().locator(".grill-question-description li")).toHaveText([/^Private only/, /^Private, with an opt-in "share with team"/]);
  // A costly option says so under its text, and why.
  await expect(page.locator(".grill-question").first().locator(".grill-complexity")).toHaveText(["Requires only a user_id column. No ACL is needed.", "High complexity. Requires a filter_shares table and permission checks on every read."]);

  await post(`${grill.api}threads/${id("Do we migrate")}/answer`, { text: `No migration.\n\n@answer: No\n@irrelevant ${id("Is there a limit")}: nothing is migrated, so the lists stay short.` });
  const moot = page.locator(".grill-question").last();
  await expect(moot.locator("h2")).toHaveText("Is there a limit on saved filters per user?");
  await expect(moot.locator(".grill-question-number")).toHaveText("3");
  await expect(moot.locator(".grill-question-status")).toHaveText("no longer relevant");
  await expect(moot.locator(".grill-question-moot")).toHaveText("nothing is migrated, so the lists stay short. After the answer to “Do we migrate the filters people keep in bookmarks?”.");
  await expect(page.getByRole("link", { name: /^Questions/ })).toContainText("4/5");

  // The same answer left a note on a question it bears on.
  await post(`${grill.api}threads/${id("Do we migrate")}/answer`, { text: `Also.\n\n@note ${id("Do admins")}: Admins need no view of \`bookmarked\` filters.` });
  const noted = page.locator(".grill-question", { hasText: "Do admins see other users' filters?" }).locator(".grill-question-context li");
  await expect(noted).toHaveText("Admins need no view of bookmarked filters. From the answer to “Do we migrate the filters people keep in bookmarks?”.");
  await expect(noted.locator("code")).toHaveText("bookmarked");

  await moot.getByRole("button", { name: "Take up again" }).click();
  await expect(page.locator(".grill-question").nth(2).locator("h2")).toHaveText("Is there a limit on saved filters per user?");
  await expect(page.locator(".grill-question-moot")).toHaveCount(0);
});

test("with the reply box of one chat focused, one click opens the chat of a question below it", async ({ page, grill }) => {
  // The whole list fits the window, so nothing scrolls to make up for a block that changes its height.
  await page.setViewportSize({ width: 1400, height: 1700 });
  await page.goto(grill.url);
  await page.locator(".grill-question").nth(3).getByRole("button", { name: "Answer" }).click();
  await expect(page.locator(".grill-question").nth(3).locator("textarea")).toBeFocused();
  // A real click: the press takes the focus from the box above before the release.
  const below = page.locator(".grill-question").nth(4).getByRole("button", { name: "Answer" });
  const box = (await below.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator(".grill-question").nth(4).locator(".grill-question-chat")).toBeVisible();
});

test("a question the user adds gets an explanation, options and a recommendation from the agent", async ({ page }) => {
  const grill = await serveFixture(path.join(ROOT, "fixtures/grill"), { agent: true, project: true });
  const [broken, hold] = ["broken", "hold"].map((name) => path.join(grill.dir, "../../..", name));
  try {
    await writeFile(broken, "");
    await page.goto(grill.url);
    await page.getByRole("button", { name: "Add a question" }).click();
    await page.getByLabel("Your question").fill("Who can rename a filter?");
    await page.getByLabel("More about it").fill("Think of the support team.");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const mine = page.locator(".grill-question", { hasText: "Who can rename a filter?" });
    await expect(mine.locator(".answer-failed")).toContainText(/Not explained: .*Not logged in/);

    await writeFile(hold, "");
    await rm(broken);
    await mine.getByRole("button", { name: "Retry" }).click();
    await expect(mine.getByRole("status")).toHaveText("Agent is writing an explanation and options…");
    await rm(hold);
    await expect(mine.locator(".grill-question-description")).toContainText("Think of the support team.");
    await expect(mine.locator(".grill-question-description li")).toHaveText([/^Only its owner\s+Recommended/, /^Admins too High complexity/]);
    await expect(mine.getByRole("status")).toHaveCount(0);
    await mine.getByRole("button", { name: "Accept recommendation" }).click();
    await expect(mine.locator(".grill-question-answer")).toContainText("Only its owner. Follows who can delete it.");
  } finally {
    await grill.stop();
  }
});
