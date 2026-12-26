---
name: Uncommit mode
description: "Stop committing: leave all changes uncommitted for the rest of the session, with no staging, pushing, tagging, or version bumps."
metadata:
  opencode/autoinvoke: false
---

# Uncommit mode

From this point on, do not commit any changes. Leave all work in the working tree until the user says otherwise.

- Do not run `git add`, `git commit`, `git push`, or `git tag`.
- Do not run `npm run bump:patch` or edit the version fields in `manifest.json`, `package.json`, `package-lock.json`, or `versions.json`.
- Read-only Git commands are fine: `git status`, `git diff`, `git log`.
- Building, verifying (`npm run verify`), linting, testing, and copying to the vault are still allowed when the task calls for them.
- When done, list changed files and state plainly that nothing was committed.
- Only commit if the user later explicitly asks to commit or push; that request overrides this mode for that action only.
