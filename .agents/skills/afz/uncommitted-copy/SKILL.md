---
name: Build and copy uncommitted
description: "Build the current uncommitted working tree and copy main.js, manifest.json, and styles.css into the Obsidian vault plugin folder. Nothing is committed."
metadata:
  opencode/autoinvoke: false
---

# Build and copy uncommitted

Copy whatever is in the working tree into the local Obsidian vault, without committing, pushing, tagging, or bumping the version.

This is a **copy to vault**, not a release. It publishes nothing.

## 1. Build

```powershell
npm run build
```

Stop and report the error if the build fails. Do not copy an older `main.js` over the vault.

## 2. Copy to the vault

Vault path by platform:

- **Windows:** `C:/Users/malan/OneDrive/Documents/Obsidian/Islam`
- **Linux/Ubuntu:** not configured. Skip the copy and ask the user for the vault path. Never guess a path.

Copy into `<vault>/.obsidian/plugins/salah-hijri-times/`:

```powershell
Copy-Item main.js, manifest.json, styles.css "C:\Users\malan\OneDrive\Documents\Obsidian\Islam\.obsidian\plugins\salah-hijri-times\" -Force
```

Copy all three files. A lone `main.js` leaves a stale manifest and styles.

## 3. Confirm

- The copied `main.js` timestamp is newer than the build start.
- The vault `manifest.json` version matches the repo's.
- Say clearly that the changes are still uncommitted and list the files left in the working tree.
- Tell the user to reload the plugin in Obsidian to pick up the build.
