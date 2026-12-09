---
name: Pull from GitHub
description: "Fetch and summarize new commits from GitHub (origin), check for uncommitted work, ask how to handle it, then pull only after the user confirms."
metadata:
  opencode/autoinvoke: false
---

# Pull from GitHub

Bring in changes from GitHub (`origin`) safely. This repo has two remotes: pull from `origin`, never `forgejo`.

## 1. Fetch and summarize

```powershell
git fetch origin
git log --oneline HEAD..origin/main
git diff --stat HEAD..origin/main
```

- If nothing is incoming, say so and stop.
- Otherwise summarize: how many commits, their subjects, and the files or areas they touch. Keep it short.

## 2. Confirm before pulling

Show the summary and ask whether to pull. Do not pull until the user says yes.

## 3. Check for uncommitted changes

```powershell
git status --short
```

Include untracked files. A clean tree skips to step 5.

## 4. Ask how to handle uncommitted changes

If anything is uncommitted, ask the user to choose one:

- **Commit** — stage and commit first. Follow the `commit` skill: concise message, no generated files. Then continue.
- **Stash** — `git stash push -u -m "before pull from origin"` and continue. Tell the user the stash name.
- **Discard** — destructive. List the files that will be lost and ask for an explicit second confirmation, then `git restore .` and `git clean -fd`. Never discard without that confirmation.
- **Cancel** — stop; change nothing.

After committing, stashing, or discarding, confirm `git status --short` is clean before pulling.

## 5. Pull

```powershell
git pull --ff-only origin main
```

- Only fast-forward. If it refuses because history diverged, stop and report; do not merge or rebase on your own.
- On failure, leave the tree as it was and explain what blocked it.

## 6. Confirm and report

- Show the new `git log --oneline -1`.
- If a stash was made, remind the user to restore it with `git stash pop`.
- Note that the Forgejo mirror is now behind until the next push.
- Keep the report brief: what came in, how uncommitted work was handled, and the new HEAD.
