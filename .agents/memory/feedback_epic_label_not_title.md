---
name: feedback_epic_label_not_title
description: An epic is marked by the `epic` label, never by "Epic:", "[epic]" or "(epic)" in the issue title
type: feedback
status: active
last_verified: 2026-11-29
topics: [github, issue-tracking, workflow]
---

**Rule:** Mark an epic with the `epic` label. The title says what the work delivers, with no `Epic:`, `epic:`, `[Epic]` or `(epic)` marker and no `QA epic` suffix.

**Why:** the marker sat in the title of about 130 issues across genfeed.ai, console, growth, harness and marketplace while the label already existed, and it read as noise in every list and board. Vincent had them all stripped on 2026-11-29. No template or rule wrote it; agents added it by habit.

**How to apply:**
- Create epics from the Epic template (`.github/ISSUE_TEMPLATE/epic.yml`), or add the label with `gh issue edit <n> --add-label epic`. GitHub issue types have no Epic (Task, Bug, Feature only), so the label is the marker.
- Link children as sub-issues, never as a checklist in the body.
- If a repo has no `epic` label, create it (`gh label create epic --color 5319E7 --description "Parent or multi-issue work item"`) instead of falling back to the title.
- To find epics, filter by label: `gh issue list --label epic`.
