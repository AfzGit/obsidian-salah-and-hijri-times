---
name: Commit, push, and bump patch
description: "Increment the plugin patch version, add a matching CHANGELOG section, verify, commit, then push to GitHub (origin) and Forgejo (forgejo). Does not tag, release, or copy to the vault."
metadata:
  opencode/autoinvoke: false
---

# Commit, push, and bump patch

Bump the patch version, update the changelog, verify, commit, and push both remotes. This does not release or copy to the vault.

1. Run `npm run bump:patch` and read the new version from `manifest.json`.
2. Add a non-empty `## <version>` section directly under `# Changelog` in `CHANGELOG.md` covering every notable change since the previous release tag (`git describe --tags --abbrev=0`, `git log --oneline <tag>..HEAD`, `git status --short`, `git diff`). Use sentence-case bullets ordered by importance, no duplicates from earlier sections, and skip pure internal refactors.
3. Run these and stop at the first failure:
   - `npm run verify` — checks version sync and changelog presence.
   - `node release-notes.mjs` — prints the new section.
   - `npm run lint:obsidian`
   - `npm run build`
   - `npm test`
4. Stage the version files, `CHANGELOG.md`, and code changes; never stage `main.js`. Commit with subject `Release <version>` unless the user gave another message.
5. Push both remotes:

```powershell
git push origin main
git push forgejo main
```

If Forgejo fails with "unable to get local issuer certificate", run `git config http.sslBackend schannel` and retry. Do not create a tag unless the user asks; a pushed tag publishes immediately.

6. Confirm `git status --short` is clean and both remotes point at the new commit. Report the new version, commit hash, and both remotes.
