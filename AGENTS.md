# Project work rules

## Complete one task cleanly

For every task, finish the implementation, then review and clean the changes made for that task before reporting it complete.

1. Inspect the full diff for every file changed by the task. Confirm each change is necessary, scoped, and consistent with existing behavior.
2. Remove temporary code, debug output, unused imports, abandoned alternatives, duplicate helpers, stale comments, and generated files that are not needed by the product or as reproducible evidence.
3. Keep regression tests and benchmark artifacts only when they protect behavior or document a measurement used by the plan. Prefer compact fixtures and summaries; do not retain duplicate or oversized generated data.
4. Check for avoidable complexity, extra dependencies, repeated work, and newly enlarged source files. Split code only when the boundary stays clear and the extraction reduces maintenance cost.
5. Run the narrow tests, lint, or benchmark that validate the task after cleanup. Do not claim success for checks that were not run.
6. Update the implementation plan with the exact result, verification, and remaining limits. Mark an item complete only when its acceptance criteria pass.
7. Report the changed files, checks run, cleanup performed, and known limits.

Keep user-facing behavior and the current application interface unchanged unless the user asks for a redesign. Do not include unrelated cleanup in a task's diff.

## Continuous task execution and scope

Continue tasks that are already started or marked partial. When one such task passes its acceptance checks and cleanup, immediately select another started/partial task; do not leave an agent idle waiting for another prompt. Keep up to the available parallel agent limit active on independent tasks, coordinate shared files and desktop/UI benchmark lanes, and update the user at meaningful milestones.

Do not implement checklist items marked `Chưa làm` or otherwise untouched. The user reserves those for another model. Planning or explaining those items is allowed; code, tests, and migrations for them are not. Do not claim a task is complete without its relevant checks. If hardware, an external service, or an exclusive UI/desktop lane blocks a partial task's check, document the exact blocker and continue on another started/partial task while preserving the pending verification.
