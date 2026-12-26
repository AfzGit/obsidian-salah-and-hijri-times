---
name: Commit, push, bump, release, and copy to vault
description: "Bump the patch version, update CHANGELOG, verify, commit, push to GitHub and Forgejo, publish a GitHub release by pushing the version tag, then copy the build into the local Obsidian vault."
metadata:
  opencode/autoinvoke: false
---

# Commit, push, bump, release, and copy to vault

**Release** publishes a GitHub Release by pushing tag `<version>` to `origin`; **copy to vault** only copies files locally. Never call the vault copy a deploy or a release.

1. Bump and changelog:
   - Run `npm run bump:patch`; read the new version from `manifest.json`.
   - Add a non-empty `## <version>` section under `# Changelog` covering every notable change since the previous release tag (`git describe --tags --abbrev=0`, `git log --oneline <tag>..HEAD`, `git status --short`, `git diff`). Sentence-case bullets ordered by importance, no duplicates from earlier sections, skip pure internal refactors.
   - `npm run verify` and `node release-notes.mjs` must pass before continuing.
2. Run these and stop at the first failure:
   - `npm run verify`
   - `npm run lint:obsidian`
   - `npm run build`
   - `npm test`
3. Stage the version files, `CHANGELOG.md`, and code changes; never stage `main.js`. Commit with subject `Release <version>` unless the user gave another message.
4. Push branches:

```powershell
git push origin main
git push forgejo main
```

If Forgejo fails with "unable to get local issuer certificate", run `git config http.sslBackend schannel` and retry.

5. Release on GitHub:
   - If tag `<version>` already exists locally or on `origin`, stop and ask. Never move or reuse a published tag.
   - The tag must equal the `manifest.json` version exactly, with no `v` prefix.

```powershell
git tag <version>
git push origin <version>
git push forgejo <version>
```

Only the `origin` tag triggers `.github/workflows/release.yml`; the Forgejo tag is a mirror and runs nothing. Wait for the workflow (`gh run list --limit 1`) and verify the release (`gh release view <version>`). A failed workflow means no release was published; report the failure and fix it before calling the work done.

6. Copy the build to the vault (not a release):
   - Windows vault: `C:/Users/malan/OneDrive/Documents/Obsidian/Islam` → `.obsidian/plugins/salah-hijri-times`.
   - Linux/Ubuntu: no vault path configured. Skip the copy and ask for the path; never guess.

```powershell
Copy-Item main.js, manifest.json, styles.css "C:\Users\malan\OneDrive\Documents\Obsidian\Islam\.obsidian\plugins\salah-hijri-times\" -Force
```

Copy all three files; a lone `main.js` leaves a stale manifest and styles. Confirm the copied `main.js` is newer than the build start and the vault `manifest.json` matches the repo version, then tell the user to reload the plugin in Obsidian.

7. Report the version, commit hash, release status (three assets present or failure), and whether the vault copy happened. Confirm both remotes have `main` and the tag at the same commit.
