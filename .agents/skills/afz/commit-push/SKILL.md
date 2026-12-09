---
name: Commit and push
description: "Stage the current changes, run lint, build, and tests, commit, then push to both GitHub (origin) and Forgejo (forgejo). Does not bump the version or tag."
metadata:
  opencode/autoinvoke: false
---

# Commit and push

Commit the current work and push it to both remotes. For a version bump use `commit-push-increment`; to publish a release use `commit-push-increment-deploy`; to copy the build into the vault use `commit-copy`.

## 1. Inspect

- Read `git status --short` and `git diff`. Include staged changes with `git diff --cached`.
- Never stage generated or ignored files: `main.js`, `node_modules/`, `.test-build/`, `todo.md`, `sandbox-vault/`.
- If the diff mixes unrelated work or contains a secret, stop and ask before staging.

## 2. Verify

Run these in order and stop at the first failure:

1. `npm run lint:obsidian` — must be zero errors and warnings.
2. `npm run build` — the only typecheck.
3. `npm test`

Fix failures before committing. Never claim a check passed unless it ran in this session.

## 3. Commit

- Stage with `git add -A`, or name only the intended paths when the diff is mixed.
- Use the user's message when they give one. Otherwise write a concise imperative subject of 72 characters or less that says what changed, and add a body only when the reason is not obvious.
- Do not add agent or tool footers.

## 4. Push

```powershell
git push origin main
git push forgejo main
```

- Push to both. `main` tracks `forgejo/main`, so a bare `git push` skips GitHub.
- If Forgejo fails with "unable to get local issuer certificate", run `git config http.sslBackend schannel` and retry.
- Do not create or push tags here.

## 5. Confirm

- `git status --short` is clean.
- The commit from `git log --oneline -1` matches `origin/main` and `forgejo/main`.
- Report the commit hash, its subject, and that both remotes are updated.
