This is MVP scope for the skill and UI server. Target is to make a workable prototype to iterate on UI and functionality.

/mex skill is distributed as a claude code plugin but the core have to stay agent agnostic for future repackage for other types of agents.

UI server stack is 
- NodeJS for server
- SolidJS with Vite on client (it is prebuilt so clients don't have to build it themselves)

UI server lifecycle:
- opens on random free port
- opens browser automatically
- autoclose after 30mins if it is not used and page is not opened in any browser
- can be closed by the skill when it decides that review is finished

Who produces the content:
- Agent (claude/codex/etc) analyzes the diff and creates a structured JSON (classification, summaries, risks, layer to files mapping). The server then renders that JSON together with raw git data.

Diff viewer
- collapse diffs for lock files, binaries
- show before/after for images
- unified plus split toggle, with Shiki highlighting.
- interactivity:
  - ask questions about lines of code (works like a comment thread in github, question is forwarded back to agent, it launches subagent to answer the question and returns the answer to UI)
  - ask questions about text descriptions (overview, aspects) the same way - either about the whole block or about a selected passage
  - request changes - all requests accumulated and forwarded back to agent after the review is finished

Agent ↔ UI loop (agent-agnostic, CLI-based):
- skill writes `review.json`, starts the server, then runs `mex wait` in a loop
- `mex wait` blocks until the UI emits an event and prints it as JSON to stdout:
  - `{type: "question", id, target, text}` - `target` is either a code line (`{kind: "code", file, line}`) or a text description (`{kind: "text", block, quote?}`, e.g. overview or an aspect id; `quote` is the passage the user selected, if any); agent answers it (via subagent if the agent supports them, inline otherwise), sends the answer with `mex answer <id> "<text>"`, then calls `mex wait` again
  - `{type: "finished", changeRequests: [...]}` - loop ends, server is closed
- `mex wait` returns periodically with `{type: "timeout"}` so it fits shell command time limits; agent just calls it again
- while the review is open the terminal is busy: user talks to the agent through the UI until "Finish review" is pressed
- after finishing, agent prints accumulated change requests as a to-do list and asks before acting on them
- questions and answers are ephemeral (live only in the UI session)

Screenshots:
- include before/after screenshots if UI changes and codebase already has a way to make them

Design:
- neutral GitHub-like look
- light theme only (no dark mode for now)
- no branding
