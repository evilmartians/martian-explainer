Give this project its own copy of the mex prompt. Resolve the absolute path of the mex skill directory and run from the root of the project:

```
node "<this skill's directory>/dist/cli.js" customize
```

It copies the built-in `aspects.md` and `aspects-followup.md` to `.mex/` (skipping a file that already exists) and prints the paths it wrote. If both already exist it fails and leaves them untouched; tell the user the project is already customized and where the files are, and stop.

On success, reply in a few lines:

- `.mex/aspects.md` now overrides the built-in prompt for reviews of a whole change, `.mex/aspects-followup.md` the one for follow-up rounds (the changes since the previous review and how its comments were addressed).
- The text before the first `##` holds the rules and the output format shared by all aspects; every `##` heading is one aspect (the heading is the question, the body is its instructions), in the order shown in the UI. Adding, removing or renaming a heading changes the list of aspects.
- After editing, `/mex rerun` in OpenCode or `/skill:mex rerun` in Pi and Oh My Pi rewrites all aspects of the latest round with the new prompt. Add an aspect number or part of its question to rewrite just that aspect.
- Only `.mex/reviews/` is excluded from git, so the prompt files show up as new files: commit them to share the prompts with the team, or delete them to go back to the built-in ones.
