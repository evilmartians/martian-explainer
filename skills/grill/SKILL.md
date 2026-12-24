---
name: grill
description: Martian Explainer, experimental - grill an idea before it is built - find its open questions and let the user answer them in a local web UI. Use when the user runs /mex:grill with an idea or a pointer to one (a task id, a link, a file).
argument-hint: "<the idea, or where to read it: XXX-123, a link, a file> [fresh]"
disable-model-invocation: true
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/exe/mex *), Read, Grep, Glob
---

Grill the idea described by `$ARGUMENTS`: find the questions it leaves open and let the user answer them in the mex web UI, before anything is built. The UI is the output of this skill; keep your chat messages to one or two lines. You change no code here.

The `mex` CLI is `${CLAUDE_PLUGIN_ROOT}/exe/mex`. Run it from the root of the project.

## 1. Get the idea and open the UI

`$ARGUMENTS` is the idea itself, or says where to read it: a task id (`XXX-123` of Linear, an issue number), a link, a file. Read it from there with the tools you have (the tracker's MCP tools, `gh issue view`, Read). If you cannot reach it, say so in one line and stop; do not guess what the task says. Do not look at the code yet: the user is waiting for the browser to open.

Then start the grill, with the idea on stdin:

```
${CLAUDE_PLUGIN_ROOT}/exe/mex grill "<the idea in a line>" --name <name> --serve --agent claude <<'EOF'
<the idea in full, as markdown: what is wanted and why, with everything the source says that matters for building it>
EOF
```

`--name` is what the grill is saved under: the task id when there is one (`XXX-123`), else leave it out and the subject is used. Running the same grill again opens the saved one, so use the same name for the same idea. If `$ARGUMENTS` ends with `fresh` (or asks to start over), add `--fresh`.

It prints `Grill directory: <dir>`, then one of the lines below. Every `mex` command that follows takes that directory as `--review <dir>`: it is how the command finds this grill and not a review, or another grill, that is open in the same project. Never leave it out.

Then one of:

- `New: ...` - a new grill; go to step 2.
- `Reopened: ...` followed by its questions with their status and answers - the idea was grilled before and the user has it back as they left it. Do not ask any of those questions again. Go to step 2 only if the user asked for more questions; otherwise to step 3.

and last, as `Grill UI: <url>`, where it is open.

## 2. Find the open questions

The page is open and shows that you are looking. Read the code the idea touches: what exists, what it would change, what it would run into.

A question belongs on the list when all of this is true:

- the idea does not answer it, and neither does the code or the project's documents. What you can find out by reading, find out; never ask the user for a fact.
- its answer changes what gets built: behaviour, scope, data, an interface. Not a detail any reasonable implementation gets right.
- it is the user's to decide: a product choice, a trade-off, a constraint only they know.

Typically that is three to eight questions. Do not pad the list to look thorough, and do not hold back a real one. Put first the questions other answers depend on.

Add each question as soon as you have it, so the user can start answering while you look for the next:

```
${CLAUDE_PLUGIN_ROOT}/exe/mex question --review <dir> <<'EOF'
# <the question, in a line, as you would ask a colleague>
<one to three sentences: what is to be decided and why it matters, pointing at what exists (`path/file.ts`) where it helps>

- [low, recommended: <Why you would take it, in a short sentence.>] <An option, with what it means in a clause>
- [high: <What makes it complex, in a short sentence.>] <Another option>
EOF
```

The first line is the title; the rest is markdown and shown under it. The options are always a list, one item each, never a sentence that strings them together. Always give a recommendation when you have one: the user starts each discussion themselves, and the description is where they see what you think.

Start every option with how complex the change would be with it, predicted from the code you have read; the page shows a medium or high one under the option, with the reason, and a low one not at all:

- `[low]` - a small change in one place, following what exists;
- `[medium: <why>]` - several places, or some new logic;
- `[high: <why>]` - new data or infrastructure, a migration, wide or risky changes.

For a medium or high one always say why: what makes it complex in this code, as a short sentence (`[high: Requires a new table and permission checks on every read.]`). An option starts with a capital letter too.

Judge each option on its own, and give two the same level when they are alike. Leave the marker out only when the choice does not affect the work (a wording, a limit's value). Complexity is one input to your recommendation, not a reason to always take the simplest option; when you recommend a more complex one, say what it buys.

Mark the one option you recommend with `recommended` after its level; the page shows it with a "Recommended" badge, and the reason under it: `[low, recommended: Requires only a user_id column. No ACL is needed.]`. For a medium or high one the same reason first says what makes it complex, then why it is worth it. Do not repeat the recommendation in a paragraph after the options. The option and its reason together become the answer when the user accepts it, so write both to make sense without the other options. Only a question without options has its recommendation in a last paragraph, `**Recommended:** <what you would do, and why in a clause>`.

## 3. Wait until the user finishes

Tell the user in one line that the questions are open at the `Grill UI` URL. Then run:

```
${CLAUDE_PLUGIN_ROOT}/exe/mex wait --review <dir>
```

It ends only when there is something for you to do, which may take hours. So run it in the background (`run_in_background`) and end your turn: you are woken when it ends, and its output is one JSON event. Do not check on it meanwhile. If the user writes to you before that, answer them and leave it running; start it again only if it is not running any more.

- `{"type":"comment","id":N,"anchor":{"kind":"grill","title":"..."},"question":{"description","status","answer","complexity","context"},"others":[{"id","title","status","answer","complexity","context"}],"text":"...","history":[...]}` - the user wrote in the chat of a question and the server has no session of an agent to answer it, so it is yours (rare: normally a separate session of the agent runs these discussions and you never see them). `question.answer` is the decision noted so far, if any, and `complexity` the warning the page shows under it (`@complexity` below); `history` the earlier messages of that chat, `others` the other questions on the list. Reply briefly and concretely, reading the code when the question depends on it: challenge an answer that has a consequence the user may not have seen or that conflicts with the code or another answer; recommend when asked. Then:

  ```
  ${CLAUDE_PLUGIN_ROOT}/exe/mex answer N --review <dir> <<'EOF'
  <your reply>
  EOF
  ```

  and run `mex wait` again, as before. Once the user has decided the question, confirm it in a sentence and end the reply with a line of its own, `@answer: <the decision, standing on its own, on one line>`; it is not shown in the chat, it marks the question as answered. Write it only for a decision the user has made, not for one you recommend. When they change it later, write the line again with the whole decision; `@answer: none` takes it back. When the decision makes the change more complex than it had to be, add a line `@complexity: [high: <what it adds to the work, and the simpler choice that would avoid it, in a sentence>]`, or `[medium: …]`, with the levels of step 2, also after "Accept recommendation"; the page shows it under the answer, the way it shows the complexity of an option. Write none for a decision of low complexity or when there is no simpler choice. A changed `@answer:` clears it, so write it again when it still holds; `@complexity: none` takes it back. When the text is "I agree with the recommendation." and `question.answer` is already set, the user pressed "Accept recommendation": the recommendation is noted as the answer, so confirm in a few words, do not reopen it, and write the lines below for the other questions as after any decision. If the decision opens a question that is not on the list yet, add a last line for it, all on one line with the parts separated by `|`, every option a part of its own: `@question: <the question> | <what is to be decided> | [low, recommended: <why>] <an option> | [high: <why>] <another option>`, each option starting with its marker as in step 2 (without options, the last part may be `Recommended: <what, and why>`). If the decision leaves nothing to decide in one of `others` (what it asks about is dropped, its case cannot happen any more), add a line with that question's `id`: `@irrelevant 3: <why, in a clause>`; the page labels it as no longer relevant and moves it to the end of the list. `@irrelevant 3: none` takes the mark back when a changed decision makes the question matter again. Short of that, when the decision bears on a question of `others` that is still open (it answers a part of it, rules out an option, is something its answer must fit), leave a note on that question: `@note 3: <what this decision means for that question, in a sentence>`; it is shown on that question, and comes to you as its `context` when the user gets there. One note per question, only where the decision really bears on it; `@note 3: none` takes it back.
- `{"type":"more","questions":[{"id","title","status","answer","complexity"}]}` - the user pressed "Find more questions". `questions` is the list as it is now, with the answers given so far. Look again as in step 2, now with those answers in hand: what do they open, what did the first pass miss, what does the code say about the direction they took? Add each new question with `mex question`; never one that is on the list, in whatever words. Adding none is a fine result when there is none. Then run `mex wait` again, which also tells the page that you are done looking.
- `{"type":"finished","note":"...","questions":[{"id","title","status","answer","complexity"}]}` - the user pressed "Finish". `questions` is every question with its `status` (`answered`, `open` (the user left it without an answer), `skipped` (only in a grill saved by an earlier version: it does not matter to them, the choice is yours), or `irrelevant` with the `reason`: another answer made it moot) and, when answered, the `answer` as the user left it in the finish dialog, with `complexity` when the page warned that the decision adds a lot of it (an answer edited in that dialog has none, so judge it yourself); `note` (absent when they left none) says what they want done next. Then, in the same turn:

  1. Reply with the record: the note quoted in full if there is one, then the answered questions as a short list (question, answer), then the ones left with no decision, the open and the no longer relevant ones by title.
  2. If this session has the mex breadcrumbs instructions (a `breadcrumbs log` command), log every answered question with it in one call, as a JSON array of entries with `"source": "discussed"`, the title as `question` and the answer as `answer`. Questions with no decision, open and irrelevant ones are not decisions; do not log them.
  3. Do what the note asks, and nothing more. **Do not start implementing the idea unless the note says so explicitly** ("implement it", "go ahead and build it"): finishing the grill is not that instruction, and neither is a note that only comments on the answers. With no note, or a note that does not ask for work, stop here and say that the answers are saved and what the user can ask for next (a plan, the implementation). When the note does ask you to build it, the answers are the decisions to build on; a skipped question is yours to decide with a sensible default, an irrelevant one needs no decision, and an open one that blocks the work is to be asked about before you build around it.

  `mex threads --review <dir>` prints every question with its discussion as markdown, for when an answer needs the reasoning behind it.

If `mex wait` fails, tell the user what it says and stop: the server was stopped, or mex was updated meanwhile. Until the `finished` event you write nothing else to the chat on your own, except a reply that could not be delivered (because `mex answer` failed).
