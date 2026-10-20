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
The UI is an overview followed by a list of aspects.

- overview - short description of the change
- list of aspects - each aspect is clickable and opens its content
- aspect - generic text block: short description + small_diff of related files. Kinds of aspects:
  - root cause - why the bug happened
  - decision logic - why the change is made this way
  - dangers - potential risks and regressions
  - layer overview - one per changed code layer, related files are the files of that layer (UI layer includes before/after screenshots when available)
- small_diff - github-style diff that shows changed sections of files. Has a button to open full_diff
- full_diff - the same as small diff but renders full file content instead of only changed sections

# Types of changes
Each type defines which aspects are shown and in which order.

- small bugfix
  - overview, then small_diff right away. No aspects.
- big bugfix
  - root cause, decision logic, layer overviews, dangers
- small feature
  - layer overviews
- big feature
  - layer overviews (data and UI first), decision logic, dangers
- refactoring
  - decision logic, dangers, layer overviews, with diff noise de-emphasized

# /mex skill description

As an input skill receives what have to be reviewed. Examples:
- this PR (using gh if available to get title and description, supprot only github for now)
- this branch
- 3 last commits
- uncommited changes
- etc

After that it classifies the change by type (see "Types of changes"), and then launches the web server with a UI built out of "UI blocks" that is the most suitable to help review changes.

While the review is open, the agent stays connected to the UI: it answers questions asked on lines of code and, once the review is finished, receives the accumulated change requests (see MVP.md, "Agent ↔ UI loop").
