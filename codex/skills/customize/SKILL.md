---
name: customize
description: Martian Explicator - copy the built-in prompts into the project as .mex/aspects.md and .mex/aspects-followup.md so they can be edited. Use when the user invokes $mex:customize.
---

Give this project its own copy of the mex prompt. The `mex` CLI is `bin/mex` in the plugin root, three directories above this SKILL.md (`<this skill's directory>/../../../bin/mex`); resolve it with `realpath` (the skill directory may be a symlink, so do not shorten the `..` by hand). Run from the root of the project:

```
<absolute path to bin/mex> customize
```

It copies the built-in `aspects.md` and `aspects-followup.md` to `.mex/` (skipping a file that already exists) and prints the paths it wrote. If both already exist it fails and leaves them untouched; tell the user the project is already customized and where the files are, and stop.

On success, reply in a few lines:

- `.mex/aspects.md` now overrides the built-in prompt for reviews of a whole change, `.mex/aspects-followup.md` the one for follow-up rounds (the changes since the previous review and how its comments were addressed).
- The text before the first `##` holds the rules and the output format shared by all aspects; every `##` heading is one aspect (the heading is the question, the body is its instructions), in the order shown in the UI. Adding, removing or renaming a heading changes the list of aspects.
- After editing, `$mex:mex rerun` rewrites all aspects of the latest round with the new prompt, `$mex:mex rerun <aspect>` rewrites one (by its number or a part of the question).
- Only `.mex/reviews/` is excluded from git, so the prompt files show up as new files: commit them to share the prompts with the team, or delete them to go back to the built-in ones.
