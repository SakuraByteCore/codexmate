# Project Rules

These rules apply to the entire repository.

## Automatic Delivery to Main

- Whenever the current working tree contains effective file changes, validate them, stage them explicitly, commit them, and push them directly to `origin/main` before reporting the task as complete.
- This is standing user authorization to stage, commit, and normally push the current effective changes to the main branch. Do not wait for a separate push request or ask for routine confirmation.
- Effective changes include meaningful additions, modifications, and deletions in source code, tests, documentation, configuration, and project rule files. Review existing changes as well as changes made during the current task; do not silently omit valid changes.
- Include this `AGENTS.md` file and any other authorized project rule changes in the commit and push. Rule-only changes also trigger automatic delivery.
- Keep all content in this project rule file in English. Write Git commit titles and bodies in English, using the format `<type>(<scope>): <description>` for titles.
- Do not commit credentials, secrets, unrelated files, caches, temporary files, logs, or generated artifacts that are not intended for version control. Stage exact paths; do not use `git add .`.
- Run checks appropriate to the effective changes and run `git diff --cached --check` before committing. Verify the configured Git identity and the resulting commit identity before pushing.
- Deliver the intended commits to the local `main` branch without overwriting local changes or rewriting published history, then use a normal `git push origin main`.
- Verify that the remote `refs/heads/main` SHA matches local `main` and that the local and remote branches have no ahead/behind divergence. Report the commit SHA, push result, and any remaining effective changes.
- If there are no effective changes, do not create an empty commit or perform an unnecessary push.
- A later explicit user restriction, such as read-only work or no commit or push, takes precedence. Required platform approvals and higher-priority safety constraints still apply.
- Never force-push, bypass branch protection, or replace direct delivery with another branch or a pull request without separate authorization. If validation, conflicts, authentication, or remote policy blocks delivery, preserve the work and report the exact blocker instead of claiming completion.
