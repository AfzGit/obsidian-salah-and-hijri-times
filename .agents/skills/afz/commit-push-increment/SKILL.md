---
name: Commit, push, and bump patch
description: "Increment the plugin patch version, add a matching CHANGELOG section, run lint, build, and tests, commit, then push to GitHub (origin) and Forgejo (forgejo). Does not tag, release, or copy to the vault."
metadata:
  opencode/autoinvoke: false
---

# Commit, push, and bump patch

Same as `commit-push`, plus a patch version bump (`x.y.z` to `x.y.z+1`) with a matching changelog section.

It does **not** release. A GitHub release needs a pushed tag, which is the `commit-push-increment-deploy` skill. It also does not copy files into the Obsidian vault. To only bump the version and update the changelog, use `increment-version`.

## 1. Bump the patch version

```powershell
npm run bump:patch
```

It updates `manifest.json`, `package.json`, `package-lock.json`, and `versions.json`. Read the new version from `manifest.json`; the other three must match it.

## 2. Update CHANGELOG.md (required)

`npm run bump:patch` never touches `CHANGELOG.md`; updating it is this skill's job. Add a section directly under `# Changelog`:

```md
## <new version>

- <user-visible change>
```

- Read the previous section first and match its style: sentence case, one line per bullet.
- **Scope:** every notable change since the previous release tag, including commits made after that release and uncommitted work still in the tree. Find the previous tag with `git describe --tags --abbrev=0`; gather commits with `git log --oneline <tag>..HEAD`, and pending work with `git status --short` and `git diff`.
- Read the existing sections first. Do not repeat a bullet an earlier version already lists; if a notable change was missed, add it here.
- One bullet per notable change, ordered by importance rather than commit order. Skip pure internal refactors unless they change behavior or dependencies.
- The section must exist and be non-empty. `release-notes.mjs` fails otherwise, and the release tag must equal the manifest version exactly with no `v` prefix.

## 3. Verify

Run these in order and stop at the first failure:

1. `npm run lint:obsidian` — must be zero errors and warnings.
2. `npm run build` — the only typecheck.
3. `npm test`
4. `node release-notes.mjs` — must print the new section and exit zero. If it errors, the changelog heading is missing, empty, or spelled differently from the manifest version.

New prayer or Islamic proper nouns added to UI text must also be added to `brands` in `eslint.config.mjs`, or lint fails.

## 4. Commit

- Stage `manifest.json`, `package.json`, `package-lock.json`, `versions.json`, `CHANGELOG.md`, and the code changes.
- Never stage `main.js`; it is generated and gitignored.
- Subject: `Release <new version>` unless the user gave another message.

## 5. Push

```powershell
git push origin main
git push forgejo main
```

- Push to both. `main` tracks `forgejo/main`, so a bare `git push` skips GitHub.
- If Forgejo fails with "unable to get local issuer certificate", run `git config http.sslBackend schannel` and retry.
- Do not create a tag unless the user asks. The release workflow runs on any pushed tag, so tagging publishes immediately.

## 6. Confirm

- The version matches in `manifest.json`, `package.json`, and the `## <version>` heading in `CHANGELOG.md`.
- `git status --short` is clean and both remotes point at the new commit.
- Report the new version, the commit hash, and that both remotes are updated.
