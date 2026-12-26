---
name: Commit and push
description: "Stage current changes, verify, commit, then push to GitHub (origin) and Forgejo (forgejo). Does not bump the version or tag."
metadata:
  opencode/autoinvoke: false
---

# Commit and push

Verify current work, commit it, and push to both remotes. For a version bump use `commit-push-increment`; for a release use `commit-push-increment-deploy`; to copy the build to the vault use `commit-copy`.

1. Read `git status --short` and `git diff` (including `--cached`). Stop and ask if the diff mixes unrelated work or contains a secret.
2. Run these and stop at the first failure:
   - `npm run verify`
   - `npm run lint:obsidian`
   - `npm run build`
   - `npm test`
3. Stage with `git add -A` (or name only intended paths when mixed). Never stage generated or ignored files. Commit with the user's message, or a concise imperative subject of 72 characters or less and no tool footers.
4. Push both remotes:

```powershell
git push origin main
git push forgejo main
```

If Forgejo fails with "unable to get local issuer certificate", run `git config http.sslBackend schannel` and retry. Do not create or push tags here; a pushed tag publishes a release.

5. Confirm `git status --short` is clean and both remotes point at the new commit. Report the commit hash, subject, and that both remotes are updated.
