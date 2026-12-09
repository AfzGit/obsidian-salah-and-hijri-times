---
name: Commit, push, bump, and deploy
description: "Increment the plugin patch version, update the CHANGELOG, verify, commit, push to GitHub and Forgejo, then copy the build into the sandbox vault for testing."
metadata:
  opencode/autoinvoke: false
---

# Commit, push, bump, and deploy

Run the full `commit-push-increment` flow, then deploy the freshly built plugin into `sandbox-vault` so it can be loaded in Obsidian.

## 1. Bump, changelog, verify, commit, push

Follow `commit-push-increment` steps 1 through 5 exactly:

1. `npm run bump:patch`, and read the new version from `manifest.json`.
2. Add a non-empty `## <new version>` section to `CHANGELOG.md`.
3. Run `npm run lint:obsidian`, `npm run build`, then `npm test`; stop on the first failure.
4. Commit everything except generated files (`main.js` is gitignored).
5. `git push origin main` and `git push forgejo main`. If Forgejo reports "unable to get local issuer certificate", run `git config http.sslBackend schannel` and retry.

## 2. Deploy

`npm run build` in the previous step produced `main.js`. Copy the three runtime files into the sandbox vault:

```powershell
Copy-Item main.js, manifest.json, styles.css sandbox-vault\.obsidian\plugins\salah-hijri-times\ -Force
```

- Deploy target: `sandbox-vault/.obsidian/plugins/salah-hijri-times/`.
- Copy all three files every time. `main.js` alone leaves a stale manifest and styles.
- Do not edit the files in the vault by hand; they are build output.

## 3. Confirm

- The copied `main.js` timestamp is newer than the build start.
- The vault copy of `manifest.json` shows the new version.
- Both remotes point at the new commit.
- Tell the user to reload the sandbox vault in Obsidian (turn the plugin off and on, or use "Reload app without saving") to pick up the deployed build.
- Report the new version, commit hash, and that both remotes and the sandbox vault are updated.
