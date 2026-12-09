---
name: Commit, push, bump, release, and copy to vault
description: "Bump the patch version, update the CHANGELOG, verify, commit, push to GitHub and Forgejo, publish a GitHub release by pushing the version tag, then copy the build into the local Obsidian vault."
metadata:
  opencode/autoinvoke: false
---

# Commit, push, bump, release, and copy to vault

Two different actions are often both called "deploy". Keep them apart:

- **Release** — publish on GitHub Releases by pushing tag `<version>`. `.github/workflows/release.yml` runs tests and the build, then attaches `main.js`, `manifest.json`, and `styles.css`.
- **Copy to vault** — copy the build into the local Obsidian vault. This publishes nothing and is not a release.

Never call the vault copy a deploy or a release.

## 1. Bump the patch version

```powershell
npm run bump:patch
```

It updates `manifest.json`, `package.json`, `package-lock.json`, and `versions.json`. Read the new version from `manifest.json`.

## 2. Update CHANGELOG.md (required)

`npm run bump:patch` never touches `CHANGELOG.md`; updating it is this skill's job. Add a section directly under `# Changelog`:

```md
## <new version>

- <user-visible change>
```

- This section becomes the GitHub release notes, so it must exist and be non-empty.
- **Scope:** every notable change since the previous release tag, including commits made after that release and uncommitted work still in the tree. Find the previous tag with `git describe --tags --abbrev=0`; gather commits with `git log --oneline <tag>..HEAD`, and pending work with `git status --short` and `git diff`.
- Read the existing sections first. Do not repeat a bullet an earlier version already lists; if a notable change was missed, add it here.
- One bullet per notable change, ordered by importance rather than commit order. Skip pure internal refactors unless they change behavior or dependencies.
- Match the existing style: sentence case, one line per bullet.
- The tag pushed later must equal the manifest version exactly, with no `v` prefix.

## 3. Verify

Run these in order and stop at the first failure:

1. `npm run lint:obsidian`
2. `npm run build`
3. `npm test`
4. `node release-notes.mjs` — must print the new changelog section and exit zero before tagging.

The release workflow reruns tests and the build on the tag, and it extracts the changelog section for the notes. A green local run is the only thing that keeps the release from failing.

## 4. Commit

- Stage the four version files, `CHANGELOG.md`, and the code changes. Never stage `main.js`.
- Subject: `Release <new version>` unless the user gave another message.

## 5. Push branches

```powershell
git push origin main
git push forgejo main
```

If Forgejo reports "unable to get local issuer certificate", run `git config http.sslBackend schannel` and retry.

## 6. Release on GitHub

- Read the version from `manifest.json`. The tag is that exact string, with no `v` prefix.
- If the tag already exists locally or on `origin`, stop and ask. Never move or reuse a published tag.

```powershell
git tag <version>
git push origin <version>
git push forgejo <version>
```

- Only the `origin` tag triggers the release workflow. The Forgejo tag is a mirror and runs nothing.
- Wait for the workflow, then verify:

```powershell
gh run list --limit 1
gh release view <version>
```

- A failed workflow means no release was published. Report the failure and fix it before calling the work done.

## 7. Copy to vault

Vault path by platform:

- **Windows:** `C:/Users/malan/OneDrive/Documents/Obsidian/Islam`
- **Linux/Ubuntu:** not configured. Skip the copy and ask the user for the path. Never guess a path.

```powershell
Copy-Item main.js, manifest.json, styles.css "C:\Users\malan\OneDrive\Documents\Obsidian\Islam\.obsidian\plugins\salah-hijri-times\" -Force
```

Copy all three files. A lone `main.js` leaves a stale manifest and styles.

## 8. Confirm

- The GitHub release for `<version>` exists with three assets.
- Both remotes have `main` and the tag at the same commit.
- The vault `manifest.json` shows the new version.
- Tell the user to reload the plugin in Obsidian to pick up the build.
- Report the version, commit hash, release status, and whether the vault copy happened.
