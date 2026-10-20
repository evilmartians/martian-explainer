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
  - request changes - all requests accumulated and forwarded back to agent after the review is finished

Screenshots:
- include before/after screenshots if UI changes and codebase already has a way to make them
