# Plan: the server of local mex

The first part of the [order of work](SERVICE.md#order-of-work): the server of a review becomes the only writer of its files, and can be stopped, replaced or killed without losing anything. What it should become is in [ARCHITECTURE.md](ARCHITECTURE.md#local-mex); this is how to get there from today's code.

**Status:** done, all seven steps. Where the result differs from the first version of this plan, the text below says what was built.

**Changed after the review of the branch:** the plan was one server for all reviews of a project, and it was built that way first. Now every review and every grill has a server of its own. The goal is to prepare for the app, and what the app reuses is the same either way: reviews in the addresses, live updates, `OpenReview`. Nobody needs the local reviews in one place, so sharing a server only added work (closing unused reviews, one environment for all) and let a crash or an update interrupt every review.

**Done when:**

- Two reviews and a grill in one project are open at the same time, and finishing, stopping or killing one leaves the others alone.
- Killing the server at any moment loses no comment, no question for a slice and no final note; the next `mex` command brings everything back at the same address.
- No `mex` command writes a file of a review itself.
- `mex start` from another build replaces the review's server, and the old session is told to restart.

**Not in this part** (done after it, see the order of work): splitting `src/core` from the disk and git, the `Host` interface, one job runner with "Retry" for answers, `mex wait` without polling, names on comments. Files stay in `src/server` and `src/cli` until the engine is split out.

This changes the proposed order in one point: `core` is separated from the disk after the server, not before. The server decides who writes what, and splitting first would mean cutting the same functions twice.

## What in today's code shapes the plan

| Today | Why it matters |
| --- | --- |
| `startServer` (`src/server/index.ts`) is one closure over one review: comments, answerer, explainer, timers, routes | It has to become an object, so that a process can hold several, as the app's will |
| "Finished" is only in memory (`Comments.finished`, `finish`); `threads.json` has just the note | The server used to end with the review. Now it goes on, and a restart would reopen a finished review and lose the event for the agent |
| Questions asked with "+" are only in memory (`Explainer.jobs`) until their slice is written | A restart loses them. Named slices are safe: they are in `slices.json` |
| Which agent runs the review, its process, and the models from `MEX_ANSWER_MODEL` and `MEX_EXPLAIN_MODEL` belong to the server process | They belong to the review, and a server that is started again needs them |
| `finish()` stops the answerer and explainer for good | A review that is opened again needs new ones |
| `mex aspect` and `mex wait` without `--review` use the last started review (`.mex/reviews/current`) | With two reviews open, the first session would save its aspects into the second review. It can happen today too |
| Pages use absolute addresses: `/api/...`, `/code`, `MEDIA_URL`, the file links from `slicePages.ts` | All of them need the review in front |
| `evals/container/run.sh` ends when the server goes away | The server no longer goes away at the finish |
| Every open page holds a connection for live updates (`EventSource`), and browsers allow about six connections to one address over plain HTTP | With six pages of a review open, every tab stops responding |
| Aspects and comments become HTML with nothing sanitized | A script in a review could reach the review and the project's files |

## Files and addresses

All in the review's folder, `.mex/reviews/<review>/`, which git already ignores:

| File | Holds |
| --- | --- |
| `server.json` | `port`, `host`, `pid`, `url`, `build`. Kept after the server stops, so the next one takes the same port; `stopped` tells one that was stopped, or had nothing to do, from one that died |
| `server.log` | The errors of the server that runs in the background |
| `server.lock` | Held while a server is being started or replaced |
| `state.json` | The agent and its process, the models, whether the review is finished and whether the agent has taken it, questions waiting for a slice, a grill's "Find more questions" |

`threads.json`, `viewed.json`, the rounds and `current` stay as they are, so existing reviews still open.

| Address | What |
| --- | --- |
| `/reviews/<review>/…` | The pages of a review: today's paths behind a prefix, `?round=` included |
| `/api/reviews/<review>/…` | Today's routes behind a prefix, with their names unchanged for now |
| `POST /api/reviews`, `POST /api/grills` | Start a round, start a grill; refused when it is not this server's |
| `GET /api/server`, `POST /api/server/stop` | Build, the review's folder and whether it is finished; stop |
| `/api/reviews/<review>/updates` | Live updates, over a WebSocket from step 5 on |
| `/` | Goes to the review |

## Steps

Each step is one branch that leaves mex working. Steps 1 to 4 can be released one by one; 5 to 7 go out together.

### 1. Sanitize HTML

- In `src/core/aspect.ts`, for aspects, slices, comments and grills alike: raw HTML in Markdown is shown as text, except `<br>`; links keep only `http`, `https`, `mailto`, `#` and relative addresses, images only `http`, `https` and relative ones. No new dependency: the HTML that mex adds itself comes from our own renderers and is not affected.
- The server refuses a `POST` that the browser marks as coming from another site (`Sec-Fetch-Site` is present and is neither `same-origin` nor `none`). Comparing `Origin` with `Host` would break forwarded ports in dev containers.

**Tests:** scripts, event attributes and `javascript:` links in each kind of text; item lists, likelihood marks, tables, diagrams and media unchanged; a cross-site `POST` gets 403 and the CLI's still works.

### 2. A review becomes an object

- Move everything `startServer` keeps for one review into a class `OpenReview` (`src/server/openReview.ts`): `TargetState`, comments by round, the answerer, the explainer, `AgentWatch`, the timers, the updates and the routes.
- It gets `handle(req, res, path)`, `close()`, which also ends its file watches and timers, and `inUse()`, which says why the server must stay.
- `startServer` keeps the port, the static files and signals, and holds one `OpenReview`.

No behaviour changes. **Tests:** all existing ones pass untouched; new: two `OpenReview`s in one process do not see each other's comments, and a closed one leaves no timer or watch.

### 3. Nothing important only in memory

- Add `state.json`, written whole through a temporary file and a rename.
- `mex wait` on a finished review returns the `finished` event every time, so an agent that was cut off can ask again.
- Questions asked with "+" are saved before writing starts and removed when the slice is saved. After a restart they are written again, like the named ones.
- Opening a finished review again (`mex start`, also when nothing changed) clears "finished" and starts a new answerer and explainer. When nothing changed and no agent has taken the finish yet, it stays, and the agent that runs `mex start` gets it.

**Tests:** kill the server with `SIGKILL` while an answer and a slice are being written, after a comment, after "Finish review" before and after the agent took it, and after "Find more questions"; start it again and compare.

### 4. The review in the address

- The server routes `/api/reviews/<review>/…`; an unknown review gets 404.
- The UI reads the review from the address, gives the router its `base`, and builds every request with one helper. Code that looks at `location.pathname` (`App.tsx`, `slices.tsx`, `threadFocus.ts`, `Details.tsx`) uses the path without the base.
- `core` takes the prefix for media and file links as an argument instead of the constant `MEDIA_URL`, for comments too.
- `mex start` prints the new address.

**Tests:** the end-to-end tests run on the new addresses; reloading each kind of page, links to files, sections and images, and past rounds.

### 5. The life of a server

- **Finding it:** the CLI reads `server.json` and asks `GET /api/server`. It counts as ours only when it answers with this review's folder, since a process id or a port may belong to something else by now. Without one, the CLI takes the review's lock, starts a server and waits for the answer. A new review gets a folder with its server first, which then makes the round; when that fails, both are removed again. A lock whose owner is gone is taken over. The folder is where `.mex` is in the project, also when that is a link to a folder elsewhere. A `.mex` that is a link to another checkout's is refused, and so is a review that is open from another checkout: its server has the code of only one. A server that died is started again by any command; one that was stopped, or stopped by itself, only by `mex start`, `mex grill` and `mex serve`, so a forgotten `mex wait` does not bring it back. A `mex wait` for a finished review does: the note may not have been delivered.
- **The port:** `--port` or `MEX_PORT`, else the one in `server.json`, else a free one. A remembered port that is taken is replaced. A requested one fails, unless another review's server has it whose finish the agent has got: that one stops and makes place. The address (`--host`) is kept only for a server that takes the place of one that died or is replaced, not after a stop; `MEX_HOST` is for always.
- **Opening:** `mex start` and `mex grill` go through the API from this step on, because `--fresh` deletes a folder whose threads the server holds in memory. The server closes the review, runs `startReview` or `startGrill` as they are, and opens it again; `--fresh` leaves the server's own files. A piped diff travels in the request.
- **Stopping:** after 30 minutes in which the review is finished or has no page open, with no `mex wait` running (nor a Codex session waiting for a message, for up to 12 hours), no other command of an agent, and no slice or answer being written. The five-minute stop after the finish is gone. `mex stop` stops the server of one review.
- **Live updates over a WebSocket,** which has a separate and much higher limit. Each page keeps a connection of its own, so the server still knows whether a page is open. The events stay the same; only `src/ui/events.ts` and `SseHub` change. The server side uses the `ws` package, bundled into `dist/cli.js`. The page reconnects by itself, waiting longer after each failure, and loads its data again once connected, since it may have missed events. Vite's proxy has to pass WebSockets on for `pnpm run dev`.
- **Who may connect:** browsers let any website open a WebSocket to localhost, and not every browser is known to say where one comes from, so the rule of step 1 is not enough. A page has to show a random token that it reads from `GET /api/server`, which another site cannot read. Otherwise a website could read the reviews. A website that points its own name at this machine would pass as the same site, so the server answers only to `localhost`, addresses, the name given with `--host` and those in `MEX_ALLOWED_HOSTS`.
- **Which review:** `--review` takes the name or the folder. `mex start` prints the name, and the skills pass `--review` in every command, as the grill already does. `current` is left for typing commands by hand.
- **Skills:** no `mex stop` after the finish, in `src/skills/mex.md`, the grill and the sandbox notes; then `pnpm run build:skills`.
- **Page texts:** a finished review no longer says that the server is closing. After a restart the page reconnects and loads its data again.
- **Around it:** for tests, `dev:server` and screenshots `--review <folder>` is enough; `evals/container/run.sh` ends when the agent has and the review is finished.

**Tests:** two reviews and a grill at once; finishing, killing and stopping one; two `mex start` of one review at the same moment give one server; a start that fails leaves nothing; reviews taking turns on a fixed port; a stale `server.json`, a taken port and a stale lock; `--fresh` with the page open; each reason to stay alive, with a short timeout; eight pages open and a comment posted from the last one; a page that missed events while the server was replaced; a WebSocket from another site is refused.

### 6. The CLI writes nothing

- `mex aspect` and `mex slices` go through the API. `mex threads` only reads, and goes on reading the files, so it works with no server too. `checkAspect` runs in the server, and its problems reach the agent in the same words as today.
- Changes to one review run one after another, so a new round cannot appear in the middle of saving an aspect.
- The server knows its own writes and announces them itself. The watch on a review's folder goes; the one on `.mex/breadcrumbs` stays. So a file edited by hand shows only when the review is opened again (`mex serve`).
- One exception: the agent still puts screenshots into `media/` itself. They show up with the aspect that uses them, which is saved after them.

**Tests:** a rejected aspect saves nothing; "agent is working" follows the API calls; no write to `.mex/reviews` is left in `src/cli`, apart from `server.json` and the lock.

### 7. Different builds

- The build is a hash of `dist/cli.js` and `dist/ui/index.html`, whose asset names change with the UI. It needs no build step and also tells uncommitted builds apart. Run from source, it is `source`.
- The server takes its hash once, when it starts. Every CLI request carries the CLI's.
- `mex start`, `mex grill` and `mex serve` replace the review's server when it is of another build, under the lock and on the same port. A server that is replaced does not count as stopped, so a command that comes at that moment waits for the new one. Other commands get a refusal: "mex was updated, restart your agent session". A `mex wait` whose connection breaks checks the build before it says anything else.
- A page that reconnects to another build reloads itself, but not while a comment is being typed.

**Tests:** two builds on one review; an old `mex wait` running during the replacement; the port stays; another review goes on with the old build.

## Checking the whole

Besides `pnpm run typecheck`, `pnpm test` and `pnpm run test:e2e` at every step, before the release:

- A real review from start to made changes in Claude Code and in Codex, both at once in one project.
- A pull request review with `--fresh`, a second round, and a rerun.
- A dev container with a fixed `MEX_PORT`.
- Windows: starting, stopping and replacing the server. It has no signals to rely on, which is why stopping goes through the API.

## Risks

- **The server inherits the environment of whoever starts it.** When a command from another terminal starts it again, the sessions run with that terminal's `PATH` and login. Models are saved with the review, but credentials are not, and will not be written to disk.
- **Servers of the previous version** keep running until they time out, and write the same files. Reviews should be finished before updating; the release notes say so.
- **Many reviews in one process is only tested, not used.** The app will be the first to rely on it. The test with two `OpenReview` objects has to be kept when the engine is split out.
