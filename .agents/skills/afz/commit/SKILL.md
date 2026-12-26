---
name: Commit
description: "Stage all changes and commit them in one commit. Does not build, test, push, bump the version, or copy to the vault."
metadata:
  opencode/autoinvoke: false
---

# Commit

Commit all working-tree changes in one commit.

1. Read `git status --short` and `git diff` (including staged and untracked files). Stop and ask if it contains a secret or mixed unrelated work.
2. Stage with `git add -A`. Never force-add ignored files (`main.js`, `node_modules/`, `.test-build/`, `todo.md`).
3. Use the user's message when given. Otherwise write a concise imperative subject of 72 characters or less; add a body only when the reason is not obvious. No agent or tool footers.
4. Confirm with `git log --oneline -1` and a clean `git status --short`.

Boundaries: do not push, tag, bump the version, run checks, or copy to the vault. Use `commit-push` or `commit-copy`.
