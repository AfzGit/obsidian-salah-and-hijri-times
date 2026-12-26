---
name: Build and copy uncommitted
description: "Build the current uncommitted working tree and copy main.js, manifest.json, and styles.css into the Obsidian vault plugin folder. Nothing is committed."
metadata:
  opencode/autoinvoke: false
---

# Build and copy uncommitted

Build the working tree and copy it to the vault without committing, pushing, tagging, or bumping the version. This is a **copy to vault**, not a release; it publishes nothing.

1. Run `npm run build`. Stop and report errors; do not copy an older `main.js`.
2. Copy all three files:
   - Windows vault: `C:/Users/malan/OneDrive/Documents/Obsidian/Islam` → `.obsidian/plugins/salah-hijri-times`.
   - Linux/Ubuntu: no vault path configured. Skip the copy and ask for the path; never guess.

```powershell
Copy-Item main.js, manifest.json, styles.css "C:\Users\malan\OneDrive\Documents\Obsidian\Islam\.obsidian\plugins\salah-hijri-times\" -Force
```

3. Confirm the copied `main.js` timestamp is newer than the build start and the vault `manifest.json` matches the repo version. State clearly that changes remain uncommitted, list the files in the working tree, and tell the user to reload the plugin in Obsidian.
