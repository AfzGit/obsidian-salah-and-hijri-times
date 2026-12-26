---
name: Pull from GitHub
description: "Fetch and summarize new commits from GitHub (origin), check for uncommitted work, ask how to handle it, then pull only after the user confirms."
metadata:
  opencode/autoinvoke: false
---

# Pull from GitHub

Bring in changes from GitHub (`origin`) safely. This repo has two remotes: pull from `origin`.

1. Fetch and summarize:

```powershell
git fetch origin
git log --oneline HEAD..origin/main
git diff --stat HEAD..origin/main
```

If nothing is incoming, say so and stop. Otherwise summarize commit count, subjects, and files/areas touched. If fetch fails with "unable to get local issuer certificate", run `git config http.sslBackend schannel` and retry.

2. Show the summary and ask whether to pull. Do not pull until the user says yes.
3. Run `git status --short`, including untracked files. A clean tree skips to step 5.
4. If anything is uncommitted, ask the user to choose:
   - **Commit** — stage and commit first following `commit` (concise message, no generated files), then continue.
   - **Stash** — `git stash push -u -m "before pull from origin"` and tell the user the stash name.
   - **Discard** — destructive. List every file that will be lost and require an explicit second confirmation, then run `git restore .` and `git clean -fd`. Never discard without that confirmation.
   - **Cancel** — stop; change nothing.

Confirm `git status --short` is clean before pulling.

5. Pull fast-forward only:

```powershell
git pull --ff-only origin main
```

If it refuses because history diverged, stop and report; do not merge or rebase. On failure, leave the tree as it was and explain what blocked it.

6. Confirm and report the new `git log --oneline -1`. If a stash was made, remind the user to restore it with `git stash pop`. Note that the Forgejo mirror is now behind until the next push. Keep the report brief: what came in, how uncommitted work was handled, and the new HEAD.
