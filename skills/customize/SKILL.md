---
name: customize
description: Martian Explainer - copy the built-in aspects prompt into the project as .mex/aspects.md so it can be edited. Use when the user runs /mex:customize.
disable-model-invocation: true
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/bin/mex customize)
---

Give this project its own copy of the mex prompt. Run from the root of the project:

```
${CLAUDE_PLUGIN_ROOT}/bin/mex customize
```

It copies the built-in `aspects.md` to `.mex/aspects.md` and prints the path. If the file already exists it fails and leaves it untouched; tell the user the project is already customized and where the file is, and stop.

On success, reply in a few lines:

- `.mex/aspects.md` now overrides the built-in prompt for every `/mex` run in this project.
- The text before the first `##` holds the rules and the output format shared by all aspects; every `##` heading is one aspect (the heading is the question, the body is its instructions), in the order shown in the UI. Adding, removing or renaming a heading changes the list of aspects.
- After editing, `/mex rerun` rewrites all aspects of the last review with the new prompt, `/mex rerun <aspect>` rewrites one (by its number or a part of the question).
- Only `.mex/review/` is excluded from git, so `.mex/aspects.md` shows up as a new file: commit it to share the prompt with the team, or delete it to go back to the built-in one.
