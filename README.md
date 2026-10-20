# Martian Explainer

A skill and UI that helps reviewing code changes (PRs, branches, diffs)

# Core principles
- Use different ways to present changes depending on type of the task: bug fix, new feature, refactoring, etc
- Present changes from  different aspects: high level overview, data changes, visual changes, potential dangers, decision logic

# Code layers
- data layer (database, storage, data structures, etc)
- logic (business logic, services, backend, API)
- UI
- documentation
- dependencies
- configs/infra
- tests
- other (files that don't fit any layer above)

The agent assigns each changed file to exactly one main layer.

# UI blocks
- overview - short description of the change
- list of changed code layers - each code layer is clickable and opens the overview for the given layer (short description + small_diff of files filtered by layer)
- small_diff - github-style diff that shows changed sections of files. Has a button to open full_diff
- full_diff - the same as small diff but renders full file content instead of only changed sections

# Types of changes
- small bugfix
  - the cause and the fix in one sentence each, then small_diff right away. No layer drill-down.
- big bugfix
  - root cause, then the decision logic (why this fix), then the affected layers, then dangers/regression risk, then diffs
- small feature
  - overview, then layers, then diff
- big feature
  - overview, then a layer map, then data changes (schema/types), then visual changes, then dangers, then per-layer drill-down.
- refactoring
  - emphasis on "behavior unchanged?" checks, moved/renamed file pairs, and before/after structure, with diff noise de-emphasized.

# /mex skill description

As an input skill receives what have to be reviewed. Examples:
- this PR (using gh if available to get title and description, supprot only github for now)
- this branch
- 3 last commits
- uncommited changes
- etc

After that it classifies the change by type (see "Types of changes"), and then launches the web server with a UI built out of "UI blocks" that is the most suitable to help review changes.

While the review is open, the agent stays connected to the UI: it answers questions asked on lines of code and, once the review is finished, receives the accumulated change requests (see MVP.md, "Agent ↔ UI loop").
