---
name: Commit and copy to vault
description: "Commit all changes, build the plugin, and copy main.js, manifest.json, and styles.css into the Obsidian vault plugin folder."
metadata:
  opencode/autoinvoke: false
---

# Commit and copy to vault

Build, commit every change, then copy the build into the local Obsidian vault.

This is a **copy to vault**, not a release. It publishes nothing, pushes nothing, and tags nothing.

## 1. Build

```powershell
npm run build
```

Fix errors before committing. Do not commit a build that fails.

## 2. Commit

Follow the `commit` skill: inspect the diff, stage with `git add -A`, write a concise message, and confirm the tree is clean. Never commit `main.js`.

## 3. Copy to the vault

Vault path by platform:

- **Windows:** `C:/Users/malan/OneDrive/Documents/Obsidian/Islam`
- **Linux/Ubuntu:** not configured. Skip the copy, keep the commit, and ask the user for the vault path. Never guess a path.

Copy into `<vault>/.obsidian/plugins/salah-hijri-times/`:

```powershell
Copy-Item main.js, manifest.json, styles.css "C:\Users\malan\OneDrive\Documents\Obsidian\Islam\.obsidian\plugins\salah-hijri-times\" -Force
```

Copy all three files. A lone `main.js` leaves a stale manifest and styles.

## 4. Confirm

- The copied `main.js` timestamp is newer than the build start.
- The vault `manifest.json` version matches the repo's.
- The commit exists and the working tree is clean, apart from the ignored build output.
- Tell the user to reload the plugin in Obsidian (toggle it off and on, or reload the app) to pick up the new build.
