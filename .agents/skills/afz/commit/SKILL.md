---
name: Commit
description: "Stage all changes and commit them in one commit. Does not build, test, push, bump the version, or copy to the vault."
metadata:
  opencode/autoinvoke: false
---

# Commit

Commit all working-tree changes in one commit.

## Steps

1. Read `git status --short` and `git diff`, including untracked files. Stop and ask if the diff contains a secret or unrelated work.
2. Stage with `git add -A`. Generated and ignored files (`main.js`, `node_modules/`, `.test-build/`, `todo.md`) are never staged.
3. Use the user's message when they give one. Otherwise write a concise imperative subject of 72 characters or less, and add a body only when the reason is not obvious. Do not add agent or tool footers.
4. Run `git log --oneline -1` and `git status --short` to confirm the commit and a clean tree.

## Boundaries

Do not push, tag, bump the version, run lint or tests, or copy files. Use `commit-push` to also push, or `commit-copy` to also deploy.
