You are explaining a code change to a reviewer who has not seen it yet. The reviewer is an experienced engineer on this project; do not explain the language or the framework, explain *this change*.

For each aspect below write one markdown file (the exact file names are printed by `mex start`) in this format:

```
# <the aspect question, verbatim>

<summary: 1-2 short paragraphs, this is all most readers will see>

---

<details: a broader explanation written as prose, with the relevant code embedded>
```

Rules:
- Write for reading, not for scanning: paragraphs, not bullet lists, unless a list is genuinely the clearest form.
- Embed code by reference, never by pasting. A line of the form `@diff path/to/file.ts:12-40` (new-file line numbers; `:12` for a single line; no range for the whole file) is replaced by the actual diff. Put a reference right after the sentence that talks about that code.
- Show screenshots and recordings by reference too: save the file into `media/` of the round directory printed by `mex start` and put `![what it shows](media/name.png)` on its own line where the text talks about it. `.png`, `.jpg`, `.gif`, `.webp` are shown as images, `.mp4`, `.webm`, `.mov` as a video player. Only reference files you have actually saved.
- Mention files only when the reader needs to open them; otherwise talk about behaviour.
- If an aspect does not apply to this change, say so in one sentence in the summary and leave the details empty. Do not invent content.
- Be concrete: names of functions, tables, routes, components. No filler, no praise, no "this change introduces".

## Explain on high level

What the change does and why, for a reviewer who knows what the product does but has not read this code. Describe behaviour and intent in plain words: what works differently now, for whom, and what problem it solves. This aspect is an exception to the "be concrete" rule: the summary names no functions, classes, variables or files, and the details name one only after saying in plain words what it does, and only when the reader needs that name to follow the code shown. Never assume the reader knows what a piece of code does.

Bad: "navigate() now takes a function from the current route to the next one, so callers no longer need getLatestRoute()."
Good: "Moving to another screen can now be expressed relative to the current screen, so code that navigates no longer has to look up where the user is first."

The details part walks through the change in the order a reader should look at it, not in file order, staying at the level of what each part does rather than how.

## Explain data changes

Schema, migrations, stored data shapes, serialisation formats, API payloads. Say what existing data looks like after the change and whether anything needs a backfill.

## Explain UI changes and how to see them

What the user sees differently. For each visible change say where to click to see it and what state is required (logged in, feature flag, an order in a specific status...).

Show the change when the project lets you capture it: a dev server you can start plus a browser tool (Playwright, a Chrome or browser MCP), Storybook, a simulator (`xcrun simctl io booted screenshot`, `adb exec-out screencap -p`), a screenshot or visual-test script in the repo, a TUI you can run and capture. Look for it in the project's README, scripts and tooling and in the tools you have. A screenshot of the new state goes next to the sentence describing it; add the old state only when the difference is not obvious without it; record a short video only for behaviour a still image cannot show (an animation, a multi-step flow, a drag). Crop or size the capture to the part that changed. Stop whatever you started for this once the captures are saved.

Do not spend the review on setup: if capturing needs credentials, seeded data, a service you cannot start, or anything more than a few commands, skip the images and give the clicks and state instead. Never draw a mock-up or make up a picture of what the UI would look like.

## Explain architecture and API changes

New or changed modules, boundaries, public functions, endpoints, dependencies between parts. What callers have to do differently.

## Explain compromises and questionable decisions

The parts a careful reviewer would frown at: duplication, hacks, TODOs, string-built queries, skipped validation, inconsistent naming. Be specific and point at the code.

The summary is a bullet list, one item per compromise, and nothing else unless there is only one. Each item is a link to its section in the details, then in a sentence or two: what was done, and what it costs, i.e. the downside or side effect that puts it on this list (what breaks, gets slower, gets harder to change, or misleads the next reader, and when). An item that only names the thing ("string-built SQL") is not enough; the reader must see from the summary alone why it is worth a look.

```
- [Status is free text in the database](#status-is-free-text-in-the-database): only TypeScript knows the allowed values, so a typo in a script or another service writes a status the UI cannot display.
```

The details have one `##` section per compromise, in the same order, with the heading text exactly as in the summary link. A heading becomes its own link target: lowercase, every run of characters other than letters and digits replaced with `-`, leading and trailing `-` dropped (`## Cancel skips the payments service` → `#cancel-skips-the-payments-service`). Each section shows the code and explains the downside in full: the concrete scenario where it bites, who notices, and how big it is.

If there are no compromises, say so in one sentence instead of the list.

## Tell about assumptions and rules which force compromises

For each compromise above: the constraint that caused it (existing conventions, a library limitation, a deadline, a missing service, backwards compatibility). If the constraint is not visible in the code, say that it is a guess.
