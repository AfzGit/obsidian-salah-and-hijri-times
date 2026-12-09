---
name: Commit, push, bump, and deploy
description: "Increment the plugin patch version, update the CHANGELOG, verify, commit, push to GitHub and Forgejo, then copy the build into the Obsidian vault."
metadata:
  opencode/autoinvoke: false
---

# Commit, push, bump, and deploy

Run the full `commit-push-increment` flow, then deploy the freshly built plugin into the Obsidian vault.

## 1. Bump, changelog, verify, commit, push

Follow `commit-push-increment` steps 1 through 5 exactly:

1. `npm run bump:patch`, and read the new version from `manifest.json`.
2. Add a non-empty `## <new version>` section to `CHANGELOG.md`.
3. Run `npm run lint:obsidian`, `npm run build`, then `npm test`; stop on the first failure.
4. Commit everything except generated files (`main.js` is gitignored).
5. `git push origin main` and `git push forgejo main`. If Forgejo reports "unable to get local issuer certificate", run `git config http.sslBackend schannel` and retry.

## 2. Deploy

`npm run build` in the previous step produced `main.js`.

Vault path by platform:

- **Windows:** `C:/Users/malan/OneDrive/Documents/Obsidian/Islam`
- **Linux/Ubuntu:** not configured. Skip the copy, finish the push, and ask the user for the vault path. Never guess a path.

Copy into `<vault>/.obsidian/plugins/salah-hijri-times/`:

```powershell
Copy-Item main.js, manifest.json, styles.css "C:\Users\malan\OneDrive\Documents\Obsidian\Islam\.obsidian\plugins\salah-hijri-times\" -Force
```

Copy all three files every time. A lone `main.js` leaves a stale manifest and styles.

## 3. Confirm

- The copied `main.js` timestamp is newer than the build start.
- The vault `manifest.json` shows the new version.
- Both remotes point at the new commit.
- Tell the user to reload the plugin in Obsidian (toggle it off and on, or reload the app) to pick up the deployed build.
- Report the new version, commit hash, that both remotes are updated, and whether the vault copy happened.
